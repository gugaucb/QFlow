# 10: Visão 3 — Modo NOC Gerencial (4 KPIs, Fluxo SVG Customizado e 3 Gráficos Recharts)

**Fase:** Fase 5 — Superfícies Operacionais (Totem/Celular, Mesa Etapa 1/2+, TV/NOC SVG, Admin Bento + `/org` + `/platform` + `/demo` Split-Screen)

**What to build:** Implementar o **NOC Gerencial** (`/noc`) conectado a `/stream/noc` via `QueueTransport` (acessível por `org_admin`/`unit_admin` ou **Dispositivo Pareado** `noc` somente-leitura), travado em **Modo Escuro Sóbrio**, com controle segmentado por **Etapa**, alertas reais no cabeçalho, 4 KPIs `tabular-nums`, diagrama de fluxo **SVG customizado animado (`0 KB`)** em 4 ou 5 colunas separando rigorosamente **SLA** (nos nós de **Fila**/**Destino**) de **TMA** (nos nós de **Mesa** com `meta_tma_minutos` opcional), e os 3 gráficos Recharts reais, conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [.stitch/DESIGN.md](../../../.stitch/DESIGN.md).

**Pacotes / Arquivos afetados:**
- `apps/web/src/routes/noc.tsx`, `apps/web/src/features/noc/**`
- `apps/web/src/features/noc/flow-svg.tsx`, `apps/web/src/features/noc/charts.tsx`
- `apps/web/test/noc.test.tsx`

**Blocked by:** [04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV e 5 Streams SSE](./04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05: Fundação Web (Design System WCAG AAA, Polaridade e QueueTransport)](./05-fundacao-web-design-system-aaa-e-transports.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Acesso a `/noc` liberado para `org_admin`/`unit_admin` (com seletor de **Unidade** quando `> 1`) e para **Dispositivo Pareado** `noc` estritamente somente-leitura, travado em **Modo Escuro Sóbrio** (`#09090b`/`#18181b`) e imune a `Fonte Extra Grande`.
- [ ] Controle segmentado de escopo por **Etapa** (`Todas as etapas` | `<Etapa 1>` | `<Etapa 2>` ...) filtrando sincronizadamente KPIs, foco do diagrama e gráficos, mais barra discreta de alertas apenas para incidentes reais (**Dispositivo** offline `> 45s` ou **Mesa** travada por PIN).
- [ ] 4 KPIs em `Plus Jakarta Sans` `tabular-nums` (sem ponto decorativo pulsante): `Fila Agora` (com contagem acima do SLA), `Em Atendimento` (`X / Y` abertas + pausa/fechadas), `TMA` da **Etapa** e `Taxa de Conclusão` (`concluidas / (concluidas + puladas)` excluindo `expirada`).
- [ ] Diagrama de fluxo SVG customizado (`0 KB`, sem bibliotecas externas de grafos), 100% somente-leitura (clique abre apenas popover de inspeção), com 4 colunas em Etapa Única/Etapa filtrada e 5 colunas em `Todas as etapas` Multi-Etapa, partículas/Bézier respeitando `prefers-reduced-motion` e trava `<= 3Hz`.
- [ ] Separação estrita `SLA` vs. `TMA`: alerta âmbar de **SLA** aparece apenas em nós de **Fila**/**Destino** com `sla_minutos != null` excedido; nós de **Mesa** exibem os 5 estados (`Aberta/Livre`, `Ocupada`, `Chamando` 5s, `Pausa`, `Fechada`) e só destacam âmbar se `etapas.meta_tma_minutos != null` for ultrapassado.
- [ ] 3 gráficos Recharts com dados reais e swatches Dark AAA: `Entradas vs. Concluídos por Hora` (eixo X dinâmico das horas reais do **Expediente**), `Distribuição por Filas` (Donut sem fatia `"Ocioso"`, refletindo `+ Nova Fila`) e `TMA por Mesa` (com linha média da **Etapa** e régua opcional `meta_tma_minutos`, jamais usando `sla_minutos` de espera).

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/web/test/noc.test.tsx` (`Vitest` + Testing Library) comprova:
  - Polaridade travada em escuro (`#09090b`) mesmo com `Fonte Extra Grande` ativo em outras visões;
  - Cálculo e filtragem sincronizada dos 4 KPIs, diagrama SVG (4 vs. 5 colunas) e 3 gráficos ao alternar o controle de **Etapa**;
  - Separação estrita `SLA` (nós **Fila**/**Destino**) vs. `TMA` (`meta_tma_minutos` em **Mesa** e gráfico `TMA por Mesa`), além de modo 100% somente-leitura.
