# Pesquisa Técnica: Diagrama de Fluxo NOC, Áudio/Voz, Multi-Aba e Impressão Térmica

> **Escopo:** Investigação baseada em documentação primária oficial (specs W3C/CSSWG, MDN Web Docs, Chrome/Edge docs, React Flow docs, YouTube/Vimeo APIs e Zustand docs) para fundamentar decisões de arquitetura do **QFlow SaaS v1**.

---

## 1. Diagrama de Fluxo Reativo no NOC Gerencial

**Pergunta:** Comparar `@xyflow/react` (v12) vs. **SVG customizado animado** (`stroke-dasharray` / SMIL `<animateMotion>` / CSS) para renderizar nós dinâmicos (`Entrada → N Filas → M Mesas → Desfecho`), partículas em fluxo em tempo real, comportamento de *bundle*/layout dentro do grid responsivo **Split-Screen 2x2** e adequação à adição dinâmica de filas e mesas.

### 1.1 Achados em Documentação Primária

1. **Arquitetura e modelo de reatividade do `@xyflow/react` (v12):**
   - Na v12, o pacote foi renomeado de `reactflow` para `@xyflow/react`, com núcleo desacoplado em `@xyflow/system` (reduzindo redundância e refinando performance para grafos maiores), suporte a SSR/SSG (`width`, `height`, `initialWidth`, `initialHeight` e `node.measured`), `colorMode` nativo (`'light' | 'dark' | 'system'`) e hooks reativos para fluxos computacionais (`useHandleConnections`, `useNodesData`, `updateNode`, `updateNodeData`) ([React Flow — What's new in v12](https://reactflow.dev/learn/troubleshooting/migrate-to-v12) / [Release Notes](https://reactflow.dev/whats-new)).
   - **Arestas animadas com partículas em tempo real:** A documentação oficial de customização de arestas recomenda compor `<BaseEdge />` (usando utilitários como `getBezierPath`) com elementos SVG nativos animados por SMIL `<animateMotion>` ou pela Web Animations API, mantendo o cálculo de trajetória fora da *main thread* JS e aproveitando a matriz de transformação CSS/SVG de `.react-flow__viewport` sem re-renderizar nós filhos durante pan/zoom ([Animated SVG Edge](https://reactflow.dev/examples/edges/animated-svg-edge), [Animating Edges](https://reactflow.dev/learn/customization/animating-edges), [Custom Edges](https://reactflow.dev/learn/customization/custom-edges)).
   - **Performance em atualizações frequentes:** O guia oficial enfatiza memoização de nós/arestas customizados com `React.memo`, estabilização de `nodeTypes`/`edgeTypes` fora do render e seletores granulares no store para evitar re-renders em cascata quando o estado muda ([Performance Guide](https://reactflow.dev/learn/advanced-use/performance)).

2. **Comportamento dentro de Grid Responsivo (Split-Screen 2x2) e Layout Dinâmico:**
   - **Restrição obrigatória de dimensões do container pai:** `@xyflow/react` exige que o elemento pai possua largura e altura explícitas no CSS (ex.: `width: 100%; height: 100%;` dentro de uma célula de CSS Grid com `min-height: 0` / altura definida); caso contrário, falha ao calcular a área de renderização e emite o erro `[React Flow]: The React Flow parent container needs a width and a height to render the graph` ([Building a Flow](https://reactflow.dev/learn/core-concepts/building-a-flow)).
   - **Redimensionamento dinâmico do Split-Screen 2x2:** Quando painéis do grid mudam de proporção (ex.: toggle entre visão expandida e quadrante 2x2), é necessário observar o container com `ResizeObserver` e invocar `fitView()` dentro de `requestAnimationFrame` após a atualização dos nós/arestas para que o *bounding box* do grafo acompanhe o novo tamanho da célula ([Overview & fitView](https://reactflow.dev/learn/layout/overview), [Dagre Tree Example](https://reactflow.dev/examples/layout/dagre-tree)). Além disso, resets globais de CSS (como Tailwind) podem exigir `.react-flow__edges svg { overflow: visible !important; }` para evitar corte das partículas/arestas durante redimensionamentos ([Custom Edges](https://reactflow.dev/learn/customization/custom-edges)).
   - **Custo de *layout engines* e *bundle*:** `@xyflow/react` não embute um motor de auto-layout por padrão; bibliotecas como `dagre` ou `elkjs` adicionam peso substancial ao *bundle* e exigem recálculo (assíncrono no caso de `elkjs`) sempre que `N` filas ou `M` mesas são adicionadas ([Layouting Overview](https://reactflow.dev/learn/layout/overview)). Porém, como a topologia do QFlow é uma DAG estratificada fixa em 4 colunas (`Entrada → N Filas → M Mesas → Desfecho`), é possível posicionar nós com coordenadas determinísticas em $O(N + M)$ sem importar `dagre` ou `elkjs`.

3. **SVG Customizado Animado (`stroke-dasharray`, CSS e SMIL `<animateMotion>`):**
   - **SMIL (`<animateMotion>`):** Move qualquer elemento SVG (como círculos/partículas representando tickets) diretamente ao longo de um atributo `path` bezier/cúbico sem JavaScript em `requestAnimationFrame` ([MDN — `<animateMotion>`](https://developer.mozilla.org/en-US/docs/Web/SVG/Element/animateMotion)).
   - **`stroke-dasharray` + `stroke-dashoffset` via CSS:** Permite animar fluxo contínuo ao longo de curvas sem criar dezenas de nós DOM extras por partícula; regras CSS de `stroke-dasharray` integram com stylesheets e sobrescrevem atributos de apresentação ([MDN — `stroke-dasharray` CSS](https://developer.mozilla.org/en-US/docs/Web/CSS/stroke-dasharray), [MDN — `stroke-dasharray` SVG](https://developer.mozilla.org/en-US/docs/Web/SVG/Attribute/stroke-dasharray)). Em painéis de alta densidade, recomenda-se pré-calcular comprimentos com `path.getTotalLength()` e manter o número de nós SVG enxuto em dispositivos móveis/TVs de baixo consumo.
   - **Estabilidade em Split-Screen 2x2:** Um `<svg viewBox="0 0 W H" preserveAspectRatio="xMidYMid meet">` (ou `viewBox` recalculado por `ResizeObserver`) escala proporcionalmente dentro de qualquer quadrante CSS Grid sem depender de portal/viewport interno, sem erro de container colapsado e com *bundle* efetivo de **0 KB** de biblioteca de grafos.

### 1.2 Tabela Comparativa

| Critério | `@xyflow/react` (v12) | SVG Customizado Animado (React + SVG + CSS/SMIL) |
| :--- | :--- | :--- |
| **Partículas em fluxo** | Suporta `<animateMotion>` e `stroke-dasharray` dentro de `CustomEdge` + `<BaseEdge>` | Suporte direto com `<animateMotion>` e CSS `stroke-dashoffset` sem wrapper |
| **Nós dinâmicos (`N` filas / `M` mesas)** | Requer sincronizar arrays `nodes`/`edges` + recalcular posições + `fitView()` | Renderização declarativa direta via `.map()` em React com coordenadas calculadas em 4 colunas |
| **Estabilidade no Grid 2x2** | Exige altura explícita no pai, `ResizeObserver` + `fitView()` em `requestAnimationFrame` e cuidado com `overflow` de SVG | `viewBox` responsivo se adapta nativamente a qualquer proporção de quadrante sem *clipping* nem *flicker* |
| **Interatividade (pan/zoom/drag)** | Nativa e madura (minimapa, seleção, arrastar nós) | Precisa ser implementada manualmente se desejada |
| **Bundle / complexidade** | Adiciona `@xyflow/react` + `@xyflow/system` + CSS base (e mais peso se usar `dagre`/`elkjs`) | Zero dependências extras de grafo; código totalmente sob controle do domínio |

### 1.3 Recomendação para o QFlow (NOC Gerencial)

- **Se o NOC for um monitor operacional em Split-Screen 2x2 focado em visualização rápida e sem necessidade de edição visual livre pelo usuário:** **SVG customizado animado em 4 colunas fixas** (`Entrada` | `Filas (1..N)` | `Mesas (1..M)` | `Desfecho`) com curvas Bézier cúbicas geradas por função pura, `stroke-dasharray` animado em CSS para fluxo contínuo e `<animateMotion>` apenas para pulsos/tickets em transição ativa. Garante *bundle* mínimo, zero risco de container colapsado no grid 2x2 e adaptação instantânea quando novas filas ou mesas são criadas.
- **Se o NOC exigir pan/zoom exploratório, inspeção detalhada em grafos com dezenas de filas/mesas ou edição de roteamento no canvas:** usar **`@xyflow/react` v12** **sem** `dagre`/`elkjs` (usando posicionamento determinístico em 4 colunas), com `React.memo` em nós/arestas, `ResizeObserver` chamando `fitView({ duration: 200 })` dentro de `requestAnimationFrame`, e `.react-flow__edges svg { overflow: visible !important; }`.

---

## 2. Síntese de Voz e Audio Ducking na TV de Salão / Celular

**Pergunta:** Confiabilidade da `Web Speech API` (`speechSynthesis` com vozes `pt-BR`), políticas reais de *autoplay* em Chrome/Edge para TVs/kiosks e celulares, e viabilidade técnica de *audio ducking* sobre `<video>` HTML5 direto vs. `<iframe>` de YouTube/Vimeo.

### 2.1 Confiabilidade da `Web Speech API` (`window.speechSynthesis`) com `pt-BR`

Embora `SpeechSynthesis` tenha status *Baseline widely available* em Chrome (33+, desktop e Android), Edge (14+), Safari (7+, desktop e iOS) e Firefox (49+ desktop, 62+ Android) ([MDN — `SpeechSynthesis`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis)), existem armadilhas documentadas que afetam diretamente uma TV de Salão operando horas seguidas:

1. **Carregamento assíncrono de vozes (`getVoices()`):** No Chromium, `window.speechSynthesis.getVoices()` frequentemente retorna `[]` no carregamento inicial; é obrigatório escutar o evento `voiceschanged` para selecionar a voz `pt-BR` (tratando variações de tag como `pt_BR` em implementações antigas/móveis) ([MDN — `SpeechSynthesis`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis)).
2. **Vozes locais (`localService: true`) vs. remotas (`localService: false`):** A propriedade `SpeechSynthesisVoice.localService` indica se a voz roda localmente no SO ou depende de servidor em nuvem ([MDN — `SpeechSynthesisVoice`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice)).
   - **Bug de corte de ~15 segundos em vozes remotas no Chromium:** Vozes remotas/em nuvem do Chrome sofrem de um bug crônico (ex.: Chromium Issues 40747712 / 332002367) em que a fala trava silenciosamente após ~14–15s sem disparar `onend` nem `onerror`, deixando `speechSynthesis.speaking === true` e travando chamadas futuras até um `.cancel()`.
   - **Mitigação obrigatória:** Priorizar vozes `pt-BR` com `localService === true`, manter referência global ao `SpeechSynthesisUtterance` até `onend`/`onerror` (para evitar *garbage collection* prematuro no Chromium), usar textos curtos (< ~190 caracteres — ideal para chamadas como *"Senha A042, Mesa 3"*), e aplicar *watchdog timeout* com `window.speechSynthesis.cancel()` caso `onend` não dispare no tempo esperado. (O truque antigo de `setInterval` com `pause()`/`resume()` é instável e no Android pode cancelar a fala.)
3. **Safari iOS:** A síntese depende das configurações do SO e exige desbloqueio por gesto direto do usuário; chamadas fora de interação falham silenciosamente ([MDN — `SpeechSynthesis`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis)).

### 2.2 Restrições de Autoplay em Chrome e Edge (TV de Salão, Kiosk e Celular)

1. **Política padrão de navegador:**
   - **Vídeo mudo (`muted`)**: sempre permitido iniciar em autoplay ([Chrome Autoplay Policy](https://developer.chrome.com/blog/autoplay/)).
   - **Vídeo com som, Web Audio (`AudioContext`) e `speechSynthesis.speak()`**: bloqueados até existir **ativação explícita do usuário** (clique/toque). Desde o **Chrome 71**, `speechSynthesis.speak()` sem interação prévia é bloqueado pela política de autoplay ([ChromeStatus #5687444770914304](https://www.chromestatus.com/feature/5687444770914304)).
2. **Soluções para TV de Salão desassistida (sem toque após boot):**
   - **Modo de interação inicial no painel (sem flags):** Exigir um único clique/toque inicial no botão *"Ativar Áudio / Modo TV"* que realiza `audioCtx.resume()` e dispara uma elocução curta/silenciosa no `speechSynthesis` (ou aguarda o usuário ativar). Em **celulares**, essa é a **única** alternativa viável.
   - **Modo Kiosk com flags de linha de comando (Chrome e Edge):**
     - Chrome: `chrome.exe --kiosk --autoplay-policy=no-user-gesture-required https://...` ([Chrome Autoplay Policy](https://developer.chrome.com/blog/autoplay/)).
     - Edge: `msedge.exe --kiosk https://... --edge-kiosk-type=fullscreen --autoplay-policy=no-user-gesture-required` ([Microsoft Edge Kiosk Mode](https://learn.microsoft.com/deployedge/microsoft-edge-configure-kiosk-mode)).
   - **Políticas corporativas (ambientes gerenciados):**
     - Chrome Enterprise: `AutoplayAllowed` e `AutoplayAllowlist` ([Chrome Enterprise Policies — `AutoplayAllowed`](https://chromeenterprise.google/policies/#AutoplayAllowed)).
     - Microsoft Edge Policy: `AutoplayAllowed` (`HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge\AutoplayAllowed = 1`) ([Edge Policies — `AutoplayAllowed`](https://learn.microsoft.com/deployedge/microsoft-edge-policies#autoplayallowed)).
   - **Atenção no Edge Kiosk:** O modo kiosk do Edge roda com isolamento estilo **InPrivate**, portanto permissões interativas não persistem entre reinícios a menos que sejam definidas por política corporativa ([Microsoft Edge Kiosk Mode](https://learn.microsoft.com/deployedge/microsoft-edge-configure-kiosk-mode)).

### 2.3 Viabilidade Técnica de *Audio Ducking* (`<video>` HTML5 vs. `<iframe>` YouTube/Vimeo)

Reduzir automaticamente o volume do vídeo ambiente durante a fala da senha depende fortemente do tipo de player e do sistema operacional:

| Mecanismo de Vídeo | Controle de Volume (Desktop / Android) | Controle de Volume (iOS Safari) | Rampa suave via Web Audio API (`GainNode`) | Viabilidade de *Audio Ducking* |
| :--- | :--- | :--- | :--- | :--- |
| **`<video>` HTML5 direto** | Sim, via `video.volume = 0.15` (0.0 a 1.0) ([MDN — `HTMLMediaElement.volume`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/volume)) | **Não** via `.volume` — no iOS Safari, `volume` é **somente leitura** (sempre `1`); apenas `video.muted` funciona | **Sim**, via `AudioContext.createMediaElementSource(video)` + `GainNode` — **desde que** seja *same-origin* ou o servidor envie `Access-Control-Allow-Origin` e o `<video>` tenha `crossorigin="anonymous"` (caso contrário sai **silêncio total**) ([MDN — `createMediaElementSource`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/createMediaElementSource)) | **Alta** em Desktop/Android (TVs com mini-PC/Android TV) e possível no iOS se houver CORS configurado e gesto inicial para `AudioContext` |
| **`<iframe>` YouTube (`YT.Player`)** | Sim, via `player.setVolume(0..100)` e `mute()`/`unMute()` ([YouTube IFrame API](https://developers.google.com/youtube/iframe_api_reference)). Autoplay sem gesto exige `autoplay=1&mute=1` + `allow="autoplay"` | **Não** — `setVolume()` é bloqueado/ignorado no iOS pelos controles de hardware do sistema ([YouTube IFrame API](https://developers.google.com/youtube/iframe_api_reference)) | **Impossível** (iframe *cross-origin* isolado; `createMediaElementSource` não acessa o áudio interno do iframe) | **Parcial:** funciona em Desktop/Android por `postMessage` (`setVolume`), mas **inviável no iOS** (sem *ducking* suave) |
| **`<iframe>` Vimeo (`@vimeo/player`)** | Sim, via `player.setVolume(0..1)` e `player.setMuted(bool)` ([Vimeo Player SDK](https://developer.vimeo.com/player/sdk)). Autoplay exige `autoplay=1&muted=1` + `allow="autoplay"` | Sujeito à mesma restrição de volume de mídia por hardware no iOS | **Impossível** (mesmo isolamento de iframe *cross-origin*) | **Parcial:** funciona em Desktop/Android via SDK, limitado no iOS |

### 2.4 Recomendação para o QFlow (TV de Salão & Celular)

1. **Para TV de Salão (Desktop Windows/Linux/macOS ou Android TV em Chrome/Edge):**
   - Implementar fluxo híbrido com **overlay de ativação único** (*"Iniciar TV com Áudio"*) + suporte documentado para execução em modo kiosk com `--autoplay-policy=no-user-gesture-required` em terminais dedicados.
   - Preferir **`<video>` HTML5 com CORS habilitado** quando quiser *audio ducking* suave (`GainNode` com `exponentialRampToValueAtTime` ou interpolação de `video.volume`), mantendo suporte a YouTube/Vimeo `<iframe>` em modo *best-effort* (`setVolume` no Desktop/Android; no iOS assumir apenas `muted` ou vídeo sem *ducking* suave).
   - Na `Web Speech API`, filtrar `pt-BR` priorizando `localService: true`, guardar referência ativa da utterance, enviar frases curtas e adicionar *watchdog* para evitar travamento da fila de senhas.
2. **Para Celular do Cliente (acompanhamento de fila):**
   - Não depender de `speechSynthesis` automática (bloqueada sem gesto); usar atualização visual + alerta sonoro curto/vibração após o usuário habilitar notificações na página, ou síntese disparada por ação explícita.

---

## 3. Sincronização Multi-Aba e Impressão Térmica no Navegador

**Pergunta:** Limites e boas práticas de `BroadcastChannel` + `localStorage` (`storage` event) para sincronizar Zustand em múltiplas janelas locais, e comparação entre `window.print()` com `@page` CSS 80mm vs. `Web Serial` / `WebUSB` para impressão térmica opcional de cupom no Totem.

### 3.1 Sincronização Multi-Aba (`BroadcastChannel` + `localStorage` para Zustand)

1. **Restrição fundamental de escopo (Mesma Origem e Mesmo Perfil de Navegador):**
   - Tanto `BroadcastChannel` quanto o evento `storage` operam **exclusivamente na mesma origem** (`scheme + host + port`) e dentro do mesmo perfil de sessão do navegador ([MDN — `BroadcastChannel`](https://developer.mozilla.org/en-US/docs/Web/API/BroadcastChannel), [MDN — `storage` event](https://developer.mozilla.org/en-US/docs/Web/API/Window/storage_event)).
   - **Implicação operacional:** Funcionam muito bem quando um único PC abre várias janelas do mesmo navegador (ex.: Recepção no monitor principal + TV de Salão no cabo HDMI + janela auxiliar), **mas não sincronizam** entre máquinas separadas (ex.: Totem em tablet distinto) nem entre janela normal e janela InPrivate/Kiosk isolada. Nesses cenários distribuídos, o QFlow precisa de canal de rede (Supabase Realtime / WebSocket).

2. **Comparação técnica entre os dois mecanismos:**

| Aspecto | `BroadcastChannel` | `localStorage` + evento `storage` |
| :--- | :--- | :--- |
| **Propósito** | Barramento pub/sub em memória em tempo real | Persistência chave-valor com notificação entre abas |
| **Cota de armazenamento** | **Sem cota de disco** (efêmero em memória) | **~5 MiB por origem**; exceder lança `QuotaExceededError` síncrono ([MDN — Storage quotas](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)) |
| **Serialização / Execução** | **Assíncrono**; usa *structured clone algorithm* (envia objetos/arrays diretamente sem `JSON.stringify`) ([MDN — `BroadcastChannel`](https://developer.mozilla.org/en-US/docs/Web/API/BroadcastChannel)) | **Síncrono** (bloqueia a *main thread* em leituras/escritas frequentes) e aceita apenas strings |
| **Eco na aba emissora** | Não dispara na mesma instância que chamou `postMessage` | Não dispara na aba que chamou `setItem` |
| **Persistência em reload** | Não persiste; se a aba recarregar, perde o histórico | Persiste entre reloads/sessões |
| **Compatibilidade / *bfcache*** | Amplo (inclui Safari 15.4+). Páginas congeladas no **bfcache** não recebem mensagens ou podem ser despejadas ([web.dev — bfcache](https://web.dev/articles/bfcache)) | Amplo; também exige ressincronização se a aba ficar suspensa |

3. **Boas práticas com Zustand:**
   - **Padrão combinado (`persist` + `BroadcastChannel`):** Usar `localStorage` apenas como persistência de *cold-boot* via middleware `persist` do Zustand (ou para estado essencial pequeno, evitando gravar logs volumosos perto dos 5 MiB) e propagar mutações incrementais/estado atualizado via `BroadcastChannel` ([Zustand `persist`](https://zustand.docs.pmnd.rs/integrations/persisting-store-data)).
   - **Evitar loop infinito de re-broadcast:** No listener `channel.onmessage`, atualizar o store com `useStore.setState(incomingState)` (ou flag de origem externa) sem disparar novo `postMessage` / `setItem`.
   - **Recuperação de *bfcache*:** Escutar `window.addEventListener('pageshow', (e) => { if (e.persisted) ... })` para reidratar o estado mais recente de `localStorage` ou do servidor caso a aba tenha ficado congelada.

### 3.2 Impressão Térmica de Cupom 80mm no Totem (`window.print()` + `@page` vs. `Web Serial` / `WebUSB`)

1. **`window.print()` com CSS `@page` 80mm:**
   - **Suporte de navegadores:** `@page` e o descritor `size` têm suporte amplo (Chrome 15+, Edge, Firefox 95+, Safari 18.2+) ([MDN — `@page/size`](https://developer.mozilla.org/en-US/docs/Web/CSS/@page/size)).
   - **Armadilha crítica de CSS (`size: 80mm auto;`):** Pela especificação W3C CSS Paged Media Level 3, o descritor `size` **não aceita** um `<length>` combinado com `auto` ([W3C `css-page-3`](https://drafts.csswg.org/css-page-3/#page-size-prop)). Navegadores como o Chrome descartam `size: 80mm auto;` e fazem *fallback* para A4/Carta, quebrando o layout do cupom. Deve-se declarar altura explícita (ex.: `@page { size: 80mm 297mm; margin: 0; }` ou altura fixa compatível com o cupom) e estilizar o conteúdo útil com largura entre `72mm` e `76mm` para respeitar as margens físicas da cabeça térmica.
   - **Diálogo de impressão do SO (principal entrave em Totem):** Por segurança, `window.print()` abre a janela de diálogo do sistema, travando o fluxo touch do cliente no totem. Para impressão silenciosa sem diálogo, é obrigatório configurar o terminal com as flags `--kiosk --kiosk-printing` ou a política corporativa `SilentPrintingEnabled = true` ([Chrome Enterprise — `SilentPrintingEnabled`](https://chromeenterprise.google/policies/#SilentPrintingEnabled)).

2. **`Web Serial API` e `WebUSB API` (ESC/POS direto):**
   - **Como funciona:** Impressoras térmicas não interpretam HTML/CSS; recebem fluxos binários **ESC/POS** (ex.: gerados em JS por encoders como `@point-of-sale/receipt-printer-encoder`) enviados pelo `WritableStream` da porta serial ou via `transferOut` USB ([MDN — Web Serial API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API), [MDN — WebUSB API](https://developer.mozilla.org/en-US/docs/Web/API/WebUSB_API), [Chrome Capabilities — Serial](https://developer.chrome.com/docs/capabilities/serial), [Chrome Capabilities — USB](https://developer.chrome.com/docs/capabilities/usb)).
   - **Requisitos de segurança e UX:**
     - Exigem **Contexto Seguro** (`https://` ou `http://localhost`).
     - A primeira conexão (`navigator.serial.requestPort()` / `navigator.usb.requestDevice()`) exige **ativação transitória do usuário** (*click/tap*) e exibe o seletor nativo do navegador.
     - Após concedida a permissão, sessões seguintes em perfil normal podem reconectar silenciosamente via `navigator.serial.getPorts()` / `navigator.usb.getDevices()`. Porém, em modos **Kiosk/InPrivate** (ex.: Edge Kiosk), permissões não persistem sem políticas corporativas como `SerialAllowAllPortsForUrls` / `WebUsbAskForUrls` ([Microsoft Edge Kiosk Mode](https://learn.microsoft.com/deployedge/microsoft-edge-configure-kiosk-mode)).
   - **Diferença prática Windows/drivers:** No Windows, drivers de impressora do fabricante frequentemente bloqueiam a interface USB bruta e impedem o `WebUSB` de executar `claimInterface()`; já o `Web Serial` costuma ser mais confiável quando a impressora expõe porta COM virtual (CDC-ACM / FTDI / CH340 / CP2102).
   - **Lacuna de compatibilidade de navegadores:**
     - **Chrome / Edge (Desktop e Android):** suportam `Web Serial` e `WebUSB` (observando suporte de driver por plataforma).
     - **Safari (macOS e iOS/iPadOS):** **não implementa** `Web Serial` nem `WebUSB` ([MDN — Web Serial API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API), [MDN — WebUSB API](https://developer.mozilla.org/en-US/docs/Web/API/WebUSB_API)).
     - **Firefox:** não implementa `WebUSB`; `Web Serial` só recebeu suporte a partir do Firefox 151 ([MDN — Web Serial API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API)).

### 3.3 Recomendação para o QFlow (Multi-Aba & Impressão no Totem)

1. **Multi-Aba (Zustand):** Adotar arquitetura em duas camadas: `BroadcastChannel` + `localStorage` (com guard anti-loop e reidratação em `pageshow`) para sincronia local instantânea no mesmo navegador/máquina (ex.: Recepção + TV na mesma máquina via HDMI), acoplada ao canal de backend em tempo real para múltiplos dispositivos físicos.
2. **Impressão Térmica Opcional no Totem:**
   - **Padrão universal (*zero-setup* / compatível com iPad, macOS, Windows e Linux):** Disponibilizar layout `@media print` com `@page { size: 80mm 297mm; margin: 0; }` (nunca `80mm auto`) e largura útil `72mm` + QR Code para acompanhamento no celular, operando com `--kiosk --kiosk-printing` (ou `SilentPrintingEnabled`) quando o Totem rodar em PC com Chrome/Edge.
   - **Modo avançado opcional para Totem Chrome/Edge em PC/Android:** Oferecer adaptador **Web Serial (ESC/POS)** com fallback automático para `window.print()` caso `navigator.serial` não exista (Safari/iPad) ou nenhuma porta esteja pareada.
