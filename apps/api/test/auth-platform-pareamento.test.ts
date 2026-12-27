import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { qflowNotifyPayloadSchema } from '@qflow/contracts';
import {
  CODIGO_SEGURO_ALFABETO,
  getNicheTemplate,
  isCodigoSeguro,
} from '@qflow/domain';
import { parseEnv } from '../src/config/env.js';
import { generateUuidV7 } from '../src/db/schema.js';
import { runPurgeEphemeralsOnce } from '../src/jobs/purge-ephemerals.js';
import { verifyAccessToken } from '../src/security/jwt.js';
import { hashPassword } from '../src/security/password.js';
import { sha256Hex } from '../src/security/tokens.js';
import { buildServer, type AppSecurityContext } from '../src/server.js';
import type { FastifyInstance } from 'fastify';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_FOLDER = path.resolve(__dirname, '../src/db/migrations');
const RLS_SQL_PATH = path.resolve(__dirname, '../src/db/rls.sql');

const SUPERUSER_URL =
  process.env.TEST_POSTGRES_SUPERUSER_URL ??
  'postgres://postgres:qflow_test@127.0.0.1:54329/qflow_test';
const MIGRATOR_URL =
  process.env.TEST_POSTGRES_MIGRATOR_URL ??
  'postgres://qflow_migrator:migrator_pw@127.0.0.1:54329/qflow_test';
const APP_URL =
  process.env.TEST_POSTGRES_APP_URL ??
  'postgres://qflow_app:app_pw@127.0.0.1:54329/qflow_test';

const APP_ORIGIN = 'https://qflow.example.com';
const METRICS_TOKEN = 'metrics-token-secret-1234';

const BASE_ENV = parseEnv({
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: '3000',
  LOG_LEVEL: 'silent',
  BODY_LIMIT_BYTES: '1048576',
  DATABASE_URL: APP_URL,
  QFLOW_PIN_PEPPER_CURRENT: 'pin-pepper-current-at-least-32-bytes-long!',
  QFLOW_TENANT_KEY_CURRENT: 'tenant-key-current-at-least-32-bytes-long!',
  JWT_ACCESS_SECRET: 'jwt-access-secret-at-least-32-bytes-long!!',
  COOKIE_SECRET: 'cookie-secret-must-be-at-least-32-bytes-long!',
  APP_ORIGIN,
  TRUST_PROXY_CIDRS: '127.0.0.1/32,::1/128',
  METRICS_TOKEN,
});

function extractCookieValue(
  setCookieHeader: string | string[] | undefined,
  cookieName: string,
): string | null {
  if (!setCookieHeader) {
    return null;
  }
  const items = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const item of items) {
    const prefix = `${cookieName}=`;
    if (item.startsWith(prefix)) {
      const semi = item.indexOf(';');
      return semi === -1 ? item.slice(prefix.length) : item.slice(prefix.length, semi);
    }
  }
  return null;
}

function findCookieAttributes(
  setCookieHeader: string | string[] | undefined,
  cookieName: string,
): string | null {
  if (!setCookieHeader) {
    return null;
  }
  const items = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return items.find((item) => item.startsWith(`${cookieName}=`)) ?? null;
}

describe('Issue 03: Auth Humana, Plataforma, Organização Multi-Unidade e Pareamento', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let app: FastifyInstance;
  let context: AppSecurityContext;

  const superAdminId = generateUuidV7();
  const superAdminEmail = 'super@qflow.local';
  const superAdminPassword = 'SuperAdmin#Password2026';

  let superAdminAccessToken = '';
  let orgId = '';
  let orgAdminAccessToken = '';
  let orgAdminRefreshCookie = '';
  let orgAdminEmail = 'admin@clinica-alfa.com.br';
  let orgAdminPassword = 'ClinicaAlfa#Password2026';

  let unitSaudeId = '';
  let unitVarejoId = '';
  let unitDiretoId = '';
  let saudeEtapa2Id = '';
  let saudeMesa1Id = '';

  let pairingCodeTv = '';
  let tvDeviceId = '';
  let tvDeviceSecret = '';
  let tvDeviceCookie = '';

  beforeAll(async () => {
    adminSql = postgres(SUPERUSER_URL, { max: 2, onnotice: () => {} });
    await adminSql.unsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qflow_migrator') THEN
          CREATE ROLE qflow_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD 'migrator_pw';
        ELSE
          ALTER ROLE qflow_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD 'migrator_pw';
        END IF;

        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qflow_app') THEN
          CREATE ROLE qflow_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'app_pw';
        ELSE
          ALTER ROLE qflow_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'app_pw';
        END IF;
      END
      $$;
      DROP SCHEMA IF EXISTS drizzle CASCADE;
      DROP SCHEMA IF EXISTS public CASCADE;
      CREATE SCHEMA public;
      ALTER SCHEMA public OWNER TO qflow_migrator;
      GRANT USAGE ON SCHEMA public TO PUBLIC;
      GRANT ALL ON DATABASE qflow_test TO qflow_migrator;
      GRANT ALL ON SCHEMA public TO qflow_migrator;
    `);

    migratorSql = postgres(MIGRATOR_URL, { max: 2, onnotice: () => {} });
    const migratorDb = drizzle(migratorSql);
    await migrate(migratorDb, { migrationsFolder: MIGRATIONS_FOLDER });

    const rlsSql = await readFile(RLS_SQL_PATH, 'utf8');
    await migratorSql.unsafe(rlsSql);

    const superHash = await hashPassword(superAdminPassword);
    await migratorSql`
      INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel, ativo)
      VALUES (${superAdminId}, NULL, 'Super Admin QFlow', ${superAdminEmail}, ${superHash}, 'super_admin', true)
    `;

    const built = await buildServer({ env: BASE_ENV });
    app = built.app;
    context = built.context;
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
  });

  it('1. super_admin platform provisioning, 24h invite resend, and mandatory auditoria_plataforma', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: superAdminEmail, senha: superAdminPassword },
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = loginRes.json();
    superAdminAccessToken = loginBody.data.access_token;
    expect(loginBody.data.usuario.papel).toBe('super_admin');
    expect(loginBody.server_now).toBeDefined();

    const claims = verifyAccessToken(BASE_ENV.JWT_ACCESS_SECRET, superAdminAccessToken);
    expect(claims).not.toBeNull();
    expect(claims!.exp - claims!.iat).toBe(900);

    // Create organization
    const createOrgRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/organizacoes',
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
      payload: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
    });
    expect(createOrgRes.statusCode).toBe(201);
    orgId = createOrgRes.json().data.organizacao.id;

    // List organizations
    const listOrgsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/organizacoes',
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
    });
    expect(listOrgsRes.statusCode).toBe(200);
    expect(listOrgsRes.json().data.organizacoes).toHaveLength(1);

    // Create 24h invite and then resend it (replaces unaccepted invite and records audit)
    const invite1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/platform/organizacoes/${orgId}/convites`,
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
      payload: { email: orgAdminEmail, papel: 'org_admin' },
    });
    expect(invite1Res.statusCode).toBe(201);
    const firstToken = invite1Res.json().data.token_convite as string;
    expect(firstToken.length).toBeGreaterThanOrEqual(32);

    const invite2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/platform/organizacoes/${orgId}/convites`,
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
      payload: { email: orgAdminEmail, papel: 'org_admin' },
    });
    expect(invite2Res.statusCode).toBe(201);
    const secondToken = invite2Res.json().data.token_convite as string;
    expect(secondToken).not.toBe(firstToken);

    // Old replaced invite token is gone -> 404
    const staleAcceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/convites/aceitar',
      payload: {
        token: firstToken,
        nome: 'Gestora Alfa',
        senha: orgAdminPassword,
      },
    });
    expect(staleAcceptRes.statusCode).toBe(404);

    // Query platform audit log with pagination (limite=2)
    const auditPage1 = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/auditoria?limite=2',
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
    });
    expect(auditPage1.statusCode).toBe(200);
    expect(auditPage1.json().data.registros).toHaveLength(2);
    expect(auditPage1.json().data.registros[0].acao).toBe('convite_reenviado');
    expect(auditPage1.json().data.registros[1].acao).toBe('convite_criado');
    const nextCursor = auditPage1.json().data.next_cursor_seq as number;
    expect(nextCursor).toBeTypeOf('number');

    const auditPage2 = await app.inject({
      method: 'GET',
      url: `/api/v1/platform/auditoria?limite=2&cursor_seq=${nextCursor}`,
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
    });
    expect(auditPage2.statusCode).toBe(200);
    expect(auditPage2.json().data.registros).toHaveLength(1);
    expect(auditPage2.json().data.registros[0].acao).toBe('organizacao_criada');
    expect(auditPage2.json().data.next_cursor_seq).toBeNull();

    // Accept valid second invite -> creates org_admin + sets HttpOnly refresh cookie
    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/convites/aceitar',
      payload: {
        token: secondToken,
        nome: 'Gestora Alfa',
        senha: orgAdminPassword,
      },
    });
    expect(acceptRes.statusCode).toBe(201);
    orgAdminAccessToken = acceptRes.json().data.access_token;
    const cookieAttrs = findCookieAttributes(
      acceptRes.headers['set-cookie'],
      'qflow_refresh',
    );
    expect(cookieAttrs).toContain('HttpOnly');
    expect(cookieAttrs).toContain('Secure');
    expect(cookieAttrs).toContain('SameSite=Lax');
    orgAdminRefreshCookie = extractCookieValue(
      acceptRes.headers['set-cookie'],
      'qflow_refresh',
    )!;
    expect(orgAdminRefreshCookie).toBeTruthy();

    // Reusing accepted invite fails (409)
    const reuseInviteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/convites/aceitar',
      payload: {
        token: secondToken,
        nome: 'Outra Pessoa',
        senha: orgAdminPassword,
      },
    });
    expect(reuseInviteRes.statusCode).toBe(409);

    // Expired invite returns 410 TOKEN_EXPIRED
    const expiredRawToken = 'expired-invite-token-test-32bytes-0001';
    await migratorSql`
      INSERT INTO convites_organizacao (
        id, organizacao_id, email, token_hash, papel, expira_em, criado_por_usuario_id
      )
      VALUES (
        ${generateUuidV7()},
        ${orgId},
        'expirado@clinica-alfa.com.br',
        ${sha256Hex(expiredRawToken)},
        'unit_admin',
        NOW() - interval '1 hour',
        ${superAdminId}
      )
    `;
    const expiredAcceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/convites/aceitar',
      payload: {
        token: expiredRawToken,
        nome: 'Expirado',
        senha: orgAdminPassword,
      },
    });
    expect(expiredAcceptRes.statusCode).toBe(410);
    expect(expiredAcceptRes.json().error.code).toBe('TOKEN_EXPIRED');

    // Non-super_admin cannot access /api/v1/platform/*
    const forbiddenPlatformRes = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/organizacoes',
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
    });
    expect(forbiddenPlatformRes.statusCode).toBe(403);
    expect(forbiddenPlatformRes.json().error.code).toBe('FORBIDDEN');
  });

  it('2. refresh token rotation, familia_id reuse revocation, active anti-CSRF, and ORG_SUSPENDED', async () => {
    // Active anti-CSRF blocks cookie-carrying mutations with wrong/missing Origin or Sec-Fetch-Site
    const csrfBadOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        cookie: `qflow_refresh=${orgAdminRefreshCookie}`,
        origin: 'https://attacker.evil.test',
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(csrfBadOrigin.statusCode).toBe(403);

    const csrfCrossSite = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        cookie: `qflow_refresh=${orgAdminRefreshCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(csrfCrossSite.statusCode).toBe(403);

    // Valid refresh rotation
    const refresh1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        cookie: `qflow_refresh=${orgAdminRefreshCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(refresh1Res.statusCode).toBe(200);
    const rotatedCookie = extractCookieValue(
      refresh1Res.headers['set-cookie'],
      'qflow_refresh',
    )!;
    const rotatedAccessToken = refresh1Res.json().data.access_token as string;
    expect(rotatedCookie).not.toBe(orgAdminRefreshCookie);

    // New access token works on GET /auth/me
    const meOk = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${rotatedAccessToken}` },
    });
    expect(meOk.statusCode).toBe(200);

    // Replaying the OLD rotated refresh token triggers full familia_id revocation
    const reuseRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        cookie: `qflow_refresh=${orgAdminRefreshCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(reuseRes.statusCode).toBe(401);
    expect(reuseRes.json().error.code).toBe('UNAUTHORIZED');

    // Descendant rotated refresh cookie AND its access token are now revoked!
    const descendantRefreshRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        cookie: `qflow_refresh=${rotatedCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(descendantRefreshRes.statusCode).toBe(401);

    const revokedMeRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${rotatedAccessToken}` },
    });
    expect(revokedMeRes.statusCode).toBe(401);

    // Re-login with Argon2id (case-insensitive email)
    const reloginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'ADMIN@CLINICA-ALFA.COM.BR', senha: orgAdminPassword },
    });
    expect(reloginRes.statusCode).toBe(200);
    orgAdminAccessToken = reloginRes.json().data.access_token;
    orgAdminRefreshCookie = extractCookieValue(
      reloginRes.headers['set-cookie'],
      'qflow_refresh',
    )!;

    // Suspend organization -> blocks login, refresh, and /auth/me with ORG_SUSPENDED
    const suspendRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/platform/organizacoes/${orgId}/status`,
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
      payload: { status: 'suspensa' },
    });
    expect(suspendRes.statusCode).toBe(200);
    expect(suspendRes.json().data.organizacao.status).toBe('suspensa');

    const suspendedLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: orgAdminEmail, senha: orgAdminPassword },
    });
    expect(suspendedLogin.statusCode).toBe(403);
    expect(suspendedLogin.json().error.code).toBe('ORG_SUSPENDED');

    const suspendedRefresh = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        cookie: `qflow_refresh=${orgAdminRefreshCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(suspendedRefresh.statusCode).toBe(403);
    expect(suspendedRefresh.json().error.code).toBe('ORG_SUSPENDED');

    const suspendedMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
    });
    expect(suspendedMe.statusCode).toBe(403);
    expect(suspendedMe.json().error.code).toBe('ORG_SUSPENDED');

    // Reactivate organization -> restores access and records audit
    const reactivateRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/platform/organizacoes/${orgId}/status`,
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
      payload: { status: 'ativa' },
    });
    expect(reactivateRes.statusCode).toBe(200);

    const restoredMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
    });
    expect(restoredMe.statusCode).toBe(200);

    // Logout revokes session family
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        cookie: `qflow_refresh=${orgAdminRefreshCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(logoutRes.statusCode).toBe(200);

    const afterLogoutMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
    });
    expect(afterLogoutMe.statusCode).toBe(401);

    // Login again for next tests
    const freshLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: orgAdminEmail, senha: orgAdminPassword },
    });
    orgAdminAccessToken = freshLogin.json().data.access_token;
  });

  it('3. multi-unit creation applying all 3 Niche Templates (saude, varejo, direto), operational summary, and scoped users', async () => {
    const scenarios = [
      {
        nome: 'Unidade Saúde Centro',
        slug: 'saude-centro',
        template: 'saude' as const,
      },
      {
        nome: 'Unidade Varejo Norte',
        slug: 'varejo-norte',
        template: 'varejo' as const,
      },
      {
        nome: 'Unidade Direto Sul',
        slug: 'direto-sul',
        template: 'direto' as const,
      },
    ];

    for (const s of scenarios) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/organizacao/unidades',
        headers: { authorization: `Bearer ${orgAdminAccessToken}` },
        payload: {
          nome: s.nome,
          slug: s.slug,
          template_nicho: s.template,
        },
      });
      expect(res.statusCode).toBe(201);
      const data = res.json().data;
      expect(data.unidade.locale).toBe('en');
      const tpl = getNicheTemplate(s.template, data.unidade.locale);

      expect(data.unidade.template_nicho).toBe(s.template);
      expect(data.unidade.modo_multi_etapa).toBe(tpl.modo_multi_etapa);
      expect(data.unidade.modo_privacidade_lgpd).toBe(tpl.modo_privacidade_lgpd);
      expect(data.unidade.dicionario_rotulos).toEqual(tpl.dicionario_rotulos);
      expect(data.etapas).toHaveLength(tpl.etapas.length);
      expect(data.filas.map((f: { prefixo: string }) => f.prefixo)).toEqual(
        tpl.filas_iniciais.map((f) => f.prefixo),
      );
      expect(data.filas[0].obrigatoria).toBe(true);
      expect(data.filas[1].obrigatoria).toBe(true);
      expect(data.filas[0].encaminha_por_padrao).toBe(
        tpl.filas_iniciais[0]!.encaminha_por_padrao,
      );

      const expectedDestinos = tpl.etapas.reduce(
        (sum, e) => sum + e.destinos.length,
        0,
      );
      expect(data.destinos).toHaveLength(expectedDestinos);
      expect(data.mesas).toHaveLength(expectedDestinos);
      expect(data.mesas[0].fila_ids).toHaveLength(tpl.filas_iniciais.length);

      if (s.template === 'saude') {
        unitSaudeId = data.unidade.id;
        saudeEtapa2Id = data.etapas[1].id;
        saudeMesa1Id = data.mesas[0].id;
      } else if (s.template === 'varejo') {
        unitVarejoId = data.unidade.id;
      } else {
        unitDiretoId = data.unidade.id;
      }
    }

    // Create unit_admin scoped ONLY to unitSaudeId
    const unitAdminPassword = 'UnitAdmin#Password2026';
    const createUserRes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/usuarios',
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
      payload: {
        nome: 'Gerente Saúde',
        email: 'gerente.saude@clinica-alfa.com.br',
        senha: unitAdminPassword,
        papel: 'unit_admin',
        unidade_ids: [unitSaudeId],
      },
    });
    expect(createUserRes.statusCode).toBe(201);
    const unitAdminId = createUserRes.json().data.usuario.id as string;
    expect(createUserRes.json().data.usuario.unidade_ids).toEqual([unitSaudeId]);

    const listUsersRes = await app.inject({
      method: 'GET',
      url: '/api/v1/organizacao/usuarios',
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
    });
    expect(listUsersRes.statusCode).toBe(200);
    expect(listUsersRes.json().data.usuarios).toHaveLength(2);

    // unit_admin logs in -> GET /auth/me shows only unitSaudeId
    const unitAdminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'gerente.saude@clinica-alfa.com.br',
        senha: unitAdminPassword,
      },
    });
    expect(unitAdminLogin.statusCode).toBe(200);
    const unitAdminToken = unitAdminLogin.json().data.access_token as string;

    const unitAdminMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${unitAdminToken}` },
    });
    expect(unitAdminMe.statusCode).toBe(200);
    expect(unitAdminMe.json().data.unidades.map((u: { id: string }) => u.id)).toEqual([
      unitSaudeId,
    ]);

    // unit_admin cannot manage unassigned unitVarejoId (403 FORBIDDEN)
    const crossUnitRes = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unitVarejoId}/dispositivos`,
      headers: { authorization: `Bearer ${unitAdminToken}` },
    });
    expect(crossUnitRes.statusCode).toBe(403);

    // Cannot deactivate last active org_admin
    const orgUsers = listUsersRes.json().data.usuarios as { id: string; papel: string }[];
    const orgAdminUserId = orgUsers.find((u) => u.papel === 'org_admin')!.id;
    const deactivateLastOrgAdmin = await app.inject({
      method: 'PATCH',
      url: `/api/v1/organizacao/usuarios/${orgAdminUserId}`,
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
      payload: { ativo: false },
    });
    expect(deactivateLastOrgAdmin.statusCode).toBe(409);

    // Deactivating unit_admin immediately revokes their active session
    const deactivateUnitAdmin = await app.inject({
      method: 'PATCH',
      url: `/api/v1/organizacao/usuarios/${unitAdminId}`,
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
      payload: { ativo: false },
    });
    expect(deactivateUnitAdmin.statusCode).toBe(200);

    const revokedUnitAdminMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${unitAdminToken}` },
    });
    expect(revokedUnitAdminMe.statusCode).toBe(401);

    // Verify GET /organizacao/unidades computes non-zero operational summary counts
    const summaryExpId = generateUuidV7();
    const summaryFilaRows = await migratorSql<{ id: string }[]>`
      SELECT id FROM filas WHERE unidade_id = ${unitSaudeId} LIMIT 1
    `;
    const summaryEtapaRows = await migratorSql<{ id: string }[]>`
      SELECT id FROM etapas WHERE unidade_id = ${unitSaudeId} ORDER BY ordem ASC LIMIT 1
    `;
    const summaryDestinoRows = await migratorSql<{ id: string }[]>`
      SELECT id FROM destinos WHERE etapa_id = ${summaryEtapaRows[0]!.id} LIMIT 1
    `;
    const todayOpRows = await migratorSql<{ data_op: string }[]>`
      SELECT ((NOW() AT TIME ZONE timezone) - hora_virada_expediente::interval)::date::text AS data_op
      FROM unidades WHERE id = ${unitSaudeId}
    `;
    await migratorSql`
      INSERT INTO expedientes (id, organizacao_id, unidade_id, data_operacional, status)
      VALUES (${summaryExpId}, ${orgId}, ${unitSaudeId}, ${todayOpRows[0]!.data_op}, 'aberto')
    `;
    const s1Id = generateUuidV7();
    const s2Id = generateUuidV7();
    await migratorSql`
      INSERT INTO senhas (id, organizacao_id, unidade_id, expediente_id, fila_id, codigo, numero_sequencial, peso_herdado, codigo_verificador)
      VALUES
        (${s1Id}, ${orgId}, ${unitSaudeId}, ${summaryExpId}, ${summaryFilaRows[0]!.id}, 'E-001', 1, 3, '2A3B'),
        (${s2Id}, ${orgId}, ${unitSaudeId}, ${summaryExpId}, ${summaryFilaRows[0]!.id}, 'E-002', 2, 3, '4C5D')
    `;
    await migratorSql`
      INSERT INTO passagens (id, organizacao_id, unidade_id, expediente_id, senha_id, fila_id, etapa_id, destino_id, ordem, estado, mesa_id)
      VALUES
        (${generateUuidV7()}, ${orgId}, ${unitSaudeId}, ${summaryExpId}, ${s1Id}, ${summaryFilaRows[0]!.id}, ${summaryEtapaRows[0]!.id}, ${summaryDestinoRows[0]!.id}, 1, 'esperando', NULL),
        (${generateUuidV7()}, ${orgId}, ${unitSaudeId}, ${summaryExpId}, ${s2Id}, ${summaryFilaRows[0]!.id}, ${summaryEtapaRows[0]!.id}, ${summaryDestinoRows[0]!.id}, 1, 'em_atendimento', ${saudeMesa1Id})
    `;
    await migratorSql`
      UPDATE mesas SET status = 'aberta' WHERE id = ${saudeMesa1Id}
    `;

    // GET /organizacao/unidades returns 1-line summary per unit
    const summaryRes = await app.inject({
      method: 'GET',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
    });
    expect(summaryRes.statusCode).toBe(200);
    const unidadesSummary = summaryRes.json().data.unidades as Array<{
      id: string;
      expediente_status: string | null;
      aguardando_count: number;
      em_atendimento_count: number;
      mesas_abertas: number;
      dispositivos_offline: number;
    }>;
    expect(unidadesSummary).toHaveLength(3);
    const saudeSummary = unidadesSummary.find((u) => u.id === unitSaudeId)!;
    expect(saudeSummary).toMatchObject({
      expediente_status: 'aberto',
      aguardando_count: 1,
      em_atendimento_count: 1,
      mesas_abertas: 1,
      dispositivos_offline: 0,
    });
  });

  it('4. device pairing (totem, tv, station, noc), one-time device_secret, heartbeat, refresh & instant revocation', async () => {
    // Initiate pairing code for TV
    const initRes = await app.inject({
      method: 'POST',
      url: '/api/v1/pareamento/iniciar',
    });
    expect(initRes.statusCode).toBe(201);
    pairingCodeTv = initRes.json().data.codigo as string;
    expect(isCodigoSeguro(pairingCodeTv, 6)).toBe(true);
    for (const ch of pairingCodeTv) {
      expect(CODIGO_SEGURO_ALFABETO).toContain(ch);
    }

    // Status before confirmation is pendente
    const pendingStatus = await app.inject({
      method: 'GET',
      url: `/api/v1/pareamento/${pairingCodeTv.toLowerCase()}/status`,
    });
    expect(pendingStatus.statusCode).toBe(200);
    expect(pendingStatus.json().data).toMatchObject({
      codigo: pairingCodeTv,
      status: 'pendente',
      dispositivo: null,
      device_secret: null,
    });

    // Reject mesa_padrao_id on non-station and escopos on non-tv
    const invalidMesaRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitSaudeId}/dispositivos`,
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
      payload: {
        codigo: pairingCodeTv,
        tipo: 'tv',
        apelido: 'TV Inválida',
        mesa_padrao_id: saudeMesa1Id,
      },
    });
    expect(invalidMesaRes.statusCode).toBe(400);

    // Confirm TV pairing with etapa escopo
    const confirmTvRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitSaudeId}/dispositivos`,
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
      payload: {
        codigo: pairingCodeTv,
        tipo: 'tv',
        apelido: 'TV Recepção Principal',
        escopos: [{ etapa_id: saudeEtapa2Id }],
      },
    });
    expect(confirmTvRes.statusCode).toBe(201);
    tvDeviceId = confirmTvRes.json().data.dispositivo.id;
    expect(confirmTvRes.json().data.dispositivo.escopos).toHaveLength(1);

    // First status poll delivers device_secret + HttpOnly qflow_device cookie ONCE
    const claim1Res = await app.inject({
      method: 'GET',
      url: `/api/v1/pareamento/${pairingCodeTv}/status`,
    });
    expect(claim1Res.statusCode).toBe(200);
    tvDeviceSecret = claim1Res.json().data.device_secret as string;
    expect(tvDeviceSecret).toBeTruthy();
    expect(claim1Res.json().data.status).toBe('pareado');
    expect(claim1Res.json().data.dispositivo.id).toBe(tvDeviceId);
    tvDeviceCookie = extractCookieValue(
      claim1Res.headers['set-cookie'],
      'qflow_device',
    )!;
    expect(tvDeviceCookie).toBe(tvDeviceSecret);
    expect(
      findCookieAttributes(claim1Res.headers['set-cookie'], 'qflow_device'),
    ).toContain('Path=/api/v1');

    // Second status poll MUST NOT deliver device_secret again
    const claim2Res = await app.inject({
      method: 'GET',
      url: `/api/v1/pareamento/${pairingCodeTv}/status`,
    });
    expect(claim2Res.statusCode).toBe(200);
    expect(claim2Res.json().data.status).toBe('pareado');
    expect(claim2Res.json().data.device_secret).toBeNull();
    expect(claim2Res.headers['set-cookie']).toBeUndefined();

    // Heartbeat via HttpOnly cookie (with anti-CSRF headers) updates ultimo_heartbeat_em
    const hbRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/heartbeat',
      headers: {
        cookie: `qflow_device=${tvDeviceCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
      payload: { versao_app: '1.0.0' },
    });
    expect(hbRes.statusCode).toBe(200);
    expect(hbRes.json().data.ok).toBe(true);
    expect(hbRes.json().data.ultimo_heartbeat_em).toBeTruthy();

    // Throttled second heartbeat within 60s succeeds cleanly and keeps device online
    // even if persisted ultimo_heartbeat_em in DB is older than 45s
    await migratorSql`
      UPDATE dispositivos_pareados
      SET ultimo_heartbeat_em = NOW() - interval '50 seconds'
      WHERE id = ${tvDeviceId}
    `;
    const hb2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/heartbeat',
      headers: {
        'x-device-secret': tvDeviceSecret,
      },
    });
    expect(hb2Res.statusCode).toBe(200);

    const summaryWhileThrottled = await app.inject({
      method: 'GET',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
    });
    const saudeWhileThrottled = (
      summaryWhileThrottled.json().data.unidades as Array<{
        id: string;
        dispositivos_offline: number;
      }>
    ).find((u) => u.id === unitSaudeId)!;
    expect(saudeWhileThrottled.dispositivos_offline).toBe(0);

    // Device session refresh renews qflow_device cookie without human login
    const devRefreshRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/sessao/refresh',
      headers: {
        cookie: `qflow_device=${tvDeviceCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(devRefreshRes.statusCode).toBe(200);
    expect(extractCookieValue(devRefreshRes.headers['set-cookie'], 'qflow_device')).toBe(
      tvDeviceSecret,
    );

    // Update TV apelido and clear escopos via PATCH /dispositivos/:id
    const patchTvRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unitSaudeId}/dispositivos/${tvDeviceId}`,
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
      payload: { apelido: 'TV Recepção Atualizada', escopos: [] },
    });
    expect(patchTvRes.statusCode).toBe(200);
    expect(patchTvRes.json().data.dispositivo.apelido).toBe('TV Recepção Atualizada');
    expect(patchTvRes.json().data.dispositivo.escopos).toHaveLength(0);

    // Also pair station (with mesa_padrao_id), totem, and noc
    let totemCode = '';
    let totemSecret = '';
    for (const cfg of [
      { tipo: 'station', apelido: 'Estação Mesa 01', mesa_padrao_id: saudeMesa1Id },
      { tipo: 'totem', apelido: 'Totem Entrada' },
      { tipo: 'noc', apelido: 'Monitor NOC Coordenação' },
    ] as const) {
      const init = await app.inject({ method: 'POST', url: '/api/v1/pareamento/iniciar' });
      expect(init.statusCode).toBe(201);
      const code = init.json().data.codigo as string;
      const confirm = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unitSaudeId}/dispositivos`,
        headers: { authorization: `Bearer ${orgAdminAccessToken}` },
        payload: { codigo: code, ...cfg },
      });
      expect(confirm.statusCode).toBe(201);
      expect(confirm.json().data.dispositivo.tipo).toBe(cfg.tipo);
      if (cfg.tipo === 'totem') {
        totemCode = code;
        const claimTotem = await app.inject({
          method: 'GET',
          url: `/api/v1/pareamento/${totemCode}/status`,
        });
        expect(claimTotem.statusCode).toBe(200);
        totemSecret = claimTotem.json().data.device_secret as string;
      }
    }

    // ORG_SUSPENDED blocks device heartbeat, session refresh, and pairing status claim
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/platform/organizacoes/${orgId}/status`,
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
      payload: { status: 'suspensa' },
    });
    const suspendedTotemHb = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/heartbeat',
      headers: { 'x-device-secret': totemSecret },
    });
    expect(suspendedTotemHb.statusCode).toBe(403);
    expect(suspendedTotemHb.json().error.code).toBe('ORG_SUSPENDED');

    const suspendedPairClaim = await app.inject({
      method: 'GET',
      url: `/api/v1/pareamento/${totemCode}/status`,
    });
    expect(suspendedPairClaim.statusCode).toBe(403);
    expect(suspendedPairClaim.json().error.code).toBe('ORG_SUSPENDED');

    await app.inject({
      method: 'PATCH',
      url: `/api/v1/platform/organizacoes/${orgId}/status`,
      headers: { authorization: `Bearer ${superAdminAccessToken}` },
      payload: { status: 'ativa' },
    });

    // Listen on PostgreSQL LISTEN/NOTIFY channel for device_revoked
    const receivedNotifications: string[] = [];
    let resolveRevoked!: () => void;
    const revokedNotificationPromise = new Promise<void>((resolve) => {
      resolveRevoked = resolve;
    });
    const unsubscribeListen = context.dbRuntime.onListenNotification((payload) => {
      receivedNotifications.push(payload);
      const parsed = JSON.parse(payload) as { tipo?: string; dispositivo_id?: string };
      if (parsed.tipo === 'device_revoked' && parsed.dispositivo_id === tvDeviceId) {
        resolveRevoked();
      }
    });

    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/unidades/${unitSaudeId}/dispositivos/${tvDeviceId}`,
      headers: { authorization: `Bearer ${orgAdminAccessToken}` },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json().data.dispositivo.revogado_em).not.toBeNull();

    // Wait up to 1s for LISTEN connection to receive the committed NOTIFY
    await Promise.race([
      revokedNotificationPromise,
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ]);
    unsubscribeListen();
    expect(
      receivedNotifications.some((raw) => {
        const parsed = qflowNotifyPayloadSchema.parse(JSON.parse(raw));
        return parsed.tipo === 'device_revoked' && parsed.dispositivo_id === tvDeviceId;
      }),
    ).toBe(true);

    // Revoked device immediately fails heartbeat, sessao/refresh, and status poll with DEVICE_REVOKED
    const revokedHb = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/heartbeat',
      headers: { 'x-device-secret': tvDeviceSecret },
    });
    expect(revokedHb.statusCode).toBe(401);
    expect(revokedHb.json().error.code).toBe('DEVICE_REVOKED');

    const revokedRefresh = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/sessao/refresh',
      headers: {
        cookie: `qflow_device=${tvDeviceCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(revokedRefresh.statusCode).toBe(401);
    expect(revokedRefresh.json().error.code).toBe('DEVICE_REVOKED');

    const revokedStatus = await app.inject({
      method: 'GET',
      url: `/api/v1/pareamento/${pairingCodeTv}/status`,
    });
    expect(revokedStatus.statusCode).toBe(401);
    expect(revokedStatus.json().error.code).toBe('DEVICE_REVOKED');
  });

  it('5. anti-NAT rate limiting (trusted proxy XFF vs spoofed XFF, IP+email) and purge-ephemerals job', async () => {
    // /pareamento/iniciar allows 10 req/10min per client IP.
    // Request from trusted proxy (127.0.0.1) with X-Forwarded-For: 203.0.113.10
    for (let i = 0; i < 10; i++) {
      const ok = await app.inject({
        method: 'POST',
        url: '/api/v1/pareamento/iniciar',
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      expect(ok.statusCode).toBe(201);
    }

    const blockedNatClient = await app.inject({
      method: 'POST',
      url: '/api/v1/pareamento/iniciar',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.10' },
    });
    expect(blockedNatClient.statusCode).toBe(429);
    expect(blockedNatClient.json().error.code).toBe('RATE_LIMITED');
    expect(blockedNatClient.json().server_now).toBeDefined();

    // Different client behind the same trusted proxy is NOT blocked
    const otherClientOk = await app.inject({
      method: 'POST',
      url: '/api/v1/pareamento/iniciar',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.11' },
    });
    expect(otherClientOk.statusCode).toBe(201);

    // Untrusted remoteAddress cannot spoof X-Forwarded-For to bypass IP rate limit
    for (let i = 0; i < 10; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/pareamento/iniciar',
        remoteAddress: '198.51.100.55',
        headers: { 'x-forwarded-for': `198.51.100.${100 + i}` },
      });
      expect(res.statusCode).toBe(201);
    }
    const spoofBlocked = await app.inject({
      method: 'POST',
      url: '/api/v1/pareamento/iniciar',
      remoteAddress: '198.51.100.55',
      headers: { 'x-forwarded-for': '198.51.100.250' },
    });
    expect(spoofBlocked.statusCode).toBe(429);

    // /auth/login anti-NAT composite key (IP + lower(email))
    for (let i = 0; i < 10; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '192.0.2.50' },
        payload: { email: 'alice@nat-corp.example', senha: 'wrong-password-123' },
      });
      expect(res.statusCode).toBe(401);
    }
    const aliceBlocked = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '192.0.2.50' },
      payload: { email: 'ALICE@NAT-CORP.EXAMPLE', senha: 'wrong-password-123' },
    });
    expect(aliceBlocked.statusCode).toBe(429);

    // Bob behind the exact same NAT IP (192.0.2.50) can still log in!
    const bobAllowed = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '192.0.2.50' },
      payload: { email: orgAdminEmail, senha: orgAdminPassword },
    });
    expect(bobAllowed.statusCode).toBe(200);

    // Client-scoped ceiling (30/10 min per IP) stops password spraying across fresh e-mails
    // from the same source IP even though each e-mail has its own untouched bucket.
    let sprayBlocked = 0;
    let sprayBlockedMax: number | undefined;
    for (let i = 0; i < 25; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '192.0.2.50' },
        payload: { email: `spray-${i}@example.invalid`, senha: 'WrongPass123!' },
      });
      if (res.statusCode === 429) {
        sprayBlocked += 1;
        sprayBlockedMax ??= res.json().error.details.max as number;
      } else {
        expect(res.statusCode).toBe(401);
      }
    }
    expect(sprayBlocked).toBeGreaterThanOrEqual(5);
    expect(sprayBlockedMax).toBe(30);

    // Auth routes enforce tighter 16 KiB bodyLimit -> 413
    const oversizedAuthRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        email: orgAdminEmail,
        senha: 'x'.repeat(20_000),
      }),
    });
    expect(oversizedAuthRes.statusCode).toBe(413);
    expect(oversizedAuthRes.json().error.code).toBe('VALIDATION_ERROR');

    // /metrics records rate-limited counter
    const metricsRes = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: `Bearer ${METRICS_TOKEN}` },
    });
    expect(metricsRes.statusCode).toBe(200);
    expect(metricsRes.body).toContain('qflow_http_rate_limited_total');

    // Purge job cleans expired ephemerals and nullifies expired senhas.token_publico
    const expId = generateUuidV7();
    const filaRows = await migratorSql<{ id: string }[]>`
      SELECT id FROM filas WHERE unidade_id = ${unitDiretoId} LIMIT 1
    `;
    const filaId = filaRows[0]!.id;
    const senhaExpiredTokId = generateUuidV7();
    const senhaActiveTokId = generateUuidV7();

    await migratorSql`
      INSERT INTO expedientes (id, organizacao_id, unidade_id, data_operacional, status)
      VALUES (${expId}, ${orgId}, ${unitDiretoId}, '2026-12-09', 'encerrado')
    `;
    await migratorSql`
      INSERT INTO senhas (
        id, organizacao_id, unidade_id, expediente_id, fila_id,
        codigo, numero_sequencial, peso_herdado, codigo_verificador,
        token_publico, token_expira_em
      )
      VALUES
        (${senhaExpiredTokId}, ${orgId}, ${unitDiretoId}, ${expId}, ${filaId}, 'E-001', 1, 3, '2A3B', 'expired-pub-token-01', NOW() - interval '3 hours'),
        (${senhaActiveTokId}, ${orgId}, ${unitDiretoId}, ${expId}, ${filaId}, 'E-002', 2, 3, '4C5D', 'active-pub-token-02', NOW() + interval '2 hours')
    `;

    const expiredPairId = generateUuidV7();
    await migratorSql`
      INSERT INTO codigos_pareamento (id, codigo, status, expira_em)
      VALUES (${expiredPairId}, 'ZZ9988', 'pendente', NOW() - interval '15 minutes')
    `;
    await migratorSql`
      INSERT INTO chaves_idempotencia (
        id, organizacao_id, ator_chave, metodo, rota, chave, payload_hash, status, expira_em
      )
      VALUES (
        ${generateUuidV7()}, ${orgId}, 'actor-1', 'POST', '/senhas', 'idem-1', 'hash', 'concluida', NOW() - interval '1 hour'
      )
    `;
    const oldSessionId = generateUuidV7();
    await migratorSql`
      INSERT INTO sessoes (
        id, usuario_id, organizacao_id, refresh_token_hash, familia_id, user_agent, ip, expira_em
      )
      VALUES (
        ${oldSessionId}, ${superAdminId}, NULL, 'old-expired-refresh-hash', ${generateUuidV7()}, 'test', '127.0.0.1', NOW() - interval '8 days'
      )
    `;

    const purgeResult = await runPurgeEphemeralsOnce(context.dbRuntime);
    expect(purgeResult.codigos_pareamento_purged).toBeGreaterThanOrEqual(1);
    expect(purgeResult.convites_purged).toBeGreaterThanOrEqual(1);
    expect(purgeResult.chaves_idempotencia_purged).toBeGreaterThanOrEqual(1);
    expect(purgeResult.sessoes_purged).toBeGreaterThanOrEqual(1);
    expect(purgeResult.tokens_publicos_nullified).toBe(1);

    const senhasAfter = await migratorSql<{ id: string; token_publico: string | null }[]>`
      SELECT id, token_publico FROM senhas WHERE expediente_id = ${expId} ORDER BY numero_sequencial
    `;
    expect(senhasAfter).toEqual([
      { id: senhaExpiredTokId, token_publico: null },
      { id: senhaActiveTokId, token_publico: 'active-pub-token-02' },
    ]);
  });
});
