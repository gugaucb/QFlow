# 05: Fundação Web (Design System WCAG AAA, Polaridade e QueueTransport)

**Fase:** Fase 4 — Design System WCAG AAA + `QueueTransport` (`ApiRealtimeTransport` vs. `LocalDemoTransport`)

**What to build:** Criar a aplicação web SPA (`apps/web` com React, TypeScript, Vite, Tailwind CSS e Zustand) implementando integralmente o sistema visual assistivo WCAG AAA de [.stitch/DESIGN.md](../../../.stitch/DESIGN.md) e [ADR 0003](../../../docs/adr/0003-assistive-wcag-aaa-visual-system-and-polarity-lock.md), a camada `QueueTransport` com `ApiRealtimeTransport` (REST + `Idempotency-Key` + SSE `Snapshot-on-Reconnect` + heartbeat de dispositivo) e a base de `LocalDemoTransport` (`packages/domain` + `localStorage` + `BroadcastChannel('qflow-demo-v1')` + interface separada `DemoTransportControls`), além da rota pública de pareamento `/parear` + login humano, conforme [spec.md](../../qflow/spec.md) e [GLOSSARY.md](../../../GLOSSARY.md).

**Pacotes / Arquivos afetados:**
- `apps/web/package.json`, `apps/web/vite.config.ts`, `apps/web/index.html`
- `apps/web/src/styles/tokens.css`, `apps/web/src/components/ui/**`
- `apps/web/src/transports/api-realtime-transport.ts`, `apps/web/src/transports/local-demo-transport.ts`, `apps/web/src/stores/**`
- `apps/web/src/routes/parear.tsx`, `apps/web/src/routes/login.tsx`, `apps/web/src/routes/convites.tsx`
- `apps/web/test/transports.test.ts`

**Blocked by:** [01: Monorepo pnpm, Motor de Domínio e Contratos Base](./01-monorepo-domain-engine-e-contratos-base.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Tokens visuais do [.stitch/DESIGN.md](../../../.stitch/DESIGN.md) configurados em CSS/Tailwind: Claro Editorial/Assistivo (`#eef0f3`/`#ffffff`/`#111318`/`#525866`), Escuro Sóbrio (`#09090b`/`#18181b`/`#f5f6f8`/`#a1a7b3`), botões táteis AAA (`#065f46`, `#1e40af`, `#f59e0b`/`#111318`, `#6d28d9`, `#111318` com borda inferior `4px`), 8 swatches curados AAA e anel de foco `#4f6bff`.
- [ ] Disciplina tipográfica e Anti-AI-Slop aplicada em utilitários e componentes base: apenas `Plus Jakarta Sans` (`tabular-nums` em números/cronômetros) e `JetBrains Mono` (códigos/PINs), piso rígido `>= 13px`, Sentence case, 100% Lucide Icons, transições CSS nativas `140ms–240ms` (`cubic-bezier(0.22, 1, 0.36, 1)`) respeitando `prefers-reduced-motion` e `[data-reduced-motion="true"]`, e marca SVG geométrica `QFlow`.
- [ ] Mecanismo de polaridade travada por rota e toggle `Fonte Extra Grande` (`[data-text-scale="xl"]` com aumento `+20%` a `+25%` via `clamp()` e crescimento proporcional de alvos de toque) restrito às visões assistivas (Totem, Celular, Painel da Mesa).
- [ ] Camada `QueueTransport` isolada de `DemoTransportControls`: `ApiRealtimeTransport` gerenciando `Idempotency-Key` automático por intenção, abertura/reconexão SSE com `Snapshot-on-Reconnect` (descarte de `seq <= snapshot.last_seq`), envio de heartbeat de dispositivo a cada 20s, reação imediata a `device_revoked` e cálculo de offset visual com `server_now`; mais adaptador `LocalDemoTransport` sobre `packages/domain` (`localStorage` + `BroadcastChannel('qflow-demo-v1')`) e `DemoTransportControls` isolado para consumo exclusivo em `/demo`.
- [ ] Telas base de entrada: `/parear` (exibindo código de 6 caracteres legível em `JetBrains Mono`, polling/status e redirecionamento automático após confirmação para `/totem`, `/tv`, `/mesa` ou `/noc`), `/login` (humanos + aceitar convite `/convites/:token`) e banner calmo de queda de rede (`Sem conexão — reconectando...`).

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/web/test/transports.test.ts` (`Vitest`) valida descarte de `seq <= snapshot.last_seq`, backoff de reconexão SSE, transição imediata para estado `revoked` em `device_revoked`, cálculo de offset `server_now` e sincronização multi-aba do `LocalDemoTransport` via `BroadcastChannel`.
- [ ] `pnpm --filter @qflow/web build` e verificação estática garantem bundle de produção limpo sem importação nem exposição de `DemoTransportControls` fora da rota `/demo`.
