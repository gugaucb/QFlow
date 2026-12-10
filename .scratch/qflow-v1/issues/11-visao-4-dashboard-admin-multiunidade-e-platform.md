# 11: Visão 4 — Dashboard Admin Bento, Organização Multi-Unidade e Painel /platform

**Fase:** Fase 5 — Superfícies Operacionais (Totem/Celular, Mesa Etapa 1/2+, TV/NOC SVG, Admin Bento + `/org` + `/platform` + `/demo` Split-Screen)

**What to build:** Implementar o **Dashboard Admin** em Bento Grid (`/admin`) em **Modo Claro Editorial** (com toggle opcional para Modo Escuro) organizado em 3 abas segmentadas (`Operação`, `Filas e fluxo`, `Dispositivos e unidade`), a visão multi-unidade da **Organização** (`/org` para `org_admin`) com seletor de **Unidade** no cabeçalho e wizard `+ Nova unidade` por **Template de Nicho**, e o painel de plataforma `/platform` (`super_admin`), conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [.stitch/DESIGN.md](../../../.stitch/DESIGN.md).

**Pacotes / Arquivos afetados:**
- `apps/web/src/routes/admin.tsx`, `apps/web/src/routes/org.tsx`, `apps/web/src/routes/platform.tsx`
- `apps/web/src/features/admin/**`, `apps/web/src/features/org/**`, `apps/web/src/features/platform/**`
- `apps/web/test/admin-org-platform.test.tsx`

**Blocked by:** [04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV e 5 Streams SSE](./04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05: Fundação Web (Design System WCAG AAA, Polaridade e QueueTransport)](./05-fundacao-web-design-system-aaa-e-transports.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Aba `Operação`: Card Executivo (switch reversível `Recepção aberta / fechada`, `horario_funcionamento` informativo e ritual `Encerrar expediente` exibindo resumo de pendências com escolha `Fechar entrada e atender restantes` vs. `Encerrar agora`), alertas ativos reais, Cards de **Mesas** (criar/editar, `Trocar atendente`, modal `Forçar pausa` com 4 opções, botão estático `Destravar PIN`) e **Auditoria** (`Pendências e exceções` com `Reinserir na fila`/`Reencaminhar destino` + `Linha do tempo` filtrável com `Exportar CSV` UTF-8 BOM `;`).
- [ ] Aba `Filas e fluxo`: Cards de **Filas** + Drawer `+ Nova fila` (prefixo travado pós-criação, proteção total de `E`/`P`, apenas os 8 swatches curados AAA, `sla_minutos` opcional, `encaminha_por_padrao`, drenagem suave e botão `Testar` em sandbox local sem gravação no banco), CRUD de **Etapas**/**Destinos** (`meta_tma_minutos` opcional, drenagem suave), formulário simples de rótulos de UI e reaplicação de **Template de Nicho** com trava operacional.
- [ ] Aba `Dispositivos e unidade`: Gestão de **Atendentes** (PIN de 4 dígitos único por **Unidade** validando anti-sequência trivial + `Redefinir PIN` exibição única), **Dispositivos Pareados** (confirmar código 6 chars, escolher `totem`/`tv`/`station`/`noc`, filtro de **Etapas**/**Destinos** para TV, `mesa_padrao_id` para `station`, status Online/Offline e revogação instantânea) e toggles globais da **Unidade** (`voz_sintetizada`, `fonte_extra_grande_padrao`, `impressao_termica`, `midia_tv`, `video_propaganda_url`, `modo_privacidade_lgpd`).
- [ ] Visão `Organização` (`/org` para `org_admin`) com seletor de **Unidade** no cabeçalho (`> 1` **Unidade**), resumo operacional em 1 linha por **Unidade**, wizard `+ Nova unidade` em 2 passos (dados/slug/fuso horário → 1 dos 3 **Templates de Nicho**) e gestão de usuários.
- [ ] Painel `/platform` (`super_admin`): listar/criar **Organizações**, gerar/reenviar convite 24h para o primeiro `org_admin` e suspender/reativar **Organizações**.
- [ ] Disciplina visual estrita (zero sidebar pesada, zero cartões aninhados, zero badges decorativos, CTAs `#111318` em pill, Sentence case, 100% Lucide Icons).

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/web/test/admin-org-platform.test.tsx` (`Vitest` + Testing Library) valida:
  - Proteção de `E`/`P` e travamento do campo `prefixo` ao editar **Fila**, além da escolha restrita aos 8 swatches curados AAA (sem `<input type="color">`);
  - Trava operacional impedindo reaplicação de **Template de Nicho** com recepção aberta ou **Passagem** ativa, e sandbox `Testar` sem disparar chamadas de criação ao backend;
  - Exibição estática de `Destravar PIN`, confirmação explícita de `Encerrar expediente` (`drenar` vs. `imediato`), fluxo multi-unidade `/org` e gestão de convites/status em `/platform`.
