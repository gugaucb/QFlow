# QFlow

[![QFlow CI Gate](https://github.com/gugaucb/QFlow/actions/workflows/ci.yml/badge.svg)](https://github.com/gugaucb/QFlow/actions/workflows/ci.yml)
[![Docker Image (GHCR)](https://github.com/gugaucb/QFlow/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/gugaucb/QFlow/actions/workflows/docker-publish.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

Assistive virtual queue SaaS for in-person service (clinics, labs, retail counters, notary offices and public service desks). QFlow guides a person from **Senha** issuance through every stop (**Passagem**) at the service desks (**Mesas**) of a **Unidade**, with accessibility (WCAG AAA) as a first-class goal.

## Features

- **Totem and mobile tracking**: high-contrast **Totem**, QR code tracking at `/s/:token`, no login for the public.
- **Desk panel** (`/mesa`): call next, recall, skip, forward to the next stage, PIN-based shared stations.
- **Lobby TV** (`/tv`): current call, recent calls, optional media, LGPD privacy mode.
- **NOC** (`/noc`): read-only dark wallboard with 4 KPIs, a custom SVG flow diagram and 3 Recharts charts.
- **Demo mode** (`/demo`): runs the same domain engine fully in the browser, with no API or database.
- **Multi-tenant backend**: Fastify, PostgreSQL 16+ with Row-Level Security, idempotent REST and 5 SSE streams.
- **Self-hosted Docker & LGPD tooling**: multi-stage non-root container, Docker Compose stack, `qflow-privacy` CLI (Art. 18 LGPD) and `AES-256-GCM` encrypted backup/restore scripts.

## Tech stack

| Layer | Technology |
|---|---|
| Monorepo | pnpm workspaces |
| Web (`apps/web`) | React 19, Vite, Tailwind CSS 4, Recharts, Zustand |
| API (`apps/api`) | Node.js 24+, Fastify 5, Drizzle ORM, PostgreSQL 16+ |
| Shared | `packages/domain` (pure business rules), `packages/contracts` (Zod schemas) |

## Prerequisites

- **For Docker Compose (recommended to run the full app):** [Docker](https://www.docker.com/) with Docker Compose v2
- **For local development without Docker app container:**
  - [Node.js](https://nodejs.org/) 24.7 or newer (`crypto.argon2` is used for password/PIN hashing)
  - [pnpm](https://pnpm.io/) 10 (`corepack enable` is enough)
  - PostgreSQL 16+ (or Docker running `postgres:16`)

## Quick start with Docker Compose (recommended)

Docker Compose starts PostgreSQL 16 (with `qflow_migrator` and least-privilege `qflow_app` `NOBYPASSRLS` roles), runs migrations and RLS policies automatically (`qflow-migrate`), and boots `qflow-app` serving both the API and the compiled web SPA on port `3000`.

### 1. Configure `.env` and start the stack

`qflow-app` fails fast at boot if any cryptographic secret (`>= 32` bytes) or `METRICS_TOKEN` is missing or weak. Generate `.env` from `.env.example` before starting:

```bash
cp .env.example .env
```

Replace the placeholder passwords and secrets in `.env` (you can generate `>= 32`-byte secrets with `openssl rand -base64 48`), then start the stack:

```bash
docker compose up --build -d
```

> By default `qflow-app` binds `127.0.0.1:3000` so public traffic goes through Caddy (`--profile proxy`) or Nginx rather than exposing `/metrics` directly on `0.0.0.0`. Set `QFLOW_APP_BIND_ADDR=0.0.0.0` only on a trusted private network.

Check health and readiness:

```bash
curl http://127.0.0.1:3000/healthz
curl http://127.0.0.1:3000/readyz   # database + LISTEN/NOTIFY channel
```

### 2. Create the initial `super_admin`

Run the idempotent `bootstrap-admin` CLI inside the `qflow-app` container:

```bash
docker compose exec -T \
  -e BOOTSTRAP_ADMIN_EMAIL=admin@qflow.local \
  -e BOOTSTRAP_ADMIN_PASSWORD='ChangeMeStrongPass123!' \
  -e BOOTSTRAP_ADMIN_NAME='Administrador QFlow' \
  qflow-app node dist/cli/bootstrap-admin.js
```

Or run interactively without passing credentials in env vars:

```bash
docker compose exec qflow-app node dist/cli/bootstrap-admin.js
```

### 3. Open the app

- **Login / Platform / Admin**: <http://localhost:3000/login> (and `/platform` for `super_admin`)
- **Demo mode (offline browser sandbox)**: <http://localhost:3000/demo>
- **Device pairing screen**: <http://localhost:3000/parear>

> **Note:** Auth cookies (`qflow_refresh`, `qflow_device`) and HSTS automatically enable `Secure` whenever `APP_ORIGIN` uses `https://`, and omit `Secure` over plain HTTP (such as `http://localhost:3000`) so all browsers—including Safari—can pair devices locally. For production deployments, enable HTTPS with the included Caddy reverse proxy (`docker compose --profile proxy up -d`) or the Nginx config in `deploy/nginx-qflow.conf`.

### Optional HTTPS reverse proxy (Caddy or Nginx)

To start QFlow behind Caddy with automatic TLS and unbuffered SSE (`flush_interval -1`):

```bash
QFLOW_DOMAIN=qflow.example.com APP_ORIGIN=https://qflow.example.com \
  docker compose --profile proxy up -d
```

If you already run Nginx on the host, use the reference configuration in [`deploy/nginx-qflow.conf`](deploy/nginx-qflow.conf) (sets `proxy_buffering off`, `X-Accel-Buffering: no`, and `proxy_read_timeout 1h` for the 5 SSE streams).

### Prebuilt image from GHCR (no local build)

Every push to `main` (and every `v*.*.*` tag) publishes a multi-arch (`linux/amd64`, `linux/arm64`) image to GitHub Container Registry via [`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml):

```bash
# .env must already be configured (see step 1 above)
export QFLOW_IMAGE=ghcr.io/gugaucb/qflow:latest
docker compose pull qflow-app qflow-migrate
docker compose up -d
```

Setting `QFLOW_IMAGE` makes both `qflow-app` and `qflow-migrate` resolve the registry image, so the Compose stack (PostgreSQL, roles init, migrations, RLS, optional Caddy proxy) runs unchanged with no local build. Without it, Compose keeps building `qflow-app:local` from source.

Available tags: `latest` (default branch), `main`, `<sha>` (short commit), and semver tags (`1.2.3`, `1.2`) when you push a release tag.

> The package is **public**: `docker pull ghcr.io/gugaucb/qflow:latest` works anonymously, no login needed. If it is ever switched to private, authenticate first with `echo $GITHUB_TOKEN | docker login ghcr.io -u <user> --password-stdin`.

### Portainer (GHCR, no local build)

[`docker-compose.ghcr.yml`](docker-compose.ghcr.yml) is a self-contained stack that pulls the published image from GHCR (`ghcr.io/gugaucb/qflow:latest` by default; override with `QFLOW_IMAGE`, e.g. `ghcr.io/gugaucb/qflow:sha-4908185`). It embeds the PostgreSQL role bootstrap and Caddyfile inline, so it does not depend on repository files on the Portainer host.

1. In Portainer go to **Stacks → Add stack → Web editor** and paste the contents of `docker-compose.ghcr.yml`.
2. Fill the required variables in **Environment variables** (or use **Load variables from .env file** with a filled `.env`):
   `POSTGRES_PASSWORD`, `QFLOW_MIGRATOR_PASSWORD`, `QFLOW_APP_PASSWORD`, `QFLOW_PIN_PEPPER_CURRENT`, `QFLOW_TENANT_KEY_CURRENT`, `JWT_ACCESS_SECRET`, `COOKIE_SECRET`, `METRICS_TOKEN`.
3. Deploy the stack. `qflow-migrate` runs once and exits with code 0 before `qflow-app` starts.
4. Optionally set `QFLOW_DOMAIN`, `APP_ORIGIN=https://<domain>` and `COMPOSE_PROFILES=proxy` to enable the bundled Caddy HTTPS proxy.

After the stack is running, create the initial `super_admin` from the Portainer console:

```bash
docker exec -it <qflow-app-container> node dist/cli/bootstrap-admin.js
```

> The Postgres role bootstrap runs only when the `qflow_pgdata` volume is empty. If you reuse an existing database volume, the roles are already present.

## Quick start (web only, no backend)

The demo mode needs neither the API nor a database:

```bash
git clone https://github.com/gugaucb/QFlow.git qflow
cd qflow
pnpm install
pnpm --filter @qflow/domain --filter @qflow/contracts build
pnpm --filter @qflow/web dev
```

Open <http://localhost:5173/demo>.

## Running locally without the app container (dev mode)

### 1. Install and build shared packages

```bash
pnpm install
pnpm --filter @qflow/domain --filter @qflow/contracts build
```

### 2. Start PostgreSQL and create roles

QFlow uses two roles. `qflow_migrator` owns the schema; `qflow_app` must be `NOSUPERUSER NOBYPASSRLS`, otherwise the API refuses to start.

```bash
docker run -d --name qflow-db \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=qflow \
  -p 5432:5432 \
  postgres:16-alpine

docker exec -i qflow-db psql -U postgres -d qflow <<'SQL'
CREATE ROLE qflow_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD 'migrator_pw';
CREATE ROLE qflow_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'app_pw';
GRANT ALL ON DATABASE qflow TO qflow_migrator;
ALTER SCHEMA public OWNER TO qflow_migrator;
SQL
```

### 3. Configure the API and apply migrations + RLS

```bash
cp apps/api/.env.example apps/api/.env
pnpm --filter @qflow/api build
DATABASE_MIGRATOR_URL=postgres://qflow_migrator:migrator_pw@127.0.0.1:5432/qflow \
  pnpm --filter @qflow/api cli:migrate
```

Create the initial `super_admin` (idempotent):

```bash
DATABASE_URL=postgres://qflow_app:app_pw@127.0.0.1:5432/qflow \
  BOOTSTRAP_ADMIN_EMAIL=admin@qflow.local \
  BOOTSTRAP_ADMIN_PASSWORD='ChangeMeStrongPass123!' \
  pnpm --filter @qflow/api cli:bootstrap-admin
```

### 4. Start API and web dev servers

```bash
# Terminal 1 (API on port 3000)
cd apps/api && node --env-file=.env dist/index.js

# Terminal 2 (Vite dev server on port 5173, proxies /api to :3000)
pnpm --filter @qflow/web dev
```

Open <http://localhost:5173>.

## Operational CLIs and Encrypted Backups

### LGPD Art. 18 CLI (`qflow-privacy`)

Both subcommands run under `SET LOCAL app.rls_mode = 'platform_admin'` and append an immutable audit record to `auditoria_plataforma`:

```bash
# Export personal data package (JSON, without password/PIN hashes or refresh tokens)
docker compose exec qflow-app node dist/cli/qflow-privacy.js export-titular --email pessoa@exemplo.com

# Anonymize user/attendant (revokes sessions, wipes PIN/password hashes, keeps eventos_senha FKs/metrics)
docker compose exec qflow-app node dist/cli/qflow-privacy.js anonimizar-titular --usuario-id <uuid>
```

Selectors supported: `--usuario-id <uuid>`, `--email <email>`, or `--atendente-id <uuid>`.

### Encrypted PostgreSQL Backup & Restore (`AES-256-GCM`)

`QFLOW_BACKUP_KEY` (`>= 32` bytes) is kept strictly outside the `qflow-app` runtime container. Backups are compressed (`pg_dump --format=custom --compress=9 --no-owner`), encrypted locally with `AES-256-GCM` (12-byte random IV, 16-byte Auth Tag, HKDF-SHA256, header AAD) + SHA-256 checksum, with 7 daily / 4 weekly retention and optional S3 (`QFLOW_BACKUP_S3_URI`) or `rclone` (`QFLOW_BACKUP_RCLONE_REMOTE`) upload:

```bash
# Create encrypted backup
QFLOW_BACKUP_KEY="<32+-byte-secret>" \
DATABASE_BACKUP_URL="postgres://qflow_migrator:<pw>@127.0.0.1:5432/qflow" \
  ./scripts/backup-pg.sh

# Verify SHA-256 + AES-256-GCM Auth Tag and restore into a clean database
QFLOW_BACKUP_KEY="<32+-byte-secret>" \
RESTORE_MIGRATOR_URL="postgres://qflow_migrator:<pw>@127.0.0.1:5432/qflow" \
RESTORE_APP_URL="postgres://qflow_app:<pw>@127.0.0.1:5432/qflow" \
  ./scripts/restore-pg.sh backups/daily/qflow-<timestamp>.dump.qflow.enc
```

## Linux / Chromium kiosk deployment (Lobby TV & Totem)

For unattended **Lobby Displays** (**TV de Salão**) and **Kiosks** (**Totem**) running on Linux mini-PCs with Chromium:

### Multi-locale voice synthesis (`localService: true`)

Unlike Windows and macOS, Chromium on Linux does **not** bundle offline TTS voices. Without system speech services, `speechSynthesis.getVoices()` returns an empty list (`[]`).

1. Install **`speech-dispatcher`** and **`espeak-ng`** (or another compatible speech-dispatcher backend such as Piper) on the host OS:

   ```bash
   sudo apt update && sudo apt install -y speech-dispatcher espeak-ng
   ```

2. Launch Chromium with **`--enable-speech-dispatcher`** (and `--autoplay-policy=no-user-gesture-required` for unattended Lobby TVs):

   ```bash
   chromium --kiosk --enable-speech-dispatcher --autoplay-policy=no-user-gesture-required https://qflow.example.com/tv
   ```

3. **Avoid Flatpak and Snap packages** for Chromium/Chrome on kiosk hosts: their confinement blocks D-Bus/socket access to the host `speech-dispatcher` daemon, preventing `localService: true` voices from being exposed. Use the native distro package (`.deb` / `.rpm`) or official browser repository instead.
4. When no voice matches the active display locale (`en`, `pt-BR`, `es`, `zh-CN`), the **Lobby Display** degrades safely: it never falls back to a mismatched language voice, keeps the chime and visual highlight active, and displays a discrete voice-unavailable indicator in the authenticated control bar.

### Thermal 80 mm receipt printing (including CJK / `zh-CN`)

- **Recommended universal path (`--kiosk-printing`):** Use the browser print path (`@page { size: 80mm 297mm; margin: 0; }`) with Chromium started using `--kiosk --kiosk-printing` (or enterprise policy `SilentPrintingEnabled`). It supports all diacritics (`pt-BR`, `es`) and Simplified Chinese (`zh-CN`) glyphs via OS fonts without requiring CJK ROM fonts in the printer.
- **Web Serial ESC/POS path:** Latin locales (`en`, `pt-BR`, `es`) use WPC1252/PC858 codepages (`ESC t`). Non-Latin text such as `zh-CN` uses hybrid banded 1-bit raster output (`GS v 0`). Configure the printer and kiosk serial link at **`115200 bps`** (instead of the legacy `9600 bps` default) to keep hybrid CJK receipts around ~1 s instead of ~12 s.

## Environment variables

| Variable | Service / Scope | Required | Description |
|---|---|---|---|
| `DATABASE_URL` | `qflow-app` | yes | Runtime connection using `qflow_app` (`NOBYPASSRLS`) |
| `DATABASE_MIGRATOR_URL` | `qflow-migrate` | yes | Migration connection using `qflow_migrator` |
| `QFLOW_PIN_PEPPER_CURRENT` | `qflow-app` | yes | Secret (`>= 32` bytes) used for attendant PIN HMAC |
| `QFLOW_TENANT_KEY_CURRENT` | `qflow-app` | yes | Secret (`>= 32` bytes) for per-tenant `AES-256-GCM` envelope |
| `JWT_ACCESS_SECRET` | `qflow-app` | yes | Signs 15-minute access tokens (`>= 32` bytes) |
| `COOKIE_SECRET` | `qflow-app` | yes | Signs refresh/device cookies (`>= 32` bytes) |
| `APP_ORIGIN` | `qflow-app` | prod | Allowed origin for anti-CSRF checks |
| `TRUST_PROXY_CIDRS` | `qflow-app` | prod | Explicit proxy CIDRs (wildcards rejected) |
| `METRICS_TOKEN` | `qflow-app` | prod | Bearer token for `GET /metrics` |
| `WEB_DIST_DIR` | `qflow-app` | no | Serves compiled SPA static bundle when set |
| `QFLOW_BACKUP_KEY` | backup host only | backup/restore | Dedicated `>= 32`-byte key for `AES-256-GCM` backups (never in `qflow-app`) |

## Project structure

```text
.
├── apps/
│   ├── api/        Fastify API, Drizzle schema, migrations, RLS SQL, SSE streams, CLIs
│   └── web/        React app: totem, mesa, tv, noc, admin, org, platform, demo
├── packages/
│   ├── domain/     Pure TypeScript queue engine (SWRR, SLA, state machine, KPIs)
│   └── contracts/  Zod schemas for REST, SSE and the QueueTransport interface
├── deploy/         Caddyfile, Nginx config, PostgreSQL role init script
├── scripts/        AES-256-GCM backup/restore scripts and smoke test
├── docs/adr/       Architecture decision records
├── .stitch/        Design system (WCAG AAA tokens)
├── Dockerfile      Multi-stage non-root production image
├── docker-compose.yml
└── GLOSSARY.md     Canonical domain vocabulary
```

## Scripts

Run from the repository root:

| Command | Description |
|---|---|
| `pnpm build` | Build every package |
| `pnpm typecheck` | Build shared packages and type-check the whole workspace |
| `pnpm test` | Run all test suites |
| `pnpm --filter @qflow/web dev` | Web dev server on port 5173 |
| `pnpm --filter @qflow/web build` | Production web bundle in `apps/web/dist` |
| `pnpm --filter @qflow/web check:prod-isolation` | Verify demo code is absent from the production bundle |
| `pnpm --filter @qflow/api build` | Compile the API to `apps/api/dist` |
| `pnpm --filter @qflow/api cli:migrate` | Apply Drizzle migrations + `rls.sql` |
| `pnpm --filter @qflow/api cli:bootstrap-admin` | Create initial `super_admin` idempotently |
| `pnpm --filter @qflow/api cli:privacy` | Run `qflow-privacy` (`export-titular` / `anonimizar-titular`) |

## Testing

```bash
pnpm --filter @qflow/domain test
pnpm --filter @qflow/contracts test
pnpm --filter @qflow/web test
```

The API integration suites (`apps/api/test`) need a PostgreSQL 16 instance with a superuser account (default `postgres://postgres:qflow_test@127.0.0.1:54329/qflow_test`):

```bash
docker run -d --name qflow-test-db \
  -e POSTGRES_PASSWORD=qflow_test -e POSTGRES_DB=qflow_test \
  -p 54329:5432 postgres:16-alpine

pnpm --filter @qflow/api test
```

Run the encrypted backup/restore smoke test (requires Docker):

```bash
./scripts/test/backup-restore-smoke.sh
```

## Documentation

- [Domain glossary](GLOSSARY.md)
- [Architecture decisions](docs/adr)
- [Design system](.stitch/DESIGN.md)
- Specs and issues live in [`.scratch/`](.scratch)

## Contributing

1. Use the vocabulary from [GLOSSARY.md](GLOSSARY.md) in code, tests and UI copy.
2. Keep `pnpm typecheck` and `pnpm test` green.
3. Follow the design system rules in [.stitch/DESIGN.md](.stitch/DESIGN.md) (contrast, polarity lock, typography scale).
4. Open a pull request describing the change and linking the related issue.

## License

No license has been chosen yet. Add a `LICENSE` file before publishing or accepting external contributions.
