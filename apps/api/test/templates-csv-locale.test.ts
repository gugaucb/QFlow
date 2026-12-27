import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  atualizarConfiguracoesUnidadeInputSchema,
  atualizarDispositivoInputSchema,
  confirmarDispositivoInputSchema,
  exportCsvQuerySchema,
} from '@qflow/contracts';
import { CSV_UTF8_BOM, formatarCsvAuditoria } from '@qflow/domain';
import { parseEnv } from '../src/config/env.js';
import { generateUuidV7 } from '../src/db/schema.js';
import { signAccessToken } from '../src/security/jwt.js';
import { buildServer } from '../src/server.js';
import { hashPassword } from '../src/security/password.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_FOLDER = path.resolve(__dirname, '../src/db/migrations');
const RLS_SQL_PATH = path.resolve(__dirname, '../src/db/rls.sql');

const HAS_TEST_PG = Boolean(process.env.TEST_POSTGRES_SUPERUSER_URL);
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

describe('Ticket 06 contracts & CSV formatting (no DB required)', () => {
  it('validates canonical BCP 47 locales on exportCsvQuerySchema and rejects invalid or >90d ranges', () => {
    expect(
      exportCsvQuerySchema.parse({
        de: '2026-12-01',
        ate: '2026-12-10',
        locale: 'zh-CN',
      }),
    ).toEqual({
      de: '2026-12-01',
      ate: '2026-12-10',
      locale: 'zh-CN',
    });

    expect(
      exportCsvQuerySchema.safeParse({
        de: '2026-12-01',
        ate: '2026-12-10',
        locale: 'fr',
      }).success,
    ).toBe(false);

    expect(
      exportCsvQuerySchema.safeParse({
        de: '2026-01-01',
        ate: '2026-06-01',
        locale: 'en',
      }).success,
    ).toBe(false);
  });

  it('validates unit locale (required when provided) and nullable device locale override', () => {
    expect(
      atualizarConfiguracoesUnidadeInputSchema.safeParse({ locale: 'es' }).success,
    ).toBe(true);
    expect(
      atualizarConfiguracoesUnidadeInputSchema.safeParse({ locale: null }).success,
    ).toBe(false);
    expect(
      atualizarConfiguracoesUnidadeInputSchema.safeParse({ locale: 'pt_BR' }).success,
    ).toBe(false);

    expect(
      confirmarDispositivoInputSchema.safeParse({
        codigo: 'K7M9P2',
        tipo: 'totem',
        apelido: 'Totem 1',
        locale: null,
      }).success,
    ).toBe(true);
    expect(
      atualizarDispositivoInputSchema.safeParse({ locale: 'zh-CN' }).success,
    ).toBe(true);
    expect(
      atualizarDispositivoInputSchema.safeParse({ locale: null }).success,
    ).toBe(true);
    expect(
      atualizarDispositivoInputSchema.safeParse({ locale: 'zh-TW' }).success,
    ).toBe(false);
  });

  it('formats localized audit CSV with BOM, delimiter, unit timezone, and formula neutralization', () => {
    const csv = formatarCsvAuditoria(
      [
        {
          seq: 1,
          criado_em: '2026-12-13T17:00:00.000Z',
          data_operacional: '2026-12-13',
          tipo: 'emissao',
          senha_codigo: 'E-001',
          fila_nome: '80岁以上优先',
          motivo: '=HYPERLINK("http://evil")',
          payload_json: '{}',
        },
      ],
      { locale: 'zh-CN', timeZone: 'Asia/Shanghai' },
    );

    expect(csv.startsWith(CSV_UTF8_BOM)).toBe(true);
    expect(csv).toContain('序号,时间戳,营业日,事件');
    expect(csv).toContain(',已取号,E-001,80岁以上优先,');
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain('01:00:00');
  });
});

describe.skipIf(!HAS_TEST_PG)(
  'Ticket 06 PostgreSQL 16 integration: Niche Templates, locale updates, and localized CSV',
  () => {
    let adminSql: postgres.Sql;
    let migratorSql: postgres.Sql;
    let app: FastifyInstance;
    let accessToken = '';

    const orgId = generateUuidV7();
    const userId = generateUuidV7();
    const sessaoId = generateUuidV7();
    const otherOrgId = generateUuidV7();
    const otherUnitId = generateUuidV7();
    const otherDeviceId = generateUuidV7();

    let createdUnitId = '';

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
      for (const file of MIGRATION_FILES) {
        await executeMigrationFile(migratorSql, path.join(MIGRATIONS_FOLDER, file));
      }
      await migratorSql.unsafe(await readFile(RLS_SQL_PATH, 'utf8'));

      const passwordHash = await hashPassword('StrongPass123!');
      await migratorSql`
        INSERT INTO organizacoes (id, nome, slug, status)
        VALUES
          (${orgId}, 'Org i18n', 'org-i18n', 'ativa'),
          (${otherOrgId}, 'Other Org', 'other-org', 'ativa')
      `;
      await migratorSql`
        INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel, locale, ativo)
        VALUES (${userId}, ${orgId}, 'Admin i18n', 'admin-i18n@local.test', ${passwordHash}, 'org_admin', NULL, true)
      `;
      await migratorSql`
        INSERT INTO sessoes (id, usuario_id, organizacao_id, refresh_token_hash, familia_id, ip, expira_em)
        VALUES (${sessaoId}, ${userId}, ${orgId}, 'hash-session-i18n', ${generateUuidV7()}, '127.0.0.1'::inet, NOW() + interval '7 days')
      `;
      await migratorSql`
        INSERT INTO unidades (id, organizacao_id, nome, slug, timezone, locale, template_nicho, modo_multi_etapa, dicionario_rotulos)
        VALUES (${otherUnitId}, ${otherOrgId}, 'Other Unit', 'other-unit', 'UTC', 'en', 'direto', false, '{"rotulo_pessoa":"Visitor"}'::jsonb)
      `;
      await migratorSql`
        INSERT INTO dispositivos_pareados (id, organizacao_id, unidade_id, tipo, apelido, device_secret_hash, locale)
        VALUES (${otherDeviceId}, ${otherOrgId}, ${otherUnitId}, 'totem', 'Other Totem', 'hash-other-dev', 'en')
      `;

      const env = parseEnv({
        NODE_ENV: 'test',
        DATABASE_URL: APP_URL,
        QFLOW_PIN_PEPPER_CURRENT: 'test-pepper-secret-value-at-least-32-bytes-long',
        QFLOW_TENANT_KEY_CURRENT: 'test-tenant-key-secret-at-least-32-bytes-long',
        JWT_ACCESS_SECRET: 'test-jwt-access-secret-at-least-32-bytes-long',
        COOKIE_SECRET: 'test-cookie-secret-value-at-least-32-bytes-long',
      });
      const built = await buildServer({ env });
      app = built.app;
      accessToken = signAccessToken(env.JWT_ACCESS_SECRET, {
        sub: userId,
        organizacao_id: orgId,
        papel: 'org_admin',
        sessao_id: sessaoId,
      });
    }, 30_000);

    afterAll(async () => {
      await Promise.allSettled([
        app?.close(),
        migratorSql?.end({ timeout: 5 }),
        adminSql?.end({ timeout: 5 }),
      ]);
    });

    it('creates a unit with zh-CN niche template, updates locale to es, and reapplies template in es', async () => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/organizacao/unidades',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: {
          nome: 'Shanghai Clinic',
          slug: 'shanghai-clinic',
          template_nicho: 'saude',
          locale: 'zh-CN',
          timezone: 'Asia/Shanghai',
        },
      });
      expect(createRes.statusCode).toBe(201);
      const created = createRes.json().data;
      createdUnitId = created.unidade.id;
      expect(created.unidade.locale).toBe('zh-CN');
      expect(created.unidade.dicionario_rotulos.rotulo_pessoa).toBe('患者');
      expect(created.filas.map((f: { prefixo: string; nome: string }) => [f.prefixo, f.nome])).toContainEqual([
        'E',
        '80岁以上优先',
      ]);
      expect(created.filas.map((f: { prefixo: string; nome: string }) => [f.prefixo, f.nome])).toContainEqual([
        'P',
        '法定优先',
      ]);

      // Update unit locale to es
      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/unidades/${createdUnitId}/configuracoes`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { locale: 'es', timezone: 'America/Sao_Paulo' },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json().data.unidade.locale).toBe('es');

      // Reapply template using unit's current locale (es)
      const reapplyRes = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${createdUnitId}/template-nicho/reaplicar`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { template_nicho: 'varejo' },
      });
      expect(reapplyRes.statusCode).toBe(200);
      const reapplied = reapplyRes.json().data;
      expect(reapplied.unidade.locale).toBe('es');
      expect(reapplied.unidade.dicionario_rotulos.rotulo_pessoa).toBe('Cliente');
      expect(reapplied.etapas.map((e: { nome: string }) => e.nome)).toEqual([
        'Ventas',
        'Pago',
        'Entrega',
      ]);
      expect(reapplied.filas.map((f: { prefixo: string; nome: string }) => [f.prefixo, f.nome])).toContainEqual([
        'E',
        'Prioridad 80+',
      ]);
    });

    it('supports reading, updating, clearing device locale override, and enforces RLS', async () => {
      const pairCode = 'K7M9P2';
      await migratorSql`
        INSERT INTO codigos_pareamento (id, codigo, status, expira_em)
        VALUES (${generateUuidV7()}, ${pairCode}, 'pendente', NOW() + interval '10 minutes')
      `;

      const createDev = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${createdUnitId}/dispositivos`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: {
          codigo: pairCode,
          tipo: 'totem',
          apelido: 'Totem Lobby',
          locale: 'en',
        },
      });
      expect(createDev.statusCode).toBe(201);
      const devId = createDev.json().data.dispositivo.id;
      expect(createDev.json().data.dispositivo.locale).toBe('en');

      // Clear override back to NULL (inherit from unit)
      const clearRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/unidades/${createdUnitId}/dispositivos/${devId}`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { locale: null },
      });
      expect(clearRes.statusCode).toBe(200);
      expect(clearRes.json().data.dispositivo.locale).toBeNull();

      // Cross-tenant RLS update denied
      const crossRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/unidades/${otherUnitId}/dispositivos/${otherDeviceId}`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { locale: 'pt-BR' },
      });
      expect([403, 404]).toContain(crossRes.statusCode);
    });

    it('streams localized audit CSV with BOM, delimiter, unit timezone, formula neutralization, and 90-day guard', async () => {
      const expId = generateUuidV7();
      const filaRows = await migratorSql<{ id: string }[]>`
        SELECT id FROM filas WHERE unidade_id = ${createdUnitId} AND prefixo = 'E' LIMIT 1
      `;
      const filaId = filaRows[0]!.id;
      const senhaId = generateUuidV7();

      await migratorSql`
        INSERT INTO expedientes (id, organizacao_id, unidade_id, data_operacional, status)
        VALUES (${expId}, ${orgId}, ${createdUnitId}, '2026-12-13'::date, 'aberto')
      `;
      await migratorSql`
        INSERT INTO senhas (id, organizacao_id, unidade_id, expediente_id, fila_id, codigo, numero_sequencial, peso_herdado, codigo_verificador, emitida_em)
        VALUES (${senhaId}, ${orgId}, ${createdUnitId}, ${expId}, ${filaId}, 'E-001', 1, 3, 'AB23', '2026-12-13T17:30:05.000Z'::timestamptz)
      `;
      await migratorSql`
        INSERT INTO eventos_senha (id, organizacao_id, unidade_id, expediente_id, senha_id, tipo, payload, criado_em)
        VALUES (
          ${generateUuidV7()}, ${orgId}, ${createdUnitId}, ${expId}, ${senhaId}, 'emissao',
          '{"motivo":"=CMD(1)"}'::jsonb, '2026-12-13T17:30:05.000Z'::timestamptz
        )
      `;

      // Default falls back to unit locale (es) since user locale is NULL
      const esRes = await app.inject({
        method: 'GET',
        url: `/api/v1/unidades/${createdUnitId}/auditoria/export.csv?de=2026-12-13&ate=2026-12-13`,
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(esRes.statusCode).toBe(200);
      expect(esRes.body.startsWith(CSV_UTF8_BOM)).toBe(true);
      expect(esRes.body).toContain('Secuencia;Fecha y hora;Jornada operativa;Evento');
      expect(esRes.body).toContain(';Emisión;');
      expect(esRes.body).toContain('14:30:05'); // America/Sao_Paulo UTC-3
      expect(esRes.body).toContain("'=CMD(1)");

      // Explicit ?locale=zh-CN overrides unit locale and uses comma delimiter
      const zhRes = await app.inject({
        method: 'GET',
        url: `/api/v1/unidades/${createdUnitId}/auditoria/export.csv?de=2026-12-13&ate=2026-12-13&locale=zh-CN`,
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(zhRes.statusCode).toBe(200);
      expect(zhRes.body.startsWith(CSV_UTF8_BOM)).toBe(true);
      expect(zhRes.body).toContain('序号,时间戳,营业日,事件');
      expect(zhRes.body).toContain(',已取号,');

      // > 90 days rejected with EXPORT_RANGE_EXCEEDED
      const rangeRes = await app.inject({
        method: 'GET',
        url: `/api/v1/unidades/${createdUnitId}/auditoria/export.csv?de=2026-01-01&ate=2026-06-01`,
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(rangeRes.statusCode).toBe(400);
      expect(rangeRes.json().error.code).toBe('EXPORT_RANGE_EXCEEDED');
    });
  },
);
