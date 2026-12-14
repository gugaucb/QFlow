#!/usr/bin/env bash
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
CRYPTO_BIN="${SCRIPT_DIR}/lib/backup-crypto.mjs"
RLS_SQL_PATH="${REPO_ROOT}/apps/api/src/db/rls.sql"
PG_IMAGE="${QFLOW_POSTGRES_IMAGE:-postgres:16-alpine}"
PG_DOCKER_CONTAINER="${QFLOW_PG_DOCKER_CONTAINER:-}"
PG_DOCKER_NETWORK="${QFLOW_PG_DOCKER_NETWORK:-}"

BACKUP_FILE=""
SKIP_SHA256="0"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --file)
      BACKUP_FILE="${2:-}"
      shift 2
      ;;
    --skip-sha256)
      SKIP_SHA256="1"
      shift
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
  echo "Usage: restore-pg.sh <backup.dump.qflow.enc> [--skip-sha256]" >&2
  exit 1
fi

if [[ -z "${QFLOW_BACKUP_KEY:-}" ]]; then
  echo "ERROR: QFLOW_BACKUP_KEY is required (>= 32 bytes)." >&2
  exit 1
fi

KEY_BYTES="$(node -e "process.stdout.write(String(Buffer.byteLength(process.env.QFLOW_BACKUP_KEY || '', 'utf8')))")"
if [[ "${KEY_BYTES}" -lt 32 ]]; then
  echo "ERROR: QFLOW_BACKUP_KEY must be at least 32 bytes (got ${KEY_BYTES})." >&2
  exit 1
fi

MIGRATOR_URL="${RESTORE_MIGRATOR_URL:-${DATABASE_MIGRATOR_URL:-}}"
if [[ -z "${MIGRATOR_URL}" ]]; then
  echo "ERROR: RESTORE_MIGRATOR_URL (or DATABASE_MIGRATOR_URL) is required." >&2
  exit 1
fi

SUPERUSER_URL="${RESTORE_SUPERUSER_URL:-}"
APP_URL="${RESTORE_APP_URL:-}"

SHA_FILE="${BACKUP_FILE}.sha256"
TMP_DUMP="$(mktemp "${TMPDIR:-/tmp}/qflow-restore.XXXXXX.dump")"
cleanup() {
  rm -f "${TMP_DUMP}"
}
trap cleanup EXIT

# 1. Verify SHA-256 and AES-256-GCM Auth Tag BEFORE touching PostgreSQL
DECRYPT_ARGS=(--input "${BACKUP_FILE}" --output "${TMP_DUMP}")
if [[ "${SKIP_SHA256}" != "1" ]]; then
  if [[ ! -f "${SHA_FILE}" ]]; then
    echo "ERROR: Missing checksum file ${SHA_FILE} (aborting before restore)." >&2
    exit 1
  fi
  DECRYPT_ARGS+=(--sha256-file "${SHA_FILE}")
fi

node "${CRYPTO_BIN}" decrypt "${DECRYPT_ARGS[@]}"

rewrite_docker_localhost() {
  local raw_url="$1"
  node -e '
    const u = new URL(process.argv[1]);
    if (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1") {
      u.hostname = "host.docker.internal";
    }
    process.stdout.write(u.toString());
  ' "$raw_url"
}

run_psql_stdin() {
  local target_url="$1"
  if command -v psql >/dev/null 2>&1; then
    psql -v ON_ERROR_STOP=1 --dbname="${target_url}"
    return
  fi
  if ! command -v docker >/dev/null 2>&1; then
    echo "ERROR: Neither psql nor docker is available." >&2
    exit 1
  fi
  if [[ -n "${PG_DOCKER_CONTAINER}" ]]; then
    docker exec -i "${PG_DOCKER_CONTAINER}" psql -v ON_ERROR_STOP=1 --dbname="${target_url}"
    return
  fi
  local docker_url
  docker_url="$(rewrite_docker_localhost "${target_url}")"
  local docker_net_args=()
  if [[ -n "${PG_DOCKER_NETWORK}" ]]; then
    docker_net_args+=(--network "${PG_DOCKER_NETWORK}")
  else
    docker_net_args+=(--add-host=host.docker.internal:host-gateway)
  fi
  docker run --rm -i "${docker_net_args[@]}" "${PG_IMAGE}" \
    psql -v ON_ERROR_STOP=1 --dbname="${docker_url}"
}

run_pg_restore_stdin() {
  local target_url="$1"
  if command -v pg_restore >/dev/null 2>&1; then
    pg_restore --no-owner --no-privileges --exit-on-error --dbname="${target_url}" "${TMP_DUMP}"
    return
  fi
  if ! command -v docker >/dev/null 2>&1; then
    echo "ERROR: Neither pg_restore nor docker is available." >&2
    exit 1
  fi
  if [[ -n "${PG_DOCKER_CONTAINER}" ]]; then
    docker exec -i "${PG_DOCKER_CONTAINER}" pg_restore --no-owner --no-privileges --exit-on-error --dbname="${target_url}" < "${TMP_DUMP}"
    return
  fi
  local docker_url
  docker_url="$(rewrite_docker_localhost "${target_url}")"
  local docker_net_args=()
  if [[ -n "${PG_DOCKER_NETWORK}" ]]; then
    docker_net_args+=(--network "${PG_DOCKER_NETWORK}")
  else
    docker_net_args+=(--add-host=host.docker.internal:host-gateway)
  fi
  docker run --rm -i "${docker_net_args[@]}" "${PG_IMAGE}" \
    pg_restore --no-owner --no-privileges --exit-on-error --dbname="${docker_url}" < "${TMP_DUMP}"
}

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
  ' "${DB_NAME}" "${MIGRATOR_PASS}" "${APP_PASS}" | run_psql_stdin "${SUPERUSER_URL}"
else
  run_psql_stdin "${MIGRATOR_URL}" <<'SQL'
DROP SCHEMA IF EXISTS drizzle CASCADE;
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO PUBLIC;
SQL
fi

# 3. Restore dump as qflow_migrator
run_pg_restore_stdin "${MIGRATOR_URL}"

# 4. Reapply rls.sql (grants to qflow_app + FORCE RLS + SECURITY DEFINER owner)
run_psql_stdin "${MIGRATOR_URL}" < "${RLS_SQL_PATH}"

# 5. Verify role privileges and FORCE ROW LEVEL SECURITY across all tables
run_psql_stdin "${MIGRATOR_URL}" <<'SQL'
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
  run_psql_stdin "${APP_URL}" <<'SQL'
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
