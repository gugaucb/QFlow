# 07: Visão 1 — Celular (/s/:token e /u/:slug) e Alerta "Chegou a sua vez"

**Fase:** Fase 5 — Superfícies Operacionais (Totem/Celular, Mesa Etapa 1/2+, TV/NOC SVG, Admin Bento + `/org` + `/platform` + `/demo` Split-Screen)

**What to build:** Implementar o acompanhamento público no celular em `/s/:token` (via `/stream/ticket/:token`) e o fallback acessível `/u/:slug` (**Senha** + `codigo_verificador` de 4 caracteres), exibindo posição real SWRR/SLA sem ETA em minutos, barra de progresso monotônica por **Passagem**, continuidade automática em cadeias Multi-Etapa, estados especiais (`pulada`, devolução por pausa, `concluida`, `expirada`, expirado, offline) e o alerta estático `"Chegou a sua vez"` com botão único de áudio/voz `pt-BR` + `Screen Wake Lock` + vibração, conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [.stitch/DESIGN.md](../../../.stitch/DESIGN.md).

**Pacotes / Arquivos afetados:**
- `apps/web/src/routes/s-token.tsx`, `apps/web/src/routes/u-slug.tsx`, `apps/web/src/features/celular/**`
- `apps/web/src/lib/speech-ptbr.ts`, `apps/web/src/lib/wake-lock.ts`
- `apps/web/test/celular.test.tsx`

**Blocked by:** [04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV e 5 Streams SSE](./04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05: Fundação Web (Design System WCAG AAA, Polaridade e QueueTransport)](./05-fundacao-web-design-system-aaa-e-transports.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Rotas públicas `/s/:token` e `/u/:slug` (formulário de **Senha** + verificador de 4 caracteres sem `0/O/1/I/L` redirecionando para `/s/:token`) travadas em **Modo Claro Assistivo**, com toggle local de `Fonte Extra Grande` e sem coleta de PII ou login.
- [ ] Tela de espera exibindo código gigante (`JetBrains Mono`), `"Faltam X pessoas antes da sua vez"` / `"Você é a próxima pessoa"` sem ETA em minutos, aviso fixo sobre prioridades legais quando aplicável, e barra de progresso com *high-water mark* monotônico por **Passagem** (reiniciando apenas ao avançar para nova **Passagem** Multi-Etapa).
- [ ] Continuidade automática Multi-Etapa na mesma URL `/s/:token` (ex.: `"Etapa 2 · Aguardando Consultório 01"`), refletindo imediatamente reencaminhamentos enquanto `esperando` e exibindo telas calmas específicas para `pulada`, devolução por `Forçar Pausa`, `concluida`, `expirada`, token expirado/inválido e queda de rede (mantendo último estado e código visíveis).
- [ ] Botão único `"Ativar aviso de voz e som"` desbloqueando `AudioContext`, inicializando `Web Speech API` (`pt-BR`, `localService: true`, `voiceschanged`, *watchdog* 8s) e adquirindo `Screen Wake Lock` (com re-aquisição em `visibilitychange` e resync ao destravar).
- [ ] Alerta `"Chegou a sua vez"` em `#ecfdf5` com moldura estática `#065f46`, entrada única em `240ms`, zero piscada (`<= 3Hz`), exibição gigante do código e da **Mesa**/**Destino** (com rótulos do **Template de Nicho**), sem botão de fechar/ocultar durante `em_atendimento` (apenas `"Silenciar som"`), disparando som, vibração (`[250, 120, 250]`) e fala `pt-BR` também nas rechamadas.

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/web/test/celular.test.tsx` (`Vitest` + mocks de `AudioContext`, `speechSynthesis`, `navigator.wakeLock` e `navigator.vibrate`) valida:
  - Monotonicidade da barra de progresso mesmo quando `pessoas_a_frente` sobe por entrada prioritária, e reinício apenas ao mudar de **Passagem**;
  - Exibição correta dos estados `pulada`, devolução por pausa, `concluida`, `expirada`, `TOKEN_EXPIRED` e modo offline;
  - Desbloqueio por botão único de voz `pt-BR` + `Wake Lock` (re-aquisição em `visibilitychange`) e manutenção da tela `"Chegou a sua vez"` sem botão de dispensar enquanto `em_atendimento`.
