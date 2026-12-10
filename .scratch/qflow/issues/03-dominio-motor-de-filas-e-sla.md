# Modelo de Domínio, Motor de Filas, Priorização e SLA

Type: grilling
Status: resolved

## Question

Fechar as regras exatas do domínio e do motor de filas do **QFlow** (atualizando [GLOSSARY.md](../../../GLOSSARY.md) e criando ADR se houver trade-off relevante):
1. **Máquina de estados da Senha**: todos os estados válidos (`esperando`, `chamada`/`em_atendimento`, `concluido`, `pulado`, eventual cancelamento/expiração), transições permitidas e dados obrigatórios de auditoria;
2. **Algoritmo exato de chamada (`chamarProximo`)**: como combinam **Filtro da Mesa** + **Intercalação por Peso da Fila** (`E=3`, `P=2`, `G=1`, `R=1` e filas dinâmicas) + **FIFO** + **impulso por estouro de SLA** — definindo se o ponteiro do ciclo de intercalação é global da **Unidade** ou por **Mesa**, o que ocorre quando a fila da vez no ciclo está vazia e a regra matemática exata do impulso de SLA (ex.: fura imediatamente à frente de prioridades menores, compete por tempo excedido ou entra em balde de urgência?);
3. **Ciclo de vida de Filas dinâmicas e Mesas**: proteção das filas obrigatórias (`E` e `P`), o que acontece com **Senhas** `esperando` quando uma fila ou **Mesa** é desativada/pausada, reset diário da numeração das senhas e procedimento de encerramento de expediente;
4. **Casos de borda das ações**: limite/comportamento de `chamarNovamente`, regras de `chamarSenhaEspecifica` (pode chamar senha já concluída ou de fila não atendida pela mesa?), `pular` e `reinserirSenha` (volta para o fim da fila, posição original ou mantém timestamp para cálculo de SLA?).

## Answer

Regras de domínio, motor de priorização, Multi-Etapa e Templates de Nicho fechadas em consenso com o usuário:

### 1. Máquina de estados universal (5 estados) e Multi-Etapa (`Senha` → `1..N Passagens`)
- **Estados universais da Passagem**: `esperando`, `em_atendimento`, `concluida`, `pulada`, `expirada`. Não existe estado separado `chamada` (nem botão *"Paciente chegou"*); o deslocamento até a **Mesa** integra o **TMA** real da etapa.
- **Transições válidas**:
  - `esperando` → `em_atendimento` (`chamarProximo`, `chamarSenhaEspecifica`) ou `expirada` (`Encerrar Expediente` imediato).
  - `em_atendimento` → `concluida` (implícita ao chamar outra **Senha**, explícita via *"Concluir sem chamar próxima"*, ou *"CONCLUIR E ENCAMINHAR"* no modo Multi-Etapa), `pulada` (`pular` com confirmação em 1 passo), ou `esperando` (devolução ao topo via `Forçar Pausa` do Admin preservando `entrada_em`).
  - `pulada` → `em_atendimento` (chamada em 1 clique / `chamarSenhaEspecifica`) ou `esperando` (`reinserirSenha` pelo Admin).
  - `concluida` e `expirada` são terminais para aquela **Passagem**.
- **Encaminhamento Multi-Etapa**: uma **Senha** (`P-042`) carrega seu código sequencial e o peso legal da **Fila** de origem por toda a **Unidade**, gerando `1..N` **Passagens** encadeadas em **Destinos** (cada **Destino** vinculado a 1 ou N **Mesas**). Ao acionar **"CONCLUIR E ENCAMINHAR"**, a **Passagem** atual vai para `concluida` (fechando o **TMA** da etapa) e cria-se uma nova **Passagem** `esperando` no **Destino** escolhido com `entrada_em = agora` (relógio de **SLA** zerado para o SLA daquele **Destino**). Permite cadeias arbitrárias com retorno (ex.: Recepção → Consultório → Raio-X → Retorno Consultório), bloqueando apenas encaminhar para o mesmo **Destino** onde a **Passagem** já está ativa.
- **Reencaminhar / Mover Destino**: permitido enquanto a nova **Passagem** ainda está `esperando` (via lista discreta *"Últimos Encaminhados pela minha mesa"* ou pelo Admin), **preservando o `entrada_em`** daquela etapa para não punir a pessoa pelo erro de digitação, sem sujar o **TMA** e registrando evento na auditoria.
- **Trava de Pausa (Atendente)**: clicar em **"Fazer Pausa"** com uma **Passagem** `em_atendimento` exige confirmação gigante em 1 passo (*"Você já terminou de atender P-042?"*: `[Sim, concluir e pausar]`, `[Encaminhar e pausar]` quando Multi-Etapa ativo, ou `[Voltar]`).

### 2. Motor de chamada (`chamarProximo`) e SLA
- **Escopo do ciclo SWRR**: compartilhado por **Unidade** na Etapa 1 e por **Destino** nas Etapas 2+ (atendendo 1 ou N **Mesas** em paralelo).
- **Balde de urgência por estouro de SLA**: havendo ao menos uma **Passagem** elegível (ativa no filtro da **Mesa**, `esperando`, com `sla_minutos != null` e `agora - entrada_em >= sla_minutos`), ela fura imediatamente o ciclo SWRR **sem alterar os saldos do ciclo**. Desempate: (1) maior peso legal herdado da **Fila** (`E` > `P` > `G`/`R`), (2) maior tempo excedido além do **SLA** (`espera - sla`), (3) **FIFO** estrito (`entrada_em`).
- **SWRR sem dívida**: sem estouro de SLA elegível, executa **Smooth Weighted Round-Robin** apenas sobre o subconjunto de **Filas** elegíveis com **Passagem** `esperando`, atualizando saldos apenas desse subconjunto (filas vazias ou fora do filtro não acumulam crédito/dívida). Dentro da **Fila** vencedora, **FIFO** estrito (`entrada_em`).
- **`sla_minutos` opcional**: preenchido (`>= 1`) por padrão nas filas iniciais, porém `null` é permitido em filas/destinos customizados (ex.: consultas com horário marcado) para evitar alertas falsos no **NOC Gerencial**.

### 3. Ciclo de vida de Filas, Expediente e Mesas
- **Filas obrigatórias (`E` e `P`)**: não excluíveis nem desativáveis (sempre ativas no **Totem**); editáveis apenas em rótulo amigável, **SLA** e peso, respeitando o piso `peso(E) >= peso(P) >= 1`.
- **Desativação/arquivamento de Filas opcionais (`G`, `R`, customizadas)**: **drenagem suave** (desaparece do **Totem** para novas emissões, mas as **Passagens** `esperando` continuam chamáveis normalmente até zerar).
- **Expediente e Reset diário**: a numeração sequencial (`E-001`, `P-001`...) reinicia automaticamente às `00:00` no fuso horário da **Unidade** (isolada por `data_operacional`).
- **Encerrar Expediente**: oferece dois modos explícitos: (a) **"Fechar entrada e atender restantes"** (bloqueia o **Totem** imediatamente e permite drenar quem está aguardando e finalizar encaminhamentos) e (b) **"Encerrar agora"** (bloqueia o **Totem**, marca `esperando` como `expirada` e conclui `em_atendimento` após resumo de pendências).
- **Remoção de "Zerar" em produção SaaS**: removido das ações de produção para impedir colisão de códigos no mesmo dia; mantido apenas como *"Resetar cenário"* exclusivo do **Modo Demonstração**.

### 4. Casos de borda das ações operacionais e remotas
- **`chamarNovamente`**: aplica cooldown de **5 segundos** (anti-duplo-clique / anti-spam de áudio na **TV de Salão**), sem trava rígida de limite, exibindo lembrete gentil a partir da 3ª chamada (*"3ª chamada — paciente não veio? Você pode pular"*).
- **`chamarSenhaEspecifica`**: aceita apenas **Passagens** do **Expediente** atual em `esperando` ou `pulada` (nunca `concluida`, `expirada` ou `em_atendimento` em outra **Mesa**), ignora o filtro da **Mesa** como exceção consciente do **Atendente** e não altera os saldos do SWRR.
- **`reinserirSenha` (Admin) vs. chamar pulada (Mesa)**: na **Mesa**, clicar em uma **Passagem** `pulada` chama direto para `em_atendimento`; no Admin, `reinserirSenha` devolve para `esperando` no **fim da fila** (novo `entrada_em` e relógio de **SLA** reiniciado, preservando `emitida_em` na auditoria). O pulo na Etapa 2+ isola apenas a **Passagem** daquela etapa, sem afetar etapas anteriores já `concluida`.
- **`Forçar Pausa` (Admin sobre Mesa ocupada)**: exige escolha no modal entre `[Concluir e pausar]`, `[Concluir e Encaminhar... e pausar]` (em Multi-Etapa), `[Devolver ao topo da espera e pausar]` (preservando `entrada_em` e **SLA** originais, pois a interrupção foi da operação) ou `[Cancelar]`.
- **`Trocar Atendente` (Admin sobre Mesa ocupada)**: passagem de bastão imediata mantendo a **Passagem** `em_atendimento` sem derrubar o atendimento em curso, registrando ambos os atendentes em `eventos_senha`.

### 5. Arquitetura Agnóstica, Vocabulário Canônico e 3 Templates de Nicho no v1
- Separação estrita entre vocabulário canônico interno ([GLOSSARY.md](../../../GLOSSARY.md): **Organização**, **Unidade**, **Mesa**, **Etapa**, **Destino**, **Passagem**, **Expediente**, **Template de Nicho**) e rótulos configuráveis de UI por **Template de Nicho** e por **Etapa**.
- **3 Templates de Nicho no onboarding da Unidade (v1)**:
  1. **Clínica Médica & Laboratório (Saúde)**: Multi-Etapa ativo (`Recepção` → `Triagem / Consultório / Sala de Exame`), **Modo Privacidade LGPD** ativo na **TV de Salão** (chamada estrita por código, sem expor nome ou especialidade), rótulos padrão (*Paciente*, *Mesa*/*Guichê*, *Consultório/Sala*) e filas iniciais `E`, `P`, `G`, `R`.
  2. **Varejo, Autopeças & Distribuidoras**: Multi-Etapa comercial (`Balcão de Vendas` → `Caixa` → `Expedição / Retirada`) com rótulos *Cliente*, *Balcão*, *Caixa / Retirada*.
  3. **Atendimento Direto (Cartórios, Secretarias, Prefeituras, Lotéricas, SAC)**: Etapa Única pura mantendo os 4 botões originais no painel do operador, com rótulos *Cidadão / Cliente* e *Mesa / Guichê*.

### 6. Auditoria híbrida e fórmulas de KPIs
- **Auditoria híbrida**: timestamps consolidados diretamente na **Passagem** (`entrada_em`, `chamada_em`, `finalizada_em`, `total_chamadas`, `mesa_id`, `atendente_id`) para leitura rápida no **NOC Gerencial**, somados à tabela append-only imutável `eventos_senha` (emissão, chamada, rechamada, pulo, reinserção, encaminhamento, reencaminhamento, conclusão, expiração, devolução por pausa, troca de atendente, com `ator_id`, `mesa_id`, `timestamp` e `payload`).
- **Fórmulas dos KPIs**: `tempo_espera` e `TMA` medidos por **Passagem/Etapa** (com opção de somatório da jornada completa da **Senha**). `Taxa de Conclusão = concluidas / (concluidas + puladas)` — exclui `expirada`; passagem `pulada` recuperada e finalizada conta apenas como `concluida` no desfecho (mantendo o evento de pulo em `eventos_senha` para relatório de recuperação).

### Artefatos atualizados e criados
- [GLOSSARY.md](../../../GLOSSARY.md)
- [ADR 0001 — Motor agnóstico de 5 estados, Passagens encadeadas e Templates de Nicho](../../../docs/adr/0001-agnostic-five-state-engine-passagens-and-niche-templates.md)
- [ADR 0002 — Escalonamento por SWRR compartilhado sem dívida e balde de urgência SLA com precedência legal](../../../docs/adr/0002-unit-scoped-swrr-and-legal-sla-urgency-bucket.md)
