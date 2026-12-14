#!/usr/bin/env bash
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
CRYPTO_BIN="${SCRIPT_DIR}/lib/backup-crypto.mjs"
RLS_SQL_PATH="${REPO_ROOT}/apps/api/src/db/rls.sql"
# shellcheck source=scripts/lib/pg-common.sh
source "${SCRIPT_DIR}/lib/pg-common.sh"

PG_IMAGE="${QFLOW_POSTGRES_IMAGE:-postgres:16-alpine}"
PG_DOCKER_CONTAINER="${QFLOW_PG_DOCKER_CONTAINER:-}"
PG_DOCKER_NETWORK="${QFLOW_PG_DOCKER_NETWORK:-}"

BACKUP_FILE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --file)
      BACKUP_FILE="${2:-}"
      shift 2
      ;;
    *)
      if [[ -z "${BACKUP_FILE}" ]]; then
        BACKUP_FILE="$1"
        shift
      else
        echo "Unknown argument: $1" >&2
        exit 1
      fi
      ;;
  esac
done

if [[ -z "${BACKUP_FILE}" || ! -f "${BACKUP_FILE}" ]]; then
  echo "Usage: restore-pg.sh <backup.dump.qflow.enc>" >&2
  exit 1
fi

require_valid_backup_key

MIGRATOR_URL="${RESTORE_MIGRATOR_URL:-${DATABASE_MIGRATOR_URL:-}}"
if [[ -z "${MIGRATOR_URL}" ]]; then
  echo "ERROR: RESTORE_MIGRATOR_URL (or DATABASE_MIGRATOR_URL) is required." >&2
  exit 1
fi

SUPERUSER_URL="${RESTORE_SUPERUSER_URL:-}"
APP_URL="${RESTORE_APP_URL:-}"

SHA_FILE="${BACKUP_FILE}.sha256"
if [[ ! -f "${SHA_FILE}" ]]; then
  echo "ERROR: Missing mandatory checksum file ${SHA_FILE} (aborting before restore)." >&2
  exit 1
fi

TMP_DUMP="$(mktemp "${TMPDIR:-/tmp}/qflow-restore.XXXXXX.dump")"
cleanup() {
  rm -f "${TMP_DUMP}"
}
trap cleanup EXIT

# 1. Verify mandatory SHA-256 and AES-256-GCM Auth Tag BEFORE touching PostgreSQL
node "${CRYPTO_BIN}" decrypt \
  --input "${BACKUP_FILE}" \
  --output "${TMP_DUMP}" \
  --sha256-file "${SHA_FILE}"

# 2. Optionally provision clean roles & schema if RESTORE_SUPERUSER_URL is provided
if [[ -n "${SUPERUSER_URL}" ]]; then
  MIGRATOR_PASS="${QFLOW_MIGRATOR_PASSWORD:-migrator_pw}"
  APP_PASS="${QFLOW_APP_PASSWORD:-app_pw}"
  DB_NAME="$(node -e 'const u = new URL(process.argv[1]); process.stdout.write(u.pathname.replace(/^\//, "") || "qflow");' "${MIGRATOR_URL}")"
  node -e '
    const [dbName, migPass, appPass] = process.argv.slice(1);
    const escLit = (s) => "'"'"'" + s.replace(/'"'"'/g, "'"'"''"'"'") + "'"'"'";
    const escId = (s) => "\"" + s.replace(/\"/g, "\"\"") + "\"";
    console.log(`DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '"'"'qflow_migrator'"'"') THEN
    CREATE ROLE qflow_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD ${escLit(migPass)};
  ELSE
    ALTER ROLE qflow_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD ${escLit(migPass)};
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '"'"'qflow_app'"'"') THEN
    CREATE ROLE qflow_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD ${escLit(appPass)};
  ELSE
    ALTER ROLE qflow_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD ${escLit(appPass)};
  END IF;
END
$$;
DROP SCHEMA IF EXISTS drizzle CASCADE;
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
ALTER SCHEMA public OWNER TO qflow_migrator;
GRANT USAGE ON SCHEMA public TO PUBLIC;
GRANT ALL ON DATABASE ${escId(dbName)} TO qflow_migrator;
GRANT ALL ON SCHEMA public TO qflow_migrator;`);
  ' "${DB_NAME}" "${MIGRATOR_PASS}" "${APP_PASS}" | run_pg_tool psql -i "${SUPERUSER_URL}" -v ON_ERROR_STOP=1
else
  run_pg_tool psql -i "${MIGRATOR_URL}" -v ON_ERROR_STOP=1 <<'SQL'
DROP SCHEMA IF EXISTS drizzle CASCADE;
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO PUBLIC;
SQL
fi

# 3. Restore dump as qflow_migrator
if command -v pg_restore >/dev/null 2>&1; then
  pg_restore --no-owner --no-privileges --exit-on-error --dbname="${MIGRATOR_URL}" "${TMP_DUMP}"
else
  run_pg_tool pg_restore -i "${MIGRATOR_URL}" --no-owner --no-privileges --exit-on-error < "${TMP_DUMP}"
fi

# 4. Reapply rls.sql (grants to qflow_app + FORCE RLS + SECURITY DEFINER owner)
run_pg_tool psql -i "${MIGRATOR_URL}" -v ON_ERROR_STOP=1 < "${RLS_SQL_PATH}"

# 5. Verify role privileges and FORCE ROW LEVEL SECURITY across all tables
run_pg_tool psql -i "${MIGRATOR_URL}" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  v_bad_role boolean;
  v_table_count int;
  v_missing_rls int;
BEGIN
  SELECT (rolsuper OR rolbypassrls) INTO v_bad_role
  FROM pg_roles WHERE rolname = 'qflow_app';
  IF v_bad_role IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'qflow_app missing or has privileged flags';
  END IF;

  SELECT COUNT(*), COUNT(*) FILTER (WHERE NOT (c.relrowsecurity AND c.relforcerowsecurity))
  INTO v_table_count, v_missing_rls
  FROM pg_class c
  INNER JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r';

  IF v_table_count < 23 OR v_missing_rls > 0 THEN
    RAISE EXCEPTION 'RLS check failed: tables=%, missing_rls=%', v_table_count, v_missing_rls;
  END IF;
END
$$;
SQL

# 6. Optional live RLS query verification using qflow_app
if [[ -n "${APP_URL}" ]]; then
  run_pg_tool psql -i "${APP_URL}" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  v_unscoped_count int;
BEGIN
  SELECT COUNT(*) INTO v_unscoped_count FROM organizacoes;
  IF v_unscoped_count <> 0 THEN
    RAISE EXCEPTION 'Expected 0 rows without app.organizacao_id under RLS, got %', v_unscoped_count;
  END IF;
END
$$;
SQL
fi

echo "Restore completed and RLS verified cleanly from ${BACKUP_FILE}"
