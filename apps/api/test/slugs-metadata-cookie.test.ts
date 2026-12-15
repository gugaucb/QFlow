import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  deviceSessionRefreshResponseSchema,
  meResponseSchema,
  statusPareamentoResponseSchema,
} from '@qflow/contracts';
import { parseEnv } from '../src/config/env.js';
import { generateUuidV7 } from '../src/db/schema.js';
import { hashPassword } from '../src/security/password.js';
import { buildServer } from '../src/server.js';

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
  METRICS_TOKEN: 'metrics-token-secret-1234',
});

function getSetCookies(
  header: string | string[] | undefined,
): string[] {
  if (!header) {
    return [];
  }
  return Array.isArray(header) ? header : [header];
}

function assertClearedDeviceCookies(
  header: string | string[] | undefined,
  expectSecure: boolean,
): void {
  const items = getSetCookies(header).filter((item) =>
    item.startsWith('qflow_device='),
  );
  expect(items).toHaveLength(2);

  const apiPathCookie = items.find((item) => item.includes('Path=/api/v1'));
  const rootPathCookie = items.find((item) => /Path=\/(?:;|$)/.test(item));
  expect(apiPathCookie).toBeDefined();
  expect(rootPathCookie).toBeDefined();

  for (const item of [apiPathCookie!, rootPathCookie!]) {
    expect(item).toContain('qflow_device=;');
    expect(item).toContain('Max-Age=0');
    expect(item).toContain('HttpOnly');
    expect(item).toContain('SameSite=Lax');
    expect(item).not.toContain('Domain=');
    if (expectSecure) {
      expect(item).toContain('Secure');
    } else {
      expect(item).not.toContain('Secure');
    }
  }
}

describe('Seam 2: Unicidade composta de slug, metadados de Organização/Unidade e endurecimento do cookie qflow_device', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let app: FastifyInstance;

  const superAdminId = generateUuidV7();
  const superAdminEmail = 'super-slug@qflow.local';
  const superAdminPassword = 'SuperAdmin#Password2026';

  let superAdminToken = '';
  let orgAId = '';
  let orgBId = '';
  let orgAAdminToken = '';
  let orgBAdminToken = '';
  let unitAMatrizId = '';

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
      VALUES (${superAdminId}, NULL, 'Super Admin', ${superAdminEmail}, ${superHash}, 'super_admin', true)
    `;

    const built = await buildServer({ env: BASE_ENV });
    app = built.app;
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
  });

  async function provisionOrgAdmin(params: {
    orgId: string;
    email: string;
    nome: string;
    password: string;
  }): Promise<string> {
    const inviteRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platform/organizacoes/${params.orgId}/convites`,
      headers: { authorization: `Bearer ${superAdminToken}` },
      payload: { email: params.email, papel: 'org_admin' },
    });
    expect(inviteRes.statusCode).toBe(201);
    const tokenConvite = inviteRes.json().data.token_convite as string;

    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/convites/aceitar',
      payload: {
        token: tokenConvite,
        nome: params.nome,
        senha: params.password,
      },
    });
    expect(acceptRes.statusCode).toBe(201);
    return acceptRes.json().data.access_token as string;
  }

  it('1. enforces composite (organizacao_id, slug) uniqueness without cross-tenant 23505 leak and normalizes/validates slugs', async () => {
    // Verify physical PostgreSQL constraint uses (organizacao_id, slug) and legacy global constraint is gone
    const constraints = await migratorSql<{ conname: string; cols: string[] }[]>`
      SELECT
        c.conname,
        ARRAY(
          SELECT a.attname
          FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
          ORDER BY k.ord
        ) AS cols
      FROM pg_constraint c
      WHERE c.conrelid = 'public.unidades'::regclass
        AND c.contype = 'u'
    `;
    expect(constraints.some((c) => c.conname === 'unidades_slug_unique')).toBe(false);
    const composite = constraints.find(
      (c) => c.conname === 'uq_unidades_organizacao_slug',
    );
    expect(composite).toBeDefined();
    expect(composite!.cols).toEqual(['organizacao_id', 'slug']);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: superAdminEmail, senha: superAdminPassword },
    });
    expect(loginRes.statusCode).toBe(200);
    superAdminToken = loginRes.json().data.access_token as string;

    // Invalid org slugs rejected with 400 VALIDATION_ERROR
    for (const invalidSlug of ['a', '-bad', 'bad-', 'a--b', 'a'.repeat(64)]) {
      const badOrgRes = await app.inject({
        method: 'POST',
        url: '/api/v1/platform/organizacoes',
        headers: { authorization: `Bearer ${superAdminToken}` },
        payload: { nome: 'Org Inválida', slug: invalidSlug },
      });
      expect(badOrgRes.statusCode).toBe(400);
      expect(badOrgRes.json().error.code).toBe('VALIDATION_ERROR');
    }

    // Create Org A and Org B with mixed-case/padded slugs -> normalized to lowercase
    const orgARes = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/organizacoes',
      headers: { authorization: `Bearer ${superAdminToken}` },
      payload: { nome: 'Clínica Alfa', slug: '  Clinica-Alfa  ' },
    });
    expect(orgARes.statusCode).toBe(201);
    expect(orgARes.json().data.organizacao.slug).toBe('clinica-alfa');
    orgAId = orgARes.json().data.organizacao.id as string;

    const orgBRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/organizacoes',
      headers: { authorization: `Bearer ${superAdminToken}` },
      payload: { nome: 'Clínica Beta', slug: 'Clinica-Beta' },
    });
    expect(orgBRes.statusCode).toBe(201);
    expect(orgBRes.json().data.organizacao.slug).toBe('clinica-beta');
    orgBId = orgBRes.json().data.organizacao.id as string;

    orgAAdminToken = await provisionOrgAdmin({
      orgId: orgAId,
      email: 'admin@alfa.local',
      nome: 'Admin Alfa',
      password: 'OrgAdmin#Password2026',
    });
    orgBAdminToken = await provisionOrgAdmin({
      orgId: orgBId,
      email: 'admin@beta.local',
      nome: 'Admin Beta',
      password: 'OrgAdmin#Password2026',
    });

    // Org A creates Unidade 'Matriz' (normalized -> 'matriz')
    const unitARes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAAdminToken}` },
      payload: {
        nome: 'Unidade Matriz Alfa',
        slug: '  Matriz  ',
        template_nicho: 'saude',
      },
    });
    expect(unitARes.statusCode).toBe(201);
    expect(unitARes.json().data.unidade.slug).toBe('matriz');
    unitAMatrizId = unitARes.json().data.unidade.id as string;

    // Org B ALSO creates Unidade 'matriz' -> 201 (zero cross-tenant 23505 leak)
    const unitBRes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgBAdminToken}` },
      payload: {
        nome: 'Unidade Matriz Beta',
        slug: 'matriz',
        template_nicho: 'direto',
      },
    });
    expect(unitBRes.statusCode).toBe(201);
    expect(unitBRes.json().data.unidade.slug).toBe('matriz');

    // Duplicate slug inside the SAME Organization A returns 409
    const dupSameOrgRes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAAdminToken}` },
      payload: {
        nome: 'Outra Matriz Alfa',
        slug: 'MATRIZ',
        template_nicho: 'varejo',
      },
    });
    expect(dupSameOrgRes.statusCode).toBe(409);
    expect(dupSameOrgRes.json().error.code).toBe('VALIDATION_ERROR');

    // Invalid unit slugs rejected with 400 VALIDATION_ERROR
    for (const invalidSlug of ['x', '-matriz', 'matriz-', 'matriz--1', 'u'.repeat(64)]) {
      const badUnitRes = await app.inject({
        method: 'POST',
        url: '/api/v1/organizacao/unidades',
        headers: { authorization: `Bearer ${orgAAdminToken}` },
        payload: {
          nome: 'Unidade Inválida',
          slug: invalidSlug,
          template_nicho: 'saude',
        },
      });
      expect(badUnitRes.statusCode).toBe(400);
      expect(badUnitRes.json().error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('2. enriches /api/v1/auth/me with organizacao metadata (and null for super_admin)', async () => {
    const superMeRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${superAdminToken}` },
    });
    expect(superMeRes.statusCode).toBe(200);
    const superMe = meResponseSchema.parse(superMeRes.json().data);
    expect(superMe.usuario.papel).toBe('super_admin');
    expect(superMe.organizacao).toBeNull();
    expect(superMe.unidades).toEqual([]);

    const orgAMeRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${orgAAdminToken}` },
    });
    expect(orgAMeRes.statusCode).toBe(200);
    const orgAMe = meResponseSchema.parse(orgAMeRes.json().data);
    expect(orgAMe.organizacao).toEqual({
      id: orgAId,
      nome: 'Clínica Alfa',
      slug: 'clinica-alfa',
    });
    expect(orgAMe.unidades.map((u) => u.slug)).toEqual(['matriz']);

    const orgBMeRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${orgBAdminToken}` },
    });
    expect(orgBMeRes.statusCode).toBe(200);
    const orgBMe = meResponseSchema.parse(orgBMeRes.json().data);
    expect(orgBMe.organizacao).toEqual({
      id: orgBId,
      nome: 'Clínica Beta',
      slug: 'clinica-beta',
    });
  });

  it('3. enriches pairing status & device refresh metadata, restricts qflow_device to Path=/api/v1, and performs dual cleanup on / and /api/v1', async () => {
    const initRes = await app.inject({
      method: 'POST',
      url: '/api/v1/pareamento/iniciar',
    });
    expect(initRes.statusCode).toBe(201);
    const pairingCode = initRes.json().data.codigo as string;

    const confirmRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitAMatrizId}/dispositivos`,
      headers: { authorization: `Bearer ${orgAAdminToken}` },
      payload: {
        codigo: pairingCode,
        tipo: 'tv',
        apelido: 'TV Matriz',
      },
    });
    expect(confirmRes.statusCode).toBe(201);
    const deviceId = confirmRes.json().data.dispositivo.id as string;

    // 1st status poll issues qflow_device with Path=/api/v1 and full context metadata
    const status1Res = await app.inject({
      method: 'GET',
      url: `/api/v1/pareamento/${pairingCode}/status`,
    });
    expect(status1Res.statusCode).toBe(200);
    const status1Data = statusPareamentoResponseSchema.parse(status1Res.json().data);
    expect(status1Data.status).toBe('pareado');
    expect(status1Data.dispositivo).toMatchObject({
      id: deviceId,
      organizacao_slug: 'clinica-alfa',
      organizacao_nome: 'Clínica Alfa',
      unidade_slug: 'matriz',
      unidade_nome: 'Unidade Matriz Alfa',
    });

    const issuedCookies = getSetCookies(status1Res.headers['set-cookie']);
    const issuedDeviceCookie = issuedCookies.find((c) =>
      c.startsWith('qflow_device='),
    );
    expect(issuedDeviceCookie).toBeDefined();
    expect(issuedDeviceCookie).toContain('Path=/api/v1');
    expect(issuedDeviceCookie).not.toContain('Path=/;');
    expect(issuedDeviceCookie).toContain('HttpOnly');
    expect(issuedDeviceCookie).toContain('SameSite=Lax');
    expect(issuedDeviceCookie).toContain('Secure');
    expect(issuedDeviceCookie).not.toContain('Domain=');

    const deviceSecret = status1Data.device_secret!;
    expect(deviceSecret).toBeTruthy();

    // 2nd status poll returns device_secret = null but keeps context metadata
    const status2Res = await app.inject({
      method: 'GET',
      url: `/api/v1/pareamento/${pairingCode}/status`,
    });
    expect(status2Res.statusCode).toBe(200);
    const status2Data = statusPareamentoResponseSchema.parse(status2Res.json().data);
    expect(status2Data.device_secret).toBeNull();
    expect(status2Data.dispositivo).toMatchObject({
      organizacao_slug: 'clinica-alfa',
      organizacao_nome: 'Clínica Alfa',
      unidade_slug: 'matriz',
      unidade_nome: 'Unidade Matriz Alfa',
    });

    // Device session refresh returns enriched context + re-issues cookie with Path=/api/v1
    const refreshRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/sessao/refresh',
      headers: {
        cookie: `qflow_device=${deviceSecret}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(refreshRes.statusCode).toBe(200);
    const refreshData = deviceSessionRefreshResponseSchema.parse(
      refreshRes.json().data,
    );
    expect(refreshData.dispositivo).toMatchObject({
      id: deviceId,
      organizacao_slug: 'clinica-alfa',
      organizacao_nome: 'Clínica Alfa',
      unidade_slug: 'matriz',
      unidade_nome: 'Unidade Matriz Alfa',
    });
    const refreshedCookie = getSetCookies(refreshRes.headers['set-cookie']).find((c) =>
      c.startsWith('qflow_device='),
    );
    expect(refreshedCookie).toContain('Path=/api/v1');
    expect(refreshedCookie).not.toContain('Domain=');

    // Human-auth 401 UNAUTHORIZED (e.g. /auth/refresh without refresh cookie) while carrying a valid qflow_device cookie
    // MUST NOT clear the valid qflow_device cookie
    const humanUnauthWhileDeviceValid = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        cookie: `qflow_device=${deviceSecret}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(humanUnauthWhileDeviceValid.statusCode).toBe(401);
    const clearedOnHumanAuth = getSetCookies(
      humanUnauthWhileDeviceValid.headers['set-cookie'],
    ).filter((c) => c.startsWith('qflow_device='));
    expect(clearedOnHumanAuth).toHaveLength(0);

    // Invalid/expired device credential on sessao/refresh returns 401 and clears both /api/v1 and /
    const invalidRefreshRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/sessao/refresh',
      headers: {
        cookie: 'qflow_device=invalid-expired-secret',
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(invalidRefreshRes.statusCode).toBe(401);
    assertClearedDeviceCookies(invalidRefreshRes.headers['set-cookie'], true);

    // Revoking device while carrying the device's own cookie emits dual cleanup headers
    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/unidades/${unitAMatrizId}/dispositivos/${deviceId}`,
      headers: {
        authorization: `Bearer ${orgAAdminToken}`,
        cookie: `qflow_device=${deviceSecret}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(revokeRes.statusCode).toBe(200);
    assertClearedDeviceCookies(revokeRes.headers['set-cookie'], true);

    // Revoked device requests fail with 401 DEVICE_REVOKED and emit dual cleanup on / and /api/v1
    const revokedRefreshRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/sessao/refresh',
      headers: {
        cookie: `qflow_device=${deviceSecret}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(revokedRefreshRes.statusCode).toBe(401);
    expect(revokedRefreshRes.json().error.code).toBe('DEVICE_REVOKED');
    assertClearedDeviceCookies(revokedRefreshRes.headers['set-cookie'], true);

    const revokedHbRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/heartbeat',
      headers: {
        cookie: `qflow_device=${deviceSecret}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(revokedHbRes.statusCode).toBe(401);
    expect(revokedHbRes.json().error.code).toBe('DEVICE_REVOKED');
    assertClearedDeviceCookies(revokedHbRes.headers['set-cookie'], true);

    const revokedStatusRes = await app.inject({
      method: 'GET',
      url: `/api/v1/pareamento/${pairingCode}/status`,
      headers: {
        cookie: `qflow_device=${deviceSecret}`,
      },
    });
    expect(revokedStatusRes.statusCode).toBe(401);
    expect(revokedStatusRes.json().error.code).toBe('DEVICE_REVOKED');
    assertClearedDeviceCookies(revokedStatusRes.headers['set-cookie'], true);

    // Re-entering /parear (/pareamento/iniciar) with a revoked cookie also clears both paths
    const reinitWithRevokedCookie = await app.inject({
      method: 'POST',
      url: '/api/v1/pareamento/iniciar',
      headers: {
        cookie: `qflow_device=${deviceSecret}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(reinitWithRevokedCookie.statusCode).toBe(201);
    assertClearedDeviceCookies(reinitWithRevokedCookie.headers['set-cookie'], true);
  });
});
