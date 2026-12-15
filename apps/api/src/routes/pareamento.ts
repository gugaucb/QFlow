import type { FastifyInstance } from 'fastify';
import { codigoPareamentoSchema } from '@qflow/contracts';
import type { OrganizacaoStatus, PareamentoStatus } from '@qflow/domain';
import {
  mapDispositivoContextoRow,
  mapDispositivoEscopos,
  type DispositivoContextoDbRow,
  type DispositivoEscopoDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  extractPgCode,
  fetchServerNow,
  toIsoString,
} from '../http/error-envelope.js';
import { PAREAMENTO_INICIAR_RATE_LIMIT } from '../plugins/rate-limit.js';
import {
  DEVICE_COOKIE_NAME,
  DEVICE_COOKIE_PATH,
  DEVICE_COOKIE_TTL_DAYS,
  PAIRING_CODE_TTL_MINUTES,
  buildAuthCookieOptions,
  clearDeviceCookies,
  extractDeviceCookie,
  generateOpaqueToken,
  generateSafeCode,
  sha256Hex,
} from '../security/tokens.js';
import type { AppSecurityContext } from '../server.js';

const DEVICE_COOKIE_MAX_AGE_SECONDS = DEVICE_COOKIE_TTL_DAYS * 86_400;

interface PairingLookupRow {
  id: string;
  codigo: string;
  status: PareamentoStatus;
  organizacao_id: string | null;
  unidade_id: string | null;
  dispositivo_id: string | null;
  device_secret_entregue_em: Date | string | null;
  expira_em: Date | string;
}

interface PairingLockRow {
  id: string;
  status: PareamentoStatus;
  dispositivo_id: string | null;
  device_secret_entregue_em: Date | string | null;
  expira_em: Date | string;
}

/**
 * Registers device pairing initiation and status polling routes under /api/v1/pareamento/*
 * with one-time delivery of `device_secret` + HttpOnly device cookie.
 */
export async function registerPareamentoRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime, env } = context;

  app.post(
    '/api/v1/pareamento/iniciar',
    { config: { rateLimit: PAREAMENTO_INICIAR_RATE_LIMIT } },
    async (request, reply) => {
      const trimmedDeviceCookie = extractDeviceCookie(request);

      const result = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
        let shouldClearDeviceCookies = false;
        if (trimmedDeviceCookie) {
          const existingRows = await tx<{ revogado_em: Date | string | null }[]>`
            SELECT revogado_em
            FROM dispositivos_pareados
            WHERE device_secret_hash = ${sha256Hex(trimmedDeviceCookie)}
            LIMIT 1
          `;
          const existing = existingRows[0];
          if (!existing || existing.revogado_em !== null) {
            shouldClearDeviceCookies = true;
          }
        }

        for (let attempt = 0; attempt < 5; attempt++) {
          const codigo = generateSafeCode(6);
          const id = generateUuidV7();
          try {
            const rows = await tx<{ codigo: string; status: PareamentoStatus; expira_em: Date | string }[]>`
              INSERT INTO codigos_pareamento (id, codigo, status, expira_em)
              VALUES (${id}, ${codigo}, 'pendente', NOW() + make_interval(mins => ${PAIRING_CODE_TTL_MINUTES}))
              RETURNING codigo, status, expira_em
            `;
            const row = rows[0]!;
            const serverNow = await fetchServerNow(tx);
            return {
              codigo: row.codigo,
              status: row.status,
              expira_em: toIsoString(row.expira_em),
              shouldClearDeviceCookies,
              serverNow,
            };
          } catch (error) {
            if (extractPgCode(error) === '23505') {
              continue;
            }
            throw error;
          }
        }
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          'Não foi possível gerar código de pareamento único',
        );
      });

      if (result.shouldClearDeviceCookies) {
        clearDeviceCookies(reply, env);
      }

      return reply.code(201).send(
        createSuccessEnvelope(
          {
            codigo: result.codigo,
            status: result.status,
            expira_em: result.expira_em,
          },
          result.serverNow,
        ),
      );
    },
  );

  app.get('/api/v1/pareamento/:codigo/status', async (request, reply) => {
    const rawCodigo = (request.params as { codigo: string }).codigo ?? '';
    const codigo = codigoPareamentoSchema.parse(rawCodigo.trim().toUpperCase());

    const lookupRows = await dbRuntime.sql<
      (PairingLookupRow & { server_now: Date | string })[]
    >`
      SELECT *, NOW() AS server_now
      FROM fn_lookup_codigo_pareamento(${codigo})
    `;
    const lookup = lookupRows[0];
    if (!lookup) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Código de pareamento não encontrado');
    }

    const serverNowDate = new Date(lookup.server_now);
    const expiraEmDate = new Date(lookup.expira_em);
    const serverNow = toIsoString(lookup.server_now);
    const expiraEmIso = toIsoString(lookup.expira_em);

    if (
      lookup.status === 'expirado' ||
      (lookup.status === 'pendente' && expiraEmDate.getTime() <= serverNowDate.getTime())
    ) {
      return reply.code(200).send(
        createSuccessEnvelope(
          {
            codigo: lookup.codigo,
            status: 'expirado' as const,
            expira_em: expiraEmIso,
            dispositivo: null,
            device_secret: null,
          },
          serverNow,
        ),
      );
    }

    if (lookup.status === 'pendente' || !lookup.organizacao_id || !lookup.dispositivo_id) {
      return reply.code(200).send(
        createSuccessEnvelope(
          {
            codigo: lookup.codigo,
            status: 'pendente' as const,
            expira_em: expiraEmIso,
            dispositivo: null,
            device_secret: null,
          },
          serverNow,
        ),
      );
    }

    const claimResult = await dbRuntime.withTenantTransaction(
      lookup.organizacao_id,
      async (tx) => {
        const orgRows = await tx<{ status: OrganizacaoStatus }[]>`
          SELECT status FROM organizacoes WHERE id = ${lookup.organizacao_id!} LIMIT 1
        `;
        if (orgRows[0]?.status === 'suspensa') {
          throw new ApiHttpError(
            403,
            'ORG_SUSPENDED',
            'Organização suspensa. Pareamento bloqueado.',
          );
        }

        const pairRows = await tx<PairingLockRow[]>`
          SELECT id, status, dispositivo_id, device_secret_entregue_em, expira_em
          FROM codigos_pareamento
          WHERE id = ${lookup.id}
          FOR UPDATE
        `;
        const pairRow = pairRows[0];
        if (!pairRow || !pairRow.dispositivo_id) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Código de pareamento não encontrado');
        }

        const deviceRows = await tx<DispositivoContextoDbRow[]>`
          SELECT
            d.id, d.organizacao_id, d.unidade_id, d.tipo, d.apelido, d.mesa_padrao_id,
            d.ultimo_heartbeat_em, d.revogado_em, d.criado_em,
            o.slug AS organizacao_slug, o.nome AS organizacao_nome,
            u.slug AS unidade_slug, u.nome AS unidade_nome
          FROM dispositivos_pareados d
          INNER JOIN organizacoes o ON o.id = d.organizacao_id
          INNER JOIN unidades u ON u.id = d.unidade_id
          WHERE d.id = ${pairRow.dispositivo_id}
          LIMIT 1
        `;
        const deviceRow = deviceRows[0];
        if (!deviceRow) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Dispositivo pareado não encontrado');
        }
        if (deviceRow.revogado_em !== null) {
          throw new ApiHttpError(
            401,
            'DEVICE_REVOKED',
            'Dispositivo pareado foi revogado',
          );
        }

        const escopoRows = await tx<DispositivoEscopoDbRow[]>`
          SELECT id, dispositivo_id, etapa_id, destino_id
          FROM dispositivo_escopos
          WHERE dispositivo_id = ${deviceRow.id}
        `;

        let deliveredSecret: string | null = null;
        if (pairRow.device_secret_entregue_em === null) {
          const rawSecret = generateOpaqueToken(32);
          const secretHash = sha256Hex(rawSecret);

          await tx`
            UPDATE dispositivos_pareados
            SET device_secret_hash = ${secretHash}
            WHERE id = ${deviceRow.id} AND revogado_em IS NULL
          `;

          await tx`
            UPDATE codigos_pareamento
            SET device_secret_entregue_em = NOW()
            WHERE id = ${pairRow.id}
          `;

          deliveredSecret = rawSecret;
        }

        const txServerNow = await fetchServerNow(tx);
        return {
          dispositivo: mapDispositivoContextoRow(
            deviceRow,
            mapDispositivoEscopos(escopoRows),
          ),
          deviceSecret: deliveredSecret,
          expiraEm: toIsoString(pairRow.expira_em),
          serverNow: txServerNow,
        };
      },
    );

    if (claimResult.deviceSecret !== null) {
      reply.setCookie(
        DEVICE_COOKIE_NAME,
        claimResult.deviceSecret,
        buildAuthCookieOptions(env, DEVICE_COOKIE_MAX_AGE_SECONDS, DEVICE_COOKIE_PATH),
      );
    }

    return reply.code(200).send(
      createSuccessEnvelope(
        {
          codigo: lookup.codigo,
          status: 'pareado' as const,
          expira_em: claimResult.expiraEm,
          dispositivo: claimResult.dispositivo,
          device_secret: claimResult.deviceSecret,
        },
        claimResult.serverNow,
      ),
    );
  });
}
