# 08: Visão 2 — Painel da Mesa (PIN, Etapa Única, Multi-Etapa e Etapa 2+ Enxuta)

**Fase:** Fase 5 — Superfícies Operacionais (Totem/Celular, Mesa Etapa 1/2+, TV/NOC SVG, Admin Bento + `/org` + `/platform` + `/demo` Split-Screen)

**What to build:** Implementar o **Painel da Mesa** (`/mesa`) conectado a `/stream/station` via `QueueTransport`, travado em **Modo Claro Assistivo (WCAG AAA)**, cobrindo entrada por **Mesa** pré-fixada + PIN 4 dígitos (e Conta Individual), alternância binária `Chamar próxima pessoa` ↔ `Concluir e encaminhar` guiada por `encaminha_por_padrao`, **Tela Enxuta de Etapa 2+** (`>= 360px`), encaminhamento em 1 toque, aba `Próximos na fila | Encaminhados`, modal `Chamar senha específica` com preview ao vivo, modal `Pular`, trava de pausa e reações a ações remotas do Admin, conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [.stitch/DESIGN.md](../../../.stitch/DESIGN.md).

**Pacotes / Arquivos afetados:**
- `apps/web/src/routes/mesa.tsx`, `apps/web/src/features/mesa/**`
- `apps/web/test/mesa.test.tsx`

**Blocked by:** [04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV e 5 Streams SSE](./04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05: Fundação Web (Design System WCAG AAA, Polaridade e QueueTransport)](./05-fundacao-web-design-system-aaa-e-transports.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Entrada na **Mesa**: em `station` com `mesa_padrao_id`, abre direto para PIN de 4 dígitos (com `"Trocar de <rótulo>"`); confirma em 1 passo se a **Mesa** estiver ocupada por outro **Atendente**; exibe mensagem clara de bloqueio por 5 erros; Conta Individual pula a etapa de PIN.
- [ ] Trava de pausa (confirmação gigante em 1 passo com atendimento ativo), tela cheia calma em pausa (`[Retomar atendimento]`) e reação clara com avisos explícitos a `Forçar pausa` (3 desfechos) e `Trocar atendente` remotos do Admin.
- [ ] Etapa Única mantendo estritamente os 4 botões gigantes (`min-h: 76px`, `rounded-2xl`, borda `4px`, Lucide `32px`, Sentence case) com conclusão implícita + `"Concluir sem chamar próxima"`; Multi-Etapa Etapa 1 aplicando substituição binária por `Concluir e encaminhar` (`#111318`) quando `encaminha_por_padrao = true`, encaminhamento em 1 toque no overlay de **Destinos** e reencaminhamento via aba `Encaminhados`.
- [ ] **Tela Enxuta de Etapa 2+** funcional em `>= 360px` (ao lado de prontuário), com `Chamar próximo` / `Concluir e chamar próximo` (ou `Concluir e encaminhar`), apenas 2 botões secundários (`Chamar de novo`, `Pular`) e gaveta compacta da fila do **Destino**.
- [ ] Coluna lateral `"Próximos na fila"` 100% somente-leitura; modal `Chamar senha específica` com prefixos dinâmicos, teclado físico restrito ao modal, preview anti-erro e lista `"Puladas recentemente"` do escopo atual com chamada em 1 clique; modal `Pular` sem motivo obrigatório; trava pós-chamada 2s; cooldown 5s + lembrete na 3ª chamada; cronômetro neutro `tabular-nums`; zero atalhos globais de teclado.
- [ ] Cabeçalho compacto com toggle local independente `Fonte Extra Grande` e zero rolagem vertical na coluna esquerda de comando em `1366×768` (inclusive com `Fonte Extra Grande` ativo).

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/web/test/mesa.test.tsx` (`Vitest` + Testing Library) comprova:
  - Substituição binária `Chamar próxima pessoa` ↔ `Concluir e encaminhar` segundo `encaminha_por_padrao` e teto estrito de 4 botões em Etapa Única/Etapa 1;
  - Bloqueio pós-chamada de 2s, cooldown de 5s em `Chamar de novo` e aviso na 3ª chamada;
  - Modal `Chamar senha específica` gerando prefixos dinâmicos, aceitando teclado apenas quando aberto e bloqueando chamada de **Passagem** `em_atendimento` em outra **Mesa**;
  - Renderização da **Tela Enxuta de Etapa 2+** em `360px` sem overflow horizontal e ausência de atalhos globais fora de modais.
