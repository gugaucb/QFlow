import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import type { QFlowModule } from '../modules/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface MigrationSet {
  readonly migrationsFolder: string;
  /** Ledger table for this migration set. Defaults to a folder-derived name. */
  readonly migrationsTable?: string;
}

export interface RunMigrateOptions {
  readonly databaseUrl: string;
  readonly migrationsFolder?: string;
  readonly rlsSqlPath?: string;
  /** Additional migration folders (typically one per module) with isolated ledgers. */
  readonly migrationSets?: readonly MigrationSet[];
  /** Additional RLS SQL files applied after core RLS. */
  readonly rlsSqlPaths?: readonly string[];
  /** Modules whose migrations/rls are applied after the core schema. */
  readonly modules?: readonly Pick<QFlowModule, 'migrations' | 'rls'>[];
  /** Overrides the core public tables expected to exist and have forced RLS. */
  readonly expectedCoreTables?: readonly string[];
}

export interface RunMigrateResult {
  readonly appliedRls: true;
  readonly tablesWithForceRls: number;
}

export const CORE_PUBLIC_TABLES: readonly string[] = [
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
];

function resolveExistingPath(candidates: readonly string[], label: string): string {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `Could not locate ${label}. Tried: ${candidates.join(', ')}`,
  );
}

export function resolveDefaultMigrationsFolder(): string {
  return resolveExistingPath(
    [
      path.resolve(__dirname, '../db/migrations'),
      path.resolve(__dirname, '../../src/db/migrations'),
    ],
    'Drizzle migrations folder',
  );
}

export function resolveDefaultRlsSqlPath(): string {
  return resolveExistingPath(
    [
      path.resolve(__dirname, '../db/rls.sql'),
      path.resolve(__dirname, '../../src/db/rls.sql'),
    ],
    'rls.sql file',
  );
}

function defaultModuleMigrationsTable(folder: string): string {
  const base = path
    .basename(path.resolve(folder))
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^_+/, '');
  return `__drizzle_migrations_${base || 'module'}`.slice(0, 63);
}

function assertValidMigrationTable(table: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
    throw new Error(`Invalid migrations table identifier: ${table}`);
  }
}

/**
 * Applies core Drizzle migrations + `rls.sql`, then any module migration sets
 * (each with its own ledger table) and module RLS SQL files. Finally verifies
 * `qflow_app` (`NOBYPASSRLS`), the presence of all core public tables, and
 * `FORCE ROW LEVEL SECURITY` across every public table created so far.
 */
export async function runMigrate(
  options: RunMigrateOptions,
): Promise<RunMigrateResult> {
  const migrationsFolder =
    options.migrationsFolder ?? resolveDefaultMigrationsFolder();
  const rlsSqlPath = options.rlsSqlPath ?? resolveDefaultRlsSqlPath();

  const additionalMigrationSets: MigrationSet[] = [
    ...(options.migrationSets ?? []),
    ...(options.modules ?? []).flatMap((mod) =>
      mod.migrations
        ? [
            {
              migrationsFolder: mod.migrations.folder,
              migrationsTable: mod.migrations.table,
            },
          ]
        : [],
    ),
  ];
  const additionalRlsSqlPaths: string[] = [
    ...(options.rlsSqlPaths ?? []),
    ...(options.modules ?? []).flatMap((mod) =>
      mod.rls ? [mod.rls.sqlPath] : [],
    ),
  ];
  const expectedCoreTables = options.expectedCoreTables ?? CORE_PUBLIC_TABLES;

  const sql = postgres(options.databaseUrl, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 15,
    onnotice: () => {},
  });

  try {
    const db = drizzle(sql);
    await migrate(db, { migrationsFolder });

    for (const set of additionalMigrationSets) {
      const table = set.migrationsTable ?? defaultModuleMigrationsTable(set.migrationsFolder);
      assertValidMigrationTable(table);
      await migrate(db, {
        migrationsFolder: path.resolve(set.migrationsFolder),
        migrationsTable: table,
      });
    }

    const rlsSql = await fsp.readFile(rlsSqlPath, 'utf8');
    await sql.unsafe(rlsSql);
    for (const extraRlsPath of additionalRlsSqlPaths) {
      const extraRlsSql = await fsp.readFile(extraRlsPath, 'utf8');
      await sql.unsafe(extraRlsSql);
    }

    const roleRows = await sql<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT rolsuper, rolbypassrls
      FROM pg_roles
      WHERE rolname = 'qflow_app'
      LIMIT 1
    `;
    const appRole = roleRows[0];
    if (!appRole || appRole.rolsuper || appRole.rolbypassrls) {
      throw new Error(
        'Database verification failed: role qflow_app missing or has SUPERUSER/BYPASSRLS',
      );
    }

    const rlsRows = await sql<
      { relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]
    >`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      INNER JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind = 'r'
      ORDER BY c.relname
    `;

    const presentTables = new Set(rlsRows.map((row) => row.relname));
    const missingCore = expectedCoreTables.filter((table) => !presentTables.has(table));
    const missingRls = rlsRows.filter(
      (row) => !row.relrowsecurity || !row.relforcerowsecurity,
    );
    if (missingCore.length > 0 || missingRls.length > 0) {
      throw new Error(
        `RLS verification failed (tables=${rlsRows.length}, missing_core=${missingCore.join(',')}, missing_rls=${missingRls.map((r) => r.relname).join(',')})`,
      );
    }

    return {
      appliedRls: true,
      tablesWithForceRls: rlsRows.length,
    };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function main(): Promise<void> {
  const migratorUrl = process.env.DATABASE_MIGRATOR_URL?.trim();
  if (!migratorUrl) {
    console.error(
      'ERROR: DATABASE_MIGRATOR_URL is required (must connect as qflow_migrator, never qflow_app).',
    );
    process.exit(1);
  }

  const result = await runMigrate({ databaseUrl: migratorUrl });
  console.log(
    JSON.stringify({
      ok: true,
      migrations_applied: true,
      rls_applied: result.appliedRls,
      tables_with_force_rls: result.tablesWithForceRls,
    }),
  );
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((error) => {
    console.error('Migration failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
