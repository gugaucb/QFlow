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
  assertUnitAccess,
  assertUnitActorAccess,
  authenticateHuman,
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
  concluirPassagemInDb,
  emitInsertedEventosNotify,
  emitQflowNotify,
  insertEventosSenha,
  loadMesaWithFilas,
  loadPassagemDtoById,
  loadUnitOperationalContext,
  persistForwardedPassagem,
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

async function seatAttendantOnMesa(
  tx: postgres.Sql,
  params: {
    readonly organizacaoId: string;
    readonly unidadeId: string;
    readonly mesaRow: MesaDbRow;
    readonly atendenteRow: AtendenteDbRow;
    readonly confirmarAssumir: boolean;
    readonly atorUsuarioId: string | null;
    readonly serverNow: string;
  },
): Promise<
  | { readonly kind: 'occupied'; readonly atendenteAtualId: string }
  | { readonly kind: 'seated' }
> {
  const {
    organizacaoId,
    unidadeId,
    mesaRow,
    atendenteRow,
    confirmarAssumir,
    atorUsuarioId,
    serverNow,
  } = params;

  if (
    mesaRow.status !== 'fechada' &&
    mesaRow.atendente_atual_id !== null &&
    mesaRow.atendente_atual_id !== atendenteRow.id &&
    !confirmarAssumir
  ) {
    await tx`
      UPDATE mesas
      SET pin_tentativas_falhas = 0, pin_bloqueada_ate = NULL
      WHERE id = ${mesaRow.id}
    `;
    return {
      kind: 'occupied',
      atendenteAtualId: mesaRow.atendente_atual_id,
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
    WHERE mesa_id = ${mesaRow.id} AND estado = 'em_atendimento'
    FOR UPDATE
  `;
  const activePassagem = activePassagemRows[0];
  if (activePassagem && activePassagem.atendente_id !== atendenteRow.id) {
    await tx`
      UPDATE passagens
      SET atendente_id = ${atendenteRow.id}
      WHERE id = ${activePassagem.id}
    `;
    await insertEventosSenha(tx, {
      organizacaoId,
      unidadeId,
      expedienteId: activePassagem.expediente_id,
      atorUsuarioId,
      eventos: [
        {
          tipo: 'troca_atendente',
          senha_id: activePassagem.senha_id,
          passagem_id: activePassagem.id,
          mesa_id: mesaRow.id,
          atendente_id: atendenteRow.id,
          criado_em: serverNow,
          payload: {
            atendente_anterior_id: mesaRow.atendente_atual_id,
            novo_atendente_id: atendenteRow.id,
          },
        },
      ],
    });
  }

  await tx`
    UPDATE mesas
    SET
      status = 'aberta',
      atendente_atual_id = ${atendenteRow.id},
      pin_tentativas_falhas = 0,
      pin_bloqueada_ate = NULL,
      atualizado_em = ${serverNow}::timestamptz
    WHERE id = ${mesaRow.id}
  `;

  await emitQflowNotify(tx, {
    organizacao_id: organizacaoId,
    unidade_id: unidadeId,
    tipo: 'mesa_updated',
    mesa_id: mesaRow.id,
    criado_em: serverNow,
  });

  return { kind: 'seated' };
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

          const seatOutcome = await seatAttendantOnMesa(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            mesaRow,
            atendenteRow: matchedRow,
            confirmarAssumir: input.confirmar_assumir,
            atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
            serverNow,
          });
          if (seatOutcome.kind === 'occupied') {
            return {
              kind: 'occupied' as const,
              atendenteAtualId: seatOutcome.atendenteAtualId,
              serverNow,
            };
          }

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

  // 1b. POST /mesas/:mesa_id/entrar (Conta Individual without PIN)
  app.post(
    '/api/v1/unidades/:unidade_id/mesas/:mesa_id/entrar',
    async (request, reply) => {
      const { unidade_id: unidadeId, mesa_id: mesaId } = request.params as {
        unidade_id: string;
        mesa_id: string;
      };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(mesaId);

      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin', 'attendant'],
      });
      if (!human.organizacaoId) {
        throw new ApiHttpError(
          403,
          'FORBIDDEN',
          'Operação exige contexto de Organização',
        );
      }

      const rawBody =
        typeof request.body === 'object' && request.body !== null
          ? (request.body as { confirmar_assumir?: unknown })
          : {};
      const confirmarAssumir = rawBody.confirmar_assumir === true;
      const organizacaoId = human.organizacaoId;

      const outcome = await dbRuntime.withTenantTransaction(
        organizacaoId,
        async (tx) => {
          await assertUnitAccess(human, unidadeId, tx);
          const mesaRow = await lockMesaForUnit(tx, unidadeId, mesaId);
          if (!mesaRow.ativo) {
            throw new ApiHttpError(
              400,
              'VALIDATION_ERROR',
              `Mesa ${mesaRow.nome} está inativa`,
            );
          }

          const atendenteRows = await tx<AtendenteDbRow[]>`
            SELECT id, organizacao_id, unidade_id, usuario_id, nome, modo_autenticacao, ativo, criado_em, atualizado_em
            FROM atendentes
            WHERE unidade_id = ${unidadeId}
              AND usuario_id = ${human.usuarioId}
              AND modo_autenticacao = 'conta_individual'
              AND ativo = true
            LIMIT 1
          `;
          const atendenteRow = atendenteRows[0];
          if (!atendenteRow) {
            throw new ApiHttpError(
              403,
              'FORBIDDEN',
              'Usuário não possui vínculo de Conta Individual ativo nesta Unidade',
            );
          }

          const serverNow = await fetchServerNow(tx);
          const seatOutcome = await seatAttendantOnMesa(tx, {
            organizacaoId,
            unidadeId,
            mesaRow,
            atendenteRow,
            confirmarAssumir,
            atorUsuarioId: human.usuarioId,
            serverNow,
          });
          if (seatOutcome.kind === 'occupied') {
            return {
              kind: 'occupied' as const,
              atendenteAtualId: seatOutcome.atendenteAtualId,
              serverNow,
            };
          }

          const mesaDto = await loadMesaWithFilas(tx, unidadeId, mesaId);
          return {
            kind: 'ok' as const,
            mesa: mesaDto,
            atendente: mapAtendenteRow(atendenteRow),
            serverNow,
          };
        },
      );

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
              await concluirPassagemInDb(tx, {
                passagemId: c.id,
                senhaId: c.senha_id,
                serverNow,
              });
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

            await emitInsertedEventosNotify(tx, {
              organizacaoId: actor.organizacaoId,
              unidadeId,
              eventos: insertedEventos,
            });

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
            await concluirPassagemInDb(tx, {
              passagemId: c.id,
              senhaId: c.senha_id,
              serverNow,
            });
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

          await emitInsertedEventosNotify(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            eventos: insertedEventos,
          });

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

          await concluirPassagemInDb(tx, {
            passagemId: res.passagem.id,
            senhaId: res.passagem.senha_id,
            serverNow,
          });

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

          await emitInsertedEventosNotify(tx, {
            organizacaoId: actor.organizacaoId,
            unidadeId,
            eventos: insertedEventos,
          });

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
