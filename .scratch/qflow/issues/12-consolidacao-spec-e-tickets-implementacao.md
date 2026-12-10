# Consolidação da Especificação Final (spec.md) e Quebra de Tickets de Implementação

Type: task
Status: resolved
Blocked by: 10, 11

## Question

Consolidar todas as decisões resolvidas no mapa do **QFlow SaaS v1** (tickets `01` a `11`, [GLOSSARY.md](../../../GLOSSARY.md), [.stitch/DESIGN.md](../../../.stitch/DESIGN.md) e ADRs `0001` a `0004`) em uma especificação técnica unificada pronta para construção em `.scratch/qflow/spec.md`, acompanhada da quebra ordenada dos tickets de implementação (vertical slices / fases do monorepo `pnpm`: `packages/domain`, `packages/contracts`, `apps/api`, `apps/web` e infraestrutura Docker), encerrando o mapa Wayfinder.

## Answer

Consolidação integral concluída sem codificação de aplicação, encerrando a jornada do mapa Wayfinder do **QFlow SaaS v1**:

### 1. Especificação Técnica Consolidada
- Publicada em [QFlow SaaS v1 — Especificação Técnica Consolidada](../spec.md) (`Status: ready-for-agent`), unificando integralmente e sem qualquer resquício de decisões descartadas:
  - As decisões de domínio, design, arquitetura multi-tenant, 4 visões e `/demo`, contrato PostgreSQL/Drizzle (23 tabelas incluindo `atendentes.pin_pepper_version`), RLS (`qflow_migrator`/`qflow_app` `NOBYPASSRLS`), API REST `/api/v1` (com anti-CSRF `Origin`/`Sec-Fetch-Site`, `bodyLimit` estrito e envelope `encryptTenantSecret`/`decryptTenantSecret` com AAD `organizacao_id`), **5 streams SSE** (com `X-Accel-Buffering: no` nativo) e estratégia completa de testes (`apps/api/test/ataque.test.ts`), observabilidade, LGPD (`qflow-privacy` Art. 18), rotação sem downtime de `QFLOW_PIN_PEPPER_CURRENT`/`PREVIOUS`, backup cifrado `AES-256-GCM` (`QFLOW_BACKUP_KEY`) e Docker dos 11 tickets anteriores do mapa ([Pesquisa de Stack SaaS, Realtime e Pareamento de Telas](./01-research-saas-realtime-stack.md), [Pesquisa de Diagrama de Fluxo NOC e APIs de Áudio/Impressão do Navegador](./02-research-noc-flow-and-browser-apis.md), [Modelo de Domínio, Motor de Filas, Priorização e SLA](./03-dominio-motor-de-filas-e-sla.md), [Sistema Visual QFlow e Reconciliação Assistiva (Anti-AI-Slop)](./04-sistema-visual-e-reconciliacao-design.md), [Arquitetura SaaS Multi-Tenant, Realtime e Pareamento de Dispositivos](./05-arquitetura-saas-multitenant-realtime-pareamento.md), [Jornada do Paciente: Totem WCAG AAA, Celular e Alerta de Chamada](./06-jornada-do-paciente-totem-e-celular.md), [Painel da Mesa: Ergonomia Cognitiva para Baixa Fluência Digital](./07-painel-da-mesa-atendente.md), [Visão 3: Modo TV de Salão vs. Modo NOC Gerencial](./08-tv-de-salao-e-noc-gerencial.md), [Dashboard Admin, Gestão Multi-Unidade e Modo Demonstração Split-Screen](./09-admin-bento-multiunidade-e-split-screen.md), [Contrato de Dados, Schema PostgreSQL/Drizzle, API REST e Streams SSE](./10-contrato-de-dados-schema-api-e-streams-sse.md) e [Estratégia de Testes, Observabilidade, Privacidade (LGPD) e Deploy em Produção](./11-testes-observabilidade-lgpd-e-deploy.md));
  - O vocabulário canônico em `snake_case` de [GLOSSARY.md](../../../GLOSSARY.md), o sistema visual WCAG AAA de [.stitch/DESIGN.md](../../../.stitch/DESIGN.md) e os quatro ADRs ([ADR 0001](../../../docs/adr/0001-agnostic-five-state-engine-passagens-and-niche-templates.md), [ADR 0002](../../../docs/adr/0002-unit-scoped-swrr-and-legal-sla-urgency-bucket.md), [ADR 0003](../../../docs/adr/0003-assistive-wcag-aaa-visual-system-and-polarity-lock.md), [ADR 0004](../../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md)).

### 2. Quebra em 14 Tickets Verticais de Implementação em 6 Fases (`.scratch/qflow-v1/issues/`)
Todos publicados com `Status: ready-for-agent`, pacotes/arquivos afetados, dependências explícitas e critérios de aceite verificáveis por teste automatizado:
- **Fase 1 — Monorepo + `packages/contracts` + `packages/domain` (`fast-check`)**:
  - [01: Monorepo pnpm, Motor de Domínio e Contratos Base](../../qflow-v1/issues/01-monorepo-domain-engine-e-contratos-base.md)
- **Fase 2 — Schema Drizzle/Postgres 16 + RLS `NOBYPASSRLS` + Criptografia/HMAC/AAD + Hardening HTTP**:
  - [02: Schema PostgreSQL 16+ (Drizzle), RLS e Infraestrutura Fastify](../../qflow-v1/issues/02-schema-postgres-rls-e-infraestrutura-api.md)
- **Fase 3 — API Fastify + Pareamento + 5 Streams SSE + `apps/api/test/ataque.test.ts`**:
  - [03: Autenticação Humana, Plataforma/Organização e Pareamento de Dispositivos](../../qflow-v1/issues/03-auth-plataforma-multiunidade-e-pareamento.md)
  - [04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV e 5 Streams SSE](../../qflow-v1/issues/04-motor-operacional-api-concorrencia-e-5-streams-sse.md)
- **Fase 4 — Design System WCAG AAA + `QueueTransport` (`ApiRealtimeTransport` vs. `LocalDemoTransport`)**:
  - [05: Fundação Web (Design System WCAG AAA, Polaridade e QueueTransport)](../../qflow-v1/issues/05-fundacao-web-design-system-aaa-e-transports.md)
- **Fase 5 — Superfícies Operacionais (Totem/Celular, Mesa Etapa 1/2+, TV/NOC SVG, Admin Bento + `/org` + `/platform` + `/demo` Split-Screen)**:
  - [06: Visão 1 — Totem Assistivo WCAG AAA, Emissão e Impressão 80mm](../../qflow-v1/issues/06-visao-1-totem-wcag-aaa-e-impressao-80mm.md)
  - [07: Visão 1 — Celular (/s/:token e /u/:slug) e Alerta "Chegou a sua vez"](../../qflow-v1/issues/07-visao-1-celular-acompanhamento-e-alerta-voz.md)
  - [08: Visão 2 — Painel da Mesa (PIN, Etapa Única, Multi-Etapa e Etapa 2+ Enxuta)](../../qflow-v1/issues/08-visao-2-painel-da-mesa-ergonomia-cognitiva.md)
  - [09: Visão 3 — Modo TV de Salão (65%/35%, Mídia, Voz pt-BR e Privacidade LGPD)](../../qflow-v1/issues/09-visao-3-tv-de-salao-midia-voz-e-lgpd.md)
  - [10: Visão 3 — Modo NOC Gerencial (4 KPIs, Fluxo SVG Customizado e 3 Gráficos Recharts)](../../qflow-v1/issues/10-visao-3-noc-gerencial-svg-e-recharts.md)
  - [11: Visão 4 — Dashboard Admin Bento, Organização Multi-Unidade e Painel /platform](../../qflow-v1/issues/11-visao-4-dashboard-admin-multiunidade-e-platform.md)
  - [12: Modo Demonstração (/demo), LocalDemoTransport e Split-Screen 2x2](../../qflow-v1/issues/12-modo-demonstracao-e-split-screen-2x2.md)
- **Fase 6 — E2E Playwright/`axe-core` + CLIs (`bootstrap-admin`, `qflow-privacy`) + Docker/Backup Cifrado `AES-256-GCM`**:
  - [13: Empacotamento Docker, Hardening, CLIs LGPD/Admin e Backup/Restore PostgreSQL](../../qflow-v1/issues/13-empacotamento-docker-lgpd-cli-backup-e-deploy.md)
  - [14: Suíte E2E Playwright, Auditoria WCAG AAA (axe-core), Matriz LGPD e Gate de CI](../../qflow-v1/issues/14-suite-e2e-integrada-axe-aaa-e-ci-gate.md)
