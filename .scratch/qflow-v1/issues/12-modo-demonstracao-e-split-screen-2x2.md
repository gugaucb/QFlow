# 12: Modo Demonstração (/demo), LocalDemoTransport e Split-Screen 2x2

**Fase:** Fase 5 — Superfícies Operacionais (Totem/Celular, Mesa Etapa 1/2+, TV/NOC SVG, Admin Bento + `/org` + `/platform` + `/demo` Split-Screen)

**What to build:** Conectar a rota isolada `/demo` ao adaptador `LocalDemoTransport` (executando `packages/domain` localmente com `localStorage` + `BroadcastChannel('qflow-demo-v1')`) e à interface `DemoTransportControls` construídos no Ticket `05`, entregando seed realista, **Split-Screen 2x2** (`>= 1280px` via `@container`) e abas individuais sincronizadas em tempo real entre múltiplas abas do navegador para demonstração e treinamento de recepcionistas, conforme [spec.md](../../qflow/spec.md) e [GLOSSARY.md](../../../GLOSSARY.md).

**Pacotes / Arquivos afetados:**
- `apps/web/src/routes/demo.tsx`, `apps/web/src/features/demo/**`
- `apps/web/src/transports/demo-seed.ts`
- `apps/web/test/demo-split-screen.test.tsx`

**Blocked by:** [06: Visão 1 — Totem Assistivo WCAG AAA, Emissão e Impressão 80mm](./06-visao-1-totem-wcag-aaa-e-impressao-80mm.md), [07: Visão 1 — Celular (/s/:token e /u/:slug) e Alerta "Chegou a sua vez"](./07-visao-1-celular-acompanhamento-e-alerta-voz.md), [08: Visão 2 — Painel da Mesa (PIN, Etapa Única, Multi-Etapa e Etapa 2+ Enxuta)](./08-visao-2-painel-da-mesa-ergonomia-cognitiva.md), [09: Visão 3 — Modo TV de Salão (65%/35%, Mídia, Voz pt-BR e Privacidade LGPD)](./09-visao-3-tv-de-salao-midia-voz-e-lgpd.md), [10: Visão 3 — Modo NOC Gerencial (4 KPIs, Fluxo SVG Customizado e 3 Gráficos Recharts)](./10-visao-3-noc-gerencial-svg-e-recharts.md), [11: Visão 4 — Dashboard Admin Bento, Organização Multi-Unidade e Painel /platform](./11-visao-4-dashboard-admin-multiunidade-e-platform.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Integração completa da rota `/demo` com `LocalDemoTransport` (100% `QueueTransport` sobre `packages/domain`, `localStorage` + `BroadcastChannel('qflow-demo-v1')`) sem tocar cookies, store ou endpoints de produção.
- [ ] Consumo exclusivo de `DemoTransportControls` em `/demo` (`emitirSenhaTeste`, `resetarCenario`, `trocarTemplateDemo`), sem expor controles de demonstração em `/totem`, `/mesa`, `/tv`, `/noc` ou `/admin`.
- [ ] Seed determinístico realista (`apps/web/src/transports/demo-seed.ts`) com **12 senhas**, **5 mesas** (4 abertas em operação + 1 em pausa) e **6 horas** de histórico coerente com o relógio local, suportando troca instantânea entre os 3 **Templates de Nicho** (`saude`, `varejo`, `direto`) e botão manual `+ Emitir senha de teste` (zero gerador automático de tráfego).
- [ ] Topbar única de `/demo` com marca `QFlow`, controle segmentado sem emojis nem números (`Split-Screen` | `Totem / Celular` | `Painel da Mesa` | `TV / NOC` | `Admin`), seletor dos 3 **Templates de Nicho**, rótulo calmo estático `Modo demonstração local`, `+ Emitir senha de teste` e `Resetar cenário` propagado via `BroadcastChannel`.
- [ ] Split-Screen 2x2 responsivo: grid 2×2 real em `>= 1280px` usando CSS `@container` e rolagem independente por quadrante, botão `Expandir` em cada quadrante, Visão 1 alternando `Totem | Celular` (+ atalho pós-emissão), Visão 3 iniciando em `NOC Gerencial` com áudio da TV mutado por padrão e alternância compacta `Fluxo | Gráficos` no quadrante estreito; abaixo de `1280px`, alternância em tela cheia por abas.

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/web/test/demo-split-screen.test.tsx` (`Vitest` + Testing Library) valida:
  - Seed determinístico de 12 senhas, 5 mesas e 6h para os 3 **Templates de Nicho** (`saude`, `varejo`, `direto`);
  - Sincronização bidirecional multi-aba (`emitirSenhaTeste` e `resetarCenario`) via `BroadcastChannel('qflow-demo-v1')` com zero chamadas `fetch`/SSE de produção;
  - Comportamento do Split-Screen 2x2 (botão `Expandir`, TV mutada por padrão, alternância `Fluxo | Gráficos` e `Totem | Celular`).
