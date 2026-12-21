import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseEnvWithModules } from '../src/modules/compose.js';
import type { QFlowModule } from '../src/modules/types.js';
import { runMigrate } from '../src/cli/migrate.js';
import { generateUuidV7 } from '../src/db/schema.js';
import { hashPassword } from '../src/security/password.js';
import { buildServer, type AppSecurityContext } from '../src/server.js';
import type { FastifyInstance } from 'fastify';

const SUPERUSER_URL =
  process.env.TEST_POSTGRES_SUPERUSER_URL ??
  'postgres://postgres:qflow_test@127.0.0.1:54329/qflow_test';
const MIGRATOR_URL =
  process.env.TEST_POSTGRES_MIGRATOR_URL ??
  'postgres://qflow_migrator:migrator_pw@127.0.0.1:54329/qflow_test';
const APP_URL =
  process.env.TEST_POSTGRES_APP_URL ??
  'postgres://qflow_app:app_pw@127.0.0.1:54329/qflow_test';

const BASE_ENV_RAW = {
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
  APP_ORIGIN: 'https://qflow.example.com',
  TRUST_PROXY_CIDRS: '127.0.0.1/32,::1/128',
  METRICS_TOKEN: 'metrics-token-secret-1234',
} as const;

const SUPER_ADMIN_ID = '0195b3c0-0000-7000-8000-000000000099';

describe('QFlowModule contract: env, migrations/RLS, routes, CSRF/rawBody, static mounts, org hooks/outbox', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let tempRoot = '';
  let moduleMigrationsFolder = '';
  let moduleRlsPath = '';
  let extraStaticDir = '';
  let webDir = '';
  let app: FastifyInstance;
  let context: AppSecurityContext;
  let tempCreated = false;
  let appClosed = false;

  const outboxEvents: Array<{
    tipo: string;
    payload: Record<string, unknown>;
    token: unknown;
  }> = [];
  const hookCalls: string[] = [];
  let onStartCalled = false;
  let onStopCalled = false;

  beforeAll(async () => {
    tempCreated = true;
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'qflow-modules-test-'));
    moduleMigrationsFolder = path.join(tempRoot, 'sample-migrations');
    await fs.mkdir(path.join(moduleMigrationsFolder, 'meta'), { recursive: true });
    await fs.writeFile(
      path.join(moduleMigrationsFolder, '0000_module_records.sql'),
      [
        'CREATE TABLE "module_records" (',
        '\t"id" uuid PRIMARY KEY NOT NULL,',
        '\t"organizacao_id" uuid NOT NULL,',
        '\t"plano" text NOT NULL,',
        '\t"criado_em" timestamp with time zone DEFAULT now() NOT NULL',
        ');',
        '--> statement-breakpoint',
        'CREATE INDEX "idx_module_records_org" ON "module_records" USING btree ("organizacao_id");',
      ].join('\n'),
    );
    await fs.writeFile(
      path.join(moduleMigrationsFolder, 'meta', '_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'postgresql',
        entries: [
          {
            idx: 0,
            version: '7',
            when: 1797685000000,
            tag: '0000_module_records',
            breakpoints: true,
          },
        ],
      }),
    );
    moduleRlsPath = path.join(tempRoot, 'module-records-rls.sql');
    await fs.writeFile(
      moduleRlsPath,
      [
        'ALTER TABLE module_records ENABLE ROW LEVEL SECURITY;',
        'ALTER TABLE module_records FORCE ROW LEVEL SECURITY;',
        'DROP POLICY IF EXISTS module_records_platform_admin ON module_records;',
        'CREATE POLICY module_records_platform_admin ON module_records',
        '  AS PERMISSIVE FOR ALL TO qflow_app',
        "  USING (current_setting('app.rls_mode', true) = 'platform_admin')",
        "  WITH CHECK (current_setting('app.rls_mode', true) = 'platform_admin');",
      ].join('\n'),
    );

    extraStaticDir = path.join(tempRoot, 'site');
    await fs.mkdir(path.join(extraStaticDir, 'assets'), { recursive: true });
    await fs.writeFile(path.join(extraStaticDir, 'index.html'), '<html>site-root</html>');
    await fs.writeFile(path.join(extraStaticDir, 'assets', 'site.js'), 'console.log("site");');

    webDir = path.join(tempRoot, 'web');
    await fs.mkdir(path.join(webDir, 'assets'), { recursive: true });
    await fs.writeFile(path.join(webDir, 'index.html'), '<html>spa-app</html>');
    await fs.writeFile(path.join(webDir, 'assets', 'app-abc123.js'), 'console.log("spa");');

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

    const fakeModuleForMigrate = {
      migrations: {
        folder: moduleMigrationsFolder,
        table: '__qflow_test_module_migrations',
      },
      rls: { sqlPath: moduleRlsPath },
    };
    const migrateResult = await runMigrate({
      databaseUrl: MIGRATOR_URL,
      modules: [fakeModuleForMigrate],
    });
    expect(migrateResult.appliedRls).toBe(true);
    expect(migrateResult.tablesWithForceRls).toBe(25);

    migratorSql = postgres(MIGRATOR_URL, { max: 2, onnotice: () => {} });
    const ledgerRows = await migratorSql<{ table_name: string }[]>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'drizzle' AND table_name = '__qflow_test_module_migrations'
    `;
    expect(ledgerRows).toHaveLength(1);

    const passwordHash = await hashPassword('SuperAdmin#Password2026');
    await migratorSql`
      INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel)
      VALUES (${SUPER_ADMIN_ID}, NULL, 'Root Platform', 'root-modules@qflow.local', ${passwordHash}, 'super_admin')
    `;

    const module: QFlowModule = {
      name: 'test-module',
      envSchema: {
        TEST_MODULE_TOKEN: z.string().min(1),
      },
      routes: async (instance, moduleContext) => {
        instance.get('/api/v1/test-module/info', async () => ({
          module: moduleContext.module.name,
          token: moduleContext.env.TEST_MODULE_TOKEN,
        }));

        instance.post(
          '/api/v1/test-module/webhook',
          { config: { csrfExempt: true, rawBody: true } },
          async (request) => ({
            raw_body: request.rawBody?.toString('utf8') ?? null,
            parsed: request.body,
          }),
        );

        instance.post('/api/v1/test-module/protected', async () => ({
          ok: true,
        }));
      },
      staticMounts: [
        {
          rootDir: extraStaticDir,
          urlPrefix: '/',
          spaFallback: false,
        },
      ],
      organization: {
        beforeCreate: async (input, { tx, organizacaoId }) => {
          hookCalls.push(`before:${input.slug}`);
          await tx`
            INSERT INTO module_records (id, organizacao_id, plano)
            VALUES (${generateUuidV7()}, ${organizacaoId}, 'pro')
          `;
          return { plano: 'pro' };
        },
        afterCreate: async (event) => {
          hookCalls.push(`after:${event.slug}`);
        },
      },
      outboxHandlers: {
        organizacao_criada: async (event, moduleContext) => {
          outboxEvents.push({
            tipo: event.tipo,
            payload: event.payload,
            token: moduleContext.env.TEST_MODULE_TOKEN,
          });
        },
      },
      onStart: () => {
        onStartCalled = true;
      },
      onStop: () => {
        onStopCalled = true;
      },
    };

    const env = parseEnvWithModules(
      {
        ...BASE_ENV_RAW,
        WEB_DIST_DIR: webDir,
        WEB_APP_BASE_PATH: '/app',
        TEST_MODULE_TOKEN: 'module-secret-token',
      },
      [module],
    );

    const built = await buildServer({
      env,
      modules: [module],
    });
    app = built.app;
    context = built.context;
  }, 30_000);

  afterAll(async () => {
    if (app && !appClosed) {
      await app.close();
    }
    await Promise.allSettled([
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
    if (tempCreated) {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('serves module public API, env extension, and lifecycle hooks', async () => {
    expect(onStartCalled).toBe(true);
    const infoRes = await app.inject({
      method: 'GET',
      url: '/api/v1/test-module/info',
    });
    expect(infoRes.statusCode).toBe(200);
    expect(infoRes.json()).toEqual({
      module: 'test-module',
      token: 'module-secret-token',
    });
  });

  it('supports csrfExempt + rawBody for provider webhooks without weakening other routes', async () => {
    const rawPayload = '{"event_id":"evt_123","type":"checkout.completed"}';
    const webhookRes = await app.inject({
      method: 'POST',
      url: '/api/v1/test-module/webhook',
      headers: {
        'content-type': 'application/json',
        cookie: 'qflow_refresh=some-cookie',
      },
      payload: rawPayload,
    });
    expect(webhookRes.statusCode).toBe(200);
    expect(webhookRes.json().raw_body).toBe(rawPayload);
    expect(webhookRes.json().parsed).toEqual({
      event_id: 'evt_123',
      type: 'checkout.completed',
    });

    const protectedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/test-module/protected',
      headers: {
        'content-type': 'application/json',
        cookie: 'qflow_refresh=some-cookie',
      },
      payload: '{}',
    });
    expect(protectedRes.statusCode).toBe(403);
  });

  it('serves a root site (no SPA fallback) and the SPA under /app with correct cache headers', async () => {
    const siteRoot = await app.inject({ method: 'GET', url: '/' });
    expect(siteRoot.statusCode).toBe(200);
    expect(siteRoot.body).toContain('site-root');

    const siteMissing = await app.inject({ method: 'GET', url: '/nao-existe' });
    expect(siteMissing.statusCode).toBe(404);

    const spaRoot = await app.inject({ method: 'GET', url: '/app' });
    expect(spaRoot.statusCode).toBe(200);
    expect(spaRoot.body).toContain('spa-app');

    const spaFallback = await app.inject({ method: 'GET', url: '/app/totem' });
    expect(spaFallback.statusCode).toBe(200);
    expect(spaFallback.body).toContain('spa-app');

    const spaAsset = await app.inject({
      method: 'GET',
      url: '/app/assets/app-abc123.js',
    });
    expect(spaAsset.statusCode).toBe(200);
    expect(spaAsset.headers['cache-control']).toContain('immutable');
    expect(spaAsset.body).toContain('spa');

    const missingSpaAsset = await app.inject({
      method: 'GET',
      url: '/app/assets/missing.js',
    });
    expect(missingSpaAsset.statusCode).toBe(404);

    const apiMissing = await app.inject({
      method: 'GET',
      url: '/api/v1/nao-existe',
    });
    expect(apiMissing.statusCode).toBe(404);
    expect(apiMissing.json().error.code).toBe('NOT_FOUND');

    const traversal = await app.inject({
      method: 'GET',
      url: '/app/..%2f..%2fetc/passwd',
    });
    expect([400, 404]).toContain(traversal.statusCode);
  });

  it('runs organization hooks + enqueues/dispatches organizacao_criada through the outbox with idempotent module context', async () => {
    // Stop the background poller so the manual dispatcher call below is deterministic.
    await context.outbox.stop();
    const result = await context.organizations.create({
      atorSuperAdminId: SUPER_ADMIN_ID,
      input: { nome: 'Organizacao Modulo', slug: 'organizacao-modulo' },
      clientIp: '127.0.0.1',
    });

    expect(result.organizacao.slug).toBe('organizacao-modulo');
    expect(hookCalls).toEqual([
      'before:organizacao-modulo',
      'after:organizacao-modulo',
    ]);

    const contractRows = await migratorSql<
      { organizacao_id: string; plano: string }[]
    >`
      SELECT organizacao_id, plano
      FROM module_records
      WHERE organizacao_id = ${result.organizacao.id}
    `;
    expect(contractRows).toEqual([
      { organizacao_id: result.organizacao.id, plano: 'pro' },
    ]);

    const eventRows = await migratorSql<
      { id: string; tipo: string; agregado_id: string; payload: Record<string, unknown> }[]
    >`
      SELECT id, tipo, agregado_id, payload
      FROM outbox_eventos
      WHERE agregado_id = ${result.organizacao.id}
    `;
    expect(eventRows).toHaveLength(1);
    expect(eventRows[0]?.tipo).toBe('organizacao_criada');
    expect(eventRows[0]?.payload).toMatchObject({
      organizacao_id: result.organizacao.id,
      slug: 'organizacao-modulo',
      ator_super_admin_id: SUPER_ADMIN_ID,
      metadata: { plano: 'pro' },
    });

    const processed = await context.outbox.processOnce();
    expect(processed).toBe(1);
    expect(outboxEvents).toHaveLength(1);
    expect(outboxEvents[0]).toMatchObject({
      tipo: 'organizacao_criada',
      token: 'module-secret-token',
      payload: {
        organizacao_id: result.organizacao.id,
        slug: 'organizacao-modulo',
        metadata: { plano: 'pro' },
      },
    });

    const processedRow = await migratorSql<{ processado_em: Date | string | null }[]>`
      SELECT processado_em FROM outbox_eventos WHERE id = ${eventRows[0]!.id}
    `;
    expect(processedRow[0]?.processado_em).not.toBeNull();

    // Processing again is a no-op (already marked processed).
    expect(await context.outbox.processOnce()).toBe(0);
  });

  it('supports a generic system actor seam for automated organization provisioning', async () => {
    const result = await context.organizations.create({
      atorSistema: { modulo: 'payment-test', motivo: 'Checkout self-service concluído' },
      input: { nome: 'Organizacao Self Service', slug: 'organizacao-self-service' },
      clientIp: '127.0.0.1',
    });

    expect(result.organizacao.slug).toBe('organizacao-self-service');

    const auditRows = await migratorSql<
      {
        ator_super_admin_id: string | null;
        ator_sistema_modulo: string | null;
        ator_sistema_motivo: string | null;
        payload: Record<string, unknown>;
      }[]
    >`
      SELECT ator_super_admin_id, ator_sistema_modulo, ator_sistema_motivo, payload
      FROM auditoria_plataforma
      WHERE organizacao_alvo_id = ${result.organizacao.id}
        AND acao = 'organizacao_criada'
    `;
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      ator_super_admin_id: null,
      ator_sistema_modulo: 'payment-test',
      ator_sistema_motivo: 'Checkout self-service concluído',
      payload: {
        nome: 'Organizacao Self Service',
        slug: 'organizacao-self-service',
        ator_sistema: {
          modulo: 'payment-test',
          motivo: 'Checkout self-service concluído',
        },
      },
    });

    const outboxRows = await migratorSql<{ payload: Record<string, unknown> }[]>`
      SELECT payload
      FROM outbox_eventos
      WHERE agregado_id = ${result.organizacao.id}
        AND tipo = 'organizacao_criada'
    `;
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0]?.payload).toMatchObject({
      organizacao_id: result.organizacao.id,
      slug: 'organizacao-self-service',
      ator_sistema: {
        modulo: 'payment-test',
        motivo: 'Checkout self-service concluído',
      },
    });
    expect(outboxRows[0]?.payload).not.toHaveProperty('ator_super_admin_id');

    // The same system-actor seam provisions the first org_admin invite and is
    // idempotent for deterministic tokens (token plaintext is never stored).
    const inviteToken = 'deterministic-first-admin-token-1234567890';
    const inviteInput = {
      atorSistema: { modulo: 'payment-test', motivo: 'Convite inicial self-service' },
      organizacaoId: result.organizacao.id,
      input: {
        email: 'admin@example.com',
        papel: 'org_admin' as const,
        tokenConvite: inviteToken,
      },
      clientIp: '127.0.0.1',
    };
    const firstInvite = await context.convites.create(inviteInput);
    const repeatedInvite = await context.convites.create(inviteInput);
    expect(repeatedInvite.convite.id).toBe(firstInvite.convite.id);
    expect(firstInvite.tokenConvite).toBe(inviteToken);
    expect(firstInvite.convite).toMatchObject({
      organizacao_id: result.organizacao.id,
      email: 'admin@example.com',
      papel: 'org_admin',
      aceito_em: null,
    });
    const inviteRows = await migratorSql<
      {
        token_hash: string;
        criado_por_usuario_id: string | null;
        aceito_em: string | null;
      }[]
    >`
      SELECT token_hash, criado_por_usuario_id, aceito_em
      FROM convites_organizacao
      WHERE organizacao_id = ${result.organizacao.id}
    `;
    expect(inviteRows).toHaveLength(1);
    expect(inviteRows[0]?.token_hash).not.toBe(inviteToken);
    expect(inviteRows[0]?.criado_por_usuario_id).toBeNull();
    expect(inviteRows[0]?.aceito_em).toBeNull();
    const inviteAudit = await migratorSql<
      {
        ator_super_admin_id: string | null;
        ator_sistema_modulo: string | null;
        ator_sistema_motivo: string | null;
      }[]
    >`
      SELECT ator_super_admin_id, ator_sistema_modulo, ator_sistema_motivo
      FROM auditoria_plataforma
      WHERE organizacao_alvo_id = ${result.organizacao.id}
        AND acao = 'convite_criado'
    `;
    expect(inviteAudit).toHaveLength(1);
    expect(inviteAudit[0]).toMatchObject({
      ator_super_admin_id: null,
      ator_sistema_modulo: 'payment-test',
      ator_sistema_motivo: 'Convite inicial self-service',
    });
    await expect(
      context.convites.create({
        input: { email: 'admin@example.com', tokenConvite: inviteToken },
        organizacaoId: result.organizacao.id,
        clientIp: '127.0.0.1',
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Exactly one actor: neither or both are rejected before touching the DB.
    await expect(
      context.organizations.create({
        input: { nome: 'Sem Ator', slug: 'sem-ator' },
        clientIp: '127.0.0.1',
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      context.organizations.create({
        atorSuperAdminId: SUPER_ADMIN_ID,
        atorSistema: { modulo: 'payment-test', motivo: 'Duplicado' },
        input: { nome: 'Dois Atores', slug: 'dois-atores' },
        clientIp: '127.0.0.1',
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      context.organizations.create({
        atorSistema: { modulo: ' ', motivo: ' ' },
        input: { nome: 'Ator Vazio', slug: 'ator-vazio' },
        clientIp: '127.0.0.1',
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('calls module onStop during shutdown', async () => {
    await app.close();
    appClosed = true;
    expect(onStopCalled).toBe(true);
  });
});
