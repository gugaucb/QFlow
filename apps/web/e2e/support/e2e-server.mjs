import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');

const SUPERUSER_URL =
  process.env.E2E_PG_SUPERUSER_URL ??
  process.env.TEST_POSTGRES_SUPERUSER_URL ??
  'postgres://postgres:qflow_test@127.0.0.1:54329/qflow_test';

const MIGRATOR_URL =
  process.env.E2E_PG_MIGRATOR_URL ??
  process.env.TEST_POSTGRES_MIGRATOR_URL ??
  'postgres://qflow_migrator:migrator_pw@127.0.0.1:54329/qflow_test';

const APP_URL =
  process.env.E2E_PG_APP_URL ??
  process.env.TEST_POSTGRES_APP_URL ??
  'postgres://qflow_app:app_pw@127.0.0.1:54329/qflow_test';

const PORT = process.env.E2E_PORT ?? '4173';
const HOST = '127.0.0.1';
const APP_ORIGIN = process.env.E2E_BASE_URL ?? `http://${HOST}:${PORT}`;

function normalizeAppBasePath(raw) {
  const trimmed = (raw ?? '/').trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, '') || '/';
}

const APP_BASE_PATH = normalizeAppBasePath(process.env.E2E_APP_BASE_PATH);

const API_ENTRY = path.join(REPO_ROOT, 'apps/api/dist/index.js');
const MIGRATE_CLI = path.join(REPO_ROOT, 'apps/api/dist/cli/migrate.js');
const BOOTSTRAP_CLI = path.join(REPO_ROOT, 'apps/api/dist/cli/bootstrap-admin.js');
const WEB_DIST_DIR = path.join(REPO_ROOT, 'apps/web/dist');
const WEB_INDEX_HTML = path.join(WEB_DIST_DIR, 'index.html');

function assertBuiltArtifacts() {
  const missing = [API_ENTRY, MIGRATE_CLI, BOOTSTRAP_CLI, WEB_INDEX_HTML].filter(
    (p) => !fs.existsSync(p),
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing compiled build artifacts required for E2E (${missing.join(', ')}). Run "pnpm build" first.`,
    );
  }

  const expectedAssetPrefix =
    APP_BASE_PATH === '/' ? '/assets/' : `${APP_BASE_PATH}/assets/`;
  const indexHtml = fs.readFileSync(WEB_INDEX_HTML, 'utf8');
  const acceptsRelativeAssets = /(?:src|href)=["']\.\/assets\//.test(indexHtml);
  if (!acceptsRelativeAssets && !indexHtml.includes(expectedAssetPrefix)) {
    throw new Error(
      `Web bundle at ${WEB_DIST_DIR} does not reference assets under "./assets/" or "${expectedAssetPrefix}". Rebuild the web app ("pnpm --filter @qflow/web build").`,
    );
  }
}

function parseUrlCredentials(urlString, fallbackPassword, fallbackDb) {
  const parsed = new URL(urlString);
  return {
    password: parsed.password ? decodeURIComponent(parsed.password) : fallbackPassword,
    dbName: parsed.pathname.replace(/^\//, '') || fallbackDb,
  };
}

function escapeSqlLiteral(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

function escapeSqlIdentifier(value) {
  return `"${value.replace(/"/g, '""')}"`;
}

async function ensureDatabaseRoles() {
  const requireFromApi = createRequire(path.join(REPO_ROOT, 'apps/api/package.json'));
  const postgresMod = requireFromApi('postgres');
  const postgres = typeof postgresMod === 'function' ? postgresMod : postgresMod.default;

  const migratorInfo = parseUrlCredentials(MIGRATOR_URL, 'migrator_pw', 'qflow_test');
  const appInfo = parseUrlCredentials(APP_URL, 'app_pw', 'qflow_test');
  const dbName = migratorInfo.dbName;

  const suSql = postgres(SUPERUSER_URL, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 15,
    onnotice: () => {},
  });

  try {
    await suSql.unsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qflow_migrator') THEN
          CREATE ROLE qflow_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD ${escapeSqlLiteral(migratorInfo.password)};
        ELSE
          ALTER ROLE qflow_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD ${escapeSqlLiteral(migratorInfo.password)};
        END IF;

        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qflow_app') THEN
          CREATE ROLE qflow_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD ${escapeSqlLiteral(appInfo.password)};
        ELSE
          ALTER ROLE qflow_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD ${escapeSqlLiteral(appInfo.password)};
        END IF;
      END
      $$;
      GRANT ALL ON DATABASE ${escapeSqlIdentifier(dbName)} TO qflow_migrator;
      ALTER SCHEMA public OWNER TO qflow_migrator;
      GRANT ALL ON SCHEMA public TO qflow_migrator;
    `);
  } finally {
    await suSql.end({ timeout: 5 });
  }
}

function runNodeCli(scriptPath, extraEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...extraEnv },
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${path.basename(scriptPath)} exited with code ${code}`));
      }
    });
  });
}

async function main() {
  assertBuiltArtifacts();
  await ensureDatabaseRoles();
  await runNodeCli(MIGRATE_CLI, { DATABASE_MIGRATOR_URL: MIGRATOR_URL });

  const serverChild = spawn(process.execPath, [API_ENTRY], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST,
      PORT,
      LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'warn',
      WEB_DIST_DIR,
      WEB_APP_BASE_PATH: APP_BASE_PATH,
      DATABASE_URL: APP_URL,
      QFLOW_PIN_PEPPER_CURRENT:
        process.env.QFLOW_PIN_PEPPER_CURRENT ??
        'e2e-pin-pepper-current-at-least-32-bytes!',
      QFLOW_TENANT_KEY_CURRENT:
        process.env.QFLOW_TENANT_KEY_CURRENT ??
        'e2e-tenant-key-current-at-least-32-bytes!',
      JWT_ACCESS_SECRET:
        process.env.JWT_ACCESS_SECRET ??
        'e2e-jwt-access-secret-at-least-32-bytes!!',
      COOKIE_SECRET:
        process.env.COOKIE_SECRET ??
        'e2e-cookie-secret-must-be-at-least-32-bytes!',
      APP_ORIGIN,
      TRUST_PROXY_CIDRS: '127.0.0.1/32,::1/128',
      METRICS_TOKEN: process.env.METRICS_TOKEN ?? 'e2e-metrics-token-1234',
      // One runner IP drives every scenario (pairing codes, PIN entries and public
      // tracking polls for many ephemeral tenants), so relax anti-abuse limits here.
      // Production keeps the defaults because the scale defaults to 1.
      QFLOW_RATE_LIMIT_SCALE: process.env.QFLOW_RATE_LIMIT_SCALE ?? '100',
    },
    stdio: 'inherit',
  });

  const forwardSignal = (signal) => {
    if (!serverChild.killed) {
      serverChild.kill(signal);
    }
  };

  process.on('SIGTERM', () => forwardSignal('SIGTERM'));
  process.on('SIGINT', () => forwardSignal('SIGINT'));

  serverChild.on('exit', (code, signal) => {
    if (signal) {
      process.exit(0);
    }
    process.exit(code ?? 0);
  });
}

main().catch((error) => {
  console.error('[e2e-server] Failed to start:', error);
  process.exit(1);
});
