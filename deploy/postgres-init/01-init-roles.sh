#!/usr/bin/env bash
set -euo pipefail

MIGRATOR_PASS="${QFLOW_MIGRATOR_PASSWORD:?QFLOW_MIGRATOR_PASSWORD must be set}"
APP_PASS="${QFLOW_APP_PASSWORD:?QFLOW_APP_PASSWORD must be set}"

psql -v ON_ERROR_STOP=1 \
  --username "${POSTGRES_USER}" \
  --dbname "${POSTGRES_DB}" \
  --set=migrator_pass="${MIGRATOR_PASS}" \
  --set=app_pass="${APP_PASS}" \
  --set=target_db="${POSTGRES_DB}" <<'SQL'
SELECT set_config('qflow.migrator_pass', :'migrator_pass', false);
SELECT set_config('qflow.app_pass', :'app_pass', false);
SELECT set_config('qflow.target_db', :'target_db', false);

DO $$
DECLARE
  v_migrator_pass text := current_setting('qflow.migrator_pass');
  v_app_pass text := current_setting('qflow.app_pass');
  v_target_db text := current_setting('qflow.target_db');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qflow_migrator') THEN
    EXECUTE format(
      'CREATE ROLE qflow_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD %L',
      v_migrator_pass
    );
  ELSE
    EXECUTE format(
      'ALTER ROLE qflow_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD %L',
      v_migrator_pass
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qflow_app') THEN
    EXECUTE format(
      'CREATE ROLE qflow_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD %L',
      v_app_pass
    );
  ELSE
    EXECUTE format(
      'ALTER ROLE qflow_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD %L',
      v_app_pass
    );
  END IF;

  EXECUTE format('GRANT ALL ON DATABASE %I TO qflow_migrator', v_target_db);
END
$$;

ALTER SCHEMA public OWNER TO qflow_migrator;
GRANT ALL ON SCHEMA public TO qflow_migrator;
SQL
