# 06: Visão 1 — Totem Assistivo WCAG AAA, Emissão e Impressão 80mm

**Fase:** Fase 5 — Superfícies Operacionais (Totem/Celular, Mesa Etapa 1/2+, TV/NOC SVG, Admin Bento + `/org` + `/platform` + `/demo` Split-Screen)

**What to build:** Implementar a interface pública do **Totem** (`/totem`) conectada ao stream `/stream/totem` e `POST /senhas` via `QueueTransport`, travada em **Modo Claro Assistivo (WCAG AAA)**, com layout adaptativo de **Filas** dinâmicas (`E`/`P` fixadas no topo), emissão com anti-duplo-toque e beep Web Audio, exibição de **QR Code** + código verificador de 4 caracteres, modo sem papel vs. impressão térmica 80mm (`@page` + `Web Serial` opcional), retorno automático (7s/12s + `+15 segundos`) com reset de `Fonte Extra Grande` e bloqueio exclusivamente operacional, conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [.stitch/DESIGN.md](../../../.stitch/DESIGN.md).

**Pacotes / Arquivos afetados:**
- `apps/web/src/routes/totem.tsx`, `apps/web/src/features/totem/**`
- `apps/web/src/lib/print-80mm.ts`, `apps/web/src/lib/web-audio-beep.ts`
- `apps/web/test/totem.test.tsx`

**Blocked by:** [04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV e 5 Streams SSE](./04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05: Fundação Web (Design System WCAG AAA, Polaridade e QueueTransport)](./05-fundacao-web-design-system-aaa-e-transports.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Superfície `/totem` travada em **Modo Claro Assistivo**, com toggle local de `Fonte Extra Grande` no rodapé e zero abas ou atalhos de acompanhamento/demo em produção.
- [ ] Cartões de **Fila** (`min-h: 84px`, `rounded-2xl`, borda `#cbd5e1` + borda inferior tátil `4px`, faixa lateral esquerda `8px` no swatch AAA, ícone Lucide `32px`, Sentence case, prefixo em `JetBrains Mono`) com `E` e `P` sempre no topo, 1 coluna até 4 filas, 2 colunas em paisagem para 5–8 filas, rolagem limpa com indicador acima de 8 filas/estreito/`xl`, e **zero contagem de pessoas aguardando**.
- [ ] Toque único trava envio com `Idempotency-Key` e dispara beep suave sintetizado via Web Audio API; tela de confirmação exibe código gigante (`JetBrains Mono`), nome da **Fila**, **QR Code** para `/s/:token`, endereço `/u/:slug` e `codigo_verificador` de 4 caracteres.
- [ ] Modo sem papel (`impressao_termica = false`) exibe mensagem orientadora e timer de **12s**; modo impressão (`impressao_termica = true`) dispara impressão 80mm `@page { size: 80mm 297mm; margin: 0; }` (`--kiosk-printing`, com suporte opcional a `Web Serial` ESC/POS na mesma interface) e timer de **7s**, mantendo a tela visível como fallback e botões gigantes `"Já anotei / Nova senha"` e `"+15 segundos"`.
- [ ] Retorno à tela inicial restaura `Fonte Extra Grande` para o padrão configurado da **Unidade** (`fonte_extra_grande_padrao`); recepção fechada ou **Expediente** em drenagem/encerrado oculta cartões exibindo horário meramente informativo (`horario_funcionamento`), e queda de rede bloqueia emissões com aviso calmo.

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/web/test/totem.test.tsx` (`Vitest` + Testing Library) comprova:
  - Bloqueio de duplo clique durante emissão e reutilização correta de `Idempotency-Key` por intenção;
  - Mudança automática de grid de 1 coluna (<= 4 filas) para 2 colunas (5–8 filas) mantendo `E`/`P` no topo e zero contagem de espera;
  - Reset automático do atributo `[data-text-scale]` para `fonte_extra_grande_padrao` após retorno pelo timer (7s/12s) ou botão `"Já anotei / Nova senha"`;
  - Renderização do template `@page` 80mm e bloqueio operacional exclusivo por `recepcao_aberta`/`expediente.status` (independente da hora do relógio).
