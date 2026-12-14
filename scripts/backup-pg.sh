#!/usr/bin/env bash
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
CRYPTO_BIN="${SCRIPT_DIR}/lib/backup-crypto.mjs"

BACKUP_DIR="${QFLOW_BACKUP_DIR:-${REPO_ROOT}/backups}"
RETENTION_DAILY="${QFLOW_BACKUP_RETENTION_DAILY:-7}"
RETENTION_WEEKLY="${QFLOW_BACKUP_RETENTION_WEEKLY:-4}"
PG_IMAGE="${QFLOW_POSTGRES_IMAGE:-postgres:16-alpine}"
PG_DOCKER_CONTAINER="${QFLOW_PG_DOCKER_CONTAINER:-}"
PG_DOCKER_NETWORK="${QFLOW_PG_DOCKER_NETWORK:-}"
FORCE_WEEKLY="${QFLOW_BACKUP_FORCE_WEEKLY:-0}"

DB_URL="${DATABASE_BACKUP_URL:-${DATABASE_MIGRATOR_URL:-}}"
if [[ -z "${DB_URL}" ]]; then
  echo "ERROR: DATABASE_BACKUP_URL (or DATABASE_MIGRATOR_URL) is required." >&2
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

DAILY_DIR="${BACKUP_DIR}/daily"
WEEKLY_DIR="${BACKUP_DIR}/weekly"
mkdir -p "${DAILY_DIR}" "${WEEKLY_DIR}"

UTC_TS="$(date -u +%Y%m%dT%H%M%SZ)"
BASE_NAME="qflow-${UTC_TS}.dump.qflow.enc"
FINAL_ENC="${DAILY_DIR}/${BASE_NAME}"
FINAL_SHA="${FINAL_ENC}.sha256"
FINAL_META="${FINAL_ENC}.meta.json"

TMP_ENC="$(mktemp "${DAILY_DIR}/.${BASE_NAME}.tmp.XXXXXX")"
TMP_SHA="$(mktemp "${DAILY_DIR}/.${BASE_NAME}.sha.XXXXXX")"
TMP_META="$(mktemp "${DAILY_DIR}/.${BASE_NAME}.meta.XXXXXX")"

cleanup() {
  rm -f "${TMP_ENC}" "${TMP_SHA}" "${TMP_META}"
}
trap cleanup EXIT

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

run_pg_dump() {
  if command -v pg_dump >/dev/null 2>&1; then
    pg_dump --format=custom --compress=9 --no-owner --dbname="${DB_URL}"
    return
  fi

  if ! command -v docker >/dev/null 2>&1; then
    echo "ERROR: Neither pg_dump nor docker is available." >&2
    exit 1
  fi

  if [[ -n "${PG_DOCKER_CONTAINER}" ]]; then
    docker exec -i "${PG_DOCKER_CONTAINER}" pg_dump --format=custom --compress=9 --no-owner --dbname="${DB_URL}"
    return
  fi

  local docker_db_url
  docker_db_url="$(rewrite_docker_localhost "${DB_URL}")"
  local docker_net_args=()
  if [[ -n "${PG_DOCKER_NETWORK}" ]]; then
    docker_net_args+=(--network "${PG_DOCKER_NETWORK}")
  else
    docker_net_args+=(--add-host=host.docker.internal:host-gateway)
  fi

  docker run --rm "${docker_net_args[@]}" "${PG_IMAGE}" \
    pg_dump --format=custom --compress=9 --no-owner --dbname="${docker_db_url}"
}

run_pg_dump | node "${CRYPTO_BIN}" encrypt --output "${TMP_ENC}" --sha256-out "${TMP_SHA}" > "${TMP_META}"

mv "${TMP_ENC}" "${FINAL_ENC}"
sed "s|$(basename "${TMP_ENC}")|${BASE_NAME}|g" "${TMP_SHA}" > "${FINAL_SHA}"
rm -f "${TMP_SHA}"
mv "${TMP_META}" "${FINAL_META}"
chmod 600 "${FINAL_ENC}" "${FINAL_SHA}" "${FINAL_META}"

# Weekly promotion on Sundays (UTC day-of-week 7) or forced
DAY_OF_WEEK="$(date -u +%u)"
WEEKLY_ENC="${WEEKLY_DIR}/${BASE_NAME}"
if [[ "${DAY_OF_WEEK}" == "7" || "${FORCE_WEEKLY}" == "1" ]]; then
  cp "${FINAL_ENC}" "${WEEKLY_ENC}"
  cp "${FINAL_SHA}" "${WEEKLY_ENC}.sha256"
  cp "${FINAL_META}" "${WEEKLY_ENC}.meta.json"
  chmod 600 "${WEEKLY_ENC}" "${WEEKLY_ENC}.sha256" "${WEEKLY_ENC}.meta.json"
fi

prune_dir() {
  local dir="$1"
  local keep="$2"
  local files=()
  while IFS= read -r line; do
    files+=("${line}")
  done < <(ls -1t "${dir}"/*.qflow.enc 2>/dev/null || true)

  if [[ "${#files[@]}" -gt "${keep}" ]]; then
    for ((i = keep; i < ${#files[@]}; i++)); do
      local old="${files[$i]}"
      rm -f "${old}" "${old}.sha256" "${old}.meta.json"
    done
  fi
}

prune_dir "${DAILY_DIR}" "${RETENTION_DAILY}"
prune_dir "${WEEKLY_DIR}" "${RETENTION_WEEKLY}"

# Optional S3 / rclone offsite upload
if [[ -n "${QFLOW_BACKUP_S3_URI:-}" ]]; then
  if ! command -v aws >/dev/null 2>&1; then
    echo "ERROR: QFLOW_BACKUP_S3_URI is set but aws CLI is not installed." >&2
    exit 1
  fi
  s3_prefix="${QFLOW_BACKUP_S3_URI%/}"
  aws_args=()
  if [[ -n "${QFLOW_BACKUP_S3_ENDPOINT:-}" ]]; then
    aws_args+=(--endpoint-url "${QFLOW_BACKUP_S3_ENDPOINT}")
  fi
  aws "${aws_args[@]}" s3 cp "${FINAL_ENC}" "${s3_prefix}/daily/${BASE_NAME}"
  aws "${aws_args[@]}" s3 cp "${FINAL_SHA}" "${s3_prefix}/daily/${BASE_NAME}.sha256"
  aws "${aws_args[@]}" s3 cp "${FINAL_META}" "${s3_prefix}/daily/${BASE_NAME}.meta.json"
fi

if [[ -n "${QFLOW_BACKUP_RCLONE_REMOTE:-}" ]]; then
  if ! command -v rclone >/dev/null 2>&1; then
    echo "ERROR: QFLOW_BACKUP_RCLONE_REMOTE is set but rclone is not installed." >&2
    exit 1
  fi
  rclone copy "${FINAL_ENC}" "${QFLOW_BACKUP_RCLONE_REMOTE}/daily/"
  rclone copy "${FINAL_SHA}" "${QFLOW_BACKUP_RCLONE_REMOTE}/daily/"
  rclone copy "${FINAL_META}" "${QFLOW_BACKUP_RCLONE_REMOTE}/daily/"
fi

echo "Encrypted backup created: ${FINAL_ENC}"
cat "${FINAL_META}"
