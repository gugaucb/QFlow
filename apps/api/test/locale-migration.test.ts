import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateUuidV7 } from '../src/db/schema.js';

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

const PRE_LOCALE_MIGRATIONS = [
  '0000_lonely_callisto.sql',
  '0001_jazzy_mach_iv.sql',
  '0002_handy_shard.sql',
  '0003_perpetual_firebird.sql',
  '0004_system_actor.sql',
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

describe('PostgreSQL 16 non-destructive locale migration (0005_locale_i18n)', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let appSql: postgres.Sql;

  const orgAId = generateUuidV7();
  const orgBId = generateUuidV7();
  const legacyUnitAId = generateUuidV7();
  const legacyUnitBId = generateUuidV7();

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

    for (const file of PRE_LOCALE_MIGRATIONS) {
      await executeMigrationFile(migratorSql, path.join(MIGRATIONS_FOLDER, file));
    }

    await migratorSql`
      INSERT INTO organizacoes (id, nome, slug, status)
      VALUES
        (${orgAId}, 'Org A', 'org-a', 'ativa'),
        (${orgBId}, 'Org B', 'org-b', 'ativa')
    `;

    // Legacy units created before 0005_locale_i18n.sql
    await migratorSql`
      INSERT INTO unidades (id, organizacao_id, nome, slug, template_nicho, modo_multi_etapa, dicionario_rotulos)
      VALUES
        (${legacyUnitAId}, ${orgAId}, 'Unidade Legada A', 'legada-a', 'saude', true, '{"rotulo_pessoa":"Paciente"}'::jsonb),
        (${legacyUnitBId}, ${orgBId}, 'Unidade Legada B', 'legada-b', 'direto', false, '{"rotulo_pessoa":"Pessoa"}'::jsonb)
    `;

    // Apply migration 0005 and RLS policies
    await executeMigrationFile(
      migratorSql,
      path.join(MIGRATIONS_FOLDER, '0005_locale_i18n.sql'),
    );
    const rlsSql = await readFile(RLS_SQL_PATH, 'utf8');
    await migratorSql.unsafe(rlsSql);
  }, 30_000);

  afterAll(async () => {
    await Promise.allSettled([
      appSql?.end({ timeout: 5 }),
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
  });

  it('backfills legacy unidades with pt-BR and defaults new unidades to en', async () => {
    const legacyRows = await migratorSql<{ id: string; locale: string }[]>`
      SELECT id, locale FROM unidades WHERE id IN (${legacyUnitAId}, ${legacyUnitBId}) ORDER BY slug
    `;
    expect(legacyRows).toEqual([
      { id: legacyUnitAId, locale: 'pt-BR' },
      { id: legacyUnitBId, locale: 'pt-BR' },
    ]);

    const newUnitId = generateUuidV7();
    const inserted = await migratorSql<{ locale: string }[]>`
      INSERT INTO unidades (id, organizacao_id, nome, slug, template_nicho, modo_multi_etapa, dicionario_rotulos)
      VALUES (${newUnitId}, ${orgAId}, 'New Global Unit', 'new-global', 'direto', false, '{"rotulo_pessoa":"Visitor"}'::jsonb)
      RETURNING locale
    `;
    expect(inserted[0]?.locale).toBe('en');
  });

  it('enforces CHECK constraints on unidades, usuarios, and dispositivos_pareados while allowing NULL overrides', async () => {
    // Invalid unidades.locale
    await expect(
      migratorSql`
        INSERT INTO unidades (id, organizacao_id, nome, slug, template_nicho, modo_multi_etapa, dicionario_rotulos, locale)
        VALUES (${generateUuidV7()}, ${orgAId}, 'Bad Locale', 'bad-locale', 'direto', false, '{"rotulo_pessoa":"Visitor"}'::jsonb, 'fr')
      `,
    ).rejects.toSatisfy((err: unknown) => extractPgCode(err) === '23514');

    // usuarios.locale accepts NULL and valid tags, rejects invalid
    const validUserId = generateUuidV7();
    const userRow = await migratorSql<{ locale: string | null }[]>`
      INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel, locale)
      VALUES (${validUserId}, ${orgAId}, 'Null Locale User', 'null-loc@org-a.local', '$argon2id$dummy', 'org_admin', NULL)
      RETURNING locale
    `;
    expect(userRow[0]?.locale).toBeNull();

    await migratorSql`UPDATE usuarios SET locale = 'zh-CN' WHERE id = ${validUserId}`;

    await expect(
      migratorSql`UPDATE usuarios SET locale = 'zh-TW' WHERE id = ${validUserId}`,
    ).rejects.toSatisfy((err: unknown) => extractPgCode(err) === '23514');

    // dispositivos_pareados.locale accepts NULL and valid tags, rejects invalid
    const devId = generateUuidV7();
    const devRow = await migratorSql<{ locale: string | null }[]>`
      INSERT INTO dispositivos_pareados (id, organizacao_id, unidade_id, tipo, apelido, device_secret_hash, locale)
      VALUES (${devId}, ${orgAId}, ${legacyUnitAId}, 'totem', 'Totem 01', 'hash-dev-01', NULL)
      RETURNING locale
    `;
    expect(devRow[0]?.locale).toBeNull();

    await migratorSql`UPDATE dispositivos_pareados SET locale = 'es' WHERE id = ${devId}`;

    await expect(
      migratorSql`UPDATE dispositivos_pareados SET locale = 'pt_BR' WHERE id = ${devId}`,
    ).rejects.toSatisfy((err: unknown) => extractPgCode(err) === '23514');
  });

  it('preserves strict RLS isolation across tenants for locale columns', async () => {
    await appSql.begin(async (txRaw) => {
      const tx = txRaw as unknown as postgres.Sql;
      await tx`SELECT set_config('app.organizacao_id', ${orgAId}, true)`;
      await tx`SELECT set_config('app.rls_mode', '', true)`;

      const visibleUnits = await tx<{ id: string; locale: string }[]>`
        SELECT id, locale FROM unidades WHERE id IN (${legacyUnitAId}, ${legacyUnitBId})
      `;
      expect(visibleUnits.map((u) => u.id)).toEqual([legacyUnitAId]);

      const crossUpdate = await tx`
        UPDATE unidades SET locale = 'es' WHERE id = ${legacyUnitBId} RETURNING id
      `;
      expect(crossUpdate).toHaveLength(0);
    });
  });
});
