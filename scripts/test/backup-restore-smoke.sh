#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/qflow-backup-smoke.XXXXXX")"
SRC_CONTAINER="qflow-smoke-src-$$"
DST_CONTAINER="qflow-smoke-dst-$$"
SRC_PORT="55431"
DST_PORT="55432"
API_PORT="33445"
API_PID=""

cleanup() {
  if [[ -n "${API_PID}" ]] && kill -0 "${API_PID}" 2>/dev/null; then
    kill "${API_PID}" 2>/dev/null || true
    wait "${API_PID}" 2>/dev/null || true
  fi
  docker rm -f "${SRC_CONTAINER}" "${DST_CONTAINER}" >/dev/null 2>&1 || true
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

echo "[1/7] Starting ephemeral PostgreSQL 16 source & clean target containers..."
docker run -d --name "${SRC_CONTAINER}" \
  -e POSTGRES_PASSWORD=qflow_smoke_su \
  -e POSTGRES_DB=qflow \
  -p "127.0.0.1:${SRC_PORT}:5432" \
  postgres:16-alpine >/dev/null

docker run -d --name "${DST_CONTAINER}" \
  -e POSTGRES_PASSWORD=qflow_smoke_su \
  -e POSTGRES_DB=qflow \
  -p "127.0.0.1:${DST_PORT}:5432" \
  postgres:16-alpine >/dev/null

wait_pg() {
  local container="$1"
  for _ in $(seq 1 90); do
    # Probe TCP explicitly: postgres:16-alpine's initdb temp server uses listen_addresses=''
    # (Unix socket only), so socket pg_isready can succeed right before temp fast shutdown.
    if docker exec "${container}" pg_isready -h 127.0.0.1 -p 5432 -U postgres -d qflow >/dev/null 2>&1 \
      && docker exec "${container}" psql -U postgres -d qflow -tAc "SELECT 1" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "ERROR: ${container} did not become ready in time." >&2
  docker logs "${container}" 2>&1 | tail -30 >&2 || true
  exit 1
}

wait_pg "${SRC_CONTAINER}"
wait_pg "${DST_CONTAINER}"

echo "[2/7] Provisioning roles, running migrations + RLS, and seeding multi-tenant data on source..."
docker exec -i "${SRC_CONTAINER}" psql -v ON_ERROR_STOP=1 -U postgres -d qflow <<'SQL'
CREATE ROLE qflow_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD 'migrator_pw';
CREATE ROLE qflow_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'app_pw';
GRANT ALL ON DATABASE qflow TO qflow_migrator;
ALTER SCHEMA public OWNER TO qflow_migrator;
GRANT ALL ON SCHEMA public TO qflow_migrator;
SQL

SRC_MIGRATOR_URL="postgres://qflow_migrator:migrator_pw@127.0.0.1:${SRC_PORT}/qflow"
DST_SUPERUSER_URL="postgres://postgres:qflow_smoke_su@127.0.0.1:${DST_PORT}/qflow"
DST_MIGRATOR_URL="postgres://qflow_migrator:migrator_pw@127.0.0.1:${DST_PORT}/qflow"
DST_APP_URL="postgres://qflow_app:app_pw@127.0.0.1:${DST_PORT}/qflow"

DATABASE_MIGRATOR_URL="${SRC_MIGRATOR_URL}" node "${REPO_ROOT}/apps/api/dist/cli/migrate.js"

ORG_A_ID="0195a3c0-0000-7000-8000-000000000101"
ORG_B_ID="0195a3c0-0000-7000-8000-000000000202"
UNIT_A_ID="0195a3c0-0000-7000-8000-000000000111"

docker exec -i "${SRC_CONTAINER}" psql -v ON_ERROR_STOP=1 -U qflow_migrator -d qflow <<SQL
INSERT INTO organizacoes (id, nome, slug, status)
VALUES
  ('${ORG_A_ID}', 'Org Smoke Alfa', 'org-smoke-alfa', 'ativa'),
  ('${ORG_B_ID}', 'Org Smoke Beta', 'org-smoke-beta', 'ativa');

INSERT INTO unidades (id, organizacao_id, nome, slug, template_nicho, modo_multi_etapa, dicionario_rotulos)
VALUES
  ('${UNIT_A_ID}', '${ORG_A_ID}', 'Unidade Smoke Alfa', 'unidade-smoke-alfa', 'direto', false, '{"rotulo_pessoa":"Cliente"}'::jsonb);
SQL

echo "[3/7] Creating AES-256-GCM encrypted backup..."
BACKUP_KEY_GOOD="qflow-smoke-backup-key-at-least-32-bytes-long!"
BACKUP_KEY_BAD="wrong-smoke-backup-key-at-least-32-bytes-long!"
BACKUP_ROOT="${WORK_DIR}/backups"

QFLOW_BACKUP_KEY="${BACKUP_KEY_GOOD}" \
QFLOW_BACKUP_DIR="${BACKUP_ROOT}" \
QFLOW_PG_DOCKER_CONTAINER="${SRC_CONTAINER}" \
DATABASE_BACKUP_URL="postgres://qflow_migrator:migrator_pw@127.0.0.1:5432/qflow" \
  "${REPO_ROOT}/scripts/backup-pg.sh"

ENC_FILE="$(find "${BACKUP_ROOT}/daily" -name '*.qflow.enc' | head -n 1)"
if [[ -z "${ENC_FILE}" || ! -f "${ENC_FILE}" || ! -f "${ENC_FILE}.sha256" || ! -f "${ENC_FILE}.meta.json" ]]; then
  echo "ERROR: Expected encrypted backup artifacts were not created." >&2
  exit 1
fi

echo "[4/7] Negative test 1: tampering 1 byte in encrypted artifact MUST fail (exit 1)..."
TAMPERED_FILE="${WORK_DIR}/tampered.qflow.enc"
cp "${ENC_FILE}" "${TAMPERED_FILE}"
cp "${ENC_FILE}.sha256" "${TAMPERED_FILE}.sha256"
node -e '
  const fs = require("node:fs");
  const buf = fs.readFileSync(process.argv[1]);
  const idx = Math.min(buf.length - 17, 64);
  buf[idx] = buf[idx] ^ 0x01;
  fs.writeFileSync(process.argv[1], buf);
' "${TAMPERED_FILE}"

set +e
QFLOW_BACKUP_KEY="${BACKUP_KEY_GOOD}" \
QFLOW_PG_DOCKER_CONTAINER="${DST_CONTAINER}" \
RESTORE_SUPERUSER_URL="postgres://postgres:qflow_smoke_su@127.0.0.1:5432/qflow" \
RESTORE_MIGRATOR_URL="postgres://qflow_migrator:migrator_pw@127.0.0.1:5432/qflow" \
  "${REPO_ROOT}/scripts/restore-pg.sh" "${TAMPERED_FILE}" >/dev/null 2>&1
STATUS_TAMPER_SHA=$?
set -e
if [[ "${STATUS_TAMPER_SHA}" -eq 0 ]]; then
  echo "ERROR: restore-pg.sh succeeded on 1-byte tampered backup (expected exit 1)." >&2
  exit 1
fi

echo "[5/7] Negative test 2: tampering 1 byte with forged .sha256 MUST fail AES-256-GCM auth tag (exit 1)..."
node -e '
  const crypto = require("node:crypto");
  const fs = require("node:fs");
  const path = require("node:path");
  const data = fs.readFileSync(process.argv[1]);
  const hex = crypto.createHash("sha256").update(data).digest("hex");
  fs.writeFileSync(process.argv[1] + ".sha256", `${hex}  ${path.basename(process.argv[1])}\n`);
' "${TAMPERED_FILE}"

set +e
QFLOW_BACKUP_KEY="${BACKUP_KEY_GOOD}" \
QFLOW_PG_DOCKER_CONTAINER="${DST_CONTAINER}" \
RESTORE_SUPERUSER_URL="postgres://postgres:qflow_smoke_su@127.0.0.1:5432/qflow" \
RESTORE_MIGRATOR_URL="postgres://qflow_migrator:migrator_pw@127.0.0.1:5432/qflow" \
  "${REPO_ROOT}/scripts/restore-pg.sh" "${TAMPERED_FILE}" >/dev/null 2>&1
STATUS_TAMPER_GCM=$?
set -e
if [[ "${STATUS_TAMPER_GCM}" -eq 0 ]]; then
  echo "ERROR: restore-pg.sh bypassed AES-256-GCM tag check (expected exit 1)." >&2
  exit 1
fi

echo "[6/7] Negative test 3: wrong QFLOW_BACKUP_KEY MUST fail (exit 1)..."
set +e
QFLOW_BACKUP_KEY="${BACKUP_KEY_BAD}" \
QFLOW_PG_DOCKER_CONTAINER="${DST_CONTAINER}" \
RESTORE_SUPERUSER_URL="postgres://postgres:qflow_smoke_su@127.0.0.1:5432/qflow" \
RESTORE_MIGRATOR_URL="postgres://qflow_migrator:migrator_pw@127.0.0.1:5432/qflow" \
  "${REPO_ROOT}/scripts/restore-pg.sh" "${ENC_FILE}" >/dev/null 2>&1
STATUS_BAD_KEY=$?
set -e
if [[ "${STATUS_BAD_KEY}" -eq 0 ]]; then
  echo "ERROR: restore-pg.sh succeeded with wrong QFLOW_BACKUP_KEY (expected exit 1)." >&2
  exit 1
fi

echo "[7/7] Positive restore into clean PostgreSQL 16 + /readyz + RLS check with qflow_app..."
QFLOW_BACKUP_KEY="${BACKUP_KEY_GOOD}" \
QFLOW_PG_DOCKER_CONTAINER="${DST_CONTAINER}" \
RESTORE_SUPERUSER_URL="postgres://postgres:qflow_smoke_su@127.0.0.1:5432/qflow" \
RESTORE_MIGRATOR_URL="postgres://qflow_migrator:migrator_pw@127.0.0.1:5432/qflow" \
RESTORE_APP_URL="postgres://qflow_app:app_pw@127.0.0.1:5432/qflow" \
  "${REPO_ROOT}/scripts/restore-pg.sh" "${ENC_FILE}"

# Verify tenant isolation query directly with qflow_app
docker exec -i "${DST_CONTAINER}" psql -v ON_ERROR_STOP=1 -U qflow_app -d qflow <<SQL
BEGIN;
SELECT set_config('app.organizacao_id', '${ORG_A_ID}', true);
DO \$\$
DECLARE
  v_cnt int;
  v_slug text;
BEGIN
  SELECT COUNT(*), MAX(slug) INTO v_cnt, v_slug FROM organizacoes;
  IF v_cnt <> 1 OR v_slug <> 'org-smoke-alfa' THEN
    RAISE EXCEPTION 'RLS isolation failed after restore: count=%, slug=%', v_cnt, v_slug;
  END IF;
END
\$\$;
COMMIT;
SQL

# Boot API against restored DB with qflow_app and verify /readyz
NODE_ENV=production \
HOST=127.0.0.1 \
PORT="${API_PORT}" \
LOG_LEVEL=silent \
DATABASE_URL="${DST_APP_URL}" \
QFLOW_PIN_PEPPER_CURRENT="smoke-pin-pepper-at-least-32-bytes-long!" \
QFLOW_TENANT_KEY_CURRENT="smoke-tenant-key-at-least-32-bytes-long!" \
JWT_ACCESS_SECRET="smoke-jwt-secret-at-least-32-bytes-long!!" \
COOKIE_SECRET="smoke-cookie-secret-at-least-32-bytes-long!" \
APP_ORIGIN="http://127.0.0.1:${API_PORT}" \
TRUST_PROXY_CIDRS="127.0.0.1/32" \
METRICS_TOKEN="smoke-metrics-token-1234" \
  node "${REPO_ROOT}/apps/api/dist/index.js" > "${WORK_DIR}/api.log" 2>&1 &
API_PID=$!

READY_OK="0"
for _ in $(seq 1 60); do
  if node -e '
    fetch(process.argv[1]).then(async (r) => {
      if (r.status !== 200) process.exit(1);
      const body = await r.json();
      if (!body.ok || body.database !== "ok" || body.listen_channel !== "ok") process.exit(1);
      process.exit(0);
    }).catch(() => process.exit(1));
  ' "http://127.0.0.1:${API_PORT}/readyz" 2>/dev/null; then
    READY_OK="1"
    break
  fi
  sleep 1
done

if [[ "${READY_OK}" != "1" ]]; then
  echo "ERROR: Restored API /readyz did not return 200 ok." >&2
  if [[ -s "${WORK_DIR}/api.log" ]]; then
    echo "--- API log (tail) ---" >&2
    tail -40 "${WORK_DIR}/api.log" >&2 || true
  fi
  exit 1
fi

echo "PASS: backup-restore-smoke.sh verified AES-256-GCM encryption, tamper/wrong-key rejection, clean restore, RLS with qflow_app, and /readyz."
