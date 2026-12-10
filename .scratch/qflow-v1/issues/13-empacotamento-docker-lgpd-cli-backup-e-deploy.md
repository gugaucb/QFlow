# 13: Empacotamento Docker, Hardening, CLI `qflow-privacy` e Backup/Restore Cifrado `AES-256-GCM`

**Fase:** Fase 6 — E2E Playwright/`axe-core` + CLIs (`bootstrap-admin`, `qflow-privacy`) + Docker/Backup Cifrado `AES-256-GCM`

**What to build:** Empacotar o **QFlow SaaS v1** para produção em nuvem ou implantação *on-premise* com `Dockerfile` multi-stage não-root, `docker-compose.yml` (`postgres`, `qflow-migrate` one-shot com `qflow_migrator`, `qflow-app` com `qflow_app` `NOBYPASSRLS` + graceful shutdown e `caddy` `--profile proxy` + snippet Nginx), CLIs operacionais (`migrate`, `bootstrap-admin` idempotente, e módulo **`qflow-privacy`** com os subcomandos `export-titular` e `anonimizar-titular` auditados em `auditoria_plataforma` para Art. 18 LGPD) e scripts de backup/restore nativamente cifrados com **`AES-256-GCM`** (`scripts/backup-pg.sh` + `scripts/restore-pg.sh` usando `QFLOW_BACKUP_KEY`), conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [ADR 0004](../../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md).

**Pacotes / Arquivos afetados:**
- `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `deploy/nginx-qflow.conf`
- `apps/api/src/cli/migrate.ts`, `apps/api/src/cli/bootstrap-admin.ts`, `apps/api/src/cli/qflow-privacy.ts`
- `scripts/backup-pg.sh`, `scripts/restore-pg.sh`
- `apps/api/test/qflow-privacy.test.ts`, `scripts/test/backup-restore-smoke.sh`

**Blocked by:** [04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV e 5 Streams SSE](./04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [11: Visão 4 — Dashboard Admin Bento, Organização Multi-Unidade e Painel /platform](./11-visao-4-dashboard-admin-multiunidade-e-platform.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] `Dockerfile` multi-stage (usuário não-root) compilando `packages/domain`, `packages/contracts`, `apps/api` e bundle estático de `apps/web` servido pelo próprio `qflow-app`.
- [ ] `docker-compose.yml` com `postgres` (16+, `healthcheck` via `pg_isready`), `qflow-migrate` (`restart: "no"`, recebe `DATABASE_MIGRATOR_URL`), `qflow-app` (`depends_on: qflow-migrate: service_completed_successfully`, recebe apenas `DATABASE_URL` `qflow_app`, variáveis `QFLOW_PIN_PEPPER_CURRENT`/`PREVIOUS`, `QFLOW_TENANT_KEY_CURRENT`/`PREVIOUS`, sem `QFLOW_BACKUP_KEY`, graceful shutdown em `SIGTERM`/`SIGINT` fechando SSE, `LISTEN` e pool) e `caddy` opcional (`--profile proxy`, HTTP/2 e `flush_interval -1`), além de snippet oficial Nginx documentado (`proxy_buffering off`, `X-Accel-Buffering: no`, `proxy_read_timeout 1h`).
- [ ] CLI `bootstrap-admin` (`apps/api/src/cli/bootstrap-admin.ts`) idempotente (no-op seguro se já existir `super_admin` ativo, credenciais via prompt ou env efêmera, gravação auditada em `auditoria_plataforma` sob `SET LOCAL app.rls_mode = 'platform_admin'`).
- [ ] Módulo CLI **`qflow-privacy`** (`apps/api/src/cli/qflow-privacy.ts`) para Art. 18 LGPD com dois subcomandos auditados em `auditoria_plataforma` (`SET LOCAL app.rls_mode = 'platform_admin'`):
  - `export-titular` (`--usuario-id` / `--email` ou `--atendente-id`): gera pacote JSON estruturado com dados cadastrais, vínculos `usuario_unidades`, sessões ativas/históricas (sem tokens/hashes brutos) e resumo de eventos vinculados em `eventos_senha`;
  - `anonimizar-titular` (`--usuario-id` / `--email` ou `--atendente-id`): revoga `sessoes`, limpa credenciais/hashes de PIN (`pin_lookup_hmac = NULL`, `pin_hash = NULL`, invalida `senha_hash`) e anonimiza nome/e-mail (`Colaborador Anonimizado #<curto>` + e-mail anonimizado único preservando `UNIQUE lower(email)`), mantendo FKs e integridade estatística/temporal de `eventos_senha`.
- [ ] Scripts `scripts/backup-pg.sh` e `scripts/restore-pg.sh` com cifragem nativa **`AES-256-GCM`**:
  - `scripts/backup-pg.sh`: executa `pg_dump --format=custom --compress=9 --no-owner`, cifra o artefato localmente antes da gravação final em disco/envio externo usando `AES-256-GCM` autenticado com chave dedicada `QFLOW_BACKUP_KEY` (`>= 32 bytes`, mantida fora da VPS de produção), gravando **IV/nonce único de 12 bytes + Auth Tag de 16 bytes + metadado de versão de formato**, checksum **SHA-256**, retenção configurável (padrão 7 diários + 4 semanais) e hook S3 opcional (`rclone`/AWS CLI);
  - `scripts/restore-pg.sh`: valida obrigatoriamente a autenticidade criptográfica (Auth Tag GCM + checksum SHA-256) antes de iniciar o `pg_restore` e falha imediatamente (`exit 1`) em caso de adulteração ou `QFLOW_BACKUP_KEY` incorreta; restaura em banco limpo, reaplica grants mínimos de `qflow_app` e checa RLS.

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/api/test/qflow-privacy.test.ts` contra PostgreSQL 16 real valida os subcomandos `export-titular` e `anonimizar-titular` (revogação de sessões, nulificação de PIN/credenciais, preservação de FKs/métricas em `eventos_senha` e registro obrigatório em `auditoria_plataforma`).
- [ ] `scripts/test/backup-restore-smoke.sh` executa o ciclo cifrado completo `backup-pg.sh (AES-256-GCM com QFLOW_BACKUP_KEY) → restore-pg.sh em PostgreSQL vazio → /readyz + consulta RLS com qflow_app`, **e** comprova falha imediata (`exit 1`) tanto com artefato adulterado em 1 byte quanto com `QFLOW_BACKUP_KEY` incorreta.
