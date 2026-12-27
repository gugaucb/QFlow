import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { generateUuidV7 } from '../src/db/schema.js';
import { signAccessToken } from '../src/security/jwt.js';
import { sha256Hex } from '../src/security/tokens.js';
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

const MIGRATION_FILES = [
  '0000_lonely_callisto.sql',
  '0001_jazzy_mach_iv.sql',
  '0002_handy_shard.sql',
  '0003_perpetual_firebird.sql',
  '0004_system_actor.sql',
  '0005_locale_i18n.sql',
];

async function executeMigrationFile(sql: postgres.Sql, filePath: string): Promise<void> {
  const raw = await readFile(filePath, 'utf8');
  const statements = raw
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const statement of statements) {
    await sql.unsafe(statement);
  }
}

describe('User locale preference (PATCH /api/v1/auth/me/locale) & Unit creation locale default', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let appSql: postgres.Sql;
  let app: FastifyInstance;

  const env = parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: APP_URL,
    QFLOW_PIN_PEPPER_CURRENT: 'pin-pepper-current-at-least-32-bytes-long!',
    QFLOW_TENANT_KEY_CURRENT: 'tenant-key-current-at-least-32-bytes-long!',
    JWT_ACCESS_SECRET: 'jwt-access-secret-at-least-32-bytes-long!!',
    COOKIE_SECRET: 'cookie-secret-must-be-at-least-32-bytes-long!',
    LOG_LEVEL: 'silent',
  });

  const orgAId = generateUuidV7();
  const orgBId = generateUuidV7();
  const userAId = generateUuidV7();
  const userBId = generateUuidV7();
  const superAdminId = generateUuidV7();
  const sessaoAId = generateUuidV7();
  const sessaoBId = generateUuidV7();
  const sessaoSuperId = generateUuidV7();

  let tokenA = '';
  let tokenB = '';
  let tokenSuper = '';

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
    appSql = postgres(APP_URL, { max: 2, onnotice: () => {} });

    for (const file of MIGRATION_FILES) {
      await executeMigrationFile(migratorSql, path.join(MIGRATIONS_FOLDER, file));
    }
    const rlsSql = await readFile(RLS_SQL_PATH, 'utf8');
    await migratorSql.unsafe(rlsSql);

    await migratorSql`
      INSERT INTO organizacoes (id, nome, slug, status)
      VALUES
        (${orgAId}, 'Org Alpha', 'org-alpha', 'ativa'),
        (${orgBId}, 'Org Beta', 'org-beta', 'ativa')
    `;

    await migratorSql`
      INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel, locale, ativo)
      VALUES
        (${userAId}, ${orgAId}, 'Admin Alpha', 'admin@alpha.local', '$argon2id$dummy', 'org_admin', NULL, true),
        (${userBId}, ${orgBId}, 'Admin Beta', 'admin@beta.local', '$argon2id$dummy', 'org_admin', 'es', true),
        (${superAdminId}, NULL, 'Super Admin', 'super@qflow.local', '$argon2id$dummy', 'super_admin', NULL, true)
    `;

    await migratorSql`
      INSERT INTO sessoes (id, usuario_id, organizacao_id, refresh_token_hash, familia_id, user_agent, ip, expira_em)
      VALUES
        (${sessaoAId}, ${userAId}, ${orgAId}, ${sha256Hex('refresh-a')}, ${generateUuidV7()}, 'vitest', '127.0.0.1', NOW() + interval '1 day'),
        (${sessaoBId}, ${userBId}, ${orgBId}, ${sha256Hex('refresh-b')}, ${generateUuidV7()}, 'vitest', '127.0.0.1', NOW() + interval '1 day'),
        (${sessaoSuperId}, ${superAdminId}, NULL, ${sha256Hex('refresh-super')}, ${generateUuidV7()}, 'vitest', '127.0.0.1', NOW() + interval '1 day')
    `;

    tokenA = signAccessToken(env.JWT_ACCESS_SECRET, {
      sub: userAId,
      papel: 'org_admin',
      organizacao_id: orgAId,
      sessao_id: sessaoAId,
    });
    tokenB = signAccessToken(env.JWT_ACCESS_SECRET, {
      sub: userBId,
      papel: 'org_admin',
      organizacao_id: orgBId,
      sessao_id: sessaoBId,
    });
    tokenSuper = signAccessToken(env.JWT_ACCESS_SECRET, {
      sub: superAdminId,
      papel: 'super_admin',
      organizacao_id: null,
      sessao_id: sessaoSuperId,
    });

    const built = await buildServer({ env });
    app = built.app;
    await app.ready();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      appSql?.end({ timeout: 5 }),
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
  });

  it('rejects unauthenticated requests and invalid locale tags', async () => {
    const unauth = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me/locale',
      payload: { locale: 'en' },
    });
    expect(unauth.statusCode).toBe(401);

    for (const invalidLocale of ['fr', 'zh-TW', 'pt_BR', '']) {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/auth/me/locale',
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { locale: invalidLocale },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('updates and clears usuarios.locale for tenant user and reflects immediately in /auth/me without leaking across tenants', async () => {
    for (const targetLocale of ['es', 'zh-CN', 'pt-BR', 'en', null] as const) {
      const patchRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/auth/me/locale',
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { locale: targetLocale },
      });
      expect(patchRes.statusCode).toBe(200);
      const patchBody = patchRes.json();
      expect(typeof patchBody.server_now).toBe('string');
      expect(patchBody.data.usuario.id).toBe(userAId);
      expect(patchBody.data.usuario.locale).toBe(targetLocale);

      const meRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { authorization: `Bearer ${tokenA}` },
      });
      expect(meRes.statusCode).toBe(200);
      expect(meRes.json().data.usuario.locale).toBe(targetLocale);
    }

    // Verify org B user remained untouched ('es')
    const meB = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(meB.statusCode).toBe(200);
    expect(meB.json().data.usuario.locale).toBe('es');

    // Verify strict RLS isolation directly via qflow_app
    await appSql.begin(async (txRaw) => {
      const tx = txRaw as unknown as postgres.Sql;
      await tx`SELECT set_config('app.organizacao_id', ${orgAId}, true)`;
      await tx`SELECT set_config('app.rls_mode', '', true)`;

      const crossUpdate = await tx`
        UPDATE usuarios SET locale = 'zh-CN' WHERE id = ${userBId} RETURNING id
      `;
      expect(crossUpdate).toHaveLength(0);
    });
  });

  it('allows super_admin to persist personal usuarios.locale under platform_admin mode', async () => {
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me/locale',
      headers: { authorization: `Bearer ${tokenSuper}` },
      payload: { locale: 'zh-CN' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().data.usuario.locale).toBe('zh-CN');

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${tokenSuper}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().data.usuario.locale).toBe('zh-CN');
  });

  it('defaults newly created unidades to en when locale is omitted and persists explicit locale', async () => {
    const defaultRes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        nome: 'Unit Default Locale',
        slug: 'unit-default-locale',
        template_nicho: 'direto',
      },
    });
    expect(defaultRes.statusCode).toBe(201);
    expect(defaultRes.json().data.unidade.locale).toBe('en');

    const explicitRes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        nome: 'Unit Chinese Locale',
        slug: 'unit-zh-locale',
        template_nicho: 'saude',
        locale: 'zh-CN',
      },
    });
    expect(explicitRes.statusCode).toBe(201);
    expect(explicitRes.json().data.unidade.locale).toBe('zh-CN');
  });
});
