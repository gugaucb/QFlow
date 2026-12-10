# Visão 3: Modo TV de Salão vs. Modo NOC Gerencial

Type: grilling
Status: resolved
Blocked by: 02, 03, 04, 05

## Question

Especificar em detalhe os dois modos estritamente separados da **Visão 3**:
1. **Modo TV de Salão (Público / Pareado)**:
   - Política rígida de privacidade operacional e **Modo Privacidade LGPD**: **nunca** exibir atrasos, estouro de SLA, TMA por **Mesa** ou métricas internas da equipe, nem expor nome completo ou especialidade sensível quando o modo LGPD do **Template de Nicho** estiver ativo;
   - Layout com **Senha** atual gigante + **Mesa**/**Destino** com rótulo dinâmico da **Etapa** (`P-042 → Consultório 01`) + histórico das últimas chamadas, alternando dinamicamente entre **modo com vídeo institucional** e **modo tela cheia de senha** (botão/toggle para manhãs lotadas);
   - Fontes de mídia aceitas (`videoPropagandaUrl`: MP4 direto, YouTube, etc.), política de *autoplay*, aviso sonoro (campainha + voz `pt-BR` anunciando `"Senha X, Mesa Y"`) e *audio ducking* durante a chamada;
2. **Modo NOC Gerencial (Privado / Autenticado)**:
   - Telemetria superior com os 4 KPIs ao vivo por **Passagem/Etapa** (`Fila Agora`, `Em Atendimento` dinâmico sobre total de **Mesas** abertas/cadastradas, `TMA`, `Taxa de Conclusão` excluindo `expirada`);
   - Tecnologia e layout do diagrama de fluxo reativo (`Entrada → Filas dinâmicas → Mesas/Etapa 1 → Destinos/Etapa 2+ → Desfecho`) com partículas animadas e estados visuais (`Ocupada`, `Chamando`, `Alerta SLA`, `Pausa`, `Fechada`) com base em [Pesquisa de Diagrama de Fluxo NOC e APIs de Áudio/Impressão do Navegador](./02-research-noc-flow-and-browser-apis.md);
   - Regras e fontes de dados reais dos 3 gráficos Recharts (`Entradas vs. Concluídos por Hora`, `Distribuição/Ocupação por Filas dinâmicas`, `TMA por Mesa` com referência de SLA respeitando `sla_minutos = null` sem gerar alertas falsos em âmbar).

## Answer

Contrato operacional, visual e de áudio/telemetria da **Visão 3 (Modo TV de Salão vs. Modo NOC Gerencial)** fechado em consenso com o usuário, respeitando o [Sistema Visual QFlow e Reconciliação Assistiva (Anti-AI-Slop)](./04-sistema-visual-e-reconciliacao-design.md) e os achados de [Pesquisa de Diagrama de Fluxo NOC e APIs de Áudio/Impressão do Navegador](./02-research-noc-flow-and-browser-apis.md):

### 1. Separação estrita de modos, rotas e pareamento (`tv` vs. `noc`)
- **Isolamento absoluto em Produção**: `/tv` é estritamente público (**Dispositivo Pareado** tipo `tv`, com **zero** botão, atalho ou link visível para o NOC) e `/noc` é estritamente privado (acessível por login humano `org_admin`/`unit_admin` **ou** pelo **4º tipo de Dispositivo Pareado: `noc`**).
- **`Dispositivo Pareado` tipo `noc`**: segue o mesmo fluxo de pareamento iniciado pelo dispositivo via código curto de 6 caracteres em `/parear` ([Arquitetura SaaS Multi-Tenant, Realtime e Pareamento de Dispositivos](./05-arquitetura-saas-multitenant-realtime-pareamento.md)), porém com escopo restrito **exclusivamente à leitura do `/stream/noc`**, **zero** permissão de escrita no Dashboard Admin, auto-renovação diária sem login humano e revogação remota instantânea.
- **Polaridade e escala**: **NOC Gerencial** travado em **Modo Escuro Sóbrio** (`#09090b`/`#18181b`); **TV de Salão** em **Modo Escuro Sóbrio** por padrão com opção local de **Modo Claro** (para recepções ensolaradas com reflexo em vidro). O toggle `Fonte Extra Grande` não se aplica à Visão 3.

### 2. Modo TV de Salão — Escopo por Etapa/Destino e Modo Privacidade LGPD (Tela + Voz)
- **Filtro opcional por Etapa/Destino na TV pareada**: cada **TV de Salão** pareada herda por padrão **todas as Etapas da Unidade**, podendo restringir a **Etapas** ou **Destinos** específicos no cadastro do **Dispositivo Pareado** no Dashboard Admin (ex.: TV da Recepção Principal vs. TV da Sala Interna de Consultórios).
- **Privacidade operacional absoluta**: a **TV de Salão** **nunca** exibe atrasos, estouro de **SLA**, **TMA** por **Mesa**, status internos (`pulada`, tempo de espera) nem métricas da equipe.
- **Modo Privacidade LGPD aplicado igualmente na Tela e na Voz `pt-BR`**:
  - Com **`Modo Privacidade LGPD = true`** (padrão no **Template de Nicho** de Saúde): tanto a **tela** quanto a **fala sintetizada (`Web Speech API`)** exibem e anunciam estritamente **Código da Senha** (`JetBrains Mono`, ex.: `P-042`) + **rótulo neutro da Mesa** (`Consultório 04`, `Sala 02`, `Guichê 01`), mantendo na tela apenas a faixa lateral na cor curada AAA da **Fila** — **ocultando** por completo o nome por extenso da **Fila** e a especialidade/serviço do **Destino**.
  - Com **`Modo Privacidade LGPD = false`** (ex.: Varejo/Autopeças, Cartório): exibe e anuncia também o rótulo amigável do **Destino**/**Fila** (ex.: `Balcão 02 · Retirada de Peças`), ainda sem expor nome civil de cliente no v1.

### 3. Modo TV de Salão — Layout 65%/35%, Destaque Transitório, Barra Local e Estados Vazios
- **Modo Mídia Ativo (`midiaTV = true` e mídia válida)**: palco assimétrico **65% esquerda** (player de mídia institucional) + **35% direita** (**Senha Atual** + **Mesa** no topo + **últimas 4 chamadas** separadas por divisores `1px`, sem cartões aninhados nem badges decorativos). A cada nova chamada ou rechamada, um **destaque transitório suave (`240ms`, duração ~5s acompanhando a voz)** expande a nova **Senha** + **Mesa** em protagonismo sobre o palco principal e retorna suavemente ao vídeo ao final do anúncio.
- **Modo Tela Cheia de Senha** (`midiaTV = false`, toggle para manhãs lotadas ou fallback automático): **65% esquerda** com **Senha Atual** + **Mesa** em escala monumental + **35% direita** com as **últimas 5 chamadas**.
- **Barra de controle local auto-ocultável**: invisível em operação normal; aparece apenas ao mover o mouse ou tocar no canto superior direito e oculta-se após **5 segundos** de inatividade, oferecendo alternância **Modo Mídia / Tela Cheia**, **Modo Escuro / Claro**, **Testar áudio** e **Silenciar**.
- **Antes da 1ª chamada / recepção fechada**: exibe relógio sincronizado pelo servidor (`server_now`), marca/nome da **Unidade** e estado calmo (*"Aguardando próxima chamada"* ou *"Atendimento encerrado"*), mantendo o vídeo institucional apenas quando `midiaTV = true` e a recepção estiver aberta.

### 4. Modo TV de Salão — Mídia Institucional, Autoplay, Áudio/Voz `pt-BR`, Ducking e Fila Local FIFO
- **Fontes aceitas em `videoPropagandaUrl`**:
  - **MP4 / WebM direto** (`<video crossorigin="anonymous">` HTML5 — caminho recomendado com *audio ducking* suave via Web Audio `GainNode` ou `.volume`);
  - **YouTube** (`<iframe>` via `YT.Player` em modo *best-effort*: `setVolume()` em Desktop/Android; inicia mudo no iOS para não competir com o anúncio).
  - **Fallback automático e silencioso**: se a URL estiver vazia, offline ou falhar ao carregar, a TV alterna automaticamente para o **Modo Tela Cheia de Senha** sem jamais exibir tela preta ou mensagem de erro de player ao público.
- **Política de Autoplay**: ao abrir `/tv`, testa se `AudioContext` inicia desbloqueado (ex.: `--kiosk --autoplay-policy=no-user-gesture-required` ou política Chrome/Edge); caso bloqueado pelo navegador, exibe um único overlay limpo (*"Clique ou toque na tela para ativar o áudio da TV"*).
- **Sequência sonora, *audio ducking* e voz `pt-BR`**: reduz volume da mídia para **15%** (`200ms`) → toca **campainha sintetizada de 2 tons** via Web Audio API (sem arquivo externo) → se `vozSintetizada = true`, realiza **1 leitura clara e pausada** via `Web Speech API` (`pt-BR`, priorizando `localService: true`, listener `voiceschanged`, referência persistida da utterance, respeitando **Modo Privacidade LGPD** e protegida por *watchdog* de **8s** que chama `speechSynthesis.cancel()` se travar) → restaura o volume para **100%** (`300ms`). Quando `vozSintetizada = false`, toca apenas a campainha com *ducking*.
- **Fila local FIFO de anúncios simultâneos e regras do histórico**:
  1. Chamadas simultâneas de diferentes **Mesas** entram em **fila local FIFO**, garantindo campainha + fala completa + permanência visual mínima de **4 segundos** por chamada sem cortar a voz anterior;
  2. **Rechamada (`chamarNovamente`)** reentra na fila de destaque (~5s) + áudio com indicação discreta (`2ª chamada`, `3ª chamada`) e **promove** a senha existente ao topo do histórico **sem duplicar** a mesma **Senha** na lista;
  3. **Descarte automático de anúncio obsoleto**: antes de disparar um item pendente na fila local, verifica se a **Passagem** continua `em_atendimento` (descartando se já concluída, pulada ou devolvida por `Forçar Pausa`);
  4. **Trava contra acúmulo em rajada**: mantém no máximo **1 anúncio pendente por Mesa** (se a mesma **Mesa** chamar outra senha antes da anterior ser anunciada, substitui o item pendente dela);
  5. **Histórico limpo**: exibe **Código + Mesa** (+ **Destino/Fila** apenas com LGPD desativado) e horário da chamada (`HH:mm`), nunca expondo status internos (`pulada`, espera).

### 5. Modo NOC Gerencial — Telemetria Superior (4 KPIs), Filtro por Etapa e Alertas Reais
- **Controle segmentado de escopo no cabeçalho**: `Todas as etapas` | `<Etapa 1>` | `<Etapa 2>` ... filtrando sincronizadamente os 4 KPIs, o foco do Diagrama de Fluxo e os 3 gráficos Recharts (evitando misturar TMA de recepção com TMA de consultório).
- **4 KPIs ao vivo** (`Plus Jakarta Sans` `tabular-nums`, relógio `server_now`, zero ponto `"LIVE"` decorativo):
  1. **`Fila Agora`**: total de **Passagens** `esperando` no escopo (com indicação explícita de quantas estão acima do **SLA** quando `> 0`);
  2. **`Em Atendimento`**: formato `X / Y` onde `X` = **Mesas** com **Passagem** `em_atendimento` e `Y` = total de **Mesas abertas** naquele escopo, com linha secundária discreta informando mesas em pausa/fechadas (ex.: *"1 em pausa · 3 fechadas"*);
  3. **`TMA`**: Tempo Médio de Atendimento das **Passagens** concluídas no escopo;
  4. **`Taxa de Conclusão`**: `concluidas / (concluidas + puladas)` excluindo `expirada` (passagens puladas recuperadas contam apenas como `concluida`).
- **Alertas de incidente real no cabeçalho**: exibidos **apenas** quando há incidente ativo (**Dispositivo Pareado** Offline `> 45s` ou **Mesa** bloqueada por 5 erros de PIN).

### 6. Modo NOC Gerencial — Diagrama de Fluxo SVG Customizado e Separação Estrita `SLA` vs. `TMA`
- **Tecnologia**: **SVG Customizado Animado** em colunas determinísticas (`0 KB` de biblioteca de grafos, descartando `@xyflow/react` no v1), com `viewBox` responsivo, curvas Bézier puras, CSS `stroke-dasharray` para fluxo contínuo e `<animateMotion>` apenas em transições ativas, respeitando `prefers-reduced-motion` e trava fotossensível `<= 3Hz`.
- **Topologia**: **4 colunas** em Etapa Única ou quando uma Etapa específica está filtrada (`Entrada → Filas dinâmicas → Mesas → Desfecho`) e **5 colunas** em `Todas as etapas` no modo Multi-Etapa (`Entrada → Filas dinâmicas → Mesas Etapa 1 → Destinos/Mesas Etapa 2+ → Desfecho`).
- **Estados visuais e alinhamento rigoroso `SLA` vs. `TMA`**:
  - **`Alerta SLA` (âmbar `#f59e0b`)** aparece **estritamente nos nós de Fila / Destino** (ex.: *"2 acima do SLA"*) e nas suas arestas de saída quando houver **Passagem** `esperando` com `sla_minutos != null` estourado (`sla_minutos = null` nunca gera alerta falso);
  - **Nós de Mesa** exibem apenas os 5 estados operacionais puros (`Aberta/Livre` neutro, `Ocupada` Emerald + código + tempo, `Chamando` Cobalt por 5s sem piscar `> 3Hz`, `Pausa` Zinc + ícone `Pause`, `Fechada` com opacidade reduzida) e **nunca** ficam em âmbar por estouro de fila de espera — recebendo destaque âmbar discreto apenas se a **Etapa** possuir **`meta_tma_minutos != null`** explicitamente configurada e o atendimento em curso ultrapassá-la.
- **100% somente-leitura**: clicar em um nó de **Fila**/**Destino** ou **Mesa** abre apenas um popover compacto de inspeção (detalhes da fila, atendente, tempo atual), sem executar mutações diretas (todas as intervenções permanecem concentradas no Dashboard Admin).

### 7. Modo NOC Gerencial — Os 3 Gráficos Recharts (Dados Reais)
1. **`Entradas vs. Concluídos por Hora` (AreaChart)**: eixo X dinâmico cobrindo as horas reais do **Expediente** da **Unidade** (nunca fixo em `08h–18h`), medindo `Passagens criadas` vs. `Passagens concluídas` no escopo da **Etapa** selecionada.
2. **`Distribuição por Filas` (Donut)**: 100% volume real de **Passagens** do **Expediente** distribuído pelas **Filas dinâmicas** (usando os 8 swatches curados AAA e refletindo automaticamente `+ Nova Fila`), removendo a fatia `"Ocioso"`.
3. **`TMA por Mesa` (BarChart horizontal)**: TMA real do **Expediente** por **Mesa** ativa no escopo, com linha tracejada neutra da **média da Etapa** e referência opcional **`meta_tma_minutos`** por **Etapa** (`null` por padrão — quando `null`, zero barras pintadas de âmbar; jamais usar `sla_minutos` de espera como régua de TMA).

### 8. Fronteira Produção vs. Modo Demonstração (`/demo` e Split-Screen 2x2)
- Em **Produção**: `/tv` e `/noc` são rotas estritamente isoladas.
- No **`/demo` e Split-Screen 2x2**: a **Visão 3** apresenta controle segmentado discreto no topo (`TV de Salão` | `NOC Gerencial`), iniciando em **`NOC Gerencial`** no **Split-Screen 2x2**, mantendo áudio da TV **mutado por padrão** até clique do apresentador e oferecendo alternância compacta `Fluxo | Gráficos` dentro do quadrante do NOC em viewports estreitos de notebook.

### 9. Artefatos atualizados
- [GLOSSARY.md](../../../GLOSSARY.md) (inclusão do tipo somente-leitura de **NOC Gerencial** em **Dispositivo Pareado**)
- [Dashboard Admin, Gestão Multi-Unidade e Modo Demonstração Split-Screen](./09-admin-bento-multiunidade-e-split-screen.md) (inclusão de `meta_tma_minutos`, pareamento `noc` e filtro de Etapas/Destinos por TV)
- [Contrato de Dados, Schema PostgreSQL/Drizzle, API REST e Streams SSE](./10-contrato-de-dados-schema-api-e-streams-sse.md) (inclusão de `noc`, escopo de TV e `meta_tma_minutos` em `etapas`)
