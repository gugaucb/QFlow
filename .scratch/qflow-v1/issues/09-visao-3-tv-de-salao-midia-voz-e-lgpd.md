# 09: Visão 3 — Modo TV de Salão (65%/35%, Mídia, Voz pt-BR e Privacidade LGPD)

**Fase:** Fase 5 — Superfícies Operacionais (Totem/Celular, Mesa Etapa 1/2+, TV/NOC SVG, Admin Bento + `/org` + `/platform` + `/demo` Split-Screen)

**What to build:** Implementar a rota pública isolada `/tv` conectada a `/stream/tv` via `QueueTransport`, sem nenhum link para o **NOC Gerencial**, entregando palco 65%/35% com expansão transitória (~5s), modo Tela Cheia, **Modo Privacidade LGPD** estrito em tela e voz `pt-BR`, player de mídia MP4/WebM e YouTube *best-effort* com fallback silencioso, *audio ducking* para 15%, campainha Web Audio, fila local FIFO anti-atropelamento e barra de controle auto-ocultável em 5s, conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [.stitch/DESIGN.md](../../../.stitch/DESIGN.md).

**Pacotes / Arquivos afetados:**
- `apps/web/src/routes/tv.tsx`, `apps/web/src/features/tv/**`
- `apps/web/src/lib/tv-announcement-queue.ts`, `apps/web/src/lib/tv-media-ducking.ts`
- `apps/web/test/tv.test.tsx`

**Blocked by:** [04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV e 5 Streams SSE](./04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05: Fundação Web (Design System WCAG AAA, Polaridade e QueueTransport)](./05-fundacao-web-design-system-aaa-e-transports.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Rota `/tv` isolada em **Modo Escuro Sóbrio** (`#09090b`/`#18181b`) por padrão com alternância local para **Modo Claro** (salas ensolaradas) e barra superior direita auto-ocultável após 5s de inatividade (`Modo Mídia / Tela Cheia`, `Modo Escuro / Claro`, `Testar áudio`, `Silenciar`), sem nenhum acesso ao **NOC Gerencial**.
- [ ] Palco 65%/35% (`midia_tv = true` e mídia válida) com destaque transitório suave (`240ms`, ~5s) expandindo a nova **Senha** + **Mesa** sobre o vídeo e retornando ao final; alternância e fallback automático silencioso para **Modo Tela Cheia de Senha** (65% Senha Atual / 35% últimas 5 chamadas) se a mídia estiver vazia ou falhar; estados calmos pré-chamada e recepção fechada usando `server_now`.
- [ ] **Modo Privacidade LGPD** estrito na tela e na string enviada à `Web Speech API`: com `modo_privacidade_lgpd = true`, exibe e fala apenas código (`JetBrains Mono`) + rótulo neutro da **Mesa** + faixa lateral AAA da **Fila**, ocultando nome da **Fila** e especialidade/**Destino**; nunca exibe SLA, TMA ou status `pulada`.
- [ ] Motor de áudio e fila local FIFO: teste automático de autoplay (overlay único de ativação se bloqueado), *ducking* para 15% (`200ms`) → campainha Web Audio 2 tons → 1 fala `pt-BR` (`localService`, `voiceschanged`, *watchdog* 8s) → retorno a 100% (`300ms`), mínimo 4s por chamada, promoção de rechamada sem duplicar no histórico, descarte de item obsoleto e teto de 1 anúncio pendente por **Mesa**.
- [ ] Suporte a `<video crossorigin="anonymous">` (MP4/WebM com `GainNode`) e `YT.Player` (*best-effort*) respeitando filtro opcional de **Etapas**/**Destinos** configurado para aquela TV.

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/web/test/tv.test.tsx` (`Vitest`) valida:
  - Fila local FIFO (mínimo 4s, promoção de rechamada sem duplicata, descarte quando **Passagem** deixa `em_atendimento`, teto de 1 pendente por **Mesa**);
  - Com `modo_privacidade_lgpd = true`, ausência absoluta de nome da **Fila**, especialidade/**Destino**, SLA/TMA e `pulada` tanto no DOM quanto na string enviada à `Web Speech API`;
  - Fallback automático para Tela Cheia em falha de mídia e ausência de links/botões para `/noc`.
