import type { FastifyInstance } from 'fastify';
import {
  emitirSenhaInputSchema,
  uuidSchema,
  type EmitirSenhaResponse,
} from '@qflow/contracts';
import {
  DomainError,
  avaliarHorarioFuncionamento,
  formatProximoRetorno,
  type HorariosFuncionamentoPorDia,
} from '@qflow/domain';
import {
  mapPassagemRow,
  mapSenhaRow,
  type DestinoDbRow,
  type EtapaDbRow,
  type FilaDbRow,
  type PassagemDbRow,
  type SenhaDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  fetchServerNow,
} from '../http/error-envelope.js';
import {
  assertUnitActorAccess,
  authenticateUnitActor,
} from '../security/auth-guard.js';
import { generateOpaqueToken, generateSafeCode } from '../security/tokens.js';
import type { AppSecurityContext } from '../server.js';
import { ensureActiveExpediente } from '../services/expediente-rollover.js';
import {
  executeWithIdempotency,
  extractIdempotencyKey,
} from '../services/idempotency.js';
import {
  emitQflowNotify,
  insertEventosSenha,
  loadUnidadeRow,
} from '../services/unidade-state.js';

/**
 * Registers Totem Senha-issuance routes under /api/v1/unidades/:unidade_id/*.
 */
export async function registerUnidadeTotemRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime } = context;

  app.post('/api/v1/unidades/:unidade_id/senhas', async (request, reply) => {
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const actor = await authenticateUnitActor(request, context, unidadeId, {
      allowedHumanRoles: ['org_admin', 'unit_admin'],
      allowedDeviceTypes: ['totem'],
    });
    const idempotencyKey = extractIdempotencyKey(request);
    const input = emitirSenhaInputSchema.parse(request.body);

    const outcome = await executeWithIdempotency({
      dbRuntime,
      organizacaoId: actor.organizacaoId,
      atorChave: actor.atorChave,
      metodo: 'POST',
      rota: `/api/v1/unidades/${unidadeId}/senhas`,
      chave: idempotencyKey,
      payload: input,
      execute: async (tx) => {
        await assertUnitActorAccess(actor, unidadeId, tx);

        const { expediente, serverNow: expedienteServerNow } =
          await ensureActiveExpediente(tx, actor.organizacaoId, unidadeId);
        const unidadeRow = await loadUnidadeRow(tx, unidadeId);

        if (!unidadeRow.recepcao_aberta || expediente.status !== 'aberto') {
          throw new DomainError(
            'RECEPTION_CLOSED',
            'A recepcao esta fechada para emissao de novas Senhas.',
          );
        }

        const horarios =
          typeof unidadeRow.horarios_funcionamento === 'string'
            ? (JSON.parse(unidadeRow.horarios_funcionamento) as HorariosFuncionamentoPorDia)
            : (unidadeRow.horarios_funcionamento ?? null);

        if (horarios && !unidadeRow.abertura_emergencial) {
          const avaliacao = avaliarHorarioFuncionamento(
            horarios,
            unidadeRow.timezone,
            Date.parse(expedienteServerNow),
          );
          if (!avaliacao.dentroHorario) {
            throw new DomainError(
              'RECEPTION_CLOSED',
              `Fora do horário de atendimento. ${formatProximoRetorno(avaliacao.proximoPeriodo)}`,
              {
                motivo: 'fora_horario_funcionamento',
                proximo_periodo: avaliacao.proximoPeriodo,
              },
            );
          }
        }

        const filaRows = await tx<FilaDbRow[]>`
          SELECT * FROM filas
          WHERE id = ${input.fila_id} AND unidade_id = ${unidadeId}
          LIMIT 1
        `;
        const fila = filaRows[0];
        if (!fila || !fila.ativo) {
          throw new DomainError(
            'VALIDATION_ERROR',
            'Fila invalida ou inativa para emissao.',
          );
        }

        const etapaRows = await tx<EtapaDbRow[]>`
          SELECT * FROM etapas
          WHERE unidade_id = ${unidadeId} AND ativo = true
          ORDER BY ordem ASC, criado_em ASC
          LIMIT 1
        `;
        const etapaInicial = etapaRows[0];
        if (!etapaInicial) {
          throw new DomainError(
            'VALIDATION_ERROR',
            'Unidade nao possui Etapa inicial ativa.',
          );
        }

        const destinoRows = await tx<DestinoDbRow[]>`
          SELECT * FROM destinos
          WHERE unidade_id = ${unidadeId}
            AND etapa_id = ${etapaInicial.id}
            AND ativo = true
          ORDER BY criado_em ASC
          LIMIT 1
        `;
        const destinoInicial = destinoRows[0];
        if (!destinoInicial) {
          throw new DomainError(
            'VALIDATION_ERROR',
            'Etapa inicial nao possui Destino ativo.',
          );
        }

        const counterRows = await tx<{ ultimo_numero: number }[]>`
          INSERT INTO contadores_senha (
            expediente_id, fila_id, organizacao_id, ultimo_numero
          )
          VALUES (${expediente.id}, ${fila.id}, ${actor.organizacaoId}, 1)
          ON CONFLICT (expediente_id, fila_id)
          DO UPDATE SET ultimo_numero = contadores_senha.ultimo_numero + 1
          RETURNING ultimo_numero
        `;
        const numeroSequencial = counterRows[0]?.ultimo_numero;
        if (!numeroSequencial) {
          throw new ApiHttpError(
            500,
            'INTERNAL_ERROR',
            'Falha ao incrementar contador sequencial de Senha',
          );
        }

        const codigo = `${fila.prefixo}-${String(numeroSequencial).padStart(3, '0')}`;
        const codigoVerificador = generateSafeCode(4);
        const tokenPublico = generateOpaqueToken(32);
        const senhaId = generateUuidV7();
        const passagemId = generateUuidV7();

        const serverNow = await fetchServerNow(tx);

        const senhaRows = await tx<SenhaDbRow[]>`
          INSERT INTO senhas (
            id, organizacao_id, unidade_id, expediente_id, fila_id,
            codigo, numero_sequencial, peso_herdado,
            codigo_verificador, token_publico, token_expira_em, emitida_em
          )
          VALUES (
            ${senhaId},
            ${actor.organizacaoId},
            ${unidadeId},
            ${expediente.id},
            ${fila.id},
            ${codigo},
            ${numeroSequencial},
            ${fila.peso},
            ${codigoVerificador},
            ${tokenPublico},
            ${serverNow}::timestamptz + interval '24 hours',
            ${serverNow}::timestamptz
          )
          RETURNING
            id, organizacao_id, unidade_id, expediente_id, fila_id,
            codigo, numero_sequencial, peso_herdado, emitida_em
        `;
        const senhaRow = senhaRows[0]!;

        const passagemRows = await tx<Omit<PassagemDbRow, 'codigo' | 'peso_herdado'>[]>`
          INSERT INTO passagens (
            id, organizacao_id, unidade_id, expediente_id, senha_id,
            fila_id, etapa_id, destino_id, ordem, estado, entrada_em
          )
          VALUES (
            ${passagemId},
            ${actor.organizacaoId},
            ${unidadeId},
            ${expediente.id},
            ${senhaId},
            ${fila.id},
            ${etapaInicial.id},
            ${destinoInicial.id},
            1,
            'esperando',
            ${serverNow}::timestamptz
          )
          RETURNING *
        `;
        const passagemRow = passagemRows[0]!;

        const insertedEventos = await insertEventosSenha(tx, {
          organizacaoId: actor.organizacaoId,
          unidadeId,
          expedienteId: expediente.id,
          atorUsuarioId: actor.kind === 'human' ? actor.human.usuarioId : null,
          eventos: [
            {
              tipo: 'emissao',
              senha_id: senhaId,
              passagem_id: passagemId,
              mesa_id: null,
              atendente_id: null,
              criado_em: serverNow,
              payload: { codigo, fila_id: fila.id },
            },
          ],
        });

        await emitQflowNotify(tx, {
          seq: insertedEventos[0]?.seq,
          organizacao_id: actor.organizacaoId,
          unidade_id: unidadeId,
          tipo: 'emissao',
          senha_id: senhaId,
          passagem_id: passagemId,
          criado_em: serverNow,
        });

        const data: EmitirSenhaResponse = {
          senha: mapSenhaRow(senhaRow),
          passagem: mapPassagemRow({
            ...passagemRow,
            codigo: senhaRow.codigo,
            peso_herdado: senhaRow.peso_herdado,
          }),
          codigo_verificador: codigoVerificador,
          token_publico: tokenPublico,
          url_acompanhamento: `/s/${tokenPublico}`,
        };

        return {
          statusCode: 201,
          body: createSuccessEnvelope(data, serverNow),
        };
      },
    });

    return reply.code(outcome.statusCode).send(outcome.body);
  });
}
