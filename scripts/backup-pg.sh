#!/usr/bin/env bash
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
CRYPTO_BIN="${SCRIPT_DIR}/lib/backup-crypto.mjs"
# shellcheck source=scripts/lib/pg-common.sh
source "${SCRIPT_DIR}/lib/pg-common.sh"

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

require_valid_backup_key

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

run_pg_tool pg_dump "" "${DB_URL}" --format=custom --compress=9 --no-owner \
  | node "${CRYPTO_BIN}" encrypt --output "${TMP_ENC}" --sha256-out "${TMP_SHA}" > "${TMP_META}"

mv "${TMP_ENC}" "${FINAL_ENC}"
sed "s|$(basename "${TMP_ENC}")|${BASE_NAME}|g" "${TMP_SHA}" > "${FINAL_SHA}"
rm -f "${TMP_SHA}"
mv "${TMP_META}" "${FINAL_META}"
chmod 600 "${FINAL_ENC}" "${FINAL_SHA}" "${FINAL_META}"

# Weekly promotion on Sundays (UTC day-of-week 7) or forced
DAY_OF_WEEK="$(date -u +%u)"
IS_WEEKLY="0"
WEEKLY_ENC="${WEEKLY_DIR}/${BASE_NAME}"
if [[ "${DAY_OF_WEEK}" == "7" || "${FORCE_WEEKLY}" == "1" ]]; then
  IS_WEEKLY="1"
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

upload_offsite() {
  local tier="$1"
  local enc_path="$2"
  local name
  name="$(basename "${enc_path}")"

  if [[ -n "${QFLOW_BACKUP_S3_URI:-}" ]]; then
    if ! command -v aws >/dev/null 2>&1; then
      echo "ERROR: QFLOW_BACKUP_S3_URI is set but aws CLI is not installed." >&2
      exit 1
    fi
    local s3_prefix="${QFLOW_BACKUP_S3_URI%/}"
    local aws_args=()
    if [[ -n "${QFLOW_BACKUP_S3_ENDPOINT:-}" ]]; then
      aws_args+=(--endpoint-url "${QFLOW_BACKUP_S3_ENDPOINT}")
    fi
    aws ${aws_args[@]+"${aws_args[@]}"} s3 cp "${enc_path}" "${s3_prefix}/${tier}/${name}"
    aws ${aws_args[@]+"${aws_args[@]}"} s3 cp "${enc_path}.sha256" "${s3_prefix}/${tier}/${name}.sha256"
    aws ${aws_args[@]+"${aws_args[@]}"} s3 cp "${enc_path}.meta.json" "${s3_prefix}/${tier}/${name}.meta.json"
  fi

  if [[ -n "${QFLOW_BACKUP_RCLONE_REMOTE:-}" ]]; then
    if ! command -v rclone >/dev/null 2>&1; then
      echo "ERROR: QFLOW_BACKUP_RCLONE_REMOTE is set but rclone is not installed." >&2
      exit 1
    fi
    rclone copy "${enc_path}" "${QFLOW_BACKUP_RCLONE_REMOTE}/${tier}/"
    rclone copy "${enc_path}.sha256" "${QFLOW_BACKUP_RCLONE_REMOTE}/${tier}/"
    rclone copy "${enc_path}.meta.json" "${QFLOW_BACKUP_RCLONE_REMOTE}/${tier}/"
  fi
}

upload_offsite "daily" "${FINAL_ENC}"
if [[ "${IS_WEEKLY}" == "1" ]]; then
  upload_offsite "weekly" "${WEEKLY_ENC}"
fi

echo "Encrypted backup created: ${FINAL_ENC}"
cat "${FINAL_META}"
