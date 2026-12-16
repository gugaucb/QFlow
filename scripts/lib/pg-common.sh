#!/usr/bin/env bash
# Shared PostgreSQL + backup-key helpers for backup-pg.sh and restore-pg.sh.

require_valid_backup_key() {
  if [[ -z "${QFLOW_BACKUP_KEY:-}" ]]; then
    echo "ERROR: QFLOW_BACKUP_KEY is required (>= 32 bytes)." >&2
    exit 1
  fi
  local key_bytes
  key_bytes="$(node -e "process.stdout.write(String(Buffer.byteLength(process.env.QFLOW_BACKUP_KEY || '', 'utf8')))")"
  if [[ "${key_bytes}" -lt 32 ]]; then
    echo "ERROR: QFLOW_BACKUP_KEY must be at least 32 bytes (got ${key_bytes})." >&2
    exit 1
  fi
}

rewrite_docker_localhost() {
  local raw_url="$1"
  node -e '
    const u = new URL(process.argv[1]);
    if (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1") {
      u.hostname = "host.docker.internal";
    }
    process.stdout.write(u.toString());
  ' "${raw_url}"
}

# Usage: run_pg_tool <tool_name> <docker_interactive_flag: -i or empty> <db_url> [tool args...]
run_pg_tool() {
  local tool="$1"
  local docker_io="$2"
  local target_url="$3"
  shift 3

  local docker_flags=()
  if [[ -n "${docker_io}" ]]; then
    docker_flags+=("${docker_io}")
  fi

  # An explicitly configured container wins over PATH lookups: callers that set
  # QFLOW_PG_DOCKER_CONTAINER (docker-compose stacks, smoke tests, CI) also pass a
  # container-local URL such as 127.0.0.1:5432, which a host client cannot reach -
  # and a host client may not even match the server major version.
  if [[ -n "${PG_DOCKER_CONTAINER:-}" ]]; then
    if ! command -v docker >/dev/null 2>&1; then
      echo "ERROR: QFLOW_PG_DOCKER_CONTAINER is set but docker is not available." >&2
      exit 1
    fi
    docker exec ${docker_flags[@]+"${docker_flags[@]}"} "${PG_DOCKER_CONTAINER}" "${tool}" "$@" --dbname="${target_url}"
    return
  fi

  if command -v "${tool}" >/dev/null 2>&1; then
    "${tool}" "$@" --dbname="${target_url}"
    return
  fi

  if ! command -v docker >/dev/null 2>&1; then
    echo "ERROR: Neither ${tool} nor docker is available." >&2
    exit 1
  fi

  local docker_url
  docker_url="$(rewrite_docker_localhost "${target_url}")"
  if [[ -n "${PG_DOCKER_NETWORK:-}" ]]; then
    docker_flags+=(--network "${PG_DOCKER_NETWORK}")
  else
    docker_flags+=(--add-host=host.docker.internal:host-gateway)
  fi

  docker run --rm ${docker_flags[@]+"${docker_flags[@]}"} "${PG_IMAGE:-postgres:16-alpine}" \
    "${tool}" "$@" --dbname="${docker_url}"
}
