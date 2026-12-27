import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import {
  exportCsvQuerySchema,
  listarEventosQuerySchema,
  uuidSchema,
} from '@qflow/contracts';
import {
  EXPORT_CSV_MAX_DIAS,
  formatarCabecalhoAuditoriaCsv,
  formatarLinhaAuditoriaCsv,
  resolveQFlowLocale,
  type EventoSenhaTipo,
  type QFlowLocale,
} from '@qflow/domain';
import {
  mapEventoSenhaRow,
  mapPassagemRow,
  toOperationalDateString,
  type EventoSenhaDbRow,
  type PassagemDbRow,
} from '../db/mappers.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  fetchServerNow,
} from '../http/error-envelope.js';
import { assertUnitAccess, authenticateHuman } from '../security/auth-guard.js';
import type { AppSecurityContext } from '../server.js';
import { getCurrentExpedienteReadOnly } from '../services/expediente-rollover.js';

interface CsvExportRow {
  seq: number | string;
  criado_em: Date | string;
  data_operacional: Date | string;
  tipo: EventoSenhaTipo;
  senha_codigo: string;
  fila_nome: string;
  etapa_nome: string | null;
  destino_nome: string | null;
  mesa_nome: string | null;
  atendente_nome: string | null;
  payload: Record<string, unknown> | string;
}

/**
 * Registers audit & streaming CSV export routes under
 * /api/v1/unidades/:unidade_id/auditoria/*.
 */
export async function registerAuditoriaRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime } = context;

  // 1. GET /auditoria/pendencias
  app.get(
    '/api/v1/unidades/:unidade_id/auditoria/pendencias',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId } = request.params as { unidade_id: string };
      uuidSchema.parse(unidadeId);

      const result = await dbRuntime.withTenantTransaction(
        human.organizacaoId!,
        async (tx) => {
          await assertUnitAccess(human, unidadeId, tx);
          const { expediente, serverNow } = await getCurrentExpedienteReadOnly(
            tx,
            unidadeId,
          );
          if (!expediente) {
            return { puladas: [], encaminhadas_aguardando: [], serverNow };
          }

          const puladasRows = await tx<PassagemDbRow[]>`
            SELECT p.*, s.codigo, s.peso_herdado
            FROM passagens p
            INNER JOIN senhas s ON s.id = p.senha_id
            WHERE p.expediente_id = ${expediente.id}
              AND p.estado = 'pulada'
            ORDER BY p.finalizada_em DESC NULLS LAST, p.entrada_em ASC
          `;

          const encaminhadasRows = await tx<PassagemDbRow[]>`
            SELECT p.*, s.codigo, s.peso_herdado
            FROM passagens p
            INNER JOIN senhas s ON s.id = p.senha_id
            WHERE p.expediente_id = ${expediente.id}
              AND p.estado = 'esperando'
              AND p.ordem > 1
            ORDER BY p.entrada_em ASC
          `;

          return {
            puladas: puladasRows.map(mapPassagemRow),
            encaminhadas_aguardando: encaminhadasRows.map(mapPassagemRow),
            serverNow,
          };
        },
      );

      return reply.code(200).send(
        createSuccessEnvelope(
          {
            puladas: result.puladas,
            encaminhadas_aguardando: result.encaminhadas_aguardando,
          },
          result.serverNow,
        ),
      );
    },
  );

  // 2. GET /auditoria/eventos
  app.get(
    '/api/v1/unidades/:unidade_id/auditoria/eventos',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId } = request.params as { unidade_id: string };
      uuidSchema.parse(unidadeId);
      const query = listarEventosQuerySchema.parse(request.query ?? {});

      const result = await dbRuntime.withTenantTransaction(
        human.organizacaoId!,
        async (tx) => {
          await assertUnitAccess(human, unidadeId, tx);

          const fetchLimit = query.limite + 1;
          const rows = await tx<EventoSenhaDbRow[]>`
            SELECT ev.*
            FROM eventos_senha ev
            ${
              query.data_operacional
                ? tx`INNER JOIN expedientes ex ON ex.id = ev.expediente_id`
                : tx``
            }
            WHERE ev.unidade_id = ${unidadeId}
              ${
                query.cursor_seq !== undefined
                  ? tx`AND ev.seq < ${query.cursor_seq}`
                  : tx``
              }
              ${query.tipo ? tx`AND ev.tipo = ${query.tipo}` : tx``}
              ${
                query.data_operacional
                  ? tx`AND ex.data_operacional = ${query.data_operacional}::date`
                  : tx``
              }
            ORDER BY ev.seq DESC
            LIMIT ${fetchLimit}
          `;

          const hasMore = rows.length > query.limite;
          const sliced = hasMore ? rows.slice(0, query.limite) : rows;
          const eventos = sliced.map(mapEventoSenhaRow);
          const nextCursor =
            hasMore && eventos.length > 0
              ? eventos[eventos.length - 1]!.seq
              : null;

          const serverNow = await fetchServerNow(tx);
          return { eventos, next_cursor_seq: nextCursor, serverNow };
        },
      );

      return reply.code(200).send(
        createSuccessEnvelope(
          {
            eventos: result.eventos,
            next_cursor_seq: result.next_cursor_seq,
          },
          result.serverNow,
        ),
      );
    },
  );

  // 3. GET /auditoria/export.csv (direct PostgreSQL cursor streaming, UTF-8 BOM, `;`, <= 90 days)
  app.get(
    '/api/v1/unidades/:unidade_id/auditoria/export.csv',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId } = request.params as { unidade_id: string };
      uuidSchema.parse(unidadeId);

      const rawQuery = (request.query ?? {}) as {
        de?: unknown;
        ate?: unknown;
        tipo?: unknown;
        locale?: unknown;
      };
      if (typeof rawQuery.de === 'string' && typeof rawQuery.ate === 'string') {
        const inicio = Date.parse(`${rawQuery.de}T00:00:00Z`);
        const fim = Date.parse(`${rawQuery.ate}T00:00:00Z`);
        if (!Number.isNaN(inicio) && !Number.isNaN(fim) && fim >= inicio) {
          const dias = Math.floor((fim - inicio) / 86_400_000) + 1;
          if (dias > EXPORT_CSV_MAX_DIAS) {
            throw new ApiHttpError(
              400,
              'EXPORT_RANGE_EXCEEDED',
              `Intervalo máximo para exportação CSV é de ${EXPORT_CSV_MAX_DIAS} dias`,
              { dias_solicitados: dias, max_dias: EXPORT_CSV_MAX_DIAS },
            );
          }
        }
      }

      const query = exportCsvQuerySchema.parse(rawQuery);
      const organizacaoId = human.organizacaoId!;

      // Verify unit access and resolve export locale + Unit timezone BEFORE opening the 200 CSV stream.
      const exportContext = await dbRuntime.withTenantTransaction(
        organizacaoId,
        async (tx) => {
          await assertUnitAccess(human, unidadeId, tx);
          const unitRows = await tx<
            { timezone: string; locale: QFlowLocale | null }[]
          >`
            SELECT timezone, locale
            FROM unidades
            WHERE id = ${unidadeId}
            LIMIT 1
          `;
          const userRows = await tx<{ locale: QFlowLocale | null }[]>`
            SELECT locale
            FROM usuarios
            WHERE id = ${human.usuarioId}
            LIMIT 1
          `;
          const unitRow = unitRows[0];
          const userLocale = userRows[0]?.locale ?? null;
          const exportLocale = resolveQFlowLocale([
            query.locale,
            userLocale,
            unitRow?.locale,
          ]);
          return {
            exportLocale,
            timeZone: unitRow?.timezone ?? 'UTC',
          };
        },
      );

      const stream = new PassThrough();
      const filename = `qflow-auditoria-${query.de}-a-${query.ate}.csv`;

      reply
        .code(200)
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('Cache-Control', 'no-store');

      void (async () => {
        try {
          const headerLine =
            formatarCabecalhoAuditoriaCsv({ locale: exportContext.exportLocale }) +
            '\n';
          if (!stream.write(headerLine, 'utf8')) {
            await once(stream, 'drain');
          }

          await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
            const cursor = tx<CsvExportRow[]>`
              SELECT
                ev.seq,
                ev.criado_em,
                ex.data_operacional,
                ev.tipo,
                s.codigo AS senha_codigo,
                f.nome AS fila_nome,
                et.nome AS etapa_nome,
                d.nome AS destino_nome,
                m.nome AS mesa_nome,
                a.nome AS atendente_nome,
                ev.payload
              FROM eventos_senha ev
              INNER JOIN expedientes ex ON ex.id = ev.expediente_id
              INNER JOIN senhas s ON s.id = ev.senha_id
              INNER JOIN filas f ON f.id = s.fila_id
              LEFT JOIN passagens p ON p.id = ev.passagem_id
              LEFT JOIN etapas et ON et.id = p.etapa_id
              LEFT JOIN destinos d ON d.id = p.destino_id
              LEFT JOIN mesas m ON m.id = ev.mesa_id
              LEFT JOIN atendentes a ON a.id = ev.atendente_id
              WHERE ev.unidade_id = ${unidadeId}
                AND ex.data_operacional >= ${query.de}::date
                AND ex.data_operacional <= ${query.ate}::date
                ${query.tipo ? tx`AND ev.tipo = ${query.tipo}` : tx``}
              ORDER BY ev.seq ASC
            `.cursor(200);

            for await (const batch of cursor) {
              let chunk = '';
              for (const row of batch) {
                const payloadObj =
                  typeof row.payload === 'string'
                    ? (JSON.parse(row.payload) as Record<string, unknown>)
                    : row.payload;
                const motivo =
                  typeof payloadObj.motivo === 'string' ? payloadObj.motivo : '';
                const line = formatarLinhaAuditoriaCsv(
                  {
                    seq: Number(row.seq),
                    criado_em: row.criado_em,
                    data_operacional: toOperationalDateString(row.data_operacional),
                    tipo: row.tipo,
                    senha_codigo: row.senha_codigo,
                    fila_nome: row.fila_nome,
                    etapa_nome: row.etapa_nome,
                    destino_nome: row.destino_nome,
                    mesa_nome: row.mesa_nome,
                    atendente_nome: row.atendente_nome,
                    motivo,
                    payload_json: JSON.stringify(payloadObj),
                  },
                  {
                    locale: exportContext.exportLocale,
                    timeZone: exportContext.timeZone,
                  },
                );
                chunk += `${line}\n`;
              }
              if (chunk.length > 0 && !stream.write(chunk, 'utf8')) {
                await once(stream, 'drain');
              }
            }
          });

          stream.end();
        } catch (error) {
          request.log.error({ err: error }, 'CSV streaming export failed');
          stream.destroy(
            error instanceof Error ? error : new Error('CSV streaming failed'),
          );
        }
      })();

      return reply.send(stream);
    },
  );
}
