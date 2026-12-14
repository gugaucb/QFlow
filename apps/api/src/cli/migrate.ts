import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface RunMigrateOptions {
  readonly databaseUrl: string;
  readonly migrationsFolder?: string;
  readonly rlsSqlPath?: string;
}

export interface RunMigrateResult {
  readonly appliedRls: true;
  readonly tablesWithForceRls: number;
}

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

/**
 * Applies Drizzle schema migrations and `rls.sql` using the migrator connection,
 * then verifies `qflow_app` (`NOBYPASSRLS`) and `FORCE ROW LEVEL SECURITY` across
 * all public tables.
 */
export async function runMigrate(
  options: RunMigrateOptions,
): Promise<RunMigrateResult> {
  const migrationsFolder =
    options.migrationsFolder ?? resolveDefaultMigrationsFolder();
  const rlsSqlPath = options.rlsSqlPath ?? resolveDefaultRlsSqlPath();

  const sql = postgres(options.databaseUrl, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 15,
    onnotice: () => {},
  });

  try {
    const db = drizzle(sql);
    await migrate(db, { migrationsFolder });

    const rlsSql = await fsp.readFile(rlsSqlPath, 'utf8');
    await sql.unsafe(rlsSql);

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

    const missingRls = rlsRows.filter(
      (row) => !row.relrowsecurity || !row.relforcerowsecurity,
    );
    if (rlsRows.length < 23 || missingRls.length > 0) {
      throw new Error(
        `RLS verification failed (tables=${rlsRows.length}, missing=${missingRls.map((r) => r.relname).join(',')})`,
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
