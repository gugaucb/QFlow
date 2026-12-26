import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type postgres from 'postgres';
import {
  aceitarConviteInputSchema,
  atualizarMeuLocaleInputSchema,
  loginInputSchema,
  type OrganizacaoResumoDto,
} from '@qflow/contracts';
import type { OrganizacaoStatus, UsuarioPapel } from '@qflow/domain';
import {
  mapUnidadeRow,
  mapUsuarioRow,
  type UnidadeDbRow,
  type UsuarioDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  extractPgCode,
  fetchServerNow,
  toIsoString,
} from '../http/error-envelope.js';
import {
  AUTH_LOGIN_CLIENT_RATE_LIMIT,
  AUTH_LOGIN_RATE_LIMIT,
  createClientRateLimitPreHandler,
} from '../plugins/rate-limit.js';
import { authenticateHuman } from '../security/auth-guard.js';
import { signAccessToken } from '../security/jwt.js';
import { hashPassword, verifyPassword } from '../security/password.js';
import {
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  REFRESH_TTL_DAYS,
  buildAuthCookieOptions,
  generateOpaqueToken,
  sha256Hex,
} from '../security/tokens.js';
import type { AppSecurityContext } from '../server.js';

const AUTH_ROUTE_BODY_LIMIT_BYTES = 16_384;
const REFRESH_MAX_AGE_SECONDS = REFRESH_TTL_DAYS * 86_400;

interface LoginLookupRow {
  usuario_id: string;
  organizacao_id: string | null;
  organizacao_status: OrganizacaoStatus | null;
  nome: string;
  email: string;
  senha_hash: string;
  papel: UsuarioPapel;
  ativo: boolean;
}

interface RefreshLockRow {
  sessao_id: string;
  usuario_id: string;
  organizacao_id: string | null;
  familia_id: string;
  revogada_em: Date | string | null;
  expired: boolean;
  usuario_ativo: boolean;
  papel: UsuarioPapel;
  organizacao_status: OrganizacaoStatus | null;
  server_now: Date | string;
}

interface InviteLockRow {
  id: string;
  organizacao_id: string;
  email: string;
  papel: 'org_admin' | 'unit_admin';
  expira_em: Date | string;
  aceito_em: Date | string | null;
  expired: boolean;
  org_status: OrganizacaoStatus;
  server_now: Date | string;
}

function extractClientMeta(request: FastifyRequest): {
  ip: string;
  userAgent: string;
} {
  return {
    ip: request.ip || '127.0.0.1',
    userAgent:
      typeof request.headers['user-agent'] === 'string'
        ? request.headers['user-agent'].slice(0, 512)
        : '',
  };
}

async function insertRefreshSession(
  tx: postgres.Sql,
  params: {
    sessaoId: string;
    usuarioId: string;
    organizacaoId: string | null;
    refreshTokenHash: string;
    familiaId: string;
    userAgent: string;
    ip: string;
  },
): Promise<void> {
  await tx`
    INSERT INTO sessoes (
      id, usuario_id, organizacao_id, refresh_token_hash, familia_id, user_agent, ip, expira_em
    )
    VALUES (
      ${params.sessaoId},
      ${params.usuarioId},
      ${params.organizacaoId},
      ${params.refreshTokenHash},
      ${params.familiaId},
      ${params.userAgent},
      ${params.ip},
      NOW() + make_interval(days => ${REFRESH_TTL_DAYS})
    )
  `;
}

function issueAccessAndSetRefreshCookie(
  reply: FastifyReply,
  context: AppSecurityContext,
  params: {
    usuarioId: string;
    papel: UsuarioPapel;
    organizacaoId: string | null;
    sessaoId: string;
    refreshToken: string;
  },
): string {
  const accessToken = signAccessToken(context.env.JWT_ACCESS_SECRET, {
    sub: params.usuarioId,
    papel: params.papel,
    organizacao_id: params.organizacaoId,
    sessao_id: params.sessaoId,
  });

  reply.setCookie(
    REFRESH_COOKIE_NAME,
    params.refreshToken,
    buildAuthCookieOptions(context.env, REFRESH_MAX_AGE_SECONDS, REFRESH_COOKIE_PATH),
  );

  return accessToken;
}

/**
 * Registers human authentication routes under /api/v1/auth/*:
 * login (Argon2id + 15m JWT + refresh cookie), refresh (familia_id reuse detection),
 * logout, invite acceptance, and /me.
 */
export async function registerAuthRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime, env } = context;
  const authBodyLimit = Math.min(env.BODY_LIMIT_BYTES, AUTH_ROUTE_BODY_LIMIT_BYTES);
  const enforceLoginClientLimit = createClientRateLimitPreHandler(
    app,
    context.metrics,
    AUTH_LOGIN_CLIENT_RATE_LIMIT,
  );

  app.post(
    '/api/v1/auth/login',
    {
      bodyLimit: authBodyLimit,
      config: { rateLimit: AUTH_LOGIN_RATE_LIMIT },
      preHandler: enforceLoginClientLimit,
    },
    async (request, reply) => {
      const input = loginInputSchema.parse(request.body);
      const lookupRows = await dbRuntime.sql<LoginLookupRow[]>`
        SELECT * FROM fn_lookup_usuario_login(${input.email})
      `;
      const lookup = lookupRows[0];

      if (!lookup || !lookup.ativo) {
        throw new ApiHttpError(401, 'UNAUTHORIZED', 'Invalid email or password');
      }

      const validPassword = await verifyPassword(input.senha, lookup.senha_hash);
      if (!validPassword) {
        throw new ApiHttpError(401, 'UNAUTHORIZED', 'Invalid email or password');
      }

      if (lookup.papel !== 'super_admin' && lookup.organizacao_status === 'suspensa') {
        throw new ApiHttpError(
          403,
          'ORG_SUSPENDED',
          'Organization is suspended. Contact platform support.',
        );
      }

      const sessaoId = generateUuidV7();
      const familiaId = generateUuidV7();
      const refreshToken = generateOpaqueToken(32);
      const refreshTokenHash = sha256Hex(refreshToken);
      const client = extractClientMeta(request);

      const runInTx = async (tx: postgres.Sql) => {
        const userRows = await tx<UsuarioDbRow[]>`
          SELECT id, organizacao_id, nome, email, papel, locale, ativo, criado_em, atualizado_em
          FROM usuarios
          WHERE id = ${lookup.usuario_id}
          LIMIT 1
        `;
        const userRow = userRows[0];
        if (!userRow || !userRow.ativo) {
          throw new ApiHttpError(401, 'UNAUTHORIZED', 'Invalid email or password');
        }

        await insertRefreshSession(tx, {
          sessaoId,
          usuarioId: userRow.id,
          organizacaoId: userRow.organizacao_id,
          refreshTokenHash,
          familiaId,
          userAgent: client.userAgent,
          ip: client.ip,
        });

        const unitRows =
          userRow.papel === 'super_admin'
            ? []
            : await tx<{ unidade_id: string }[]>`
                SELECT unidade_id FROM usuario_unidades WHERE usuario_id = ${userRow.id}
              `;

        const serverNow = await fetchServerNow(tx);
        return {
          usuario: mapUsuarioRow(
            userRow,
            unitRows.map((u) => u.unidade_id),
          ),
          serverNow,
        };
      };

      const result =
        lookup.papel === 'super_admin'
          ? await dbRuntime.withPlatformAdminTransaction(runInTx)
          : await dbRuntime.withTenantTransaction(lookup.organizacao_id!, runInTx);

      const accessToken = issueAccessAndSetRefreshCookie(reply, context, {
        usuarioId: result.usuario.id,
        papel: result.usuario.papel,
        organizacaoId: result.usuario.organizacao_id,
        sessaoId,
        refreshToken,
      });

      return reply
        .code(200)
        .send(createSuccessEnvelope({ access_token: accessToken, usuario: result.usuario }, result.serverNow));
    },
  );

  app.post(
    '/api/v1/auth/refresh',
    { bodyLimit: authBodyLimit },
    async (request, reply) => {
      const rawRefresh = request.cookies?.[REFRESH_COOKIE_NAME];
      if (typeof rawRefresh !== 'string' || rawRefresh.trim() === '') {
        throw new ApiHttpError(401, 'UNAUTHORIZED', 'Missing refresh token');
      }

      const tokenHash = sha256Hex(rawRefresh.trim());
      const newSessaoId = generateUuidV7();
      const nextRefreshToken = generateOpaqueToken(32);
      const nextRefreshHash = sha256Hex(nextRefreshToken);
      const client = extractClientMeta(request);

      const outcome = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
        const rows = await tx<RefreshLockRow[]>`
          SELECT
            s.id AS sessao_id,
            s.usuario_id,
            s.organizacao_id,
            s.familia_id,
            s.revogada_em,
            (s.expira_em <= NOW()) AS expired,
            u.ativo AS usuario_ativo,
            u.papel,
            o.status AS organizacao_status,
            NOW() AS server_now
          FROM sessoes s
          INNER JOIN usuarios u ON u.id = s.usuario_id
          LEFT JOIN organizacoes o ON o.id = s.organizacao_id
          WHERE s.refresh_token_hash = ${tokenHash}
          FOR UPDATE OF s
        `;

        const row = rows[0];
        if (!row) {
          return { kind: 'not_found' as const };
        }

        const serverNow = toIsoString(row.server_now);

        // Reuse of an already-rotated/revoked refresh token revokes the entire familia_id
        // and commits the revocation so any active descendant session is invalidated.
        if (row.revogada_em !== null || row.expired || !row.usuario_ativo) {
          await tx`
            UPDATE sessoes
            SET revogada_em = COALESCE(revogada_em, NOW())
            WHERE familia_id = ${row.familia_id}
          `;
          return { kind: 'revoked' as const, serverNow };
        }

        if (row.papel !== 'super_admin' && row.organizacao_status === 'suspensa') {
          return { kind: 'org_suspended' as const, serverNow };
        }

        await tx`
          UPDATE sessoes
          SET revogada_em = NOW()
          WHERE id = ${row.sessao_id}
        `;

        await insertRefreshSession(tx, {
          sessaoId: newSessaoId,
          usuarioId: row.usuario_id,
          organizacaoId: row.organizacao_id,
          refreshTokenHash: nextRefreshHash,
          familiaId: row.familia_id,
          userAgent: client.userAgent,
          ip: client.ip,
        });

        return {
          kind: 'rotated' as const,
          usuarioId: row.usuario_id,
          papel: row.papel,
          organizacaoId: row.organizacao_id,
          serverNow,
        };
      });

      if (outcome.kind === 'not_found' || outcome.kind === 'revoked') {
        reply.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
        throw new ApiHttpError(
          401,
          'UNAUTHORIZED',
          'Session is invalid, expired, or revoked due to reuse',
        );
      }

      if (outcome.kind === 'org_suspended') {
        throw new ApiHttpError(
          403,
          'ORG_SUSPENDED',
          'Organization is suspended. Session renewal is blocked.',
        );
      }

      const accessToken = issueAccessAndSetRefreshCookie(reply, context, {
        usuarioId: outcome.usuarioId,
        papel: outcome.papel,
        organizacaoId: outcome.organizacaoId,
        sessaoId: newSessaoId,
        refreshToken: nextRefreshToken,
      });

      return reply
        .code(200)
        .send(createSuccessEnvelope({ access_token: accessToken }, outcome.serverNow));
    },
  );

  app.post(
    '/api/v1/auth/logout',
    { bodyLimit: authBodyLimit },
    async (request, reply) => {
      const rawRefresh = request.cookies?.[REFRESH_COOKIE_NAME];
      const serverNow = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
        if (typeof rawRefresh === 'string' && rawRefresh.trim() !== '') {
          const tokenHash = sha256Hex(rawRefresh.trim());
          const rows = await tx<{ familia_id: string }[]>`
            SELECT familia_id FROM sessoes WHERE refresh_token_hash = ${tokenHash} LIMIT 1
          `;
          const familiaId = rows[0]?.familia_id;
          if (familiaId) {
            await tx`
              UPDATE sessoes
              SET revogada_em = COALESCE(revogada_em, NOW())
              WHERE familia_id = ${familiaId}
            `;
          }
        }
        return fetchServerNow(tx);
      });

      reply.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
      return reply.code(200).send(createSuccessEnvelope({ ok: true }, serverNow));
    },
  );

  app.post(
    '/api/v1/auth/convites/aceitar',
    { bodyLimit: authBodyLimit },
    async (request, reply) => {
      const input = aceitarConviteInputSchema.parse(request.body);
      const tokenHash = sha256Hex(input.token);
      const senhaHash = await hashPassword(input.senha);
      const usuarioId = generateUuidV7();
      const sessaoId = generateUuidV7();
      const familiaId = generateUuidV7();
      const refreshToken = generateOpaqueToken(32);
      const refreshTokenHash = sha256Hex(refreshToken);
      const client = extractClientMeta(request);

      const result = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
        const inviteRows = await tx<InviteLockRow[]>`
          SELECT
            c.id,
            c.organizacao_id,
            c.email,
            c.papel,
            c.expira_em,
            c.aceito_em,
            (c.expira_em <= NOW()) AS expired,
            o.status AS org_status,
            NOW() AS server_now
          FROM convites_organizacao c
          INNER JOIN organizacoes o ON o.id = c.organizacao_id
          WHERE c.token_hash = ${tokenHash}
          FOR UPDATE OF c
        `;
        const invite = inviteRows[0];
        if (!invite) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Invite not found');
        }
        if (invite.aceito_em !== null) {
          throw new ApiHttpError(409, 'VALIDATION_ERROR', 'Invite already used');
        }
        if (invite.expired) {
          throw new ApiHttpError(410, 'TOKEN_EXPIRED', 'Invite expired');
        }
        if (invite.org_status === 'suspensa') {
          throw new ApiHttpError(403, 'ORG_SUSPENDED', 'Organization is suspended');
        }

        let userRow: UsuarioDbRow;
        try {
          const insertedUsers = await tx<UsuarioDbRow[]>`
            INSERT INTO usuarios (
              id, organizacao_id, nome, email, senha_hash, papel, ativo
            )
            VALUES (
              ${usuarioId},
              ${invite.organizacao_id},
              ${input.nome},
              ${invite.email.toLowerCase()},
              ${senhaHash},
              ${invite.papel},
              true
            )
            RETURNING id, organizacao_id, nome, email, papel, locale, ativo, criado_em, atualizado_em
          `;
          userRow = insertedUsers[0]!;
        } catch (error) {
          if (extractPgCode(error) === '23505') {
            throw new ApiHttpError(
              409,
              'VALIDATION_ERROR',
              'A user with this email already exists',
            );
          }
          throw error;
        }

        await tx`
          UPDATE convites_organizacao
          SET aceito_em = NOW()
          WHERE id = ${invite.id}
        `;

        await insertRefreshSession(tx, {
          sessaoId,
          usuarioId: userRow.id,
          organizacaoId: userRow.organizacao_id,
          refreshTokenHash,
          familiaId,
          userAgent: client.userAgent,
          ip: client.ip,
        });

        return {
          usuario: mapUsuarioRow(userRow, []),
          serverNow: toIsoString(invite.server_now),
        };
      });

      const accessToken = issueAccessAndSetRefreshCookie(reply, context, {
        usuarioId: result.usuario.id,
        papel: result.usuario.papel,
        organizacaoId: result.usuario.organizacao_id,
        sessaoId,
        refreshToken,
      });

      return reply
        .code(201)
        .send(createSuccessEnvelope({ access_token: accessToken, usuario: result.usuario }, result.serverNow));
    },
  );

  app.get('/api/v1/auth/me', async (request, reply) => {
    const human = await authenticateHuman(request, context);

    const runInTx = async (tx: postgres.Sql) => {
      const userRows = await tx<UsuarioDbRow[]>`
        SELECT id, organizacao_id, nome, email, papel, locale, ativo, criado_em, atualizado_em
        FROM usuarios
        WHERE id = ${human.usuarioId}
        LIMIT 1
      `;
      const userRow = userRows[0];
      if (!userRow) {
        throw new ApiHttpError(401, 'UNAUTHORIZED', 'User not found');
      }

      let organizacao: OrganizacaoResumoDto | null = null;
      if (human.organizacaoId) {
        const orgRows = await tx<OrganizacaoResumoDto[]>`
          SELECT id, nome, slug
          FROM organizacoes
          WHERE id = ${human.organizacaoId}
          LIMIT 1
        `;
        const orgRow = orgRows[0];
        if (!orgRow) {
          throw new ApiHttpError(401, 'UNAUTHORIZED', 'Organization not found');
        }
        organizacao = {
          id: orgRow.id,
          nome: orgRow.nome,
          slug: orgRow.slug,
        };
      }

      let unitRows: UnidadeDbRow[] = [];
      if (human.papel === 'org_admin') {
        unitRows = await tx<UnidadeDbRow[]>`
          SELECT * FROM unidades ORDER BY nome ASC
        `;
      } else if (human.papel === 'unit_admin' || human.papel === 'attendant') {
        if (human.unidadeIds.length > 0) {
          unitRows = await tx<UnidadeDbRow[]>`
            SELECT * FROM unidades
            WHERE id = ANY(${[...human.unidadeIds]}::uuid[])
            ORDER BY nome ASC
          `;
        }
      }

      const serverNow = await fetchServerNow(tx);
      return {
        usuario: mapUsuarioRow(userRow, human.unidadeIds),
        organizacao,
        unidades: unitRows.map(mapUnidadeRow),
        serverNow,
      };
    };

    const result =
      human.papel === 'super_admin'
        ? await dbRuntime.withPlatformAdminTransaction(runInTx)
        : await dbRuntime.withTenantTransaction(human.organizacaoId!, runInTx);

    return reply
      .code(200)
      .send(
        createSuccessEnvelope(
          {
            usuario: result.usuario,
            organizacao: result.organizacao,
            unidades: result.unidades,
          },
          result.serverNow,
        ),
      );
  });

  app.patch(
    '/api/v1/auth/me/locale',
    { bodyLimit: authBodyLimit },
    async (request, reply) => {
      const human = await authenticateHuman(request, context);
      const input = atualizarMeuLocaleInputSchema.parse(request.body);

      const runInTx = async (tx: postgres.Sql) => {
        const updatedRows = await tx<UsuarioDbRow[]>`
          UPDATE usuarios
          SET locale = ${input.locale}, atualizado_em = NOW()
          WHERE id = ${human.usuarioId}
          RETURNING id, organizacao_id, nome, email, papel, locale, ativo, criado_em, atualizado_em
        `;
        const userRow = updatedRows[0];
        if (!userRow) {
          throw new ApiHttpError(401, 'UNAUTHORIZED', 'User not found');
        }
        const serverNow = await fetchServerNow(tx);
        return {
          usuario: mapUsuarioRow(userRow, human.unidadeIds),
          serverNow,
        };
      };

      const result =
        human.papel === 'super_admin'
          ? await dbRuntime.withPlatformAdminTransaction(runInTx)
          : await dbRuntime.withTenantTransaction(human.organizacaoId!, runInTx);

      return reply
        .code(200)
        .send(
          createSuccessEnvelope({ usuario: result.usuario }, result.serverNow),
        );
    },
  );
}
