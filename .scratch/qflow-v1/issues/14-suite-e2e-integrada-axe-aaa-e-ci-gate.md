# 14: Suíte E2E Playwright, Auditoria WCAG AAA (axe-core), Matriz LGPD e Gate de CI

**Fase:** Fase 6 — E2E Playwright/`axe-core` + CLIs (`bootstrap-admin`, `qflow-privacy`) + Docker/Backup Cifrado `AES-256-GCM`

**What to build:** Construir a suíte final de testes E2E (`Playwright` Chromium + `@axe-core/playwright`) cobrindo a jornada ponta a ponta de produção e o modo `/demo` multi-aba, a matriz automatizada de vazamento zero LGPD em 3 camadas na **TV de Salão**, auditoria automatizada de contraste WCAG AAA nas 4 visões e o pipeline CI bloqueante integrando todas as 3 camadas de verificação (unitários/`fast-check`/criptografia AAD, integração PostgreSQL 16 real + suíte adversarial `apps/api/test/ataque.test.ts`, E2E + smoke test cifrado `AES-256-GCM` de backup/restore), conforme [spec.md](../../qflow/spec.md) e [GLOSSARY.md](../../../GLOSSARY.md).

**Pacotes / Arquivos afetados:**
- `apps/web/e2e/producao-jornada.spec.ts`, `apps/web/e2e/tv-lgpd-matriz.spec.ts`
- `apps/web/e2e/axe-wcag-aaa.spec.ts`, `apps/web/e2e/demo-multiaba.spec.ts`
- `.github/workflows/ci.yml`, `playwright.config.ts`

**Blocked by:** [12: Modo Demonstração (/demo), LocalDemoTransport e Split-Screen 2x2](./12-modo-demonstracao-e-split-screen-2x2.md), [13: Empacotamento Docker, Hardening, CLIs LGPD/Admin e Backup/Restore PostgreSQL](./13-empacotamento-docker-lgpd-cli-backup-e-deploy.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Jornada E2E completa em **Produção** (API + PostgreSQL 16 real + browser): pareamento de **Totem**, **Estação (`station`)** e **TV de Salão** via `/parear` → emissão no **Totem** → acompanhamento em `/s/:token` e fallback `/u/:slug` → chamada e encaminhamento Multi-Etapa no **Painel da Mesa** (incluindo Etapa 2+ em viewport `360px` e `1366×768` sem scroll com `Fonte Extra Grande`) → exibição no **NOC Gerencial** e revogação remota instantânea (`device_revoked`).
- [ ] Fluxo E2E de bloqueio de PIN após 5 tentativas incorretas na **Mesa** + alerta em tempo real e destrave em 1 clique no Dashboard Admin.
- [ ] **Matriz automatizada de vazamento zero LGPD na TV de Salão** (com `modo_privacidade_lgpd = true`): valida simultaneamente (1) payload SSE de `/stream/tv`, (2) DOM renderizado em `/tv` e (3) string interceptada enviada à `Web Speech API`, garantindo ausência total de nome da **Fila**, especialidade/**Destino**, atrasos/SLA/TMA e status `pulada`.
- [ ] Auditoria automatizada `axe-core` validando conformidade **WCAG AAA** nas 4 visões (**Totem**, **Celular**, **Painel da Mesa**, **TV de Salão**, **NOC Gerencial** e **Dashboard Admin**).
- [ ] Smoke E2E do `/demo` validando **Split-Screen 2x2** em `>= 1280px` e sincronização multi-aba via `BroadcastChannel` sem requisições ao backend de produção.
- [ ] Workflow de CI bloqueante (`.github/workflows/ci.yml`) executando: (1) lint/typecheck + `Vitest`/`fast-check` + testes unitários de `encryptTenantSecret`/`decryptTenantSecret`, (2) integração contra container PostgreSQL 16 real (sem mocks) **incluindo `apps/api/test/ataque.test.ts`**, (3) `Playwright` Chromium + `axe-core`, e (4) smoke test cifrado `AES-256-GCM` de `backup-pg.sh`/`restore-pg.sh` com caso negativo (`exit 1`).

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `pnpm playwright test` aprova integralmente `producao-jornada.spec.ts`, `tv-lgpd-matriz.spec.ts`, `axe-wcag-aaa.spec.ts` (zero violações críticas/sérias ou de contraste AAA) e `demo-multiaba.spec.ts`.
- [ ] Execução completa do pipeline de CI (`.github/workflows/ci.yml`) passa com código `0` cobrindo Camada 1, Camada 2 (`ataque.test.ts` + RLS `qflow_app`), Camada 3 (`Playwright` + `axe-core`) e smoke test cifrado `backup-pg.sh`/`restore-pg.sh` (incluindo falha `exit 1` em adulteração/chave incorreta).
