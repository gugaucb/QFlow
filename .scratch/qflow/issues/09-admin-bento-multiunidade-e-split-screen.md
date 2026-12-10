# Dashboard Admin, Gestão Multi-Unidade e Modo Demonstração Split-Screen

Type: grilling
Status: resolved
Blocked by: 03, 04, 05

## Question

Definir o contrato da **Visão 4 (Dashboard Admin)**, da camada multi-unidade SaaS e do **Modo Demonstração / Split-Screen**:
1. **Dashboard Admin em Bento Grid**:
   - **Card Executivo**: switch "Recepção Aberta/Fechada", horário de funcionamento e fluxo de **"Encerrar Expediente"** nos 2 modos já fechados (*Fechar entrada e atender restantes* vs. *Encerrar agora*);
   - **Cards de Filas + Drawer `+ Nova Fila`**: edição de nome, prefixo, cor, SLA máximo (permitindo `null` em filas/destinos customizados), peso de intercalação, flag `encaminha_por_padrao` (no modo Multi-Etapa), toggle ativo/inativo (com drenagem suave), proteção total das filas obrigatórias (`E` e `P` sempre ativas e não excluíveis) e botão "Testar" (sem "Zerar" em produção);
   - **Onboarding por Template de Nicho e Gestão de Etapas/Destinos**: seleção em 1 clique entre os 3 **Templates de Nicho** (Saúde, Varejo, Atendimento Direto), edição de **Etapas**/**Destinos** (modo Etapa Única vs. Multi-Etapa, `meta_tma_minutos` opcional `null` por padrão por **Etapa**) e dicionário de rótulos de UI;
   - **Cards de Mesas**: adicionar/editar **Mesas** dinâmicas e seu **Destino**/**Etapa**, atribuir **Filas** atendidas, definir **Atendente**, PIN de 4 dígitos (com destrave imediato de bloqueio e redefinição de PIN em 1 clique pelo Admin) e modal de **"Forçar Pausa"** com as opções fechadas (incluindo *Concluir e Encaminhar... e pausar* quando Multi-Etapa ativo);
   - **Dispositivos & Acessibilidade**: gestão de **Dispositivos Pareados** (**Totens**, **TVs de Salão**, estações compartilhadas e painéis somente-leitura de **NOC Gerencial**: pareamento por código de 6 caracteres exibido na tela, filtro opcional de **Etapas**/**Destinos** por **TV de Salão**, opção de pré-fixar **Mesa** padrão em estações compartilhadas, status Online/Offline ~45s e revogação remota instantânea) + toggles globais (`Voz Sintetizada`, `Fonte Extra Grande`, `Impressão Térmica`, `Mídia na TV`, `URL do vídeo`, `Modo Privacidade LGPD`);
   - **Auditoria**: linha do tempo imutável de `eventos_senha`, ações de "Reinserir na Fila" (fim da fila com SLA reiniciado) e **Reencaminhar Destino** para passagens `esperando`;
2. **Gestão Multi-Unidade e Provisionamento SaaS v1**: seletor de **Unidade** para administradores da **Organização** e fluxo administrativo mínimo para provisionar novas organizações/unidades no v1 (sem billing);
3. **Modo Demonstração & Split-Screen 2x2**: comportamento da barra superior de controle, alternância entre telas, sincronização multi-aba vs. sessão SaaS, atalho `+ Emitir Senha de Teste`, botão *"Resetar cenário"* exclusivo do Modo Demonstração para o seed inicial (12 senhas, 5 mesas, histórico) e responsividade do grid 2x2 em notebooks.

## Answer

Contrato da **Visão 4 (Dashboard Admin)**, da gestão multi-unidade SaaS (`org_admin` / `super_admin`) e do **Modo Demonstração / Split-Screen 2x2** fechado em consenso com o usuário, respeitando o [Sistema Visual QFlow e Reconciliação Assistiva (Anti-AI-Slop)](./04-sistema-visual-e-reconciliacao-design.md) e as regras de domínio e arquitetura fechadas nos tickets anteriores:

### 1. Arquitetura do Dashboard Admin em Bento Grid (3 abas segmentadas)
- **Visual e polaridade**: **Modo Claro Editorial** por padrão (`#eef0f3` canvas, `#ffffff` cards `rounded-3xl`/`24px`, bordas `1px` `#e6e8ee`, CTAs primários `#111318` em pill, toggle opcional para **Modo Escuro**). `Fonte Extra Grande` não escala o Admin. Zero sidebar pesada, zero cartões aninhados, zero kickers/eyebrows, zero badges decorativos não interativos, Sentence case e 100% Lucide Icons.
- **3 abas segmentadas conectadas no topo** (todas em Bento Grid, separando operação diária de configuração estrutural rara):
  1. **`Operação`** *(padrão ao abrir)*: Card Executivo, faixa de alertas reais ativos (exibida apenas quando houver **Mesa** bloqueada por PIN ou **Dispositivo Pareado** offline `> 45s`), Cards de **Mesas** ao vivo e **Auditoria**;
  2. **`Filas e fluxo`**: Cards de **Filas** (+ Drawer lateral `+ Nova fila`), gestão de **Etapas**/**Destinos** (`meta_tma_minutos`, dicionário de rótulos de UI) e **Template de Nicho**;
  3. **`Dispositivos e unidade`**: gestão de **Dispositivos Pareados** (`totem`, `tv`, `station`, `noc`), toggles globais de acessibilidade/TV/LGPD e cadastro de **Atendentes** da **Unidade**.

### 2. Card Executivo (`Operação`): Switch reversível vs. Ritual `Encerrar expediente`
- **Horário de funcionamento** (ex.: `08:00 - 18:00`): texto meramente informativo exibido no **Totem**, nunca bloqueando retiradas pelo relógio.
- **Switch `Recepção aberta / fechada`**: pausa operacional **reversível** dentro do mesmo **Expediente** — bloqueia novas emissões no **Totem** mantendo intactas todas as **Passagens** `esperando` e `em_atendimento` e preservando a sequência numérica ao reabrir no mesmo dia (ideal para almoço ou queda temporária de sistemas externos).
- **Botão `Encerrar expediente`**: fluxo formal de fim de dia que abre modal com resumo exato das pendências (`X esperando · Y em atendimento`) e exige escolha entre os 2 modos já fechados: (a) **`Fechar entrada e atender restantes`** ou (b) **`Encerrar agora`** (expira `esperando` e conclui `em_atendimento`). Sem botão `"Zerar"` em produção (reset sequencial estritamente às `00:00` no fuso horário da **Unidade**).

### 3. Cards de Filas e Drawer `+ Nova fila` (`Filas e fluxo`)
- **Configuração por Fila**: nome (Sentence case), **Prefixo** (`1–2` letras maiúsculas únicas na **Unidade**, **travado para edição após a criação** para impedir colisão de códigos — para mudar prefixo, arquiva-se a fila com drenagem suave e cria-se uma nova), `descricao_curta` opcional, ícone Lucide curado, cor escolhida exclusivamente entre os **8 swatches curados AAA** (proibido `<input type="color">`), `sla_minutos` opcional (`null` permitido em filas/destinos customizados), peso de intercalação (`peso(E) >= peso(P) >= 1`), flag booleana **`encaminha_por_padrao`** (no modo Multi-Etapa) e toggle ativo/inativo com **drenagem suave**.
- **Proteção total de `E` e `P`**: sempre ativas no **Totem** e não excluíveis/desativáveis; editáveis apenas em rótulo amigável, descrição, **SLA** e peso respeitando `peso(E) >= peso(P) >= 1`.
- **Botão `Testar`**: em **Produção**, abre uma **pré-visualização segura (sandbox)** exibindo o cartão real da **Fila** como aparece no **Totem** e permitindo testar localmente no computador do Admin o anúncio sonoro da **TV de Salão** (respeitando o **Modo Privacidade LGPD**), **sem** gravar registro no banco, sem emitir senha real e sem interferir na TV ou nos KPIs; apenas no **`/demo`** emite uma **Senha** real naquela **Fila**.

### 4. Templates de Nicho, Etapas/Destinos e Rótulos de UI (`Filas e fluxo`)
- **Onboarding em 1 clique**: na criação da **Unidade**, escolhe-se um dos 3 **Templates de Nicho** (Clínica Médica & Laboratório, Varejo/Autopeças, Atendimento Direto), pré-configurando **Etapas**, **Destinos**, **Filas** iniciais, **Modo Privacidade LGPD** e dicionário de rótulos.
- **Edição pós-onboarding**: campos simples (sem JSON) para editar rótulo da pessoa atendida na **Unidade**, rótulo da **Mesa** por **Etapa**, `meta_tma_minutos` opcional (`null` por padrão) por **Etapa**, e criação/edição de **Etapas** e **Destinos**.
- **Guardrails operacionais**: desativar um **Destino** ou **Etapa** aplica **drenagem suave** (bloqueia novos encaminhamentos mantendo `esperando`/`em_atendimento` concluíveis ou reencaminháveis até zerar); **Reaplicar Template de Nicho** ou reduzir **Multi-Etapa → Etapa Única** fica estritamente bloqueado enquanto a recepção estiver aberta ou existir qualquer **Passagem** ativa (`esperando` ou `em_atendimento`), exigindo confirmação explícita.

### 5. Cards de Mesas (`Operação`) e Cadastro de Atendentes com PIN único (`Dispositivos e unidade`)
- **Cards de Mesas**: criação/edição dinâmica de **Mesas** (`+ Nova mesa`), definição de **Etapa**/**Destino**, atribuição das **Filas** atendidas (Etapa 1), status ao vivo (`aberta`/`pausa`/`fechada`), **Atendente** atual, **TMA** do dia, **`Trocar atendente`** (passagem de bastão imediata sem derrubar `em_atendimento`), modal **`Forçar pausa`** com as 4 opções fechadas (*Concluir e pausar*, *Concluir e encaminhar... e pausar* no Multi-Etapa, *Devolver ao topo da espera e pausar*, *Cancelar*) e botão **`Destravar PIN`** em destaque visual estático de alto contraste (sem piscar `> 3Hz`, conforme [ADR 0003](../../../docs/adr/0003-assistive-wcag-aaa-visual-system-and-polarity-lock.md)) direto no card quando ocorrer bloqueio por 5 tentativas incorretas.
- **Atendentes e PIN de 4 dígitos único por Unidade**: gerenciados na aba `Dispositivos e unidade` (nome, modo `PIN` em estação compartilhada ou `Conta individual` por e-mail/senha, ativo/inativo). O **PIN de 4 dígitos** é **único por Atendente ativo dentro da Unidade** — validado no servidor para impedir colisões e bloquear sequências triviais (`0000`, `1234`, etc.), com opção de geração aleatória sem colisão — permitindo que na **Estação Compartilhada** com **Mesa** pré-fixada a pessoa apenas digite seus 4 dígitos para ser identificada automaticamente. A ação **`Redefinir PIN` em 1 clique** exibe o novo PIN uma única vez na tela (persistido apenas como hash forte).

### 6. Dispositivos Pareados e Configurações Globais (`Dispositivos e unidade`)
- **Dispositivos Pareados** (`totem`, `tv`, `station`, `noc`): pareamento via código de 6 caracteres exibido em `/parear` (`K7M-4QP`), **filtro opcional de Etapas/Destinos** por **TV de Salão**, **Mesa padrão pré-fixada** opcional por **Estação Compartilhada (`station`)**, indicador de conectividade **Online/Offline** (~45s via heartbeat SSE) e **revogação remota instantânea**.
- **Toggles e configurações globais da Unidade**: `Voz Sintetizada` (TV), `Fonte Extra Grande` (padrão da **Unidade** para o **Totem**; paciente e cada **Atendente** preservam controle local independente), `Impressão Térmica` (80mm), `Mídia na TV`, `URL do vídeo` (MP4/WebM direto ou YouTube *best-effort* com fallback silencioso para Tela Cheia) e `Modo Privacidade LGPD` (tela e voz da **TV de Salão**).

### 7. Auditoria (`eventos_senha`, `Operação`)
- Controle segmentado com **2 visões**:
  1. **`Pendências e exceções`** *(padrão, **Expediente** atual)*: visão de socorro imediato listando **Passagens** `pulada` com botão 1 clique **`Reinserir na fila`** (fim da fila com relógio de **SLA** reiniciado) e **Passagens** `esperando` em Multi-Etapa com **`Reencaminhar destino`** (preservando `entrada_em`);
  2. **`Linha do tempo`**: feed cronológico inverso imutável de `eventos_senha` com filtros por data de **Expediente**, código da **Senha**, tipo de evento e **Mesa**/**Atendente**, acompanhado do botão **`Exportar CSV`** gerado em **UTF-8 com BOM (`\uFEFF`) e separador `;`** para abertura direta com acentuação preservada no Microsoft Excel em português.

### 8. Gestão Multi-Unidade (`org_admin`) e Provisionamento SaaS v1 (`super_admin`)
- **Seletor de Unidade no cabeçalho** (Admin e **NOC Gerencial**): exibido apenas para `org_admin` e `unit_admin` vinculados a `> 1` **Unidade**, alternando instantaneamente o contexto ativo.
- **Tela enxuta `Organização` (`org_admin`)**: lista todas as **Unidades** da **Organização** com resumo operacional ao vivo em 1 linha (*Recepção aberta/fechada*, *Fila agora*, *Em atendimento*, *Dispositivos offline*), botão **`+ Nova unidade`** (wizard de 2 passos: dados/slug/fuso horário → escolha de 1 dos 3 **Templates de Nicho** em 1 clique) e gestão de administradores (`org_admin`/`unit_admin`), sem BI cross-unidade complexo no v1.
- **Provisionamento `super_admin` (`/platform` + CLI de bootstrap)**: 3 ações mínimas (sem billing no v1): **Criar Organização** (nome, slug, 1ª **Unidade** opcional), **Gerar/Reenviar convite de uso único (TTL 24h)** para o primeiro `org_admin`, e **Suspender/Reativar Organização** (bloqueia logins e pareamentos sem apagar histórico ou dados).

### 9. Modo Demonstração (`/demo`) & Split-Screen 2x2
- **Isolamento total da sessão SaaS**: `/demo` executa `LocalDemoTransport` (`packages/domain` + `localStorage` + `BroadcastChannel('qflow-demo-v1')`), acessível sem login e sem jamais tocar cookies, store ou banco da sessão autenticada de produção.
- **Barra superior em linha única**: marca `QFlow`, controle segmentado sem emojis nem números (`Split-Screen` | `Totem / Celular` | `Painel da Mesa` | `TV / NOC` | `Admin`), seletor compacto dos 3 **Templates de Nicho**, status calmo estático (`Modo demonstração local`), botão manual **`+ Emitir senha de teste`** (emissão imediata ponderada entre as **Filas** ativas com toast discreto, zero bot automático) e **`Resetar cenário`** (restaura o seed determinístico de **12 senhas**, **5 mesas** — 4 abertas em operação + 1 em pausa — e **6 horas** de histórico coerente com a hora atual, propagando o reset em tempo real para todas as abas abertas via `BroadcastChannel`).
- **Responsividade do Split-Screen 2x2**: grade **2×2 real** em **`>= 1280px`** usando CSS `@container` nos quadrantes, rolagem interna independente e botão **`Expandir`** em cada quadrante para abrir em tela cheia sem quebra horizontal em notebooks `1366×768` (com Visão 3 iniciando em `NOC Gerencial`, áudio da TV mutado por padrão e alternância `Fluxo | Gráficos` no quadrante estreito); abaixo de **`1280px`** (tablets/celulares/janelas estreitas), desativa o grid 2×2 e direciona para alternância em tela cheia por abas.

### 10. Artefatos atualizados
- [Contrato de Dados, Schema PostgreSQL/Drizzle, API REST e Streams SSE](./10-contrato-de-dados-schema-api-e-streams-sse.md) (inclusão dos ganchos de schema de PIN único por Unidade, suspensão/convites de Organização, prefixo imutável, `mesa_padrao_id` e exportação CSV UTF-8 BOM + `;`)
