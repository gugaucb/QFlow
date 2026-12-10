# Painel da Mesa: Ergonomia Cognitiva para Baixa Fluência Digital

Type: grilling
Status: resolved
Blocked by: 03, 04, 05

## Question

Fechar o comportamento e a ergonomia do **Painel da Mesa (Visão 2)** para recepcionistas/operadores com baixa fluência digital (incorporando as regras de negócio já fechadas em [Modelo de Domínio, Motor de Filas, Priorização e SLA](./03-dominio-motor-de-filas-e-sla.md) sobre pausa forçada, troca de atendente, cooldown de 5s e lembrete na 3ª chamada):
1. **Seleção de Mesa, PIN e trava de pausa**: como o **Atendente** seleciona/entra na sua **Mesa** (com rótulo dinâmico da **Etapa**, ex.: *Guichê*, *Consultório*), validação do PIN de 4 dígitos, fluxo visual da confirmação gigante de 1 passo ao clicar em **"Fazer Pausa"** com atendimento ativo e reação da tela quando o Admin troca o **Atendente** ou força pausa remotamente;
2. **Os 4 botões gigantes e fluxos de Etapa Única vs. Multi-Etapa**:
   - **Chamar Próxima Pessoa da Fila**: trava contra duplo-clique acidental, feedback quando não há passagens elegíveis nas filas daquela **Mesa** e indicação discreta de conclusão implícita da senha anterior (+ ação discreta *"Concluir sem chamar próxima"*);
   - **Modo Multi-Etapa vs. Etapa Única**: no modo Etapa Única, manter estritamente os 4 botões originais; no modo Multi-Etapa, exibir o botão gigante **"CONCLUIR E ENCAMINHAR"** com seletor de **Destino** em 1 toque, tela ultra-limpa para Etapas 2+ (ex.: consultório com apenas `CHAMAR PRÓXIMO`), e lista discreta *"Últimos Encaminhados pela minha mesa"* com ação **Reencaminhar Destino**;
   - **Chamar de Novo a Mesma Senha**: visualização do cooldown de 5s, contador de `chamadas` e lembrete gentil a partir da 3ª chamada;
   - **Pular Esta Senha (Não Veio)**: modal/overlay de confirmação simples e direto;
   - **Chamar uma Senha Específica**: teclado numérico gigante adaptável aos prefixos dinâmicos (não apenas `G/P/E`) + lista rápida de senhas puladas recentemente naquele escopo com chamada em 1 clique;
3. **Coluna lateral "Próximos na Fila"**: se mostra apenas as **Senhas** das **Filas** atendidas por aquela **Mesa** na ordem real prevista pelo motor (incluindo peso e estouro de SLA), além de indicação discreta e não alarmista do tempo de atendimento atual.

## Answer

Ergonomia cognitiva, fluxos operacionais e contrato de interface do **Painel da Mesa (Visão 2)** fechados em consenso com o usuário (em Modo Claro Assistivo WCAG AAA conforme [.stitch/DESIGN.md](../../../.stitch/DESIGN.md)):

### 1. Entrada na Mesa, PIN, troca de turno e reações a ações remotas do Admin
- **Estação Compartilhada pareada (`station`)**:
  - Permite pré-fixar uma **Mesa** padrão no pareamento do dispositivo (ex.: o PC do *Guichê 02* já abre pronto para digitar o **PIN de 4 dígitos** daquele guichê, com link secundário `"Trocar de mesa"` usando o rótulo dinâmico da **Etapa**). Sem **Mesa** pré-fixada, exibe a grade de **Mesas** da **Unidade** com o rótulo dinâmico da **Etapa**.
  - Ao escolher uma **Mesa** já ocupada por outro **Atendente** (ex.: troca de turno sem logout anterior), exige confirmação explícita em 1 passo (*"Guichê 02 está com Ana Souza — assumir esta mesa?"*) antes da entrada pelo **PIN de 4 dígitos**, garantindo passagem de bastão limpa em `eventos_senha`.
  - Bloqueio anti-força-bruta (5 erros por 5 min) comunica claramente na tela (*"Mesa bloqueada por 5 minutos — peça à coordenação para destravar"*), compatível com destrave em 1 clique no Admin.
  - Botão discreto **`Trocar atendente / Sair`** no cabeçalho para encerramento voluntário de turno.
- **Conta Individual** (e-mail/senha, ex.: consultório): pula a tela de PIN e abre diretamente a **Mesa** vinculada ao profissional (ou lista apenas as **Mesas** da sua **Etapa** em caso de rodízio de salas).
- **Trava de Pausa e tela cheia calma**:
  - Clicar em **`Fazer pausa`** com uma **Passagem** `em_atendimento` abre confirmação gigante de 1 passo (*"Você já terminou de atender P-042?"*: `[Sim, concluir e pausar]`, `[Encaminhar e pausar]` em Multi-Etapa, ou `[Voltar]`).
  - Enquanto pausada, a tela exibe um estado calmo em tela cheia (*"Você está em pausa — nenhuma senha será chamada para esta mesa"*) com o botão gigante `[Retomar atendimento]`.
- **Ações remotas do Admin (`Forçar Pausa` e `Trocar Atendente`)**:
  - `Forçar Pausa` remota aciona a mesma tela cheia calma com aviso explícito do desfecho escolhido pela coordenação (ex.: *"A coordenação colocou esta mesa em pausa — P-042 foi devolvida ao topo da fila"*).
  - `Trocar Atendente` remoto assume imediatamente sem derrubar a **Passagem** `em_atendimento`, exibindo aviso claro no topo (*"Atendente atualizado para Maria Silva pela coordenação"*).

### 2. Botões gigantes (Etapa Única vs. Multi-Etapa Etapa 1) e `encaminha_por_padrao`
- **Etapa Única**: mantém estritamente os **4 botões gigantes** (`min-h: 76px`, `rounded-2xl`, borda tátil inferior `4px`, ícones Lucide `32px`, Sentence case):
  1. **`Chamar próxima pessoa`** (`#065f46`, largura total — conclui implicitamente a **Passagem** anterior com toast discreto *"P-041 concluída • Chamando P-042"*, acompanhado da ação discreta `"Concluir sem chamar próxima"`);
  2. **`Chamar de novo`** (`#1e40af`);
  3. **`Pular esta senha`** (`#f59e0b` / `#111318`);
  4. **`Chamar senha específica`** (`#6d28d9`).
- **Multi-Etapa — Etapa 1 (ex.: Recepção/Balcão) com alternância binária governada por `encaminha_por_padrao`**:
  - Cada **Fila** passa a possuir o atributo booleano configurável **`encaminha_por_padrao`** (ex.: `true` em `E`, `P`, `G` no template Saúde; `false` em `R` Retirada Rápida).
  - **Sem Passagem ativa** (Mesa livre): **`Chamar próxima pessoa`** (`#065f46`, largura total) ocupa o topo; botões dependentes de senha ativa (`Chamar de novo`, `Pular`, `Concluir e encaminhar`) ficam desabilitados, mantendo apenas `Chamar próxima pessoa` e `Chamar senha específica` ativos.
  - **Com Passagem ativa e `encaminha_por_padrao = true`**: **`Concluir e encaminhar`** (`#111318`, largura total, ícone `ArrowRight`) **substitui** `Chamar próxima pessoa` no topo — preservando o teto de no máximo **4 botões gigantes visíveis** e impedindo que a recepcionista conclua por hábito sem encaminhar — acompanhado da ação secundária bem legível `"Concluir sem encaminhar"`.
  - **Com Passagem ativa e `encaminha_por_padrao = false`** (ex.: `R-015` Retirada Rápida): **`Chamar próxima pessoa`** (`#065f46`, ou **`Concluir atendimento`** se a fila estiver vazia) assume o topo para conclusão em 1 clique, acompanhado da ação secundária discreta `"Encaminhar para outro destino"` para exceções.

### 3. Tela Enxuta de Etapa 2+ (Consultório, Sala de Exame, Caixa)
- Desenhada para profissionais que operam o QFlow ao lado do prontuário eletrônico (PEP) ou em segundo monitor/tablet, funcionando sem quebras até janelas estreitas (**`>= 360px`**):
  - **Sem senha ativa**: botão protagonista único **`Chamar próximo`** (`#065f46`), contagem de pessoas aguardando naquele **Destino** e link discreto `"Chamar senha específica / pulada"`.
  - **Com senha ativa**: card da **Senha** + ação principal **`Concluir e chamar próximo`** (ou **`Concluir e encaminhar`** quando a **Etapa** possui próximos **Destinos** configurados, com opção `"Concluir atendimento"`), mais apenas 2 botões secundários claros abaixo (**`Chamar de novo`** e **`Pular`**).
  - Substitui a coluna lateral fixa de 30% por um resumo/gaveta compacta da fila daquele **Destino**.

### 4. Fluxo de `Concluir e encaminhar` e `"Últimos encaminhados pela minha mesa"`
- **Encaminhamento em 1 toque direto**: ao clicar em **`Concluir e encaminhar`**, abre um overlay com cartões gigantes dos **Destinos** disponíveis (excluindo o **Destino** atual e exibindo de forma discreta quantas pessoas aguardam em cada destino). Tocar no cartão encaminha imediatamente em **1 toque** (sem segunda tela de confirmação), exibe toast calmo (*"P-042 encaminhada para Consultório 01"*) com atalho `"Trocar destino"` e devolve a **Mesa** ao estado livre com **`Chamar próxima pessoa`** pronto no topo.
- **Lista `"Últimos encaminhados pela minha mesa"`**: posicionada como segunda aba de um **controle segmentado conectado** no topo da coluna direita (`Próximos na fila` | `Encaminhados`), mantendo a coluna esquerda de comando 100% livre de rolagem vertical. Permite acionar **Reencaminhar Destino** em 2 cliques enquanto a nova **Passagem** ainda estiver `esperando` (preservando `entrada_em`).

### 5. Modais (`Chamar senha específica` e `Pular`) e Coluna Lateral `"Próximos na fila"`
- **Coluna lateral `"Próximos na fila"` (30%, Etapa 1) — 100% somente leitura**:
  - Removido o botão `"Chamar este"` dos cards laterais para proteger a ordem legal (`E > P > G` + balde de **SLA**), eliminar fura-fila acidental e evitar muros de botões.
  - Exibe as próximas **6 a 8 Senhas** elegíveis para as **Filas** atendidas por aquela **Mesa** na ordem exata prevista pelo motor (**SWRR + SLA**), com faixa lateral na cor curada da **Fila**, código em `JetBrains Mono` e indicação textual discreta de espera/urgência de **SLA**.
- **Modal `Chamar senha específica` (exceção consciente e auditada)**:
  - **Prefixos dinâmicos**: teclas de prefixo geradas automaticamente a partir das **Filas** cadastradas na **Unidade** (suportando filas criadas via `+ Nova Fila`) + teclado numérico gigante `0–9` e `Apagar`.
  - **Teclado físico restrito ao modal**: aceita digitação pelo teclado físico/numérico do PC **apenas enquanto este modal estiver aberto** (`Enter` confirma somente se o código for válido).
  - **Preview ao vivo anti-erro**: consulta o status real da **Senha** antes de liberar `[Chamar senha]` — se estiver `esperando` no filtro da **Mesa**, habilita direto; se estiver `esperando` **fora do filtro**, exibe alerta claro (*"O-008 pertence à fila Oftalmologia — fora do filtro desta mesa. Confirmar exceção?"*) e permite confirmar; se estiver `em_atendimento` em outra **Mesa**, `concluida`, `expirada` ou inexistente, mantém `[Chamar senha]` bloqueado explicando o motivo em linguagem simples (*"P-040 já está em atendimento no Guichê 01"*).
  - **Lista lateral `"Puladas recentemente"`**: filtrada estritamente ao **escopo da Etapa/Destino atual** (ex.: consultório vê apenas puladas daquele consultório), ordenada da mais recente para a mais antiga, com chamada direta em **1 clique**.
- **Modal `Pular esta senha (Não veio)`**:
  - Confirmação direta em 1 passo (*"Pular a senha P-042? Se a pessoa aparecer depois, você ainda pode chamá-la em 'Chamar senha específica'."*) com `[Sim, pular esta senha]` (`#f59e0b` / `#111318`) e `[Voltar]`, **sem** campo obrigatório de motivo.

### 6. Travas operacionais, Cabeçalho, Responsividade e Resiliência Offline
- **Anti-duplo-clique em `Chamar próxima pessoa`**: bloqueio durante a requisição (`Idempotency-Key`) + **trava pós-chamada de 2 segundos** (*"Chamando P-042..."*) para impedir que um duplo-clique acidental de mouse conclua a senha recém-chamada.
- **Fila vazia**: sem **Passagens** elegíveis aguardando, o botão principal entra em estado inativo claro (*"Nenhuma pessoa aguardando nas suas filas"*) e nunca conclui a senha ativa por engano (conclusão explícita via `"Concluir sem chamar próxima"` / `"Concluir atendimento"`).
- **Cooldown de `Chamar de novo` e 3ª chamada**: contagem regressiva visível de **5s** dentro do próprio botão azul, contador textual no card (`1ª chamada`, `2ª chamada`...) e aviso gentil estático a partir da 3ª chamada (*"3ª chamada — paciente não veio? Você pode pular esta senha"*).
- **Cronômetro calmo**: tempo de atendimento atual em `Plus Jakarta Sans` `tabular-nums` (`04:12`), sempre neutro e não alarmista (nunca vermelho nem piscante na **Mesa**; alertas de SLA/TMA ficam restritos ao **NOC Gerencial**).
- **Zero atalhos globais de teclado**: fora do modal `Chamar senha específica`, nenhuma tecla solta (`Espaço`, `Enter`) dispara chamadas (evitando acionamento acidental ao usar `Alt+Tab` com sistemas de faturamento/prontuário).
- **Cabeçalho compacto e responsividade**: exibe rótulo dinâmico da **Mesa** (*Guichê 02*), nome do **Atendente**, resumo textual simples das **Filas** atendidas (sem badges coloridos falsamente clicáveis), toggle local **`Fonte Extra Grande`**, **`Fazer pausa`** e **`Trocar atendente / Sair`**. Em `1366×768`, a coluna esquerda de comando deve caber **sem rolagem vertical** mesmo com **`Fonte Extra Grande`** ligado.
- **Queda de rede**: banner fixo calmo (*"Sem conexão — reconectando..."*) preservando visualmente a **Senha** em atendimento, mas desabilitando os botões de escrita até o `Snapshot-on-Reconnect`.
