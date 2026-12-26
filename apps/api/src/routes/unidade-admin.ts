import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type postgres from 'postgres';
import {
  atualizarConfiguracoesUnidadeInputSchema,
  atualizarDestinoInputSchema,
  atualizarEtapaInputSchema,
  atualizarFilaInputSchema,
  atualizarAtendenteInputSchema,
  atualizarMesaInputSchema,
  criarAtendenteInputSchema,
  criarDestinoInputSchema,
  criarEtapaInputSchema,
  criarFilaInputSchema,
  criarMesaInputSchema,
  encerrarExpedienteInputSchema,
  forcarPausaInputSchema,
  reaplicarTemplateInputSchema,
  toggleRecepcaoInputSchema,
  trocarAtendenteInputSchema,
  uuidSchema,
} from '@qflow/contracts';
import {
  DomainError,
  encerrarExpediente,
  forcarPausaMesa,
  formatHorariosFuncionamentoResumo,
  getNicheTemplate,
  isPinTrivial,
  reinserirPassagem,
  trocarAtendenteMesa,
  validarConfiguracaoFilas,
  validarEdicaoFila,
  validarPinAtendente,
  validarReaplicacaoTemplateNicho,
  type Fila,
} from '@qflow/domain';
import {
  mapAtendenteRow,
  mapDestinoRow,
  mapEtapaRow,
  mapExpedienteRow,
  mapFilaRow,
  mapUnidadeRow,
  type AtendenteDbRow,
  type DestinoDbRow,
  type EtapaDbRow,
  type ExpedienteDbRow,
  type FilaDbRow,
  type MesaDbRow,
  type UnidadeDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  extractPgCode,
  fetchServerNow,
} from '../http/error-envelope.js';
import { assertUnitAccess, authenticateHuman } from '../security/auth-guard.js';
import { hashPassword } from '../security/password.js';
import {
  computeCandidatePinLookups,
  computeCurrentPinLookup,
  type PinPepperConfig,
} from '../security/pin-pepper.js';
import type { AppSecurityContext } from '../server.js';
import {
  computeUnitOperationalDate,
  ensureActiveExpediente,
  getCurrentExpedienteReadOnly,
  resolveEffectiveExpedienteStatus,
} from '../services/expediente-rollover.js';
import {
  executeWithIdempotency,
  extractIdempotencyKey,
} from '../services/idempotency.js';
import {
  concluirPassagemInDb,
  emitInsertedEventosNotify,
  emitQflowNotify,
  insertEventosSenha,
  loadMesaWithFilas,
  loadMesasWithFilas,
  loadPassagemDtoById,
  loadUnitOperationalContext,
  loadUnidadeRow,
  persistForwardedPassagem,
} from '../services/unidade-state.js';

function toDomainFila(row: FilaDbRow): Fila {
  return {
    id: row.id,
    unidade_id: row.unidade_id,
    nome: row.nome,
    prefixo: row.prefixo,
    obrigatoria: row.obrigatoria,
    peso: row.peso,
    sla_minutos: row.sla_minutos,
    encaminha_por_padrao: row.encaminha_por_padrao,
    descricao_curta: row.descricao_curta,
    icone: row.icone,
    cor_swatch: row.cor_swatch,
    ativo: row.ativo,
  };
}

async function isPinInUseInUnit(
  tx: postgres.Sql,
  pinPepperConfig: PinPepperConfig,
  unidadeId: string,
  pin: string,
  excludeAtendenteId?: string,
): Promise<boolean> {
  const candidates = computeCandidatePinLookups(pinPepperConfig, unidadeId, pin);
  for (const candidate of candidates) {
    const rows = await tx<{ id: string }[]>`
      SELECT id FROM atendentes
      WHERE unidade_id = ${unidadeId}
        AND ativo = true
        AND pin_lookup_hmac = ${candidate.hmac}
        AND pin_pepper_version = ${candidate.pepperVersion}
        ${excludeAtendenteId ? tx`AND id <> ${excludeAtendenteId}` : tx``}
      LIMIT 1
    `;
    if (rows[0]) {
      return true;
    }
  }
  return false;
}

async function generateUniqueNonTrivialPin(
  tx: postgres.Sql,
  pinPepperConfig: PinPepperConfig,
  unidadeId: string,
  excludeAtendenteId?: string,
): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const pin = String(crypto.randomInt(0, 10_000)).padStart(4, '0');
    if (isPinTrivial(pin)) {
      continue;
    }
    const inUse = await isPinInUseInUnit(
      tx,
      pinPepperConfig,
      unidadeId,
      pin,
      excludeAtendenteId,
    );
    if (!inUse) {
      return pin;
    }
  }
  throw new ApiHttpError(
    500,
    'INTERNAL_ERROR',
    'Não foi possível gerar PIN único disponível na Unidade',
  );
}

/**
 * Registers Admin operational and configuration routes under /api/v1/unidades/:unidade_id/*.
 */
export async function registerUnidadeAdminRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime, pinPepperConfig } = context;

  // --- Operation Controls ---

  // 1. PATCH /recepcao
  app.patch(
    '/api/v1/unidades/:unidade_id/recepcao',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId } = request.params as { unidade_id: string };
      uuidSchema.parse(unidadeId);
      const input = toggleRecepcaoInputSchema.parse(request.body);

      const result = await dbRuntime.withTenantTransaction(
        human.organizacaoId!,
        async (tx) => {
          await assertUnitAccess(human, unidadeId, tx);
          const nextEmergencial = input.recepcao_aberta
            ? (input.abertura_emergencial ?? false)
            : false;
          const rows = await tx<UnidadeDbRow[]>`
            UPDATE unidades
            SET
              recepcao_aberta = ${input.recepcao_aberta},
              abertura_emergencial = ${nextEmergencial},
              atualizado_em = NOW()
            WHERE id = ${unidadeId}
            RETURNING *
          `;
          const unidade = mapUnidadeRow(rows[0]!);
          let serverNow: string;
          let expedienteStatus: 'aberto' | 'drenando' | 'encerrado';

          if (input.recepcao_aberta) {
            const ensured = await ensureActiveExpediente(
              tx,
              human.organizacaoId!,
              unidadeId,
            );
            serverNow = ensured.serverNow;
            if (ensured.expediente.status !== 'aberto') {
              await tx`
                UPDATE expedientes
                SET status = 'aberto', encerrado_em = NULL, encerrado_por = NULL
                WHERE id = ${ensured.expediente.id}
              `;
            }
            expedienteStatus = 'aberto';
          } else {
            const opDate = await computeUnitOperationalDate(tx, unidadeId);
            serverNow = opDate.serverNow;
            const currentExp = await tx<{ status: 'aberto' | 'drenando' | 'encerrado' }[]>`
              SELECT status FROM expedientes
              WHERE unidade_id = ${unidadeId}
                AND data_operacional = ${opDate.dataOperacional}::date
              LIMIT 1
            `;
            expedienteStatus = resolveEffectiveExpedienteStatus(
              currentExp[0] ?? null,
              false,
            );
          }

          await emitQflowNotify(tx, {
            organizacao_id: human.organizacaoId!,
            unidade_id: unidadeId,
            tipo: 'unit_config_updated',
            criado_em: serverNow,
          });

          await emitQflowNotify(tx, {
            organizacao_id: human.organizacaoId!,
            unidade_id: unidadeId,
            tipo: 'expediente_status_changed',
            criado_em: serverNow,
          });

          return { unidade, expedienteStatus, serverNow };
        },
      );

      return reply.code(200).send(
        createSuccessEnvelope(
          {
            unidade: result.unidade,
            expediente_status: result.expedienteStatus,
          },
          result.serverNow,
        ),
      );
    },
  );

  // 2. POST /expediente/encerrar
  app.post(
    '/api/v1/unidades/:unidade_id/expediente/encerrar',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId } = request.params as { unidade_id: string };
      uuidSchema.parse(unidadeId);
      const idempotencyKey = extractIdempotencyKey(request);
      const input = encerrarExpedienteInputSchema.parse(request.body);
      const organizacaoId = human.organizacaoId!;

      const outcome = await executeWithIdempotency({
        dbRuntime,
        organizacaoId,
        atorChave: `human:${human.usuarioId}`,
        metodo: 'POST',
        rota: `/api/v1/unidades/${unidadeId}/expediente/encerrar`,
        chave: idempotencyKey,
        payload: input,
        execute: async (tx) => {
          await assertUnitAccess(human, unidadeId, tx);
          const { expediente } = await ensureActiveExpediente(
            tx,
            organizacaoId,
            unidadeId,
          );

          await tx`
            SELECT id FROM expedientes WHERE id = ${expediente.id} FOR UPDATE
          `;
          if (expediente.status === 'encerrado') {
            throw new DomainError(
              'PASSAGEM_INVALID_STATE',
              'Expediente ja esta encerrado.',
            );
          }
          await tx`
            SELECT id FROM passagens
            WHERE expediente_id = ${expediente.id}
              AND estado IN ('esperando', 'em_atendimento')
            FOR UPDATE
          `;

          const serverNow = await fetchServerNow(tx);
          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);

          const encerradoPor =
            input.modo === 'drenar' ? 'manual_drenagem' : 'manual_imediato';
          const closed = encerrarExpediente(ctx.domainState, {
            modo: input.modo,
            encerrado_por: encerradoPor,
            server_now: serverNow,
            ator_usuario_id: human.usuarioId,
          });

          await tx`
            UPDATE unidades
            SET
              recepcao_aberta = false,
              abertura_emergencial = false,
              atualizado_em = ${serverNow}::timestamptz
            WHERE id = ${unidadeId}
          `;

          let passagensExpiradas = 0;
          let passagensConcluidas = 0;

          if (input.modo === 'drenar') {
            const expRows = await tx<ExpedienteDbRow[]>`
              UPDATE expedientes
              SET status = 'drenando'
              WHERE id = ${expediente.id}
              RETURNING *
            `;

            await emitQflowNotify(tx, {
              organizacao_id: organizacaoId,
              unidade_id: unidadeId,
              tipo: 'unit_config_updated',
              criado_em: serverNow,
            });
            await emitQflowNotify(tx, {
              organizacao_id: organizacaoId,
              unidade_id: unidadeId,
              tipo: 'expediente_status_changed',
              criado_em: serverNow,
            });

            return {
              statusCode: 200,
              body: createSuccessEnvelope(
                {
                  expediente: mapExpedienteRow(expRows[0]!),
                  recepcao_aberta: false,
                  passagens_expiradas: 0,
                  passagens_concluidas: 0,
                },
                serverNow,
              ),
            };
          }

          const beforeById = new Map(
            ctx.domainState.passagens.map((p) => [p.id, p.estado]),
          );
          for (const p of closed.state.passagens) {
            const prevEstado = beforeById.get(p.id);
            if (prevEstado === 'esperando' && p.estado === 'expirada') {
              passagensExpiradas += 1;
              await tx`
                UPDATE passagens
                SET estado = 'expirada', finalizada_em = ${serverNow}::timestamptz
                WHERE id = ${p.id}
              `;
            } else if (prevEstado === 'em_atendimento' && p.estado === 'concluida') {
              passagensConcluidas += 1;
              await tx`
                UPDATE passagens
                SET estado = 'concluida', finalizada_em = ${serverNow}::timestamptz
                WHERE id = ${p.id}
              `;
            }
          }

          await tx`
            UPDATE senhas
            SET
              token_publico = NULL,
              token_expira_em = COALESCE(LEAST(token_expira_em, ${serverNow}::timestamptz), ${serverNow}::timestamptz)
            WHERE expediente_id = ${expediente.id}
              AND (token_publico IS NOT NULL OR token_expira_em > ${serverNow}::timestamptz)
          `;

          const expRows = await tx<ExpedienteDbRow[]>`
            UPDATE expedientes
            SET
              status = 'encerrado',
              encerrado_em = ${serverNow}::timestamptz,
              encerrado_por = 'manual_imediato'
            WHERE id = ${expediente.id}
            RETURNING *
          `;

          const insertedEventos = await insertEventosSenha(tx, {
            organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            atorUsuarioId: human.usuarioId,
            eventos: closed.eventos,
          });

          await emitInsertedEventosNotify(tx, {
            organizacaoId,
            unidadeId,
            eventos: insertedEventos,
          });
          await emitQflowNotify(tx, {
            organizacao_id: organizacaoId,
            unidade_id: unidadeId,
            tipo: 'unit_config_updated',
            criado_em: serverNow,
          });
          await emitQflowNotify(tx, {
            organizacao_id: organizacaoId,
            unidade_id: unidadeId,
            tipo: 'expediente_status_changed',
            criado_em: serverNow,
          });

          return {
            statusCode: 200,
            body: createSuccessEnvelope(
              {
                expediente: mapExpedienteRow(expRows[0]!),
                recepcao_aberta: false,
                passagens_expiradas: passagensExpiradas,
                passagens_concluidas: passagensConcluidas,
              },
              serverNow,
            ),
          };
        },
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  // 3. POST /mesas/:mesa_id/forcar-pausa
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/forcar-pausa',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);
      const idempotencyKey = extractIdempotencyKey(request);
      const input = forcarPausaInputSchema.parse(request.body ?? {});
      const organizacaoId = human.organizacaoId!;

      const outcome = await executeWithIdempotency({
        dbRuntime,
        organizacaoId,
        atorChave: `human:${human.usuarioId}`,
        metodo: 'POST',
        rota: `/api/v1/unidades/${unidadeId}/mesas/${mesaId}/forcar-pausa`,
        chave: idempotencyKey,
        payload: input,
        execute: async (tx) => {
          await assertUnitAccess(human, unidadeId, tx);

          const mesaRows = await tx<MesaDbRow[]>`
            SELECT * FROM mesas WHERE id = ${mesaId} AND unidade_id = ${unidadeId} FOR UPDATE
          `;
          if (!mesaRows[0]) {
            throw new ApiHttpError(404, 'NOT_FOUND', 'Mesa não encontrada');
          }
          await tx`
            SELECT id FROM passagens
            WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
            FOR UPDATE
          `;

          const serverNow = await fetchServerNow(tx);
          const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);

          const novaPassagemId = generateUuidV7();
          const res = forcarPausaMesa(ctx.domainState, {
            mesa_id: mesaId,
            desfecho: input.desfecho,
            destino_id: input.destino_id,
            nova_passagem_id: novaPassagemId,
            server_now: serverNow,
            ator_usuario_id: human.usuarioId,
          });

          const activeBefore = ctx.domainState.passagens.find(
            (p) => p.mesa_id === mesaId && p.estado === 'em_atendimento',
          );

          if (activeBefore && expediente) {
            if (input.desfecho === 'concluir') {
              await concluirPassagemInDb(tx, {
                passagemId: activeBefore.id,
                senhaId: activeBefore.senha_id,
                serverNow,
              });
            } else if (input.desfecho === 'encaminhar') {
              const concluida = res.state.passagens.find((p) => p.id === activeBefore.id)!;
              const novaPassagem = res.state.passagens.find(
                (p) => p.id === novaPassagemId,
              )!;
              await persistForwardedPassagem(tx, {
                organizacaoId,
                unidadeId,
                expedienteId: expediente.id,
                concluida,
                novaPassagem,
                serverNow,
              });
            } else if (input.desfecho === 'devolver_espera') {
              // Preserves original entrada_em
              await tx`
                UPDATE passagens
                SET
                  estado = 'esperando',
                  mesa_id = NULL,
                  atendente_id = NULL,
                  sla_minutos_aplicado = NULL,
                  estourou_sla = NULL,
                  chamada_em = NULL,
                  finalizada_em = NULL
                WHERE id = ${activeBefore.id}
              `;
            }
          }

          await tx`
            UPDATE mesas
            SET status = 'pausa', atualizado_em = ${serverNow}::timestamptz
            WHERE id = ${mesaId}
          `;

          if (expediente && res.eventos.length > 0) {
            const insertedEventos = await insertEventosSenha(tx, {
              organizacaoId,
              unidadeId,
              expedienteId: expediente.id,
              atorUsuarioId: human.usuarioId,
              eventos: res.eventos,
            });
            await emitInsertedEventosNotify(tx, {
              organizacaoId,
              unidadeId,
              eventos: insertedEventos,
            });
          }

          await emitQflowNotify(tx, {
            organizacao_id: organizacaoId,
            unidade_id: unidadeId,
            tipo: 'mesa_updated',
            mesa_id: mesaId,
            criado_em: serverNow,
          });

          const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
          return {
            statusCode: 200,
            body: createSuccessEnvelope({ mesa: mesaDto }, serverNow),
          };
        },
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  // 4. POST /mesas/:mesa_id/trocar-atendente
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/trocar-atendente',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);
      const input = trocarAtendenteInputSchema.parse(request.body);
      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const mesaRows = await tx<MesaDbRow[]>`
          SELECT * FROM mesas WHERE id = ${mesaId} AND unidade_id = ${unidadeId} FOR UPDATE
        `;
        if (!mesaRows[0]) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Mesa não encontrada');
        }

        const atendenteRows = await tx<AtendenteDbRow[]>`
          SELECT * FROM atendentes
          WHERE id = ${input.novo_atendente_id}
            AND unidade_id = ${unidadeId}
            AND ativo = true
          LIMIT 1
        `;
        if (!atendenteRows[0]) {
          throw new ApiHttpError(
            404,
            'NOT_FOUND',
            'Atendente não encontrado ou inativo nesta Unidade',
          );
        }

        await tx`
          SELECT id FROM passagens
          WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
          FOR UPDATE
        `;

        const serverNow = await fetchServerNow(tx);
        const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
        const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);

        const res = trocarAtendenteMesa(ctx.domainState, {
          mesa_id: mesaId,
          novo_atendente_id: input.novo_atendente_id,
          server_now: serverNow,
          ator_usuario_id: human.usuarioId,
        });

        await tx`
          UPDATE mesas
          SET
            atendente_atual_id = ${input.novo_atendente_id},
            atualizado_em = ${serverNow}::timestamptz
          WHERE id = ${mesaId}
        `;

        const activePassagem = ctx.domainState.passagens.find(
          (p) => p.mesa_id === mesaId && p.estado === 'em_atendimento',
        );
        if (activePassagem && expediente) {
          await tx`
            UPDATE passagens
            SET atendente_id = ${input.novo_atendente_id}
            WHERE id = ${activePassagem.id}
          `;
          const insertedEventos = await insertEventosSenha(tx, {
            organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            atorUsuarioId: human.usuarioId,
            eventos: res.eventos,
          });
          await emitQflowNotify(tx, {
            seq: insertedEventos[0]?.seq,
            organizacao_id: organizacaoId,
            unidade_id: unidadeId,
            tipo: 'troca_atendente',
            senha_id: activePassagem.senha_id,
            passagem_id: activePassagem.id,
            mesa_id: mesaId,
            criado_em: serverNow,
          });
        }

        await emitQflowNotify(tx, {
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'mesa_updated',
          mesa_id: mesaId,
          criado_em: serverNow,
        });

        const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
        return { mesa: mesaDto, serverNow };
      });

      return reply
        .code(200)
        .send(createSuccessEnvelope({ mesa: result.mesa }, result.serverNow));
    },
  );

  // 5. POST /mesas/:mesa_id/destravar-pin
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/destravar-pin',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);
      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const rows = await tx<MesaDbRow[]>`
          UPDATE mesas
          SET
            pin_tentativas_falhas = 0,
            pin_bloqueada_ate = NULL,
            atualizado_em = NOW()
          WHERE id = ${mesaId} AND unidade_id = ${unidadeId}
          RETURNING *
        `;
        if (!rows[0]) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Mesa não encontrada');
        }
        const serverNow = await fetchServerNow(tx);

        await emitQflowNotify(tx, {
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'pin_lockout_changed',
          mesa_id: mesaId,
          criado_em: serverNow,
        });
        await emitQflowNotify(tx, {
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'mesa_updated',
          mesa_id: mesaId,
          criado_em: serverNow,
        });

        const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
        return { mesa: mesaDto, serverNow };
      });

      return reply
        .code(200)
        .send(createSuccessEnvelope({ mesa: result.mesa }, result.serverNow));
    },
  );

  // 6. POST /passagens/:passagem_id/reinserir
  app.post(
    '/api/v1/unidades/:unidade_id/passagens/:passagem_id/reinserir',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, passagem_id: passagemId } = request.params as {
        unidade_id: string;
        passagem_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(passagemId);
      const idempotencyKey = extractIdempotencyKey(request);
      const organizacaoId = human.organizacaoId!;

      const outcome = await executeWithIdempotency({
        dbRuntime,
        organizacaoId,
        atorChave: `human:${human.usuarioId}`,
        metodo: 'POST',
        rota: `/api/v1/unidades/${unidadeId}/passagens/${passagemId}/reinserir`,
        chave: idempotencyKey,
        payload: request.body ?? {},
        execute: async (tx) => {
          await assertUnitAccess(human, unidadeId, tx);

          const lockedRows = await tx<{ id: string; expediente_id: string }[]>`
            SELECT id, expediente_id FROM passagens
            WHERE id = ${passagemId} AND unidade_id = ${unidadeId}
            FOR UPDATE
          `;
          const locked = lockedRows[0];
          if (!locked) {
            throw new ApiHttpError(404, 'NOT_FOUND', 'Passagem não encontrada');
          }

          const serverNow = await fetchServerNow(tx);
          const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
          if (!expediente) {
            throw new DomainError(
              'PASSAGEM_INVALID_STATE',
              'Passagem pertence a outro Expediente e nao pode ser reinserida.',
            );
          }

          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
          const res = reinserirPassagem(ctx.domainState, {
            passagem_id: passagemId,
            server_now: serverNow,
            ator_usuario_id: human.usuarioId,
          });

          await tx`
            UPDATE passagens
            SET
              estado = 'esperando',
              mesa_id = NULL,
              atendente_id = NULL,
              sla_minutos_aplicado = NULL,
              estourou_sla = NULL,
              entrada_em = ${serverNow}::timestamptz,
              chamada_em = NULL,
              finalizada_em = NULL
            WHERE id = ${passagemId}
          `;

          const insertedEventos = await insertEventosSenha(tx, {
            organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            atorUsuarioId: human.usuarioId,
            eventos: res.eventos,
          });

          await emitQflowNotify(tx, {
            seq: insertedEventos[0]?.seq,
            organizacao_id: organizacaoId,
            unidade_id: unidadeId,
            tipo: 'reinsercao',
            senha_id: res.passagem.senha_id,
            passagem_id: passagemId,
            criado_em: serverNow,
          });

          const passagemDto = (await loadPassagemDtoById(tx, passagemId))!;
          return {
            statusCode: 200,
            body: createSuccessEnvelope({ passagem: passagemDto }, serverNow),
          };
        },
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  // --- CRUD Filas ---

  app.get('/api/v1/unidades/:unidade_id/filas', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const result = await dbRuntime.withTenantTransaction(
      human.organizacaoId!,
      async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const rows = await tx<FilaDbRow[]>`
          SELECT * FROM filas
          WHERE unidade_id = ${unidadeId}
          ORDER BY peso DESC, prefixo ASC
        `;
        const serverNow = await fetchServerNow(tx);
        return { filas: rows.map(mapFilaRow), serverNow };
      },
    );

    return reply
      .code(200)
      .send(createSuccessEnvelope({ filas: result.filas }, result.serverNow));
  });

  app.post('/api/v1/unidades/:unidade_id/filas', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);
    const input = criarFilaInputSchema.parse(request.body);
    const organizacaoId = human.organizacaoId!;

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await assertUnitAccess(human, unidadeId, tx);
      const existingRows = await tx<FilaDbRow[]>`
        SELECT * FROM filas WHERE unidade_id = ${unidadeId} FOR UPDATE
      `;
      if (existingRows.some((f) => f.prefixo === input.prefixo)) {
        throw new ApiHttpError(
          409,
          'VALIDATION_ERROR',
          `Prefixo duplicado na Unidade: ${input.prefixo}`,
        );
      }

      const newId = generateUuidV7();
      const candidateDomain: Fila = {
        id: newId,
        unidade_id: unidadeId,
        nome: input.nome,
        prefixo: input.prefixo,
        obrigatoria: false,
        peso: input.peso,
        sla_minutos: input.sla_minutos,
        encaminha_por_padrao: input.encaminha_por_padrao,
        descricao_curta: input.descricao_curta,
        icone: input.icone,
        cor_swatch: input.cor_swatch,
        ativo: true,
      };
      validarConfiguracaoFilas([...existingRows.map(toDomainFila), candidateDomain]);

      const inserted = await tx<FilaDbRow[]>`
        INSERT INTO filas (
          id, organizacao_id, unidade_id, nome, prefixo, obrigatoria,
          peso, sla_minutos, encaminha_por_padrao, descricao_curta, icone, cor_swatch, ativo
        )
        VALUES (
          ${newId}, ${organizacaoId}, ${unidadeId}, ${input.nome}, ${input.prefixo}, false,
          ${input.peso}, ${input.sla_minutos}, ${input.encaminha_por_padrao},
          ${input.descricao_curta}, ${input.icone}, ${input.cor_swatch}, true
        )
        RETURNING *
      `;
      const serverNow = await fetchServerNow(tx);

      await emitQflowNotify(tx, {
        organizacao_id: organizacaoId,
        unidade_id: unidadeId,
        tipo: 'fila_updated',
        criado_em: serverNow,
      });

      return { fila: mapFilaRow(inserted[0]!), serverNow };
    });

    return reply
      .code(201)
      .send(createSuccessEnvelope({ fila: result.fila }, result.serverNow));
  });

  app.patch(
    '/api/v1/unidades/:unidade_id/filas/:fila_id',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, fila_id: filaId } = request.params as {
        unidade_id: string;
        fila_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(filaId);

      // Extract potential `prefixo` BEFORE `.strict()` Zod parse so PREFIX_IMMUTABLE (409) surfaces accurately.
      const rawBody =
        typeof request.body === 'object' && request.body !== null
          ? ({ ...(request.body as Record<string, unknown>) })
          : {};
      const sentPrefixo =
        typeof rawBody.prefixo === 'string' ? rawBody.prefixo : undefined;
      if ('prefixo' in rawBody) {
        delete rawBody.prefixo;
      }
      const input = atualizarFilaInputSchema.parse(rawBody);
      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const allRows = await tx<FilaDbRow[]>`
          SELECT * FROM filas WHERE unidade_id = ${unidadeId} FOR UPDATE
        `;
        const target = allRows.find((f) => f.id === filaId);
        if (!target) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Fila não encontrada');
        }

        const validated = validarEdicaoFila(
          toDomainFila(target),
          {
            ...input,
            ...(sentPrefixo !== undefined ? { prefixo: sentPrefixo } : {}),
          },
          allRows.map(toDomainFila),
        );

        const updatedRows = await tx<FilaDbRow[]>`
          UPDATE filas
          SET
            nome = ${validated.nome},
            peso = ${validated.peso},
            sla_minutos = ${validated.sla_minutos},
            encaminha_por_padrao = ${validated.encaminha_por_padrao},
            descricao_curta = ${validated.descricao_curta},
            icone = ${validated.icone},
            cor_swatch = ${validated.cor_swatch},
            ativo = ${validated.ativo}
          WHERE id = ${filaId}
          RETURNING *
        `;
        const serverNow = await fetchServerNow(tx);

        await emitQflowNotify(tx, {
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'fila_updated',
          criado_em: serverNow,
        });

        return { fila: mapFilaRow(updatedRows[0]!), serverNow };
      });

      return reply
        .code(200)
        .send(createSuccessEnvelope({ fila: result.fila }, result.serverNow));
    },
  );

  // --- CRUD Etapas ---

  app.get('/api/v1/unidades/:unidade_id/etapas', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const result = await dbRuntime.withTenantTransaction(
      human.organizacaoId!,
      async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const rows = await tx<EtapaDbRow[]>`
          SELECT * FROM etapas WHERE unidade_id = ${unidadeId} ORDER BY ordem ASC, criado_em ASC
        `;
        const serverNow = await fetchServerNow(tx);
        return { etapas: rows.map(mapEtapaRow), serverNow };
      },
    );

    return reply
      .code(200)
      .send(createSuccessEnvelope({ etapas: result.etapas }, result.serverNow));
  });

  app.post('/api/v1/unidades/:unidade_id/etapas', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);
    const input = criarEtapaInputSchema.parse(request.body);
    const organizacaoId = human.organizacaoId!;

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await assertUnitAccess(human, unidadeId, tx);
      const id = generateUuidV7();
      const rows = await tx<EtapaDbRow[]>`
        INSERT INTO etapas (
          id, organizacao_id, unidade_id, nome, ordem, rotulo_mesa, meta_tma_minutos, ativo
        )
        VALUES (
          ${id}, ${organizacaoId}, ${unidadeId}, ${input.nome},
          ${input.ordem}, ${input.rotulo_mesa}, ${input.meta_tma_minutos}, true
        )
        RETURNING *
      `;
      const serverNow = await fetchServerNow(tx);
      await emitQflowNotify(tx, {
        organizacao_id: organizacaoId,
        unidade_id: unidadeId,
        tipo: 'etapa_destino_updated',
        criado_em: serverNow,
      });
      return { etapa: mapEtapaRow(rows[0]!), serverNow };
    });

    return reply
      .code(201)
      .send(createSuccessEnvelope({ etapa: result.etapa }, result.serverNow));
  });

  app.patch(
    '/api/v1/unidades/:unidade_id/etapas/:etapa_id',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, etapa_id: etapaId } = request.params as {
        unidade_id: string;
        etapa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(etapaId);
      const input = atualizarEtapaInputSchema.parse(request.body);
      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const existingRows = await tx<EtapaDbRow[]>`
          SELECT * FROM etapas WHERE id = ${etapaId} AND unidade_id = ${unidadeId} FOR UPDATE
        `;
        const existing = existingRows[0];
        if (!existing) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Etapa não encontrada');
        }

        const updatedRows = await tx<EtapaDbRow[]>`
          UPDATE etapas
          SET
            nome = ${input.nome ?? existing.nome},
            ordem = ${input.ordem ?? existing.ordem},
            rotulo_mesa = ${input.rotulo_mesa ?? existing.rotulo_mesa},
            meta_tma_minutos = ${
              input.meta_tma_minutos !== undefined
                ? input.meta_tma_minutos
                : existing.meta_tma_minutos
            },
            ativo = ${input.ativo ?? existing.ativo}
          WHERE id = ${etapaId}
          RETURNING *
        `;
        const serverNow = await fetchServerNow(tx);
        await emitQflowNotify(tx, {
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'etapa_destino_updated',
          criado_em: serverNow,
        });
        return { etapa: mapEtapaRow(updatedRows[0]!), serverNow };
      });

      return reply
        .code(200)
        .send(createSuccessEnvelope({ etapa: result.etapa }, result.serverNow));
    },
  );

  // --- CRUD Destinos ---

  app.get('/api/v1/unidades/:unidade_id/destinos', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const result = await dbRuntime.withTenantTransaction(
      human.organizacaoId!,
      async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const rows = await tx<DestinoDbRow[]>`
          SELECT * FROM destinos WHERE unidade_id = ${unidadeId} ORDER BY criado_em ASC
        `;
        const serverNow = await fetchServerNow(tx);
        return { destinos: rows.map(mapDestinoRow), serverNow };
      },
    );

    return reply
      .code(200)
      .send(createSuccessEnvelope({ destinos: result.destinos }, result.serverNow));
  });

  app.post('/api/v1/unidades/:unidade_id/destinos', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);
    const input = criarDestinoInputSchema.parse(request.body);
    const organizacaoId = human.organizacaoId!;

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await assertUnitAccess(human, unidadeId, tx);
      const etapaRows = await tx<{ id: string }[]>`
        SELECT id FROM etapas WHERE id = ${input.etapa_id} AND unidade_id = ${unidadeId} LIMIT 1
      `;
      if (!etapaRows[0]) {
        throw new ApiHttpError(
          400,
          'VALIDATION_ERROR',
          'Etapa informada não pertence a esta Unidade',
        );
      }

      const id = generateUuidV7();
      const rows = await tx<DestinoDbRow[]>`
        INSERT INTO destinos (
          id, organizacao_id, unidade_id, etapa_id, nome, sla_minutos, ativo
        )
        VALUES (
          ${id}, ${organizacaoId}, ${unidadeId}, ${input.etapa_id},
          ${input.nome}, ${input.sla_minutos}, true
        )
        RETURNING *
      `;
      const serverNow = await fetchServerNow(tx);
      await emitQflowNotify(tx, {
        organizacao_id: organizacaoId,
        unidade_id: unidadeId,
        tipo: 'etapa_destino_updated',
        criado_em: serverNow,
      });
      return { destino: mapDestinoRow(rows[0]!), serverNow };
    });

    return reply
      .code(201)
      .send(createSuccessEnvelope({ destino: result.destino }, result.serverNow));
  });

  app.patch(
    '/api/v1/unidades/:unidade_id/destinos/:destino_id',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, destino_id: destinoId } = request.params as {
        unidade_id: string;
        destino_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(destinoId);
      const input = atualizarDestinoInputSchema.parse(request.body);
      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const existingRows = await tx<DestinoDbRow[]>`
          SELECT * FROM destinos WHERE id = ${destinoId} AND unidade_id = ${unidadeId} FOR UPDATE
        `;
        const existing = existingRows[0];
        if (!existing) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Destino não encontrado');
        }

        const updatedRows = await tx<DestinoDbRow[]>`
          UPDATE destinos
          SET
            nome = ${input.nome ?? existing.nome},
            sla_minutos = ${
              input.sla_minutos !== undefined ? input.sla_minutos : existing.sla_minutos
            },
            ativo = ${input.ativo ?? existing.ativo}
          WHERE id = ${destinoId}
          RETURNING *
        `;
        const serverNow = await fetchServerNow(tx);
        await emitQflowNotify(tx, {
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'etapa_destino_updated',
          criado_em: serverNow,
        });
        return { destino: mapDestinoRow(updatedRows[0]!), serverNow };
      });

      return reply
        .code(200)
        .send(createSuccessEnvelope({ destino: result.destino }, result.serverNow));
    },
  );

  // --- CRUD Mesas ---

  app.get('/api/v1/unidades/:unidade_id/mesas', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const result = await dbRuntime.withTenantTransaction(
      human.organizacaoId!,
      async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const mesas = await loadMesasWithFilas(tx, unidadeId);
        const serverNow = await fetchServerNow(tx);
        return { mesas, serverNow };
      },
    );

    return reply
      .code(200)
      .send(createSuccessEnvelope({ mesas: result.mesas }, result.serverNow));
  });

  app.post('/api/v1/unidades/:unidade_id/mesas', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);
    const input = criarMesaInputSchema.parse(request.body);
    const organizacaoId = human.organizacaoId!;

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await assertUnitAccess(human, unidadeId, tx);
      await validateMesaRelations(tx, unidadeId, {
        etapaId: input.etapa_id,
        destinoId: input.destino_id,
        filaIds: input.fila_ids,
      });

      const mesaId = generateUuidV7();
      await tx`
        INSERT INTO mesas (
          id, organizacao_id, unidade_id, etapa_id, destino_id, nome, status, ativo
        )
        VALUES (
          ${mesaId}, ${organizacaoId}, ${unidadeId},
          ${input.etapa_id}, ${input.destino_id}, ${input.nome}, 'fechada', true
        )
      `;
      const uniqueFilas = Array.from(new Set(input.fila_ids));
      for (const filaId of uniqueFilas) {
        await tx`
          INSERT INTO mesa_filas (mesa_id, fila_id, organizacao_id)
          VALUES (${mesaId}, ${filaId}, ${organizacaoId})
        `;
      }

      const serverNow = await fetchServerNow(tx);
      await emitQflowNotify(tx, {
        organizacao_id: organizacaoId,
        unidade_id: unidadeId,
        tipo: 'mesa_updated',
        mesa_id: mesaId,
        criado_em: serverNow,
      });
      const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
      return { mesa: mesaDto, serverNow };
    });

    return reply
      .code(201)
      .send(createSuccessEnvelope({ mesa: result.mesa }, result.serverNow));
  });

  app.patch(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);
      const input = atualizarMesaInputSchema.parse(request.body);
      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const existingRows = await tx<MesaDbRow[]>`
          SELECT * FROM mesas WHERE id = ${mesaId} AND unidade_id = ${unidadeId} FOR UPDATE
        `;
        const existing = existingRows[0];
        if (!existing) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Mesa não encontrada');
        }

        const nextEtapaId = input.etapa_id ?? existing.etapa_id;
        const nextDestinoId = input.destino_id ?? existing.destino_id;
        await validateMesaRelations(tx, unidadeId, {
          etapaId: nextEtapaId,
          destinoId: nextDestinoId,
          filaIds: input.fila_ids ?? [],
        });

        await tx`
          UPDATE mesas
          SET
            etapa_id = ${nextEtapaId},
            destino_id = ${nextDestinoId},
            nome = ${input.nome ?? existing.nome},
            ativo = ${input.ativo ?? existing.ativo},
            atualizado_em = NOW()
          WHERE id = ${mesaId}
        `;

        if (input.fila_ids !== undefined) {
          await tx`DELETE FROM mesa_filas WHERE mesa_id = ${mesaId}`;
          const uniqueFilas = Array.from(new Set(input.fila_ids));
          for (const filaId of uniqueFilas) {
            await tx`
              INSERT INTO mesa_filas (mesa_id, fila_id, organizacao_id)
              VALUES (${mesaId}, ${filaId}, ${organizacaoId})
            `;
          }
        }

        const serverNow = await fetchServerNow(tx);
        await emitQflowNotify(tx, {
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'mesa_updated',
          mesa_id: mesaId,
          criado_em: serverNow,
        });
        const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
        return { mesa: mesaDto, serverNow };
      });

      return reply
        .code(200)
        .send(createSuccessEnvelope({ mesa: result.mesa }, result.serverNow));
    },
  );

  // --- Configuracoes & Template de Nicho ---

  app.patch('/api/v1/unidades/:unidade_id/configuracoes', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);
    const input = atualizarConfiguracoesUnidadeInputSchema.parse(request.body);
    const organizacaoId = human.organizacaoId!;

    if (input.timezone !== undefined) {
      try {
        new Intl.DateTimeFormat('en-CA', { timeZone: input.timezone });
      } catch {
        throw new ApiHttpError(
          400,
          'VALIDATION_ERROR',
          `Timezone inválido: ${input.timezone}`,
        );
      }
    }

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await assertUnitAccess(human, unidadeId, tx);
      const existing = await loadUnidadeRow(tx, unidadeId);
      const existingRotulos =
        typeof existing.dicionario_rotulos === 'string'
          ? (JSON.parse(existing.dicionario_rotulos) as { rotulo_pessoa: string })
          : existing.dicionario_rotulos;

      const existingHorarios =
        typeof existing.horarios_funcionamento === 'string'
          ? (JSON.parse(existing.horarios_funcionamento) as NonNullable<
              typeof input.horarios_funcionamento
            >)
          : (existing.horarios_funcionamento ?? null);

      const nextHorarios =
        input.horarios_funcionamento !== undefined
          ? input.horarios_funcionamento
          : existingHorarios;

      const nextHorarioResumo =
        input.horarios_funcionamento !== undefined &&
        input.horarios_funcionamento !== null
          ? formatHorariosFuncionamentoResumo(input.horarios_funcionamento)
          : (input.horario_funcionamento ?? existing.horario_funcionamento);

      const updatedRows = await tx<UnidadeDbRow[]>`
        UPDATE unidades
        SET
          nome = ${input.nome ?? existing.nome},
          timezone = ${input.timezone ?? existing.timezone},
          locale = ${input.locale ?? existing.locale ?? 'en'},
          hora_virada_expediente = ${
            input.hora_virada_expediente ?? existing.hora_virada_expediente
          },
          horario_funcionamento = ${nextHorarioResumo},
          horarios_funcionamento = ${
            nextHorarios ? JSON.stringify(nextHorarios) : null
          }::jsonb,
          modo_multi_etapa = ${
            input.modo_multi_etapa ?? existing.modo_multi_etapa
          },
          dicionario_rotulos = ${JSON.stringify(
            input.dicionario_rotulos ?? existingRotulos,
          )}::jsonb,
          voz_sintetizada = ${input.voz_sintetizada ?? existing.voz_sintetizada},
          fonte_extra_grande_padrao = ${
            input.fonte_extra_grande_padrao ?? existing.fonte_extra_grande_padrao
          },
          impressao_termica = ${
            input.impressao_termica ?? existing.impressao_termica
          },
          midia_tv = ${input.midia_tv ?? existing.midia_tv},
          video_propaganda_url = ${
            input.video_propaganda_url !== undefined
              ? input.video_propaganda_url
              : existing.video_propaganda_url
          },
          modo_privacidade_lgpd = ${
            input.modo_privacidade_lgpd ?? existing.modo_privacidade_lgpd
          },
          atualizado_em = NOW()
        WHERE id = ${unidadeId}
        RETURNING *
      `;
      const serverNow = await fetchServerNow(tx);

      await emitQflowNotify(tx, {
        organizacao_id: organizacaoId,
        unidade_id: unidadeId,
        tipo: 'unit_config_updated',
        criado_em: serverNow,
      });

      return { unidade: mapUnidadeRow(updatedRows[0]!), serverNow };
    });

    return reply
      .code(200)
      .send(createSuccessEnvelope({ unidade: result.unidade }, result.serverNow));
  });

  app.post(
    '/api/v1/unidades/:unidade_id/template-nicho/reaplicar',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId } = request.params as { unidade_id: string };
      uuidSchema.parse(unidadeId);
      const input = reaplicarTemplateInputSchema.parse(request.body);
      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        await tx`SELECT id FROM unidades WHERE id = ${unidadeId} FOR UPDATE`;
        const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
        const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);

        // Enforces TEMPLATE_REAPPLY_BLOCKED when reception is open or active passagens exist
        validarReaplicacaoTemplateNicho(ctx.domainState);

        const existingUnit = await loadUnidadeRow(tx, unidadeId);
        const unitLocale = existingUnit.locale ?? 'en';
        const template = getNicheTemplate(input.template_nicho, unitLocale);

        // Soft-deactivate prior etapas/destinos/mesas so historical FKs stay intact
        await tx`
          UPDATE mesas
          SET ativo = false, status = 'fechada', atendente_atual_id = NULL, atualizado_em = NOW()
          WHERE unidade_id = ${unidadeId}
        `;
        await tx`
          UPDATE destinos SET ativo = false WHERE unidade_id = ${unidadeId}
        `;
        await tx`
          UPDATE etapas SET ativo = false WHERE unidade_id = ${unidadeId}
        `;
        await tx`
          UPDATE filas SET ativo = false WHERE unidade_id = ${unidadeId} AND obrigatoria = false
        `;

        const filasOut = [];
        for (const filaTpl of template.filas_iniciais) {
          const rows = await tx<FilaDbRow[]>`
            INSERT INTO filas (
              id, organizacao_id, unidade_id, nome, prefixo, obrigatoria, peso,
              sla_minutos, encaminha_por_padrao, descricao_curta, icone, cor_swatch, ativo
            )
            VALUES (
              ${generateUuidV7()}, ${organizacaoId}, ${unidadeId},
              ${filaTpl.nome}, ${filaTpl.prefixo}, ${filaTpl.obrigatoria}, ${filaTpl.peso},
              ${filaTpl.sla_minutos}, ${filaTpl.encaminha_por_padrao},
              ${filaTpl.descricao_curta}, ${filaTpl.icone}, ${filaTpl.cor_swatch}, true
            )
            ON CONFLICT (unidade_id, prefixo)
            DO UPDATE SET
              nome = EXCLUDED.nome,
              obrigatoria = EXCLUDED.obrigatoria,
              peso = EXCLUDED.peso,
              sla_minutos = EXCLUDED.sla_minutos,
              encaminha_por_padrao = EXCLUDED.encaminha_por_padrao,
              descricao_curta = EXCLUDED.descricao_curta,
              icone = EXCLUDED.icone,
              cor_swatch = EXCLUDED.cor_swatch,
              ativo = true
            RETURNING *
          `;
          filasOut.push(mapFilaRow(rows[0]!));
        }

        const etapasOut = [];
        const destinosOut = [];
        const mesasOut = [];
        const allActiveFilaIds = filasOut.map((f) => f.id);

        for (const etapaTpl of template.etapas) {
          const etapaId = generateUuidV7();
          const etapaRows = await tx<EtapaDbRow[]>`
            INSERT INTO etapas (
              id, organizacao_id, unidade_id, nome, ordem, rotulo_mesa, meta_tma_minutos, ativo
            )
            VALUES (
              ${etapaId}, ${organizacaoId}, ${unidadeId},
              ${etapaTpl.nome}, ${etapaTpl.ordem}, ${etapaTpl.rotulo_mesa},
              ${etapaTpl.meta_tma_minutos}, true
            )
            RETURNING *
          `;
          etapasOut.push(mapEtapaRow(etapaRows[0]!));

          for (const destinoTpl of etapaTpl.destinos) {
            const destinoId = generateUuidV7();
            const destinoRows = await tx<DestinoDbRow[]>`
              INSERT INTO destinos (
                id, organizacao_id, unidade_id, etapa_id, nome, sla_minutos, ativo
              )
              VALUES (
                ${destinoId}, ${organizacaoId}, ${unidadeId}, ${etapaId},
                ${destinoTpl.nome}, ${destinoTpl.sla_minutos}, true
              )
              RETURNING *
            `;
            destinosOut.push(mapDestinoRow(destinoRows[0]!));

            const mesaId = generateUuidV7();
            const mesaNome =
              etapaTpl.destinos.length === 1
                ? `${etapaTpl.rotulo_mesa} 01`
                : `${destinoTpl.nome} 01`;

            await tx`
              INSERT INTO mesas (
                id, organizacao_id, unidade_id, etapa_id, destino_id, nome, status, ativo
              )
              VALUES (
                ${mesaId}, ${organizacaoId}, ${unidadeId},
                ${etapaId}, ${destinoId}, ${mesaNome}, 'fechada', true
              )
            `;
            if (etapaTpl.ordem === 1) {
              for (const filaId of allActiveFilaIds) {
                await tx`
                  INSERT INTO mesa_filas (mesa_id, fila_id, organizacao_id)
                  VALUES (${mesaId}, ${filaId}, ${organizacaoId})
                `;
              }
            }
            mesasOut.push(await loadMesaWithFilas(tx, unidadeId, mesaId));
          }
        }

        const updatedUnitRows = await tx<UnidadeDbRow[]>`
          UPDATE unidades
          SET
            template_nicho = ${input.template_nicho},
            modo_multi_etapa = ${template.modo_multi_etapa},
            dicionario_rotulos = ${JSON.stringify(template.dicionario_rotulos)}::jsonb,
            modo_privacidade_lgpd = ${template.modo_privacidade_lgpd},
            atualizado_em = NOW()
          WHERE id = ${unidadeId}
          RETURNING *
        `;
        const serverNow = await fetchServerNow(tx);

        await emitQflowNotify(tx, {
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'unit_config_updated',
          criado_em: serverNow,
        });
        await emitQflowNotify(tx, {
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'etapa_destino_updated',
          criado_em: serverNow,
        });

        return {
          unidade: mapUnidadeRow(updatedUnitRows[0]!),
          etapas: etapasOut,
          destinos: destinosOut,
          filas: filasOut,
          mesas: mesasOut,
          serverNow,
        };
      });

      return reply.code(200).send(
        createSuccessEnvelope(
          {
            unidade: result.unidade,
            etapas: result.etapas,
            destinos: result.destinos,
            filas: result.filas,
            mesas: result.mesas,
          },
          result.serverNow,
        ),
      );
    },
  );

  // --- CRUD Atendentes & PIN ---

  app.get('/api/v1/unidades/:unidade_id/atendentes', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const result = await dbRuntime.withTenantTransaction(
      human.organizacaoId!,
      async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const rows = await tx<AtendenteDbRow[]>`
          SELECT id, organizacao_id, unidade_id, usuario_id, nome, modo_autenticacao, ativo, criado_em, atualizado_em
          FROM atendentes
          WHERE unidade_id = ${unidadeId}
          ORDER BY criado_em ASC
        `;
        const serverNow = await fetchServerNow(tx);
        return { atendentes: rows.map(mapAtendenteRow), serverNow };
      },
    );

    return reply
      .code(200)
      .send(
        createSuccessEnvelope({ atendentes: result.atendentes }, result.serverNow),
      );
  });

  app.post('/api/v1/unidades/:unidade_id/atendentes', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    // Check trivial PIN before Zod schema so `PIN_TRIVIAL` code surfaces explicitly.
    const rawBody = request.body as Record<string, unknown> | undefined;
    if (
      rawBody &&
      rawBody.modo_autenticacao === 'pin' &&
      typeof rawBody.pin === 'string' &&
      /^\d{4}$/.test(rawBody.pin)
    ) {
      validarPinAtendente(rawBody.pin);
    }

    const input = criarAtendenteInputSchema.parse(request.body);
    const organizacaoId = human.organizacaoId!;

    let pinLookupHmac: string | null = null;
    let pinPepperVersion = pinPepperConfig.current.version;
    let pinHash: string | null = null;

    if (input.modo_autenticacao === 'pin') {
      const pin = input.pin!;
      validarPinAtendente(pin);
      const current = computeCurrentPinLookup(pinPepperConfig, unidadeId, pin);
      pinLookupHmac = current.hmac;
      pinPepperVersion = current.pepperVersion;
      pinHash = await hashPassword(pin);
    }

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await assertUnitAccess(human, unidadeId, tx);

      if (input.modo_autenticacao === 'pin') {
        const duplicate = await isPinInUseInUnit(
          tx,
          pinPepperConfig,
          unidadeId,
          input.pin!,
        );
        if (duplicate) {
          throw new ApiHttpError(
            409,
            'PIN_DUPLICATE',
            'Este PIN já está em uso por outro Atendente ativo nesta Unidade',
          );
        }
      } else if (input.usuario_id) {
        const userRows = await tx<{ id: string }[]>`
          SELECT id FROM usuarios WHERE id = ${input.usuario_id} AND ativo = true LIMIT 1
        `;
        if (!userRows[0]) {
          throw new ApiHttpError(
            404,
            'NOT_FOUND',
            'Usuário vinculado não encontrado ou inativo',
          );
        }
      }

      const id = generateUuidV7();
      let inserted: AtendenteDbRow[];
      try {
        inserted = await tx<AtendenteDbRow[]>`
          INSERT INTO atendentes (
            id, organizacao_id, unidade_id, usuario_id, nome,
            modo_autenticacao, pin_lookup_hmac, pin_pepper_version, pin_hash, ativo
          )
          VALUES (
            ${id}, ${organizacaoId}, ${unidadeId}, ${input.usuario_id ?? null},
            ${input.nome}, ${input.modo_autenticacao},
            ${pinLookupHmac}, ${pinPepperVersion}, ${pinHash}, true
          )
          RETURNING id, organizacao_id, unidade_id, usuario_id, nome, modo_autenticacao, ativo, criado_em, atualizado_em
        `;
      } catch (error) {
        if (extractPgCode(error) === '23505') {
          throw new ApiHttpError(
            409,
            'PIN_DUPLICATE',
            'Este PIN já está em uso por outro Atendente ativo nesta Unidade',
          );
        }
        throw error;
      }

      const serverNow = await fetchServerNow(tx);
      return { atendente: mapAtendenteRow(inserted[0]!), serverNow };
    });

    return reply
      .code(201)
      .send(createSuccessEnvelope({ atendente: result.atendente }, result.serverNow));
  });

  app.patch(
    '/api/v1/unidades/:unidade_id/atendentes/:atendente_id',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, atendente_id: atendenteId } = request.params as {
        unidade_id: string;
        atendente_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(atendenteId);
      const input = atualizarAtendenteInputSchema.parse(request.body);
      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const existingRows = await tx<AtendenteDbRow[]>`
          SELECT id, organizacao_id, unidade_id, usuario_id, nome, modo_autenticacao, ativo, criado_em, atualizado_em
          FROM atendentes
          WHERE id = ${atendenteId} AND unidade_id = ${unidadeId}
          FOR UPDATE
        `;
        const existing = existingRows[0];
        if (!existing) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Atendente não encontrado');
        }

        const nextAtivo = input.ativo ?? existing.ativo;
        const nextNome = input.nome ?? existing.nome;

        const updatedRows =
          input.ativo === false
            ? await tx<AtendenteDbRow[]>`
                UPDATE atendentes
                SET
                  nome = ${nextNome},
                  ativo = false,
                  pin_lookup_hmac = NULL,
                  pin_hash = NULL,
                  atualizado_em = NOW()
                WHERE id = ${atendenteId}
                RETURNING id, organizacao_id, unidade_id, usuario_id, nome, modo_autenticacao, ativo, criado_em, atualizado_em
              `
            : await tx<AtendenteDbRow[]>`
                UPDATE atendentes
                SET
                  nome = ${nextNome},
                  ativo = ${nextAtivo},
                  atualizado_em = NOW()
                WHERE id = ${atendenteId}
                RETURNING id, organizacao_id, unidade_id, usuario_id, nome, modo_autenticacao, ativo, criado_em, atualizado_em
              `;

        if (input.ativo === false) {
          await tx`
            UPDATE mesas
            SET
              atendente_atual_id = NULL,
              status = CASE WHEN status = 'aberta' THEN 'fechada' ELSE status END,
              atualizado_em = NOW()
            WHERE atendente_atual_id = ${atendenteId}
          `;
        }

        const serverNow = await fetchServerNow(tx);
        return { atendente: mapAtendenteRow(updatedRows[0]!), serverNow };
      });

      return reply
        .code(200)
        .send(createSuccessEnvelope({ atendente: result.atendente }, result.serverNow));
    },
  );

  app.post(
    '/api/v1/unidades/:unidade_id/atendentes/:atendente_id/redefinir-pin',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, atendente_id: atendenteId } = request.params as {
        unidade_id: string;
        atendente_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(atendenteId);

      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);
        const existingRows = await tx<AtendenteDbRow[]>`
          SELECT id, organizacao_id, unidade_id, usuario_id, nome, modo_autenticacao, ativo, criado_em, atualizado_em
          FROM atendentes
          WHERE id = ${atendenteId} AND unidade_id = ${unidadeId}
          FOR UPDATE
        `;
        const existing = existingRows[0];
        if (!existing || !existing.ativo) {
          throw new ApiHttpError(
            404,
            'NOT_FOUND',
            'Atendente não encontrado ou inativo',
          );
        }
        if (existing.modo_autenticacao !== 'pin') {
          throw new ApiHttpError(
            400,
            'VALIDATION_ERROR',
            'Redefinição de PIN aplica-se apenas a Atendentes com modo pin',
          );
        }

        const newPin = await generateUniqueNonTrivialPin(
          tx,
          pinPepperConfig,
          unidadeId,
          atendenteId,
        );

        const current = computeCurrentPinLookup(pinPepperConfig, unidadeId, newPin);
        const pinHash = await hashPassword(newPin);

        const updatedRows = await tx<AtendenteDbRow[]>`
          UPDATE atendentes
          SET
            pin_lookup_hmac = ${current.hmac},
            pin_pepper_version = ${current.pepperVersion},
            pin_hash = ${pinHash},
            atualizado_em = NOW()
          WHERE id = ${atendenteId}
          RETURNING id, organizacao_id, unidade_id, usuario_id, nome, modo_autenticacao, ativo, criado_em, atualizado_em
        `;

        const serverNow = await fetchServerNow(tx);
        return {
          atendente: mapAtendenteRow(updatedRows[0]!),
          pin_gerado: newPin,
          serverNow,
        };
      });

      return reply.code(200).send(
        createSuccessEnvelope(
          { atendente: result.atendente, pin_gerado: result.pin_gerado },
          result.serverNow,
        ),
      );
    },
  );
}

async function validateMesaRelations(
  tx: postgres.Sql,
  unidadeId: string,
  params: {
    readonly etapaId: string;
    readonly destinoId: string;
    readonly filaIds: readonly string[];
  },
): Promise<void> {
  const etapaRows = await tx<{ id: string }[]>`
    SELECT id FROM etapas WHERE id = ${params.etapaId} AND unidade_id = ${unidadeId} LIMIT 1
  `;
  if (!etapaRows[0]) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Etapa informada não pertence a esta Unidade',
    );
  }

  const destinoRows = await tx<{ id: string; etapa_id: string }[]>`
    SELECT id, etapa_id FROM destinos
    WHERE id = ${params.destinoId} AND unidade_id = ${unidadeId}
    LIMIT 1
  `;
  if (!destinoRows[0] || destinoRows[0].etapa_id !== params.etapaId) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Destino informado não pertence à Etapa/Unidade selecionada',
    );
  }

  const uniqueFilas = Array.from(new Set(params.filaIds));
  if (uniqueFilas.length > 0) {
    const filaRows = await tx<{ id: string }[]>`
      SELECT id FROM filas
      WHERE unidade_id = ${unidadeId} AND id = ANY(${uniqueFilas}::uuid[])
    `;
    if (filaRows.length !== uniqueFilas.length) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Uma ou mais Filas informadas não pertencem a esta Unidade',
      );
    }
  }
}
