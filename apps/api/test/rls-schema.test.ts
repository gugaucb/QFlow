import { PassThrough } from 'node:stream';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv, type ApiEnv } from '../src/config/env.js';
import { DatabasePrivilegeError } from '../src/db/client.js';
import { generateUuidV7 } from '../src/db/schema.js';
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

const BASE_ENV_RAW = {
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: '3000',
  LOG_LEVEL: 'info',
  BODY_LIMIT_BYTES: '1024',
  DATABASE_URL: APP_URL,
  QFLOW_PIN_PEPPER_CURRENT: 'pin-pepper-current-at-least-32-bytes-long!',
  QFLOW_TENANT_KEY_CURRENT: 'tenant-key-current-at-least-32-bytes-long!',
  JWT_ACCESS_SECRET: 'jwt-access-secret-at-least-32-bytes-long!!',
  COOKIE_SECRET: 'cookie-secret-must-be-at-least-32-bytes-long!',
  APP_ORIGIN: 'https://qflow.example.com',
  TRUST_PROXY_CIDRS: '127.0.0.1/32,::1/128',
  METRICS_TOKEN: 'metrics-token-secret-1234',
} as const;

const ORG_A_ID = '0195a3c0-0000-7000-8000-000000000101';
const ORG_B_ID = '0195a3c0-0000-7000-8000-000000000202';
const UNIDADE_A_ID = '0195a3c0-0000-7000-8000-000000000111';
const UNIDADE_B_ID = '0195a3c0-0000-7000-8000-000000000222';
const SUPER_ADMIN_ID = '0195a3c0-0000-7000-8000-000000000099';

function extractPgCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null) {
    if ('code' in error && typeof error.code === 'string') {
      return error.code;
    }
    if ('cause' in error) {
      return extractPgCode((error as { cause?: unknown }).cause);
    }
  }
  return undefined;
}

describe('PostgreSQL 16 schema, RLS NOBYPASSRLS, SECURITY DEFINER & Fastify hardening', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let appSql: postgres.Sql;

  let etapaAId: string;
  let destinoAId: string;
  let filaAId: string;
  let mesaA1Id: string;
  let mesaA2Id: string;
  let atendenteAId: string;
  let expedienteAId: string;
  let senhaA1Id: string;
  let senhaA2Id: string;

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

    appSql = postgres(APP_URL, { max: 4, onnotice: () => {} });

    // Seed baseline multi-tenant fixtures via migrator
    etapaAId = generateUuidV7();
    destinoAId = generateUuidV7();
    filaAId = generateUuidV7();
    mesaA1Id = generateUuidV7();
    mesaA2Id = generateUuidV7();
    atendenteAId = generateUuidV7();
    expedienteAId = generateUuidV7();
    senhaA1Id = generateUuidV7();
    senhaA2Id = generateUuidV7();

    const userAId = generateUuidV7();
    const etapaBId = generateUuidV7();
    const destinoBId = generateUuidV7();
    const filaBId = generateUuidV7();
    const expedienteBId = generateUuidV7();
    const senhaBId = generateUuidV7();

    await migratorSql`
      INSERT INTO organizacoes (id, nome, slug, status)
      VALUES
        (${ORG_A_ID}, 'Organizacao Alfa', 'organizacao-alfa', 'ativa'),
        (${ORG_B_ID}, 'Organizacao Beta', 'organizacao-beta', 'suspensa')
    `;

    await migratorSql`
      INSERT INTO unidades (id, organizacao_id, nome, slug, template_nicho, modo_multi_etapa, dicionario_rotulos)
      VALUES
        (${UNIDADE_A_ID}, ${ORG_A_ID}, 'Unidade Alfa Centro', 'alfa-centro', 'saude', true, '{"rotulo_pessoa":"Paciente"}'::jsonb),
        (${UNIDADE_B_ID}, ${ORG_B_ID}, 'Unidade Beta Sul', 'beta-sul', 'direto', false, '{"rotulo_pessoa":"Cidadão"}'::jsonb)
    `;

    await migratorSql`
      INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel)
      VALUES
        (${SUPER_ADMIN_ID}, NULL, 'Root Platform', 'root@qflow.local', '$argon2id$dummy', 'super_admin'),
        (${userAId}, ${ORG_A_ID}, 'Gestora Alfa', 'Gestora@Alfa.com', '$argon2id$dummy', 'org_admin')
    `;

    await migratorSql`
      INSERT INTO etapas (id, organizacao_id, unidade_id, nome, ordem, rotulo_mesa)
      VALUES
        (${etapaAId}, ${ORG_A_ID}, ${UNIDADE_A_ID}, 'Recepção', 1, 'Mesa'),
        (${etapaBId}, ${ORG_B_ID}, ${UNIDADE_B_ID}, 'Atendimento', 1, 'Mesa')
    `;

    await migratorSql`
      INSERT INTO destinos (id, organizacao_id, unidade_id, etapa_id, nome, sla_minutos)
      VALUES
        (${destinoAId}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${etapaAId}, 'Recepção Geral', 15),
        (${destinoBId}, ${ORG_B_ID}, ${UNIDADE_B_ID}, ${etapaBId}, 'Atendimento Geral', 15)
    `;

    await migratorSql`
      INSERT INTO filas (id, organizacao_id, unidade_id, nome, prefixo, obrigatoria, peso, icone, cor_swatch)
      VALUES
        (${filaAId}, ${ORG_A_ID}, ${UNIDADE_A_ID}, 'Prioridade 80+', 'E', true, 3, 'accessibility', 'crimson'),
        (${filaBId}, ${ORG_B_ID}, ${UNIDADE_B_ID}, 'Geral', 'G', false, 1, 'users', 'cobalt')
    `;

    await migratorSql`
      INSERT INTO atendentes (id, organizacao_id, unidade_id, nome, modo_autenticacao, pin_lookup_hmac, pin_pepper_version, pin_hash)
      VALUES
        (${atendenteAId}, ${ORG_A_ID}, ${UNIDADE_A_ID}, 'Maria Recepção', 'pin', 'hmac-pin-1111', 1, '$argon2id$pin1')
    `;

    await migratorSql`
      INSERT INTO mesas (id, organizacao_id, unidade_id, etapa_id, destino_id, nome, status)
      VALUES
        (${mesaA1Id}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${etapaAId}, ${destinoAId}, 'Mesa 01', 'aberta'),
        (${mesaA2Id}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${etapaAId}, ${destinoAId}, 'Mesa 02', 'aberta')
    `;

    await migratorSql`
      INSERT INTO expedientes (id, organizacao_id, unidade_id, data_operacional, status)
      VALUES
        (${expedienteAId}, ${ORG_A_ID}, ${UNIDADE_A_ID}, '2026-12-10', 'aberto'),
        (${expedienteBId}, ${ORG_B_ID}, ${UNIDADE_B_ID}, '2026-12-10', 'aberto')
    `;

    await migratorSql`
      INSERT INTO senhas (id, organizacao_id, unidade_id, expediente_id, fila_id, codigo, numero_sequencial, peso_herdado, codigo_verificador, token_publico, token_expira_em)
      VALUES
        (${senhaA1Id}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${expedienteAId}, ${filaAId}, 'E-001', 1, 3, '7K2M', 'tok-valid-alfa-001', NOW() + interval '2 hours'),
        (${senhaA2Id}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${expedienteAId}, ${filaAId}, 'E-002', 2, 3, '9P4Q', 'tok-expired-alfa-002', NOW() - interval '10 minutes'),
        (${senhaBId}, ${ORG_B_ID}, ${UNIDADE_B_ID}, ${expedienteBId}, ${filaBId}, 'G-001', 1, 1, '3X8W', 'tok-suspended-beta-001', NOW() + interval '2 hours')
    `;

    await migratorSql`
      INSERT INTO passagens (id, organizacao_id, unidade_id, expediente_id, senha_id, fila_id, etapa_id, destino_id, ordem, estado, mesa_id, atendente_id, chamada_em)
      VALUES
        (${generateUuidV7()}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${expedienteAId}, ${senhaA1Id}, ${filaAId}, ${etapaAId}, ${destinoAId}, 1, 'em_atendimento', ${mesaA1Id}, ${atendenteAId}, NOW())
    `;

    await migratorSql`
      INSERT INTO codigos_pareamento (id, codigo, status, expira_em)
      VALUES (${generateUuidV7()}, 'AB7K9M', 'pendente', NOW() + interval '10 minutes')
    `;
  }, 30_000);

  afterAll(async () => {
    await Promise.allSettled([
      appSql?.end({ timeout: 5 }),
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
  });

  it('creates all 24 canonical tables, pin_pepper_version, and identity columns', async () => {
    const tables = await migratorSql<{ table_name: string }[]>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `;
    const names = tables.map((r) => r.table_name);
    expect(names).toEqual(
      [
        'atendentes',
        'auditoria_plataforma',
        'chaves_idempotencia',
        'codigos_pareamento',
        'contadores_senha',
        'convites_organizacao',
        'destinos',
        'dispositivo_escopos',
        'dispositivos_pareados',
        'etapas',
        'eventos_senha',
        'expedientes',
        'filas',
        'mesa_filas',
        'mesas',
        'organizacoes',
        'outbox_eventos',
        'passagens',
        'senhas',
        'sessoes',
        'swrr_scopes',
        'unidades',
        'usuario_unidades',
        'usuarios',
      ].sort(),
    );

    const pepperCol = await migratorSql<{ data_type: string; column_default: string }[]>`
      SELECT data_type, column_default
      FROM information_schema.columns
      WHERE table_name = 'atendentes' AND column_name = 'pin_pepper_version'
    `;
    expect(pepperCol[0]?.data_type).toBe('smallint');
    expect(pepperCol[0]?.column_default).toBe('1');
  });

  it('enforces the 3 physical partial unique indexes in PostgreSQL', async () => {
    // 1. uq_atendentes_unidade_pin_ativo
    await expect(
      migratorSql`
        INSERT INTO atendentes (id, organizacao_id, unidade_id, nome, modo_autenticacao, pin_lookup_hmac)
        VALUES (${generateUuidV7()}, ${ORG_A_ID}, ${UNIDADE_A_ID}, 'Duplicada', 'pin', 'hmac-pin-1111')
      `,
    ).rejects.toSatisfy((err: unknown) => extractPgCode(err) === '23505');

    // Inactive attendant with same pin_lookup_hmac is allowed
    const inactiveAttId = generateUuidV7();
    await migratorSql`
      INSERT INTO atendentes (id, organizacao_id, unidade_id, nome, modo_autenticacao, pin_lookup_hmac, ativo)
      VALUES (${inactiveAttId}, ${ORG_A_ID}, ${UNIDADE_A_ID}, 'Inativa', 'pin', 'hmac-pin-1111', false)
    `;

    // 2. uq_passagens_mesa_ativa (mesaA1Id already has an em_atendimento passagem for senhaA1Id)
    await expect(
      migratorSql`
        INSERT INTO passagens (id, organizacao_id, unidade_id, expediente_id, senha_id, fila_id, etapa_id, destino_id, ordem, estado, mesa_id)
        VALUES (${generateUuidV7()}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${expedienteAId}, ${senhaA2Id}, ${filaAId}, ${etapaAId}, ${destinoAId}, 1, 'em_atendimento', ${mesaA1Id})
      `,
    ).rejects.toSatisfy((err: unknown) => extractPgCode(err) === '23505');

    // 3. uq_passagens_senha_ativa (senhaA1Id already has an em_atendimento passagem)
    await expect(
      migratorSql`
        INSERT INTO passagens (id, organizacao_id, unidade_id, expediente_id, senha_id, fila_id, etapa_id, destino_id, ordem, estado)
        VALUES (${generateUuidV7()}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${expedienteAId}, ${senhaA1Id}, ${filaAId}, ${etapaAId}, ${destinoAId}, 2, 'esperando')
      `,
    ).rejects.toSatisfy((err: unknown) => extractPgCode(err) === '23505');

    // Positive release: once senhaA1Id's active passagem moves to 'concluida',
    // both mesaA1Id and senhaA1Id can accept a subsequent active passagem.
    const nextPassagemId = generateUuidV7();
    await migratorSql`
      UPDATE passagens
      SET estado = 'concluida', finalizada_em = NOW()
      WHERE senha_id = ${senhaA1Id} AND estado = 'em_atendimento'
    `;
    await migratorSql`
      INSERT INTO passagens (id, organizacao_id, unidade_id, expediente_id, senha_id, fila_id, etapa_id, destino_id, ordem, estado, mesa_id, atendente_id, chamada_em)
      VALUES (${nextPassagemId}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${expedienteAId}, ${senhaA1Id}, ${filaAId}, ${etapaAId}, ${destinoAId}, 2, 'em_atendimento', ${mesaA1Id}, ${atendenteAId}, NOW())
    `;
  });

  it('enforces cross-tenant RLS isolation with qflow_app (NOBYPASSRLS) and audited platform_admin mode', async () => {
    // Without app.organizacao_id, qflow_app sees 0 rows
    const noTenantOrgs = await appSql`SELECT id FROM organizacoes`;
    expect(noTenantOrgs).toHaveLength(0);

    // Scoped to ORG_A, sees only ORG_A and cannot see or write ORG_B
    await appSql.begin(async (txRaw) => {
      const tx = txRaw as unknown as postgres.Sql;
      await tx`SELECT set_config('app.organizacao_id', ${ORG_A_ID}, true)`;
      await tx`SELECT set_config('app.rls_mode', '', true)`;

      const orgs = await tx<{ id: string }[]>`SELECT id FROM organizacoes`;
      expect(orgs.map((o) => o.id)).toEqual([ORG_A_ID]);

      const orgBUnits = await tx`SELECT id FROM unidades WHERE organizacao_id = ${ORG_B_ID}`;
      expect(orgBUnits).toHaveLength(0);

      // Cross-tenant UPDATE affects 0 rows under RLS
      const updatedOrgB = await tx`
        UPDATE unidades SET nome = 'Hackeada' WHERE id = ${UNIDADE_B_ID} RETURNING id
      `;
      expect(updatedOrgB).toHaveLength(0);

      // auditoria_plataforma inaccessible without platform_admin
      const auditRows = await tx`SELECT id FROM auditoria_plataforma`;
      expect(auditRows).toHaveLength(0);
    });

    // Cross-tenant INSERT blocked by WITH CHECK (42501)
    await expect(
      appSql.begin(async (txRaw) => {
        const tx = txRaw as unknown as postgres.Sql;
        await tx`SELECT set_config('app.organizacao_id', ${ORG_A_ID}, true)`;
        await tx`SELECT set_config('app.rls_mode', '', true)`;
        await tx`
          INSERT INTO filas (id, organizacao_id, unidade_id, nome, prefixo, peso, icone, cor_swatch)
          VALUES (${generateUuidV7()}, ${ORG_B_ID}, ${UNIDADE_B_ID}, 'Invasora', 'X', 1, 'star', 'rose')
        `;
      }),
    ).rejects.toSatisfy((err: unknown) => extractPgCode(err) === '42501');

    // eventos_senha is append-only for qflow_app (no UPDATE/DELETE)
    const evId = generateUuidV7();
    await appSql.begin(async (txRaw) => {
      const tx = txRaw as unknown as postgres.Sql;
      await tx`SELECT set_config('app.organizacao_id', ${ORG_A_ID}, true)`;
      await tx`
        INSERT INTO eventos_senha (id, organizacao_id, unidade_id, expediente_id, senha_id, tipo)
        VALUES (${evId}, ${ORG_A_ID}, ${UNIDADE_A_ID}, ${expedienteAId}, ${senhaA1Id}, 'emissao')
      `;
    });
    await expect(
      appSql.begin(async (txRaw) => {
        const tx = txRaw as unknown as postgres.Sql;
        await tx`SELECT set_config('app.organizacao_id', ${ORG_A_ID}, true)`;
        await tx`DELETE FROM eventos_senha WHERE id = ${evId}`;
      }),
    ).rejects.toSatisfy((err: unknown) => extractPgCode(err) === '42501');

    // platform_admin mode allows cross-tenant inspection + append-only auditoria_plataforma insert
    await appSql.begin(async (txRaw) => {
      const tx = txRaw as unknown as postgres.Sql;
      await tx`SELECT set_config('app.organizacao_id', '', true)`;
      await tx`SELECT set_config('app.rls_mode', 'platform_admin', true)`;

      const allOrgs = await tx<{ id: string }[]>`SELECT id FROM organizacoes ORDER BY slug`;
      expect(allOrgs).toHaveLength(2);

      await tx`
        INSERT INTO auditoria_plataforma (id, ator_super_admin_id, organizacao_alvo_id, acao, payload, ip)
        VALUES (${generateUuidV7()}, ${SUPER_ADMIN_ID}, ${ORG_B_ID}, 'org_suspend', '{"motivo":"inadimplencia"}'::jsonb, '127.0.0.1')
      `;
      const audits = await tx`SELECT acao FROM auditoria_plataforma`;
      expect(audits).toHaveLength(1);
    });
  });

  it('restricts the 4 SECURITY DEFINER functions to minimal pre-tenant scope', async () => {
    const byToken = await appSql`
      SELECT * FROM fn_lookup_senha_por_token('tok-valid-alfa-001')
    `;
    expect(byToken).toHaveLength(1);
    expect(byToken[0]?.codigo).toBe('E-001');
    expect(byToken[0]?.estado).toBe('em_atendimento');
    expect(byToken[0]?.mesa_atual).toBe('Mesa 01');
    expect(byToken[0]?.organizacao_nome).toBe('Organizacao Alfa');
    expect(byToken[0]?.organizacao_slug).toBe('organizacao-alfa');
    expect(byToken[0]).not.toHaveProperty('codigo_verificador');

    // Expired token & suspended organization must return nothing
    expect(await appSql`SELECT * FROM fn_lookup_senha_por_token('tok-expired-alfa-002')`).toHaveLength(0);
    expect(await appSql`SELECT * FROM fn_lookup_senha_por_token('tok-suspended-beta-001')`).toHaveLength(0);

    // fn_lookup_senha_por_codigo (case-insensitive, returns token_publico only)
    const byCode = await appSql`
      SELECT * FROM fn_lookup_senha_por_codigo('ALFA-CENTRO', 'e-001', '7k2m')
    `;
    expect(byCode).toHaveLength(1);
    expect(Object.keys(byCode[0] ?? {})).toEqual(['token_publico']);
    expect(byCode[0]?.token_publico).toBe('tok-valid-alfa-001');
    expect(
      await appSql`SELECT * FROM fn_lookup_senha_por_codigo('alfa-centro', 'E-001', 'WRONG')`,
    ).toHaveLength(0);

    // fn_lookup_senha_por_codigo_escopado (org_slug + unit_slug scoped)
    const byScopedCode = await appSql`
      SELECT * FROM fn_lookup_senha_por_codigo_escopado('ORGANIZACAO-ALFA', 'ALFA-CENTRO', 'e-001', '7k2m')
    `;
    expect(byScopedCode).toHaveLength(1);
    expect(Object.keys(byScopedCode[0] ?? {})).toEqual(['token_publico']);
    expect(byScopedCode[0]?.token_publico).toBe('tok-valid-alfa-001');
    expect(
      await appSql`SELECT * FROM fn_lookup_senha_por_codigo_escopado('clinica-beta', 'alfa-centro', 'E-001', '7K2M')`,
    ).toHaveLength(0);

    // fn_lookup_usuario_login
    const userRow = await appSql`
      SELECT * FROM fn_lookup_usuario_login('gestora@alfa.com')
    `;
    expect(userRow).toHaveLength(1);
    expect(userRow[0]?.papel).toBe('org_admin');
    expect(userRow[0]?.organizacao_status).toBe('ativa');

    // fn_lookup_codigo_pareamento
    const pairRow = await appSql`
      SELECT * FROM fn_lookup_codigo_pareamento('ab7k9m')
    `;
    expect(pairRow).toHaveLength(1);
    expect(pairRow[0]?.status).toBe('pendente');
  });

  it('fails fast on boot if DB role is superuser/BYPASSRLS or secrets/prod env are invalid', async () => {
    const superEnv: ApiEnv = parseEnv({
      ...BASE_ENV_RAW,
      DATABASE_URL: SUPERUSER_URL,
    });
    await expect(buildServer({ env: superEnv })).rejects.toThrow(DatabasePrivilegeError);

    const migratorEnv: ApiEnv = parseEnv({
      ...BASE_ENV_RAW,
      DATABASE_URL: MIGRATOR_URL,
    });
    await expect(buildServer({ env: migratorEnv })).rejects.toThrow(DatabasePrivilegeError);

    // Short secret (< 32 bytes)
    expect(() =>
      parseEnv({
        ...BASE_ENV_RAW,
        QFLOW_PIN_PEPPER_CURRENT: 'short-pepper',
      }),
    ).toThrow(EnvValidationError);

    // Missing production-required vars
    expect(() =>
      parseEnv({
        ...BASE_ENV_RAW,
        NODE_ENV: 'production',
        APP_ORIGIN: undefined,
        TRUST_PROXY_CIDRS: undefined,
        METRICS_TOKEN: undefined,
      }),
    ).toThrow(EnvValidationError);

    // Open trustProxy rejected
    expect(() =>
      parseEnv({
        ...BASE_ENV_RAW,
        NODE_ENV: 'production',
        TRUST_PROXY_CIDRS: '0.0.0.0/0',
      }),
    ).toThrow(EnvValidationError);
  });

  it('enforces bodyLimit (413), active anti-CSRF, helmet headers, health/ready/metrics, and Pino redaction', async () => {
    const logChunks: string[] = [];
    const loggerStream = new PassThrough();
    loggerStream.on('data', (chunk: Buffer) => {
      logChunks.push(chunk.toString('utf8'));
    });

    const env = parseEnv(BASE_ENV_RAW);
    const { app } = await buildServer({
      env,
      loggerStream,
      registerExtraRoutes: async (instance) => {
        instance.post('/api/v1/test-mutation', async (request) => {
          request.log.info(
            {
              pin: 'pin-secret-4829',
              senha: 'super-secret-password',
              token_publico: 'tok-secret-value',
              device_secret: 'dev-secret-value',
              refresh_token: 'ref-secret-value',
              headers: request.headers,
              nested: {
                pin: 'pin-nested-7361',
                authorization: 'Bearer secret-jwt',
              },
              safe_field: 'visible-value',
            },
            'Test secret redaction log',
          );
          return { ok: true, server_now: new Date().toISOString() };
        });
      },
    });

    try {
      // 1. /healthz, /readyz, /metrics
      const healthRes = await app.inject({ method: 'GET', url: '/healthz' });
      expect(healthRes.statusCode).toBe(200);
      expect(healthRes.json().status).toBe('ok');
      expect(healthRes.headers['referrer-policy']).toBe('no-referrer');
      expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
      expect(healthRes.headers['strict-transport-security']).toBeDefined();
      expect(healthRes.headers['content-security-policy']).toContain(
        "media-src 'self' https: blob:",
      );
      expect(healthRes.headers['content-security-policy']).toContain(
        'https://www.youtube-nocookie.com',
      );

      const readyRes = await app.inject({ method: 'GET', url: '/readyz' });
      expect(readyRes.json()).toMatchObject({
        ok: true,
        database: 'ok',
        listen_channel: 'ok',
      });
      expect(readyRes.statusCode).toBe(200);

      const unauthMetrics = await app.inject({ method: 'GET', url: '/metrics' });
      expect(unauthMetrics.statusCode).toBe(401);

      const authMetrics = await app.inject({
        method: 'GET',
        url: '/metrics',
        headers: { authorization: `Bearer ${BASE_ENV_RAW.METRICS_TOKEN}` },
      });
      expect(authMetrics.statusCode).toBe(200);
      expect(authMetrics.body).toContain('qflow_sse_connections_active');

      // 2. Payload > bodyLimit (1024 bytes) -> 413
      const oversizedPayload = JSON.stringify({ data: 'x'.repeat(2048) });
      const oversizedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/test-mutation',
        headers: { 'content-type': 'application/json' },
        payload: oversizedPayload,
      });
      expect(oversizedRes.statusCode).toBe(413);
      expect(oversizedRes.json().error.code).toBe('VALIDATION_ERROR');

      // 3. Anti-CSRF for cookie-authenticated mutations
      const missingOriginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/test-mutation',
        headers: {
          'content-type': 'application/json',
          cookie: 'qflow_refresh=secret-cookie-val',
        },
        payload: '{}',
      });
      expect(missingOriginRes.statusCode).toBe(403);

      const badOriginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/test-mutation',
        headers: {
          'content-type': 'application/json',
          cookie: 'qflow_refresh=secret-cookie-val',
          origin: 'https://evil.attacker.test',
          'sec-fetch-site': 'same-origin',
        },
        payload: '{}',
      });
      expect(badOriginRes.statusCode).toBe(403);

      const crossSiteRes = await app.inject({
        method: 'POST',
        url: '/api/v1/test-mutation',
        headers: {
          'content-type': 'application/json',
          cookie: 'qflow_refresh=secret-cookie-val',
          origin: BASE_ENV_RAW.APP_ORIGIN,
          'sec-fetch-site': 'cross-site',
        },
        payload: '{}',
      });
      expect(crossSiteRes.statusCode).toBe(403);

      const missingSecFetchSiteRes = await app.inject({
        method: 'POST',
        url: '/api/v1/test-mutation',
        headers: {
          'content-type': 'application/json',
          cookie: 'qflow_refresh=secret-cookie-val',
          origin: BASE_ENV_RAW.APP_ORIGIN,
        },
        payload: '{}',
      });
      expect(missingSecFetchSiteRes.statusCode).toBe(403);

      // Valid cookie mutation + secret headers to exercise Pino redaction
      const validCookieRes = await app.inject({
        method: 'POST',
        url: '/api/v1/test-mutation',
        headers: {
          'content-type': 'application/json',
          cookie: 'qflow_refresh=secret-cookie-val',
          authorization: 'Bearer secret-bearer-hdr',
          'x-device-secret': 'secret-device-hdr',
          origin: BASE_ENV_RAW.APP_ORIGIN,
          'sec-fetch-site': 'same-origin',
        },
        payload: '{}',
      });
      expect(validCookieRes.statusCode).toBe(200);

      // 4. Verify Pino log redaction and request_id label
      const logsCombined = logChunks.join('');
      expect(logsCombined).toContain('"request_id"');
      expect(logsCombined).not.toContain('"reqId"');
      expect(logsCombined).toContain('visible-value');
      expect(logsCombined).toContain('[REDACTED]');
      for (const leakedValue of [
        'pin-secret-4829',
        'pin-nested-7361',
        'super-secret-password',
        'tok-secret-value',
        'dev-secret-value',
        'ref-secret-value',
        'secret-jwt',
        'secret-cookie-val',
        'secret-bearer-hdr',
        'secret-device-hdr',
      ]) {
        expect(logsCombined).not.toContain(leakedValue);
      }
    } finally {
      await app.close();
    }
  });
});
