import type { FastifyInstance } from 'fastify';
import {
  consultarSenhaPorCodigoInputSchema,
  type PublicoSenhaResponse,
} from '@qflow/contracts';
import {
  calcularPosicaoSenha,
  type CorSwatchKey,
  type PassagemEstado,
} from '@qflow/domain';
import { mapExpedienteRow, type ExpedienteDbRow } from '../db/mappers.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  toIsoString,
} from '../http/error-envelope.js';
import { PUBLICO_CONSULTAR_RATE_LIMIT } from '../plugins/rate-limit.js';
import type { AppSecurityContext } from '../server.js';
import { loadUnitOperationalContext } from '../services/unidade-state.js';

interface LookupSenhaTokenRow {
  organizacao_id: string;
  unidade_id: string;
  unidade_nome: string;
  unidade_slug: string;
  expediente_id: string;
  senha_id: string;
  codigo: string;
  fila_id: string;
  fila_cor_swatch: CorSwatchKey;
  passagem_id: string | null;
  estado: PassagemEstado | null;
  etapa_atual: string | null;
  destino_atual: string | null;
  mesa_atual: string | null;
  total_chamadas: number;
  chamada_em: Date | string | null;
  token_expira_em: Date | string;
  server_now: Date | string;
}

/**
 * Registers public mobile ticket tracking routes (/api/v1/publico/*) using
 * read-only minimal-scope SECURITY DEFINER lookup functions.
 */
export async function registerPublicoRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime } = context;

  app.get('/api/v1/publico/senhas/:token', async (request, reply) => {
    const rawToken = (request.params as { token: string }).token ?? '';
    const token = rawToken.trim();
    if (token.length < 16) {
      throw new ApiHttpError(
        410,
        'TOKEN_EXPIRED',
        'Link de acompanhamento inválido ou expirado',
      );
    }

    const rows = await dbRuntime.sql<LookupSenhaTokenRow[]>`
      SELECT *, NOW() AS server_now
      FROM fn_lookup_senha_por_token(${token})
    `;
    const row = rows[0];
    if (!row || !row.estado) {
      throw new ApiHttpError(
        410,
        'TOKEN_EXPIRED',
        'Link de acompanhamento expirado ou indisponível',
      );
    }

    const serverNow = toIsoString(row.server_now);

    const projection = await dbRuntime.withTenantTransaction(
      row.organizacao_id,
      async (tx) => {
        const expRows = await tx<ExpedienteDbRow[]>`
          SELECT * FROM expedientes WHERE id = ${row.expediente_id} LIMIT 1
        `;
        const expediente = expRows[0] ? mapExpedienteRow(expRows[0]) : null;
        const ctx = await loadUnitOperationalContext(tx, row.unidade_id, expediente);
        return calcularPosicaoSenha(ctx.domainState, row.senha_id, serverNow);
      },
    );

    const response: PublicoSenhaResponse = {
      codigo: row.codigo,
      fila_cor_swatch: row.fila_cor_swatch,
      estado: row.estado,
      etapa_atual: row.etapa_atual ?? '',
      destino_atual: row.destino_atual ?? '',
      mesa_atual: row.mesa_atual ?? null,
      pessoas_a_frente: projection?.pessoas_a_frente ?? 0,
      tem_prioridade_maior: projection?.tem_prioridade_maior ?? false,
      total_chamadas: row.total_chamadas,
      chamada_em: row.chamada_em ? toIsoString(row.chamada_em) : null,
      unidade_nome: row.unidade_nome,
      unidade_slug: row.unidade_slug,
    };

    return reply.code(200).send(createSuccessEnvelope(response, serverNow));
  });

  app.post(
    '/api/v1/publico/unidades/:slug/consultar',
    { config: { rateLimit: PUBLICO_CONSULTAR_RATE_LIMIT } },
    async (request, reply) => {
      const { slug: rawSlug } = request.params as { slug: string };
      const slug = rawSlug.trim().toLowerCase();
      if (!/^[a-z0-9-]+$/.test(slug)) {
        throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Slug de Unidade inválido');
      }

      const rawBody =
        typeof request.body === 'object' && request.body !== null
          ? {
              ...request.body,
              codigo:
                typeof (request.body as { codigo?: unknown }).codigo === 'string'
                  ? (request.body as { codigo: string }).codigo.trim().toUpperCase()
                  : (request.body as { codigo?: unknown }).codigo,
              codigo_verificador:
                typeof (request.body as { codigo_verificador?: unknown })
                  .codigo_verificador === 'string'
                  ? (request.body as { codigo_verificador: string }).codigo_verificador
                      .trim()
                      .toUpperCase()
                  : (request.body as { codigo_verificador?: unknown })
                      .codigo_verificador,
            }
          : request.body;

      const input = consultarSenhaPorCodigoInputSchema.parse(rawBody);

      const rows = await dbRuntime.sql<
        { token_publico: string; server_now: Date | string }[]
      >`
        SELECT token_publico, NOW() AS server_now
        FROM fn_lookup_senha_por_codigo(
          ${slug},
          ${input.codigo},
          ${input.codigo_verificador}
        )
      `;
      const found = rows[0];
      if (!found) {
        throw new ApiHttpError(
          404,
          'NOT_FOUND',
          'Senha ou código verificador inválido ou expirado',
        );
      }

      return reply
        .code(200)
        .send(
          createSuccessEnvelope(
            { token_publico: found.token_publico },
            toIsoString(found.server_now),
          ),
        );
    },
  );
}
