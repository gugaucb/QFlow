import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { qflowSchema } from './schema.js';

export type QFlowDatabase = PostgresJsDatabase<typeof qflowSchema>;

export class DatabasePrivilegeError extends Error {
  readonly roleName: string;
  readonly rolsuper: boolean;
  readonly rolbypassrls: boolean;

  constructor(roleName: string, rolsuper: boolean, rolbypassrls: boolean) {
    super(
      `Refusing to start API with privileged PostgreSQL role "${roleName}" (rolsuper=${rolsuper}, rolbypassrls=${rolbypassrls}). Runtime MUST use qflow_app with NOBYPASSRLS.`,
    );
    this.name = 'DatabasePrivilegeError';
    this.roleName = roleName;
    this.rolsuper = rolsuper;
    this.rolbypassrls = rolbypassrls;
  }
}

interface RolePrivilegeRow {
  role_name: string;
  rolsuper: boolean;
  rolbypassrls: boolean;
}

/**
 * Verifies in pg_roles that the active database connection role does not possess
 * SUPERUSER or BYPASSRLS privileges.
 */
export async function assertLeastPrivilegeDbRole(sql: postgres.Sql): Promise<string> {
  const rows = await sql<RolePrivilegeRow[]>`
    SELECT
      current_user::text AS role_name,
      rolsuper,
      rolbypassrls
    FROM pg_roles
    WHERE rolname = current_user
  `;

  const row = rows[0];
  if (!row) {
    throw new DatabasePrivilegeError('unknown', true, true);
  }
  if (row.rolsuper || row.rolbypassrls) {
    throw new DatabasePrivilegeError(row.role_name, row.rolsuper, row.rolbypassrls);
  }
  return row.role_name;
}

export type ListenNotificationHandler = (payload: string) => void;

export interface DatabaseReadiness {
  readonly ok: boolean;
  readonly database: 'ok' | 'error';
  readonly listen_channel: 'ok' | 'error';
  readonly server_now: string;
}

export interface DatabaseRuntime {
  readonly sql: postgres.Sql;
  readonly db: QFlowDatabase;
  startListen(): Promise<void>;
  isListenReady(): boolean;
  onListenNotification(handler: ListenNotificationHandler): () => void;
  withTenantTransaction<T>(
    organizacaoId: string,
    fn: (tx: postgres.Sql) => Promise<T>,
  ): Promise<T>;
  withPlatformAdminTransaction<T>(fn: (tx: postgres.Sql) => Promise<T>): Promise<T>;
  checkReadiness(): Promise<DatabaseReadiness>;
  close(): Promise<void>;
}

/**
 * Creates the PostgreSQL runtime pool, Drizzle ORM handle, and dedicated
 * LISTEN qflow_events connection.
 */
export function createDatabaseRuntime(databaseUrl: string): DatabaseRuntime {
  const sql = postgres(databaseUrl, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  });

  const listenSql = postgres(databaseUrl, {
    max: 1,
    idle_timeout: 0,
    connect_timeout: 10,
    onnotice: () => {},
  });

  const db = drizzle(sql, { schema: qflowSchema });
  const listeners = new Set<ListenNotificationHandler>();
  let listenReady = false;
  let listenSubscription: { state?: { pid?: number }; unlisten(): Promise<void> } | null =
    null;

  async function startListen(): Promise<void> {
    if (listenReady && listenSubscription) {
      return;
    }
    listenSubscription = (await listenSql.listen(
      'qflow_events',
      (payload) => {
        for (const handler of listeners) {
          handler(payload);
        }
      },
      () => {
        listenReady = true;
      },
    )) as unknown as { state?: { pid?: number }; unlisten(): Promise<void> };
    listenReady = true;
  }

  function isListenReady(): boolean {
    return listenReady;
  }

  function onListenNotification(handler: ListenNotificationHandler): () => void {
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }

  async function withRlsTransaction<T>(
    organizacaoId: string,
    rlsMode: string,
    fn: (tx: postgres.Sql) => Promise<T>,
  ): Promise<T> {
    return sql.begin(async (txRaw) => {
      const tx = txRaw as unknown as postgres.Sql;
      await tx`SELECT set_config('app.organizacao_id', ${organizacaoId}, true)`;
      await tx`SELECT set_config('app.rls_mode', ${rlsMode}, true)`;
      return fn(tx);
    }) as Promise<T>;
  }

  async function withTenantTransaction<T>(
    organizacaoId: string,
    fn: (tx: postgres.Sql) => Promise<T>,
  ): Promise<T> {
    return withRlsTransaction(organizacaoId, '', fn);
  }

  async function withPlatformAdminTransaction<T>(
    fn: (tx: postgres.Sql) => Promise<T>,
  ): Promise<T> {
    return withRlsTransaction('', 'platform_admin', fn);
  }

  async function checkReadiness(): Promise<DatabaseReadiness> {
    let dbOk = false;
    let serverNow = new Date().toISOString();
    try {
      const rows = await sql<{ server_now: Date | string }[]>`SELECT NOW() AS server_now`;
      const rawNow = rows[0]?.server_now;
      if (rawNow !== undefined && rawNow !== null) {
        serverNow =
          rawNow instanceof Date ? rawNow.toISOString() : new Date(rawNow).toISOString();
        dbOk = true;
      }
    } catch {
      dbOk = false;
    }

    let listenOk = false;
    if (listenReady) {
      try {
        const listenPid = listenSubscription?.state?.pid;
        if (typeof listenPid === 'number' && listenPid > 0) {
          const pidRows = await sql<{ active: boolean }[]>`
            SELECT EXISTS(
              SELECT 1 FROM pg_stat_activity WHERE pid = ${listenPid}
            ) AS active
          `;
          listenOk = Boolean(pidRows[0]?.active);
        } else {
          await listenSql`SELECT 1`;
          listenOk = true;
        }
        if (!listenOk) {
          listenReady = false;
        }
      } catch {
        listenOk = false;
        listenReady = false;
      }
    }

    return {
      ok: dbOk && listenOk,
      database: dbOk ? 'ok' : 'error',
      listen_channel: listenOk ? 'ok' : 'error',
      server_now: serverNow,
    };
  }

  async function close(): Promise<void> {
    listenReady = false;
    if (listenSubscription) {
      try {
        await listenSubscription.unlisten();
      } catch {
        // Ignore unlisten errors during shutdown.
      }
      listenSubscription = null;
    }
    await Promise.allSettled([
      listenSql.end({ timeout: 5 }),
      sql.end({ timeout: 5 }),
    ]);
  }

  return {
    sql,
    db,
    startListen,
    isListenReady,
    onListenNotification,
    withTenantTransaction,
    withPlatformAdminTransaction,
    checkReadiness,
    close,
  };
}
