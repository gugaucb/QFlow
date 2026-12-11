import type { FastifyInstance } from 'fastify';
import type postgres from 'postgres';
import {
  chamarEspecificaInputSchema,
  encaminharInputSchema,
  entrarPinInputSchema,
  pularInputSchema,
  reencaminharInputSchema,
  uuidSchema,
  type PreviewSenhaResponse,
} from '@qflow/contracts';
import {
  DomainError,
  PIN_MAX_TENTATIVAS,
  chamarNovamente,
  chamarProximo,
  chamarSenhaEspecifica,
  concluirPassagem,
  encaminharPassagem,
  obterEscopoSwrr,
  pularPassagem,
  reencaminharPassagem,
  type Passagem,
  type UnidadeOperacionalState,
} from '@qflow/domain';
import {
  mapAtendenteRow,
  mapPassagemRow,
  type AtendenteDbRow,
  type DestinoDbRow,
  type EtapaDbRow,
  type MesaDbRow,
  type PassagemDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  fetchServerNow,
  toIsoString,
} from '../http/error-envelope.js';
import { ENTRAR_PIN_RATE_LIMIT } from '../plugins/rate-limit.js';
import {
  assertUnitActorAccess,
  authenticateUnitActor,
} from '../security/auth-guard.js';
import { verifyPassword } from '../security/password.js';
import {
  computeCandidatePinLookups,
  computeCurrentPinLookup,
} from '../security/pin-pepper.js';
import type { AppSecurityContext } from '../server.js';
import { getCurrentExpedienteReadOnly } from '../services/expediente-rollover.js';
import {
  executeWithIdempotency,
  extractIdempotencyKey,
} from '../services/idempotency.js';
import {
  emitQflowNotify,
  insertEventosSenha,
  loadMesaWithFilas,
  loadPassagemDtoById,
  loadUnitOperationalContext,
} from '../services/unidade-state.js';

interface AtendentePinRow extends AtendenteDbRow {
  pin_lookup_hmac: string | null;
  pin_pepper_version: number;
  pin_hash: string | null;
}

async function lockMesaForUnit(
  tx: postgres.Sql,
  unidadeId: string,
  mesaId: string,
): Promise<MesaDbRow> {
  const rows = await tx<MesaDbRow[]>`
    SELECT * FROM mesas
    WHERE id = ${mesaId} AND unidade_id = ${unidadeId}
    FOR UPDATE
  `;
  const row = rows[0];
  if (!row) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Mesa não encontrada nesta Unidade');
  }
  return row;
}

async function lockPassagemForUnit(
  tx: postgres.Sql,
  unidadeId: string,
  passagemId: string,
): Promise<PassagemDbRow> {
  const rows = await tx<PassagemDbRow[]>`
    SELECT p.*, s.codigo, s.peso_herdado
    FROM passagens p
    INNER JOIN senhas s ON s.id = p.senha_id
    WHERE p.id = ${passagemId} AND p.unidade_id = ${unidadeId}
    FOR UPDATE OF p
  `;
  const row = rows[0];
  if (!row) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Passagem não encontrada nesta Unidade');
  }
  return row;
}

/**
 * Registers Mesa operational routes under /api/v1/unidades/:unidade_id/*.
 */
export async function registerUnidadeMesaRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime, pinPepperConfig, metrics } = context;

  // 1. POST /mesas/:mesa_id/entrar-pin
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/entrar-pin',
    { config: { rateLimit: ENTRAR_PIN_RATE_LIMIT } },
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });
      const input = entrarPinInputSchema.parse(request.body);
      const candidates = computeCandidatePinLookups(
        pinPepperConfig,
        unidadeId,
        input.pin,
      );

      // Search candidate attendant outside/before lock? Do everything cleanly inside tenant TX,
      // returning typed outcomes so failed PIN increments ALWAYS commit before returning HTTP errors.
      const outcome = await dbRuntime.withTenantTransaction(
        actor.organizacaoId,
        async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          const mesaRow = await lockMesaForUnit(tx, unidadeId, mesaId);
          if (!mesaRow.ativo) {
            throw new ApiHttpError(
              400,
              'VALIDATION_ERROR',
              `Mesa ${mesaRow.nome} está inativa`,
            );
          }

          const serverNow = await fetchServerNow(tx);
          const nowMs = Date.parse(serverNow);
          if (
            mesaRow.pin_bloqueada_ate &&
            new Date(mesaRow.pin_bloqueada_ate).getTime() > nowMs
          ) {
            return {
              kind: 'locked' as const,
              pinBloqueadaAte: toIsoString(mesaRow.pin_bloqueada_ate),
              serverNow,
            };
          }

          let matchedRow: AtendentePinRow | null = null;
          let matchedPepperVersion: number | null = null;

          for (const candidate of candidates) {
            const rows = await tx<AtendentePinRow[]>`
              SELECT *
              FROM atendentes
              WHERE unidade_id = ${unidadeId}
                AND ativo = true
                AND modo_autenticacao = 'pin'
                AND pin_lookup_hmac = ${candidate.hmac}
              LIMIT 1
            `;
            const candidateRow = rows[0];
            if (candidateRow && candidateRow.pin_hash) {
              const valid = await verifyPassword(input.pin, candidateRow.pin_hash);
              if (valid) {
                matchedRow = candidateRow;
                matchedPepperVersion = candidate.pepperVersion;
                break;
              }
            }
          }

          if (!matchedRow) {
            const nextFailures = mesaRow.pin_tentativas_falhas + 1;
            if (nextFailures >= PIN_MAX_TENTATIVAS) {
              const lockedRows = await tx<{ pin_bloqueada_ate: Date | string }[]>`
                UPDATE mesas
                SET
                  pin_tentativas_falhas = ${nextFailures},
                  pin_bloqueada_ate = ${serverNow}::timestamptz + interval '5 minutes',
                  atualizado_em = ${serverNow}::timestamptz
                WHERE id = ${mesaId}
                RETURNING pin_bloqueada_ate
              `;
              await emitQflowNotify(tx, {
                organizacao_id: actor.organizacaoId,
                unidade_id: unidadeId,
                tipo: 'pin_lockout_changed',
                mesa_id: mesaId,
                criado_em: serverNow,
              });
              return {
                kind: 'locked' as const,
                pinBloqueadaAte: toIsoString(lockedRows[0]!.pin_bloqueada_ate),
                serverNow,
              };
            }

            await tx`
              UPDATE mesas
              SET
                pin_tentativas_falhas = ${nextFailures},
                atualizado_em = ${serverNow}::timestamptz
              WHERE id = ${mesaId}
            `;
            return {
              kind: 'invalid' as const,
              remainingAttempts: PIN_MAX_TENTATIVAS - nextFailures,
              serverNow,
            };
          }

          // Zero-downtime pepper migration upon successful Argon2id verification
          const currentLookup = computeCurrentPinLookup(
            pinPepperConfig,
            unidadeId,
            input.pin,
          );
          if (
            matchedPepperVersion !== currentLookup.pepperVersion ||
            matchedRow.pin_pepper_version !== currentLookup.pepperVersion ||
            matchedRow.pin_lookup_hmac !== currentLookup.hmac
          ) {
            await tx`
              UPDATE atendentes
              SET
                pin_lookup_hmac = ${currentLookup.hmac},
                pin_pepper_version = ${currentLookup.pepperVersion},
                atualizado_em = ${serverNow}::timestamptz
              WHERE id = ${matchedRow.id}
            `;
          }

          if (
            mesaRow.status !== 'fechada' &&
            mesaRow.atendente_atual_id !== null &&
            mesaRow.atendente_atual_id !== matchedRow.id &&
            !input.confirmar_assumir
          ) {
            await tx`
              UPDATE mesas
              SET pin_tentativas_falhas = 0, pin_bloqueada_ate = NULL
              WHERE id = ${mesaId}
            `;
            return {
              kind: 'occupied' as const,
              atendenteAtualId: mesaRow.atendente_atual_id,
              serverNow,
            };
          }

          const activePassagemRows = await tx<{
            id: string;
            senha_id: string;
            expediente_id: string;
            atendente_id: string | null;
          }[]>`
            SELECT id, senha_id, expediente_id, atendente_id
            FROM passagens
            WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
            FOR UPDATE
          `;
          const activePassagem = activePassagemRows[0];
          if (activePassagem && activePassagem.atendente_id !== matchedRow.id) {
            await tx`
              UPDATE passagens
              SET atendente_id = ${matchedRow.id}
              WHERE id = ${activePassagem.id}
            `;
            await insertEventosSenha(tx, {
              organizacaoId: actor.organizacaoId,
              unidadeId,
              expedienteId: activePassagem.expediente_id,
              atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
              eventos: [
                {
                  tipo: 'troca_atendente',
                  senha_id: activePassagem.senha_id,
                  passagem_id: activePassagem.id,
                  mesa_id: mesaId,
                  atendente_id: matchedRow.id,
                  criado_em: serverNow,
                  payload: {
                    atendente_anterior_id: mesaRow.atendente_atual_id,
                    novo_atendente_id: matchedRow.id,
                  },
                },
              ],
            });
          }

          await tx`
            UPDATE mesas
            SET
              status = 'aberta',
              atendente_atual_id = ${matchedRow.id},
              pin_tentativas_falhas = 0,
              pin_bloqueada_ate = NULL,
              atualizado_em = ${serverNow}::timestamptz
            WHERE id = ${mesaId}
          `;

          await emitQflowNotify(tx, {
            organizacao_id: actor.organizacaoId,
            unidade_id: unidadeId,
            tipo: 'mesa_updated',
            mesa_id: mesaId,
            criado_em: serverNow,
          });

          const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
          return {
            kind: 'ok' as const,
            mesa: mesaDto,
            atendente: mapAtendenteRow(matchedRow),
            serverNow,
          };
        },
      );

      if (outcome.kind === 'locked') {
        throw new ApiHttpError(
          423,
          'DESK_PIN_LOCKED',
          'Mesa temporariamente bloqueada após 5 tentativas inválidas de PIN',
          { pin_bloqueada_ate: outcome.pinBloqueadaAte },
        );
      }
      if (outcome.kind === 'invalid') {
        throw new ApiHttpError(401, 'PIN_INVALID', 'PIN incorreto', {
          tentativas_restantes: outcome.remainingAttempts,
        });
      }
      if (outcome.kind === 'occupied') {
        throw new ApiHttpError(
          409,
          'MESA_OCCUPIED_CONFIRM_REQUIRED',
          'Mesa ocupada por outro Atendente. Confirme para assumir o posto.',
          { atendente_atual_id: outcome.atendenteAtualId },
        );
      }

      return reply.code(200).send(
        createSuccessEnvelope(
          { mesa: outcome.mesa, atendente: outcome.atendente },
          outcome.serverNow,
        ),
      );
    },
  );

  // 2. POST /mesas/:mesa_id/sair
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/sair',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });

      const result = await dbRuntime.withTenantTransaction(
        actor.organizacaoId,
        async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          await lockMesaForUnit(tx, unidadeId, mesaId);
          const serverNow = await fetchServerNow(tx);

          const activeRows = await tx<{ id: string }[]>`
            SELECT id FROM passagens
            WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
            LIMIT 1
          `;
          if (activeRows[0]) {
            throw new DomainError(
              'PASSAGEM_INVALID_STATE',
              'Conclua, pule ou encaminhe a Passagem ativa antes de sair da Mesa.',
            );
          }

          await tx`
            UPDATE mesas
            SET
              status = 'fechada',
              atendente_atual_id = NULL,
              atualizado_em = ${serverNow}::timestamptz
            WHERE id = ${mesaId}
          `;

          await emitQflowNotify(tx, {
            organizacao_id: actor.organizacaoId,
            unidade_id: unidadeId,
            tipo: 'mesa_updated',
            mesa_id: mesaId,
            criado_em: serverNow,
          });

          const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
          return { mesa: mesaDto, serverNow };
        },
      );

      return reply
        .code(200)
        .send(createSuccessEnvelope({ mesa: result.mesa }, result.serverNow));
    },
  );

  // 3. POST /mesas/:mesa_id/chamar-proximo
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/chamar-proximo',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });
      const idempotencyKey = extractIdempotencyKey(request);

      const startNs = process.hrtime.bigint();
      try {
        const outcome = await executeWithIdempotency({
          dbRuntime,
          organizacaoId: actor.organizacaoId,
          atorChave: actor.atorChave,
          metodo: 'POST',
          rota: `/api/v1/unidades/${unidadeId}/mesas/${mesaId}/chamar-proximo`,
          chave: idempotencyKey,
          payload: request.body ?? {},
          execute: async (tx) => {
            await assertUnitActorAccess(actor, unidadeId, tx);
            const mesaRow = await lockMesaForUnit(tx, unidadeId, mesaId);
            const serverNow = await fetchServerNow(tx);

            const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
            if (!expediente || expediente.status === 'encerrado') {
              throw new DomainError(
                'QUEUE_EMPTY',
                'Nao ha Passagens aguardando no escopo desta Mesa.',
              );
            }

            const etapaRows = await tx<EtapaDbRow[]>`
              SELECT * FROM etapas WHERE id = ${mesaRow.etapa_id} LIMIT 1
            `;
            const etapa = etapaRows[0];
            const destinoRows = await tx<DestinoDbRow[]>`
              SELECT * FROM destinos WHERE id = ${mesaRow.destino_id} LIMIT 1
            `;
            const destino = destinoRows[0];
            if (!etapa || !destino) {
              throw new DomainError('NOT_FOUND', 'Etapa ou Destino nao encontrado na Unidade.');
            }

            const escopo = obterEscopoSwrr({ unidade_id: unidadeId }, mesaRow, etapa);

            // Lock SWRR scope row for atomic balance update
            await tx`
              INSERT INTO swrr_scopes (
                id, organizacao_id, unidade_id, expediente_id, escopo_tipo, escopo_id, saldos_json
              )
              VALUES (
                ${generateUuidV7()},
                ${actor.organizacaoId},
                ${unidadeId},
                ${expediente.id},
                ${escopo.escopo_tipo},
                ${escopo.escopo_id},
                '{}'::jsonb
              )
              ON CONFLICT (expediente_id, escopo_tipo, escopo_id) DO NOTHING
            `;
            await tx`
              SELECT id FROM swrr_scopes
              WHERE expediente_id = ${expediente.id}
                AND escopo_tipo = ${escopo.escopo_tipo}
                AND escopo_id = ${escopo.escopo_id}
              FOR UPDATE
            `;

            // Lock desk's current active passagem (if any) and candidate waiting passagens (SKIP LOCKED)
            const activeRows = await tx<{ id: string }[]>`
              SELECT id FROM passagens
              WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
              FOR UPDATE
            `;
            const candidateRows = await tx<{ id: string }[]>`
              SELECT id FROM passagens
              WHERE expediente_id = ${expediente.id}
                AND etapa_id = ${mesaRow.etapa_id}
                AND destino_id = ${mesaRow.destino_id}
                AND estado = 'esperando'
              ORDER BY entrada_em ASC
              FOR UPDATE SKIP LOCKED
            `;
            const allowedPassagemIds = new Set<string>([
              ...activeRows.map((r) => r.id),
              ...candidateRows.map((r) => r.id),
            ]);

            const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
            const scopedState: UnidadeOperacionalState = {
              ...ctx.domainState,
              passagens: ctx.domainState.passagens.filter((p) =>
                allowedPassagemIds.has(p.id),
              ),
            };

            const called = chamarProximo(scopedState, {
              mesa_id: mesaId,
              server_now: serverNow,
            });

            if (called.passagem_concluida_implicitamente) {
              const c = called.passagem_concluida_implicitamente;
              await tx`
                UPDATE passagens
                SET
                  estado = 'concluida',
                  finalizada_em = ${serverNow}::timestamptz
                WHERE id = ${c.id}
              `;
              await tx`
                UPDATE senhas
                SET token_expira_em = ${serverNow}::timestamptz + interval '2 hours'
                WHERE id = ${c.senha_id}
              `;
            }

            const p = called.passagem;
            await tx`
              UPDATE passagens
              SET
                estado = 'em_atendimento',
                mesa_id = ${p.mesa_id},
                atendente_id = ${p.atendente_id},
                sla_minutos_aplicado = ${p.sla_minutos_aplicado},
                estourou_sla = ${p.estourou_sla},
                chamada_em = ${p.chamada_em}::timestamptz,
                ultima_chamada_em = ${p.ultima_chamada_em}::timestamptz,
                total_chamadas = ${p.total_chamadas}
              WHERE id = ${p.id}
            `;

            const updatedScope = called.state.swrr_scopes.find(
              (s) =>
                s.escopo_tipo === escopo.escopo_tipo &&
                s.escopo_id === escopo.escopo_id,
            );
            if (updatedScope) {
              await tx`
                UPDATE swrr_scopes
                SET
                  saldos_json = ${JSON.stringify(updatedScope.saldos)}::jsonb,
                  atualizado_em = ${serverNow}::timestamptz
                WHERE expediente_id = ${expediente.id}
                  AND escopo_tipo = ${escopo.escopo_tipo}
                  AND escopo_id = ${escopo.escopo_id}
              `;
            }

            const insertedEventos = await insertEventosSenha(tx, {
              organizacaoId: actor.organizacaoId,
              unidadeId,
              expedienteId: expediente.id,
              atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
              eventos: called.eventos,
            });

            for (const ev of insertedEventos) {
              await emitQflowNotify(tx, {
                seq: ev.seq,
                organizacao_id: actor.organizacaoId,
                unidade_id: unidadeId,
                tipo: ev.tipo,
                senha_id: ev.senha_id,
                passagem_id: ev.passagem_id,
                mesa_id: ev.mesa_id,
                criado_em: ev.criado_em,
              });
            }

            const passagemDto = (await loadPassagemDtoById(tx, p.id))!;
            const concluidaDto = called.passagem_concluida_implicitamente
              ? await loadPassagemDtoById(
                  tx,
                  called.passagem_concluida_implicitamente.id,
                )
              : null;

            return {
              statusCode: 200,
              body: createSuccessEnvelope(
                {
                  passagem: passagemDto,
                  passagem_concluida_implicitamente: concluidaDto,
                  motivo: called.motivo,
                },
                serverNow,
              ),
            };
          },
        });

        return reply.code(outcome.statusCode).send(outcome.body);
      } finally {
        const elapsedSec = Number(process.hrtime.bigint() - startNs) / 1e9;
        metrics.chamarProximoDurationSeconds.observe(elapsedSec);
      }
    },
  );

  // 4. GET /mesas/:mesa_id/senhas/:codigo/preview
  app.get(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/senhas/:codigo/preview',
    async (request, reply) => {
      const {
        unidade_id: unidadeId,
        mesa_id: mesaId,
        codigo: rawCodigo,
      } = request.params as {
        unidade_id: string;
        mesa_id: string;
        codigo: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);
      const codigo = rawCodigo.trim().toUpperCase();

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });

      const result = await dbRuntime.withTenantTransaction(
        actor.organizacaoId,
        async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
          const { expediente, serverNow } = await getCurrentExpedienteReadOnly(
            tx,
            unidadeId,
          );
          if (!expediente) {
            throw new ApiHttpError(404, 'NOT_FOUND', 'Senha não encontrada no Expediente atual');
          }

          const passagemRows = await tx<PassagemDbRow[]>`
            SELECT p.*, s.codigo, s.peso_herdado
            FROM passagens p
            INNER JOIN senhas s ON s.id = p.senha_id
            WHERE p.expediente_id = ${expediente.id}
              AND upper(s.codigo) = ${codigo}
            ORDER BY p.ordem DESC
            LIMIT 1
          `;
          const passagemRow = passagemRows[0];
          if (!passagemRow) {
            throw new ApiHttpError(404, 'NOT_FOUND', 'Senha não encontrada no Expediente atual');
          }

          const etapaRows = await tx<EtapaDbRow[]>`
            SELECT * FROM etapas WHERE id = ${mesaDto.etapa_id} LIMIT 1
          `;
          const etapaMesa = etapaRows[0];
          const passagem = mapPassagemRow(passagemRow);

          let chamavel = false;
          let motivoBloqueio: string | null = null;

          if (expediente.status === 'encerrado') {
            motivoBloqueio = 'Expediente encerrado.';
          } else if (passagem.estado === 'em_atendimento') {
            motivoBloqueio = 'Senha já está em atendimento em uma Mesa.';
          } else if (
            passagem.estado === 'concluida' ||
            passagem.estado === 'expirada'
          ) {
            motivoBloqueio = `Passagem já finalizada (${passagem.estado}).`;
          } else if (
            passagem.etapa_id !== mesaDto.etapa_id ||
            passagem.destino_id !== mesaDto.destino_id
          ) {
            motivoBloqueio = 'Passagem pertence a outro Destino ou Etapa.';
          } else {
            chamavel = true;
          }

          const foraDoFiltroMesa =
            etapaMesa?.ordem === 1
              ? !mesaDto.fila_ids.includes(passagem.fila_id)
              : false;

          const preview: PreviewSenhaResponse = {
            passagem,
            chamavel,
            fora_do_filtro_mesa: foraDoFiltroMesa,
            motivo_bloqueio: motivoBloqueio,
          };

          return { preview, serverNow };
        },
      );

      return reply
        .code(200)
        .send(createSuccessEnvelope(result.preview, result.serverNow));
    },
  );

  // 5. POST /mesas/:mesa_id/chamar-especifica
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/chamar-especifica',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });
      const idempotencyKey = extractIdempotencyKey(request);
      const input = chamarEspecificaInputSchema.parse(request.body);

      const outcome = await executeWithIdempotency({
        dbRuntime,
        organizacaoId: actor.organizacaoId,
        atorChave: actor.atorChave,
        metodo: 'POST',
        rota: `/api/v1/unidades/${unidadeId}/mesas/${mesaId}/chamar-especifica`,
        chave: idempotencyKey,
        payload: input,
        execute: async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          await lockMesaForUnit(tx, unidadeId, mesaId);
          await lockPassagemForUnit(tx, unidadeId, input.passagem_id);
          await tx`
            SELECT id FROM passagens
            WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
            FOR UPDATE
          `;

          const serverNow = await fetchServerNow(tx);
          const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
          if (!expediente) {
            throw new ApiHttpError(
              404,
              'NOT_FOUND',
              'Nenhum Expediente ativo encontrado',
            );
          }

          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
          const called = chamarSenhaEspecifica(ctx.domainState, {
            mesa_id: mesaId,
            passagem_id: input.passagem_id,
            server_now: serverNow,
          });

          if (called.passagem_concluida_implicitamente) {
            const c = called.passagem_concluida_implicitamente;
            await tx`
              UPDATE passagens
              SET estado = 'concluida', finalizada_em = ${serverNow}::timestamptz
              WHERE id = ${c.id}
            `;
            await tx`
              UPDATE senhas
              SET token_expira_em = ${serverNow}::timestamptz + interval '2 hours'
              WHERE id = ${c.senha_id}
            `;
          }

          const p = called.passagem;
          await tx`
            UPDATE passagens
            SET
              estado = 'em_atendimento',
              mesa_id = ${p.mesa_id},
              atendente_id = ${p.atendente_id},
              sla_minutos_aplicado = ${p.sla_minutos_aplicado},
              estourou_sla = ${p.estourou_sla},
              chamada_em = ${p.chamada_em}::timestamptz,
              finalizada_em = NULL,
              ultima_chamada_em = ${p.ultima_chamada_em}::timestamptz,
              total_chamadas = ${p.total_chamadas}
            WHERE id = ${p.id}
          `;

          const insertedEventos = await insertEventosSenha(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
            eventos: called.eventos,
          });

          for (const ev of insertedEventos) {
            await emitQflowNotify(tx, {
              seq: ev.seq,
              organizacao_id: actor.organizacaoId,
              unidade_id: unidadeId,
              tipo: ev.tipo,
              senha_id: ev.senha_id,
              passagem_id: ev.passagem_id,
              mesa_id: ev.mesa_id,
              criado_em: ev.criado_em,
            });
          }

          const passagemDto = (await loadPassagemDtoById(tx, p.id))!;
          const concluidaDto = called.passagem_concluida_implicitamente
            ? await loadPassagemDtoById(tx, called.passagem_concluida_implicitamente.id)
            : null;

          return {
            statusCode: 200,
            body: createSuccessEnvelope(
              {
                passagem: passagemDto,
                passagem_concluida_implicitamente: concluidaDto,
              },
              serverNow,
            ),
          };
        },
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  // 6. POST /mesas/:mesa_id/rechamada
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/rechamada',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });

      const result = await dbRuntime.withTenantTransaction(
        actor.organizacaoId,
        async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          await lockMesaForUnit(tx, unidadeId, mesaId);
          await tx`
            SELECT id FROM passagens
            WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
            FOR UPDATE
          `;

          const serverNow = await fetchServerNow(tx);
          const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
          if (!expediente) {
            throw new DomainError(
              'PASSAGEM_INVALID_STATE',
              `Nenhuma Passagem em atendimento na Mesa ${mesaId}.`,
            );
          }

          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
          const res = chamarNovamente(ctx.domainState, {
            mesa_id: mesaId,
            server_now: serverNow,
          });

          await tx`
            UPDATE passagens
            SET
              total_chamadas = ${res.passagem.total_chamadas},
              ultima_chamada_em = ${res.passagem.ultima_chamada_em}::timestamptz
            WHERE id = ${res.passagem.id}
          `;

          const insertedEventos = await insertEventosSenha(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
            eventos: res.eventos,
          });

          await emitQflowNotify(tx, {
            seq: insertedEventos[0]?.seq,
            organizacao_id: actor.organizacaoId,
            unidade_id: unidadeId,
            tipo: 'rechamada',
            senha_id: res.passagem.senha_id,
            passagem_id: res.passagem.id,
            mesa_id: mesaId,
            criado_em: serverNow,
          });

          const passagemDto = (await loadPassagemDtoById(tx, res.passagem.id))!;
          return {
            passagem: passagemDto,
            lembrar_pular: res.lembrar_pular,
            serverNow,
          };
        },
      );

      return reply.code(200).send(
        createSuccessEnvelope(
          { passagem: result.passagem, lembrar_pular: result.lembrar_pular },
          result.serverNow,
        ),
      );
    },
  );

  // 7. POST /mesas/:mesa_id/pular
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/pular',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });
      const idempotencyKey = extractIdempotencyKey(request);
      const input = pularInputSchema.parse(request.body ?? {});

      const outcome = await executeWithIdempotency({
        dbRuntime,
        organizacaoId: actor.organizacaoId,
        atorChave: actor.atorChave,
        metodo: 'POST',
        rota: `/api/v1/unidades/${unidadeId}/mesas/${mesaId}/pular`,
        chave: idempotencyKey,
        payload: input,
        execute: async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          await lockMesaForUnit(tx, unidadeId, mesaId);
          await tx`
            SELECT id FROM passagens
            WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
            FOR UPDATE
          `;

          const serverNow = await fetchServerNow(tx);
          const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
          if (!expediente) {
            throw new DomainError(
              'PASSAGEM_INVALID_STATE',
              `Nenhuma Passagem em atendimento na Mesa ${mesaId}.`,
            );
          }

          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
          const res = pularPassagem(ctx.domainState, {
            mesa_id: mesaId,
            server_now: serverNow,
            motivo: input.motivo,
          });

          await tx`
            UPDATE passagens
            SET estado = 'pulada', finalizada_em = ${serverNow}::timestamptz
            WHERE id = ${res.passagem.id}
          `;

          const insertedEventos = await insertEventosSenha(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
            eventos: res.eventos,
          });

          await emitQflowNotify(tx, {
            seq: insertedEventos[0]?.seq,
            organizacao_id: actor.organizacaoId,
            unidade_id: unidadeId,
            tipo: 'pulo',
            senha_id: res.passagem.senha_id,
            passagem_id: res.passagem.id,
            mesa_id: mesaId,
            criado_em: serverNow,
          });

          const passagemDto = (await loadPassagemDtoById(tx, res.passagem.id))!;
          return {
            statusCode: 200,
            body: createSuccessEnvelope({ passagem: passagemDto }, serverNow),
          };
        },
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  // 8. POST /mesas/:mesa_id/concluir
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/concluir',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });
      const idempotencyKey = extractIdempotencyKey(request);

      const outcome = await executeWithIdempotency({
        dbRuntime,
        organizacaoId: actor.organizacaoId,
        atorChave: actor.atorChave,
        metodo: 'POST',
        rota: `/api/v1/unidades/${unidadeId}/mesas/${mesaId}/concluir`,
        chave: idempotencyKey,
        payload: request.body ?? {},
        execute: async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          await lockMesaForUnit(tx, unidadeId, mesaId);
          await tx`
            SELECT id FROM passagens
            WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
            FOR UPDATE
          `;

          const serverNow = await fetchServerNow(tx);
          const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
          if (!expediente) {
            throw new DomainError(
              'PASSAGEM_INVALID_STATE',
              `Nenhuma Passagem em atendimento na Mesa ${mesaId}.`,
            );
          }

          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
          const res = concluirPassagem(ctx.domainState, {
            mesa_id: mesaId,
            server_now: serverNow,
          });

          await tx`
            UPDATE passagens
            SET estado = 'concluida', finalizada_em = ${serverNow}::timestamptz
            WHERE id = ${res.passagem.id}
          `;
          await tx`
            UPDATE senhas
            SET token_expira_em = ${serverNow}::timestamptz + interval '2 hours'
            WHERE id = ${res.passagem.senha_id}
          `;

          const insertedEventos = await insertEventosSenha(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
            eventos: res.eventos,
          });

          await emitQflowNotify(tx, {
            seq: insertedEventos[0]?.seq,
            organizacao_id: actor.organizacaoId,
            unidade_id: unidadeId,
            tipo: 'conclusao',
            senha_id: res.passagem.senha_id,
            passagem_id: res.passagem.id,
            mesa_id: mesaId,
            criado_em: serverNow,
          });

          const passagemDto = (await loadPassagemDtoById(tx, res.passagem.id))!;
          return {
            statusCode: 200,
            body: createSuccessEnvelope({ passagem: passagemDto }, serverNow),
          };
        },
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  // 9. POST /mesas/:mesa_id/encaminhar
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/encaminhar',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });
      const idempotencyKey = extractIdempotencyKey(request);
      const input = encaminharInputSchema.parse(request.body);

      const outcome = await executeWithIdempotency({
        dbRuntime,
        organizacaoId: actor.organizacaoId,
        atorChave: actor.atorChave,
        metodo: 'POST',
        rota: `/api/v1/unidades/${unidadeId}/mesas/${mesaId}/encaminhar`,
        chave: idempotencyKey,
        payload: input,
        execute: async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          await lockMesaForUnit(tx, unidadeId, mesaId);
          await tx`
            SELECT id FROM passagens
            WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
            FOR UPDATE
          `;

          const serverNow = await fetchServerNow(tx);
          const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
          if (!expediente) {
            throw new DomainError(
              'PASSAGEM_INVALID_STATE',
              `Nenhuma Passagem em atendimento na Mesa ${mesaId}.`,
            );
          }

          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
          const novaPassagemId = generateUuidV7();
          const res = encaminharPassagem(ctx.domainState, {
            mesa_id: mesaId,
            destino_id: input.destino_id,
            nova_passagem_id: novaPassagemId,
            server_now: serverNow,
          });

          await persistForwardedPassagem(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            concluida: res.passagem_concluida,
            novaPassagem: res.nova_passagem,
            serverNow,
          });

          const insertedEventos = await insertEventosSenha(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
            eventos: res.eventos,
          });

          for (const ev of insertedEventos) {
            await emitQflowNotify(tx, {
              seq: ev.seq,
              organizacao_id: actor.organizacaoId,
              unidade_id: unidadeId,
              tipo: ev.tipo,
              senha_id: ev.senha_id,
              passagem_id: ev.passagem_id,
              mesa_id: ev.mesa_id,
              criado_em: ev.criado_em,
            });
          }

          const concluidaDto = (await loadPassagemDtoById(
            tx,
            res.passagem_concluida.id,
          ))!;
          const novaDto = (await loadPassagemDtoById(tx, res.nova_passagem.id))!;

          return {
            statusCode: 200,
            body: createSuccessEnvelope(
              {
                passagem_concluida: concluidaDto,
                nova_passagem: novaDto,
              },
              serverNow,
            ),
          };
        },
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  // 10. POST /passagens/:passagem_id/reencaminhar
  app.post(
    '/api/v1/unidades/:unidade_id/passagens/:passagem_id/reencaminhar',
    async (request, reply) => {
      const { unidade_id: unidadeId, passagem_id: passagemId } = request.params as {
        unidade_id: string;
        passagem_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(passagemId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });
      const idempotencyKey = extractIdempotencyKey(request);
      const input = reencaminharInputSchema.parse(request.body);

      const outcome = await executeWithIdempotency({
        dbRuntime,
        organizacaoId: actor.organizacaoId,
        atorChave: actor.atorChave,
        metodo: 'POST',
        rota: `/api/v1/unidades/${unidadeId}/passagens/${passagemId}/reencaminhar`,
        chave: idempotencyKey,
        payload: input,
        execute: async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          const locked = await lockPassagemForUnit(tx, unidadeId, passagemId);

          const serverNow = await fetchServerNow(tx);
          const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
          if (!expediente || locked.expediente_id !== expediente.id) {
            throw new DomainError(
              'PASSAGEM_INVALID_STATE',
              'Passagem pertence a outro Expediente.',
            );
          }

          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
          const res = reencaminharPassagem(ctx.domainState, {
            passagem_id: passagemId,
            novo_destino_id: input.novo_destino_id,
            server_now: serverNow,
            ator_usuario_id: actor.kind === 'human' ? actor.human.usuarioId : null,
          });

          // Preserves original `entrada_em`
          await tx`
            UPDATE passagens
            SET
              etapa_id = ${res.passagem.etapa_id},
              destino_id = ${res.passagem.destino_id}
            WHERE id = ${res.passagem.id}
          `;

          const insertedEventos = await insertEventosSenha(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            expedienteId: expediente.id,
            atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
            eventos: res.eventos,
          });

          await emitQflowNotify(tx, {
            seq: insertedEventos[0]?.seq,
            organizacao_id: actor.organizacaoId,
            unidade_id: unidadeId,
            tipo: 'reencaminhamento',
            senha_id: res.passagem.senha_id,
            passagem_id: res.passagem.id,
            criado_em: serverNow,
          });

          const passagemDto = (await loadPassagemDtoById(tx, res.passagem.id))!;
          return {
            statusCode: 200,
            body: createSuccessEnvelope({ passagem: passagemDto }, serverNow),
          };
        },
      });

      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  // 11. POST /mesas/:mesa_id/pausa
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/pausa',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });

      const result = await dbRuntime.withTenantTransaction(
        actor.organizacaoId,
        async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          const mesaRow = await lockMesaForUnit(tx, unidadeId, mesaId);
          if (!mesaRow.ativo) {
            throw new DomainError('VALIDATION_ERROR', `Mesa ${mesaRow.nome} esta inativa.`);
          }
          const serverNow = await fetchServerNow(tx);

          const activeRows = await tx<{ id: string }[]>`
            SELECT id FROM passagens
            WHERE mesa_id = ${mesaId} AND estado = 'em_atendimento'
            LIMIT 1
          `;
          if (activeRows[0]) {
            throw new DomainError(
              'PASSAGEM_INVALID_STATE',
              'Conclua ou encaminhe a Passagem ativa antes de pausar a Mesa.',
            );
          }

          await tx`
            UPDATE mesas
            SET status = 'pausa', atualizado_em = ${serverNow}::timestamptz
            WHERE id = ${mesaId}
          `;

          await emitQflowNotify(tx, {
            organizacao_id: actor.organizacaoId,
            unidade_id: unidadeId,
            tipo: 'mesa_updated',
            mesa_id: mesaId,
            criado_em: serverNow,
          });

          const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
          return { mesa: mesaDto, serverNow };
        },
      );

      return reply
        .code(200)
        .send(createSuccessEnvelope({ mesa: result.mesa }, result.serverNow));
    },
  );

  // 12. POST /mesas/:mesa_id/retomar
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/retomar',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });

      const result = await dbRuntime.withTenantTransaction(
        actor.organizacaoId,
        async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          const mesaRow = await lockMesaForUnit(tx, unidadeId, mesaId);
          if (!mesaRow.ativo) {
            throw new DomainError('VALIDATION_ERROR', `Mesa ${mesaRow.nome} esta inativa.`);
          }
          if (!mesaRow.atendente_atual_id) {
            throw new DomainError(
              'UNAUTHORIZED',
              `Mesa ${mesaRow.nome} nao possui Atendente ativo.`,
            );
          }
          const serverNow = await fetchServerNow(tx);

          await tx`
            UPDATE mesas
            SET status = 'aberta', atualizado_em = ${serverNow}::timestamptz
            WHERE id = ${mesaId}
          `;

          await emitQflowNotify(tx, {
            organizacao_id: actor.organizacaoId,
            unidade_id: unidadeId,
            tipo: 'mesa_updated',
            mesa_id: mesaId,
            criado_em: serverNow,
          });

          const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
          return { mesa: mesaDto, serverNow };
        },
      );

      return reply
        .code(200)
        .send(createSuccessEnvelope({ mesa: result.mesa }, result.serverNow));
    },
  );
}

/** Shared DB helper for persisting conclusion + next Passagem on encaminhar / forcar-pausa. */
export async function persistForwardedPassagem(
  tx: postgres.Sql,
  params: {
    readonly organizacaoId: string;
    readonly unidadeId: string;
    readonly expedienteId: string;
    readonly concluida: Passagem;
    readonly novaPassagem: Passagem;
    readonly serverNow: string;
  },
): Promise<void> {
  const { organizacaoId, unidadeId, expedienteId, concluida, novaPassagem, serverNow } =
    params;

  await tx`
    UPDATE passagens
    SET estado = 'concluida', finalizada_em = ${serverNow}::timestamptz
    WHERE id = ${concluida.id}
  `;

  await tx`
    INSERT INTO passagens (
      id, organizacao_id, unidade_id, expediente_id, senha_id,
      fila_id, etapa_id, destino_id, ordem, estado, entrada_em
    )
    VALUES (
      ${novaPassagem.id},
      ${organizacaoId},
      ${unidadeId},
      ${expedienteId},
      ${novaPassagem.senha_id},
      ${novaPassagem.fila_id},
      ${novaPassagem.etapa_id},
      ${novaPassagem.destino_id},
      ${novaPassagem.ordem},
      'esperando',
      ${novaPassagem.entrada_em}::timestamptz
    )
  `;

  await tx`
    UPDATE senhas
    SET token_expira_em = GREATEST(
      COALESCE(token_expira_em, ${serverNow}::timestamptz),
      ${serverNow}::timestamptz + interval '24 hours'
    )
    WHERE id = ${novaPassagem.senha_id}
  `;
}
