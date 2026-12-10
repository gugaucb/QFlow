# QFlow SaaS v1 — Especificação Técnica Consolidada

Status: ready-for-agent

> **Referências canônicas do domínio e arquitetura:**
> - Vocabulário canônico obrigatório: [GLOSSARY.md](../../GLOSSARY.md)
> - Sistema visual e tokens WCAG AAA: [.stitch/DESIGN.md](../../.stitch/DESIGN.md)
> - Decisões arquiteturais: [ADR 0001](../../docs/adr/0001-agnostic-five-state-engine-passagens-and-niche-templates.md), [ADR 0002](../../docs/adr/0002-unit-scoped-swrr-and-legal-sla-urgency-bucket.md), [ADR 0003](../../docs/adr/0003-assistive-wcag-aaa-visual-system-and-polarity-lock.md), [ADR 0004](../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md)
> - Mapa de descoberta Wayfinder: [QFlow SaaS v1 — Mapa Wayfinder](./map.md)

---

## Problem Statement

Unidades de atendimento presencial — como clínicas médicas, laboratórios, lojas de autopeças, cartórios e balcões de atendimento ao público — enfrentam quatro problemas recorrentes quando dependem de painéis legados ou sistemas genéricos de senhas:

1. **Barreiras de acessibilidade na recepção e no acompanhamento**: pessoas idosas, com baixa visão ou pouca familiaridade digital encontram totens poluídos, baixo contraste sob iluminação fria de recepção, códigos ambíguos (`0` vs `O`, `1` vs `I`), contagem de espera que induz erro na escolha da fila e alertas sonoros ou visuais que desaparecem antes que a pessoa chegue ao local de atendimento.
2. **Fricção cognitiva para operadores de baixa fluência digital**: recepcionistas e atendentes precisam operar ao lado de prontuários eletrônicos ou ERPs sem perder a sequência, cometendo erros quando a interface muda de tema entre turnos, exibe muros de botões, conclui senhas por duplo-clique acidental ou exige vários passos para encaminhar alguém para uma segunda etapa.
3. **Vazamento de privacidade (LGPD) e falta de separação entre sala de espera e gestão**: TVs públicas de espera frequentemente expõem especialidades médicas sensíveis, nomes completos ou métricas internas de atraso e ociosidade da equipe.
4. **Risco de vendor lock-in, fragilidade de rede e ausência de ambiente seguro de treinamento**: dependências de serviços proprietários externos cobram caro por picos matinais de dezenas de celulares conectados simultaneamente e dificultam implantação *on-premise* em redes hospitalares; além disso, treinar novas recepcionistas usando o ambiente de produção corrompe a numeração e os indicadores do dia.

---

## Solution

O **QFlow SaaS v1** é um sistema SaaS multi-tenant autossuficiente de fila virtual assistiva para atendimento presencial, construindo um motor agnóstico de **5 estados universais** aplicado a `1..N` **Passagens** por **Senha**, adaptado por **3 Templates de Nicho** (Clínica Médica & Laboratório, Varejo/Autopeças e Atendimento Direto) sem alterar o código central.

Do ponto de vista de quem opera e utiliza o sistema, o QFlow entrega:

- **Visão 1 — Totem & Celular do Paciente (Modo Claro Assistivo WCAG AAA)**: Totem com cartões táteis de alto contraste (`>= 7:1`), faixas laterais em 8 swatches curados, **Filas** obrigatórias `E` (80+) e `P` (60+/PCD/Gestante) fixadas no topo, emissão com anti-duplo-toque, impressão térmica opcional de 80mm ou guia sem papel, e acompanhamento no celular sem login via QR Code (`/s/<token>`) ou código + verificador (`/u/<slug>`), com posição real calculada pelo motor, barra de progresso monotônica, continuidade automática Multi-Etapa e alerta estático `"Chegou a sua vez"` com voz `pt-BR`, vibração e `Screen Wake Lock`.
- **Visão 2 — Painel da Mesa (Modo Claro Assistivo WCAG AAA)**: Entrada ágil em **Estação Compartilhada** com **Mesa** pré-fixada + PIN de 4 dígitos (ou Conta Individual), alternância binária entre `Chamar próxima pessoa` e `Concluir e encaminhar` governada por `encaminha_por_padrao`, **Tela Enxuta de Etapa 2+** (`>= 360px` ao lado do prontuário), encaminhamento em 1 toque, exceção consciente via `Chamar senha específica` com preview ao vivo, coluna lateral somente-leitura `"Próximos na fila"` e zero atalhos globais de teclado.
- **Visão 3 — TV de Salão vs. NOC Gerencial (Rotas estritamente isoladas em produção)**: `/tv` exibe palco 65%/35% com expansão transitória (~5s), mídia institucional com *audio ducking* para 15%, voz `pt-BR` com fila local FIFO anti-atropelamento e **Modo Privacidade LGPD** estrito em tela e voz; `/noc` (acessível por admin ou **Dispositivo Pareado** `noc` somente-leitura) exibe controle por **Etapa**, 4 KPIs `tabular-nums`, diagrama de fluxo SVG customizado (`0 KB`) e 3 gráficos Recharts reais separando rigorosamente **SLA** (espera) de **TMA** (atendimento).
- **Visão 4 — Dashboard Admin Bento, Multi-Unidade e Modo Demonstração (`/demo`)**: Painel editorial em 3 abas segmentadas (`Operação`, `Filas e fluxo`, `Dispositivos e unidade`), gestão de **Organização** (`org_admin`), provisionamento de plataforma (`/platform` para `super_admin` sem billing) e rota isolada `/demo` com Split-Screen 2x2 e sincronização multi-aba offline (`BroadcastChannel` + `localStorage`) executando exatamente o mesmo `packages/domain` da produção.
- **Backend autossuficiente SaaS e On-Premise**: Monorepo `pnpm` em Node.js/TypeScript (**Fastify + Drizzle ORM + PostgreSQL 16+**) com isolamento multi-tenant via Row-Level Security (`NOBYPASSRLS`), REST idempotente (`Idempotency-Key`), **5 streams SSE sobre HTTP/2** alimentados por `PostgreSQL LISTEN/NOTIFY` e deploy em container Docker pronto para nuvem brasileira ou rede hospitalar fechada.

---

## User Stories

### Pessoa atendida (Totem e Celular)
1. Como pessoa atendida chegando à **Unidade**, quero tocar em cartões grandes e de altíssimo contraste no **Totem** sem contagem de espera nos botões, para escolher minha **Fila** com clareza mesmo com baixa visão ou sob luz forte.
2. Como pessoa idosa (80+ ou 60+) ou com prioridade legal, quero que as **Filas** `E` e `P` estejam sempre fixadas no topo do **Totem**, para localizá-las imediatamente sem procurar entre filas opcionais.
3. Como pessoa com dificuldade visual, quero ativar localmente `Fonte Extra Grande` no **Totem** ou no meu celular, para ampliar textos e botões sem afetar o próximo usuário após o retorno automático do **Totem**.
4. Como pessoa com tremor nas mãos, quero que o botão trave no primeiro toque com retorno sonoro suave, para evitar retirar duas **Senhas** acidentalmente.
5. Como pessoa atendida em **Unidade** sem impressora térmica, quero ver uma instrução clara na tela com minha **Senha**, **QR Code**, URL curta e código verificador de 4 caracteres, para guardar minha vez sem ficar esperando papel sair.
6. Como pessoa atendida em **Unidade** com impressora térmica de 80mm, quero receber um comprovante impresso legível com código, **QR Code** e código verificador, mantendo a tela visível caso falte papel.
7. Como pessoa atendida com celular e câmera, quero escanear o **QR Code** para acompanhar minha **Senha** em `/s/<token>` sem precisar criar conta nem informar telefone ou CPF.
8. Como pessoa atendida sem câmera funcional ou usando celular simples, quero acessar `/u/<slug-unidade>` e digitar minha **Senha** + código verificador de 4 caracteres, para abrir meu acompanhamento com segurança.
9. Como pessoa aguardando atendimento, quero ver quantas pessoas reais faltam antes da minha vez e uma barra de progresso que não regrida visualmente, além de saber se prioridades legais podem ajustar a ordem, para confiar no processo sem me frustrar com falsas estimativas em minutos.
10. Como pessoa atendida em fluxo Multi-Etapa, quero usar a mesma página `/s/<token>` durante todas as **Passagens** (recepção, triagem, consultório, exame), para saber exatamente qual **Etapa** e **Destino** estou aguardando agora.
11. Como pessoa aguardando no celular, quero ativar som/voz `pt-BR` e `Screen Wake Lock` com um único botão, para ser avisada por voz e vibração quando chegar minha vez sem que a tela apague.
12. Como pessoa chamada para atendimento, quero que a tela `"Chegou a sua vez"` permaneça fixa exibindo minha **Senha** e meu **Destino**/**Mesa** até o atendimento concluir, para não esquecer para qual sala devo ir no caminho.
13. Como pessoa que teve a **Senha** pulada, devolvida à espera por pausa forçada ou encerrada pelo fim do expediente, quero ver uma explicação clara e calma na minha tela, para saber exatamente o que fazer.

### Atendente (Painel da Mesa)
14. Como **Atendente** em **Estação Compartilhada**, quero selecionar minha **Mesa** (ou já encontrá-la pré-fixada) e digitar apenas meu PIN de 4 dígitos, para iniciar ou assumir o turno em segundos sem precisar de e-mail corporativo.
15. Como profissional de consultório com **Conta Individual**, quero entrar com meu e-mail/senha e ir direto para minha **Mesa**, sem etapa extra de PIN.
16. Como **Atendente** em fluxo de Etapa Única, quero operar com exatamente 4 botões grandes em **Modo Claro Assistivo**, para nunca me confundir entre turnos ou telas parecidas.
17. Como **Atendente** de recepção em fluxo Multi-Etapa, quero que o botão `Concluir e encaminhar` substitua `Chamar próxima pessoa` nas **Filas** configuradas com `encaminha_por_padrao`, para não concluir uma recepção por hábito sem encaminhar a pessoa ao próximo **Destino**.
18. Como **Atendente** de consultório ou sala de exame (Etapa 2+), quero uma **Tela Enxuta** funcional a partir de `360px` de largura com destaque para `Chamar próximo` e `Concluir e chamar próximo`, para trabalhar ao lado do meu prontuário eletrônico no mesmo monitor.
19. Como **Atendente**, quero encaminhar em 1 toque escolhendo o cartão do **Destino** e poder corrigir um engano recente pela aba `Encaminhados`, para manter o fluxo ágil sem punir o tempo de espera da pessoa atendida.
20. Como **Atendente**, quero uma trava pós-chamada de 2 segundos, confirmação em 1 passo ao pular ou pausar com senha ativa, cooldown visível de 5 segundos ao chamar de novo e zero atalhos soltos de teclado fora do modal `Chamar senha específica`, para nunca cometer ações irreversíveis por acidente.
21. Como **Atendente** precisando chamar uma senha específica ou pulada no meu escopo, quero ver um preview em tempo real da situação real daquela **Senha**, para confirmar exceções com consciência e nunca chamar uma senha já em atendimento em outra **Mesa**.
22. Como **Atendente** com baixa fluência digital, quero que a coluna lateral `"Próximos na fila"` seja somente-leitura na ordem real do motor e que meu cronômetro de atendimento seja neutro sem alarmes em vermelho, para trabalhar sem ansiedade visual nem fura-fila acidental.

### Público na sala de espera (TV de Salão)
23. Como pessoa na sala de espera, quero visualizar em destaque a **Senha** atual e a **Mesa**/**Destino** chamado (com anúncio sonoro claro após campainha e redução suave do vídeo institucional), para identificar rapidamente quando devo me levantar.
24. Como paciente em clínica médica ou laboratório, quero que a **TV de Salão** em **Modo Privacidade LGPD** exiba e fale apenas o código da minha **Senha** e o número neutro do consultório/sala, para não expor minha especialidade ou condição de saúde aos demais presentes.
25. Como pessoa em sala de espera movimentada com múltiplas **Mesas** chamando ao mesmo tempo, quero que os anúncios sigam uma fila ordenada sem cortar a fala anterior nem duplicar chamadas na lista recente, para conseguir ouvir e ler todas as chamadas.

### Gestor de Unidade (NOC Gerencial e Dashboard Admin)
26. Como gestor de **Unidade**, quero acompanhar o **NOC Gerencial** em modo escuro com filtro por **Etapa**, 4 KPIs ao vivo, diagrama de fluxo animando transições reais e 3 gráficos de entradas, distribuição por filas e **TMA** por **Mesa**, para identificar gargalos sem confundir atraso de espera (**SLA**) com tempo de atendimento (**TMA**).
27. Como gestor de **Unidade**, quero parear um monitor de parede dedicado ao **NOC Gerencial** como **Dispositivo Pareado** somente-leitura, para exibir o painel na coordenação sem manter sessão administrativa editável aberta.
28. Como gestor de **Unidade**, quero pausar temporariamente o **Totem** via switch reversível `Recepção aberta / fechada` preservando a fila atual, ou executar o ritual formal `Encerrar expediente` escolhendo entre drenar restantes ou encerrar imediatamente, para fechar o dia sem corromper relatórios.
29. Como gestor de **Unidade**, quero criar **Filas** dinâmicas escolhendo entre 8 swatches AAA, definir **SLA** opcional (`null` quando aplicável), `encaminha_por_padrao`, **Destinos**, **Etapas** (`meta_tma_minutos` opcional) e testar cartões/áudio em sandbox seguro sem gerar senhas reais no banco, para adaptar o sistema à operação real.
30. Como gestor de **Unidade**, quero parear **Totens**, **TVs de Salão** (com filtro opcional de **Etapas**/**Destinos**), **Estações Compartilhadas** (com **Mesa** padrão opcional) e painéis **NOC** por código curto de 6 caracteres, além de revogá-los instantaneamente, para controlar equipamentos sem login humano diário.
31. Como gestor de **Unidade**, quero gerenciar **Atendentes** com PIN único de 4 dígitos, destravar bloqueios de PIN em 1 clique direto no card da **Mesa**, forçar pausa escolhendo o destino da senha ativa, trocar atendente sem derrubar o atendimento em curso e exportar a auditoria em CSV compatível com Excel em português, para manter a operação sob controle.

### Administrador de Organização, Operador de Plataforma e Apresentador
32. Como `org_admin`, quero alternar rapidamente entre minhas **Unidades** pelo seletor do cabeçalho, ver um resumo operacional em 1 linha por **Unidade** e criar uma nova **Unidade** em 2 passos aplicando um dos 3 **Templates de Nicho**, para gerenciar redes com múltiplas filiais.
33. Como `super_admin` da plataforma QFlow, quero inicializar o primeiro administrador via CLI, provisionar **Organizações**, enviar convites de uso único com validade de 24h e suspender ou reativar **Organizações** com trilha em `auditoria_plataforma`, além de anonimizar colaboradores sob demanda (Art. 18 LGPD), para operar o SaaS com governança e conformidade.
34. Como apresentador ou instrutor de recepcionistas, quero usar `/demo` em **Split-Screen 2x2** ou abas individuais sincronizadas entre múltiplas janelas do navegador via `BroadcastChannel`, com emissão manual de senha de teste e reset determinístico do cenário inicial, para demonstrar e treinar equipes offline sem tocar nos dados reais de produção.

---

## Implementation Decisions

### 1. Domínio, Motor de Filas, Multi-Etapa e SLA

O núcleo puro em TypeScript (`packages/domain`) concentra 100% das regras de negócio, sendo executado de forma idêntica dentro das transações PostgreSQL na API de produção e no runtime local do modo `/demo` (conforme [ADR 0001](../../docs/adr/0001-agnostic-five-state-engine-passagens-and-niche-templates.md) e [ADR 0002](../../docs/adr/0002-unit-scoped-swrr-and-legal-sla-urgency-bucket.md)).

- **Vocabulário canônico estrito**: Código, banco de dados, schemas e especificações usam exclusivamente os termos definidos em [GLOSSARY.md](../../GLOSSARY.md) (**Organização**, **Unidade**, **Template de Nicho**, **Etapa**, **Destino**, **Mesa**, **Atendente**, **Fila**, **Senha**, **Passagem**, **Expediente**, **SLA**, **TMA**, **Totem**, **TV de Salão**, **NOC Gerencial**, **Dispositivo Pareado**). Rótulos como *Guichê*, *Balcão*, *Consultório* ou *Caixa* existem exclusivamente como textos configuráveis no dicionário de rótulos da **Unidade** e das **Etapas**.
- **Máquina universal de 5 estados por Passagem**: Cada **Senha** (`E-001`, `P-042`, etc.) preserva código sequencial único no **Expediente** e `peso_herdado` da **Fila** de origem, gerando `1..N` **Passagens** sequenciais por **Destino**. Os 5 estados válidos de uma **Passagem** são:
  - `esperando` → `em_atendimento` (`chamarProximo`, `chamarSenhaEspecifica`) ou `expirada` (`encerrarExpediente` modo imediato / auto-virada).
  - `em_atendimento` → `concluida` (conclusão implícita ao chamar outra pessoa em Etapa Única ou `encaminha_por_padrao = false`, conclusão explícita *"Concluir sem chamar próxima"*, ou *"Concluir e encaminhar"*), `pulada` (`pular`), ou `esperando` (devolução ao topo via `forcarPausa` preservando `entrada_em` e `sla_minutos`).
  - `pulada` → `em_atendimento` (chamada direta na **Mesa** / `chamarSenhaEspecifica`) ou `esperando` (`reinserir` pelo Admin no fim da fila, com novo `entrada_em` e relógio de **SLA** reiniciado).
  - `concluida` e `expirada` são estados terminais para aquela **Passagem**.
  - Não existe estado separado `chamada` nem botão *"Paciente chegou"*: o deslocamento integra o **TMA** real daquela **Passagem**.
- **Multi-Etapa, Encaminhamento e Reencaminhamento**:
  - Ao acionar **Concluir e encaminhar**, a **Passagem** atual passa para `concluida` (fechando o **TMA** da etapa) e uma nova **Passagem** `esperando` (`ordem + 1`) é criada no **Destino** selecionado com `entrada_em = server_now` (relógio de **SLA** zerado para o SLA daquele **Destino**). São permitidas cadeias arbitrárias com retorno (ex.: Recepção → Consultório → Exame → Retorno Consultório), bloqueando apenas encaminhar para o **Destino** onde a **Passagem** atual já está ativa.
  - **Reencaminhar Destino**: permitido somente enquanto a **Passagem** de destino ainda está `esperando` (via aba `Encaminhados` na **Mesa** ou `Auditoria` no Admin), atualizando `etapa_id` e `destino_id` **preservando o `entrada_em` original** para não prejudicar a pessoa atendida nem contaminar métricas de **TMA**.
- **Motor de chamada (`chamarProximo`) — SWRR sem dívida + Balde de urgência SLA**:
  - **Escopo SWRR**: compartilhado pela **Unidade** na Etapa 1 e compartilhado por **Destino** nas Etapas 2+ (atendendo `1..N` **Mesas** em paralelo).
  - **Balde de urgência por estouro de SLA**: se houver ao menos uma **Passagem** elegível (no filtro de **Filas** da **Mesa** na Etapa 1 ou no **Destino** da **Mesa** na Etapa 2+, com estado `esperando`, `sla_minutos != null` vigente e `server_now - entrada_em >= sla_minutos`), ela fura imediatamente o ciclo SWRR **sem modificar os saldos do SWRR**. Desempate determinístico: (1) maior `peso_herdado` (`E` 80+ > `P` 60+ > demais), (2) maior tempo excedido além do **SLA** (`(server_now - entrada_em) - sla_minutos`), (3) **FIFO** estrito (`entrada_em` ascendente, `senha_id`).
  - **SWRR sem dívida**: sem estouro elegível, executa **Smooth Weighted Round-Robin** apenas sobre o subconjunto de **Filas** elegíveis que possuem **Passagem** `esperando`. Filas vazias ou fora do filtro da **Mesa** não acumulam crédito nem dívida. Dentro da **Fila** selecionada, aplica **FIFO** estrito (`entrada_em`).
  - **Congelamento histórico de SLA**: enquanto `esperando`, a **Passagem** lê o `sla_minutos` vigente da **Fila** (Etapa 1) ou **Destino** (Etapa 2+); no instante de `chamada_em`, congela `sla_minutos_aplicado` e `estourou_sla` na **Passagem** para proteger relatórios históricos de edições futuras.
- **Ciclo de vida de Filas, Destinos, Templates de Nicho e Expediente**:
  - **Filas obrigatórias (`E` e `P`)**: `obrigatoria = true`, não excluíveis nem desativáveis, sempre visíveis no topo do **Totem**; editáveis apenas em nome amigável, descrição, ícone/cor, `sla_minutos`, `encaminha_por_padrao` e peso respeitando `peso(E) >= peso(P) >= 1`.
  - **Drenagem suave**: desativar **Fila** opcional (`G`, `R`, customizada), **Destino** ou **Etapa** oculta imediatamente para novas emissões/encaminhamentos, mantendo todas as **Passagens** `esperando`/`em_atendimento` existentes concluíveis, chamáveis ou reencaminháveis até esgotar. O **Prefixo** da **Fila** (1–2 caracteres maiúsculos) é imutável após criação.
  - **3 Templates de Nicho no v1**:
    1. `saude` (**Clínica Médica & Laboratório**): `modo_multi_etapa = true` (`Recepção` → `Triagem / Consultório / Sala de Exame`), `modo_privacidade_lgpd = true`, rótulo pessoa *Paciente*, rótulos de mesa *Guichê* / *Consultório*, filas iniciais `E` (peso 3, `encaminha_por_padrao = true`), `P` (peso 2, `encaminha_por_padrao = true`), `G` (peso 1, `encaminha_por_padrao = true`), `R` (peso 1, `encaminha_por_padrao = false`).
    2. `varejo` (**Varejo, Autopeças & Distribuidoras**): `modo_multi_etapa = true` (`Balcão de Vendas` → `Caixa` → `Expedição / Retirada`), `modo_privacidade_lgpd = false`, rótulo pessoa *Cliente*, rótulos de mesa *Balcão* / *Caixa* / *Expedição*, filas iniciais `E`, `P`, `G`, `R`.
    3. `direto` (**Atendimento Direto** — cartórios, secretarias, lotéricas, SAC): `modo_multi_etapa = false` (Etapa Única pura), `modo_privacidade_lgpd = false`, rótulo pessoa *Cidadão / Cliente*, rótulo de mesa *Mesa / Guichê*, filas iniciais `E`, `P`, `G`, `R` (`encaminha_por_padrao = false`).
  - **Expediente, virada operacional e encerramento**:
    - `data_operacional` calculada em `((NOW() AT TIME ZONE unidades.timezone) - unidades.hora_virada_expediente::interval)::date` (padrão `00:00`). Criação *lazy* e atômica do **Expediente** do dia na primeira operação; ao cruzar `hora_virada_expediente`, o **Expediente** anterior sofre auto-encerramento silencioso (`encerrado_por = 'auto_virada'`, expirando `esperando` e concluindo `em_atendimento` órfãs com evento `encerramento_automatico` via job periódico + fallback *lazy*).
    - Encerramento manual tem exatamente 2 modos: `drenar` (*Fechar entrada e atender restantes*, status `drenando` fechando o **Totem**) e `imediato` (*Encerrar agora*, status `encerrado`, expirando `esperando` e concluindo `em_atendimento`). Sem ação destrutiva de reset do histórico em produção.
- **Auditoria híbrida e Fórmulas de KPIs**:
  - Timestamps consolidados em `passagens` (`entrada_em`, `chamada_em`, `finalizada_em`, `total_chamadas`, `ultima_chamada_em`, `estourou_sla`) para leitura rápida no **NOC Gerencial** + trilha imutável append-only em `eventos_senha`.
  - `tempo_espera` e `TMA` são calculados por **Passagem**/**Etapa** (com opção de somatório da jornada completa da **Senha**).
  - `Taxa de Conclusão = concluidas / (concluidas + puladas)` — exclui `expirada`; passagem `pulada` que foi posteriormente chamada e finalizada possui estado `concluida`, contando apenas como concluída no KPI (mantendo o evento `pulo` no log para análise de recuperação).

### 2. Sistema Visual Assistivo WCAG AAA e Anti-AI-Slop

O design segue integralmente [.stitch/DESIGN.md](../../.stitch/DESIGN.md) e [ADR 0003](../../docs/adr/0003-assistive-wcag-aaa-visual-system-and-polarity-lock.md):

- **Polaridade travada por função**:
  - **Totem**, **Celular do Paciente** e **Painel da Mesa**: travados em **Modo Claro Assistivo** (`#eef0f3` canvas, `#ffffff` cartões, `#111318` tinta, bordas `#cbd5e1`).
  - **NOC Gerencial**: travado em **Modo Escuro Sóbrio** (`#09090b` canvas, `#18181b` cartões, `#27272a` bordas, `#f5f6f8` tinta, `#a1a7b3` secundário).
  - **TV de Salão**: **Modo Escuro Sóbrio** por padrão com alternância local para **Modo Claro** (salas ensolaradas).
  - **Dashboard Admin**: **Modo Claro Editorial** (`#eef0f3` / `#ffffff`, bordas `#e6e8ee` / `#d5d9e2`) por padrão com toggle opcional para **Modo Escuro**.
- **Paleta calibrada WCAG 2.1 AAA (`>= 7:1`)**:
  - Botões táteis da **Mesa** (`min-h: 76px`, `rounded-2xl`, borda inferior tátil `4px`, ícones Lucide `32px`): `Chamar próxima pessoa` (`#065f46` / `#ffffff`, lip `#022c22`), `Chamar de novo` (`#1e40af` / `#ffffff`, lip `#172554`), `Pular esta senha` (`#f59e0b` / `#111318`, lip `#b45309`), `Chamar senha específica` (`#6d28d9` / `#ffffff`, lip `#4c1d95`), `Concluir e encaminhar` (`#111318` / `#ffffff`, lip `#000000` + ícone `ArrowRight`).
  - Primário Admin e texto secundário: `#111318` / `#ffffff` para CTAs em pill (`min-h: 42px`); cinza mínimo legível `#525866` (`7.13:1` no branco); anel de foco teclado `3px` em `#4f6bff`. Todos os pares de texto e superfície obedecem estritamente aos hexes aprovados com contraste `>= 7:1` em [.stitch/DESIGN.md](../../.stitch/DESIGN.md).
  - **8 swatches curados AAA** (proibido `<input type="color">` livre): `crimson` (`#991b1b` / `#fca5a5`), `cobalt` (`#1e40af` / `#93c5fd`), `emerald` (`#065f46` / `#34d399`), `teal` (`#115e59` / `#2dd4bf`), `amber` (`#f59e0b`), `violet` (`#6d28d9` / `#c4b5fd`), `rose` (`#9f1239` / `#fda4af`) e `slate` (`#334155` / `#cbd5e1`).
- **Disciplina tipográfica e `Fonte Extra Grande`**:
  - **2 famílias exclusivas**: `Plus Jakarta Sans` (toda UI, KPIs, gráficos e cronômetros com `font-variant-numeric: tabular-nums`) e `JetBrains Mono` (estritamente códigos de **Senha**, PINs e códigos de pareamento).
  - Máximo 3 degraus de corpo (`18px`, `15px`, `13.5px` + `13px` restrito a tabelas densas de Admin/NOC) e piso rígido `>= 13px`. Display `<h1>` (`26px+`), senhas gigantes (`72px–88px`) e wordmark isentos.
  - **`Fonte Extra Grande` (`[data-text-scale="xl"]`)**: escala `+20%` a `+25%` via `clamp()` com expansão proporcional de alvos de toque, restrita a **Totem**, **Celular** e **Painel da Mesa**. Padrão da **Unidade** configurado no Admin para o **Totem**, com independência local para paciente e cada **Atendente**.
- **Anti-AI-Slop e Movimento**:
  - **Sentence case** em botões e rótulos (caixa alta apenas para códigos e siglas curtas: `P-042`, `SLA`, `TMA`, `TV`, `NOC`).
  - **100% Lucide Icons** (zero emojis), zero kickers/eyebrows acima de `<h1>`/`<h2>`, zero numeração artificial, zero cartões aninhados, zero badges/chips decorativos não interativos e zero ponto `"LIVE"` pulsante.
  - Marca SVG geométrica minimalista + wordmark `QFlow`; transições CSS nativas em `140ms–240ms` (`cubic-bezier(0.22, 1, 0.36, 1)`) em `transform`, `opacity`, `clip-path` (sem bibliotecas JS de animação e sem `transition-all`), trava clínica fotossensível `<= 3Hz` (WCAG 2.3.1) e suporte total a `prefers-reduced-motion` + `[data-reduced-motion="true"]`.

### 3. Arquitetura Monorepo, Multi-Tenancy, Autenticação e Pareamento

Conforme [ADR 0004](../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md), o projeto é estruturado como monorepo `pnpm workspaces` com 4 pacotes/aplicações principais (`packages/domain`, `packages/contracts`, `apps/api`, `apps/web`).

- **4 papéis humanos** (sem self-signup público no v1):
  1. `super_admin`: opera `/platform` e CLIs administrativas; cria **Organizações**, envia convites 24h para o primeiro `org_admin` e suspende/reativa **Organizações**.
  2. `org_admin`: gerencia todas as **Unidades**, **Templates de Nicho**, usuários e dispositivos da sua **Organização**.
  3. `unit_admin`: gerencia exclusivamente as **Unidades** listadas em `usuario_unidades`.
  4. `attendant`: opera exclusivamente o **Painel da Mesa** nas **Unidades** atribuídas.
- **Autenticação humana**: senhas em `Argon2id`, Access Token JWT curto (**15 min**) + Refresh Token rotativo em cookie `HttpOnly; Secure; SameSite=Lax` com detecção de reuso via `familia_id`.
- **Pareamento de 4 tipos de Dispositivo Pareado (`totem`, `tv`, `station`, `noc`)**:
  - Fluxo iniciado no dispositivo (`/parear`): gera código de **6 caracteres** sem ambiguidade visual (alfabeto excluindo `0/O/1/I/L`, validade **10 min**, rate-limit por IP).
  - `org_admin` ou `unit_admin` confirma o código no Dashboard Admin definindo tipo (`totem`, `tv`, `station`, `noc`), apelido e, opcionalmente, escopo de **Etapas**/**Destinos** (`tv`) ou `mesa_padrao_id` (`station`).
  - O dispositivo recebe em entrega única seu `device_secret` persistido no banco apenas em hash SHA-256 + cookie `HttpOnly` renovável diariamente sem login humano.
  - Revogação no Admin invalida o hash, publica `device_revoked` no SSE e retorna o equipamento imediatamente a `/parear`.
- **Autenticação híbrida na Mesa**:
  - **Estação Compartilhada (`station`) + PIN de 4 dígitos**: PIN único por **Atendente** ativo dentro da **Unidade** (índice parcial `uq_atendentes_unidade_pin_ativo` com `pin_lookup_hmac = HMAC-SHA256(pepper, unidade_id || ':' || pin)` + `pin_pepper_version` + `pin_hash` em `Argon2id` com salt individual), proibindo sequências triviais (`0000`–`9999` repetidos, `1234`, `4321`, etc.). Suporta rotação sem downtime via `QFLOW_PIN_PEPPER_CURRENT` + `QFLOW_PIN_PEPPER_PREVIOUS`: no `entrar-pin`, busca pelo HMAC atual com fallback no anterior e migra silenciosamente `pin_lookup_hmac`/`pin_pepper_version` após validar `Argon2id`. Após **5 erros na Mesa**, bloqueia a **Mesa** por **5 minutos** (`pin_bloqueada_ate`) e emite `pin_lockout_changed` para Admin/**NOC**, oferecendo destrave em **1 clique** no card da **Mesa**.
  - **Conta Individual**: login e-mail/senha vinculando `atendentes.usuario_id`, abrindo a **Mesa** sem etapa de PIN.

### 4. Especificação Funcional das 4 Visões e `/demo`

#### Visão 1 — Totem (`/totem`) e Celular (`/s/:token`, `/u/:slug`)
- **Totem**:
  - **Filas** obrigatórias `E` e `P` sempre fixadas no topo; até 4 filas ativas em coluna única; 5 a 8 filas ativas em grade de 2 colunas em paisagem (mantendo `min-h: 84px`); rolagem vertical limpa com indicador de continuação acima de 8 filas, em tela estreita ou com `Fonte Extra Grande`.
  - Cartão exibe apenas **Nome da Fila**, **Prefixo** (`JetBrains Mono`), `descricao_curta` opcional e ícone Lucide `32px` com faixa lateral `8px`. Proibido exibir quantidade de pessoas aguardando no **Totem**.
  - Toque único trava envio com `Idempotency-Key` e dispara beep sintetizado via Web Audio API.
  - Confirmação exibe código gigante, nome da **Fila**, **QR Code** para `/s/<token>`, URL `/u/<slug-unidade>` e `codigo_verificador` de 4 chars (sem `0/O/1/I/L`).
  - Se `impressao_termica = false`: exibe orientação humana (*"Guarde seu número: P-042 (ou aponte a câmera para o código ao lado)"*) + timer de **12s**. Se `impressao_termica = true`: dispara impressão 80mm `@page { size: 80mm 297mm; margin: 0; }` (`--kiosk-printing`, aceitando `Web Serial` ESC/POS opcional na mesma interface de impressão) + timer de **7s** mantendo a tela como fallback de fim de bobina. Botões gigantes **"Já anotei / Nova senha"** e **"+15 segundos"**. Ao retornar, reseta `Fonte Extra Grande` para o padrão configurado da **Unidade**.
  - Bloqueia emissões **exclusivamente** por estado operacional (`recepcao_aberta = false` ou **Expediente** `drenando`/`encerrado`), nunca pelo relógio (`horario_funcionamento` é apenas texto informativo); em queda de rede exibe *"Sem conexão — reconectando..."* travando escritas. Em produção nunca exibe controles do celular.
- **Celular ("Meu Acompanhamento")**:
  - Acesso principal por `/s/<token>` (token de 256 bits URL-safe, expiração automática **2 horas** após conclusão da jornada ou no encerramento do **Expediente**); fallback `/u/<slug>` por **Senha** + `codigo_verificador` de 4 chars.
  - Posição projetada real pelo motor (`pessoas_a_frente`), sem ETA em minutos, exibindo aviso calmo quando houver filas com maior peso legal no escopo (*"A posição pode variar se chegar atendimento prioritário por lei"*).
  - Barra de progresso espessa com *high-water mark* monotônico por **Passagem** (reiniciando apenas ao avançar de etapa em Multi-Etapa).
  - Botão único **"Ativar aviso de voz e som"** desbloqueia `AudioContext`, `Web Speech API` (`pt-BR`, `localService: true`, listener `voiceschanged`, *watchdog* 8s) e `Screen Wake Lock API` (re-aquisição em `visibilitychange`).
  - Ao entrar em `em_atendimento` (e a cada `chamarNovamente`), dispara áudio, vibração (`[250, 120, 250]` quando suportada) e voz `pt-BR`. Tela cheia `#ecfdf5` com moldura estática `#065f46`, sem botão de fechar/dispensar durante `em_atendimento` (apenas controle discreto `"Silenciar som"`).
  - Trata com mensagens claras `pulada`, devolução `em_atendimento` → `esperando`, `concluida`, `expirada`, `token_expired` e queda de rede (mantendo o último código visível).

#### Visão 2 — Painel da Mesa (`/mesa`)
- **Entrada e Turno**: em `station` com `mesa_padrao_id`, abre pronto para o PIN de 4 dígitos com link `"Trocar de <rótulo da mesa>"`; se a **Mesa** estiver ocupada por outro **Atendente**, exige confirmação em 1 passo antes de assumir via PIN.
- **Trava de Pausa e Ações Remotas**: clicar em `Fazer pausa` com **Passagem** ativa abre modal gigante de 1 passo (`[Sim, concluir e pausar]`, `[Encaminhar e pausar]` em Multi-Etapa, `[Voltar]`). Em pausa, tela cheia calma com `[Retomar atendimento]`. `Forçar Pausa` e `Trocar Atendente` remotos notificam explicitamente o operador sem perder coerência visual.
- **Layout Etapa Única vs. Multi-Etapa Etapa 1 (70% / 30%)**:
  - Etapa Única mantém estritamente 4 botões gigantes (`Chamar próxima pessoa`, `Chamar de novo`, `Pular esta senha`, `Chamar senha específica`), com conclusão implícita ao chamar a próxima e ação discreta `"Concluir sem chamar próxima"`.
  - Multi-Etapa Etapa 1 é governado por `encaminha_por_padrao` da **Fila**: sem senha ativa, `Chamar próxima pessoa` no topo; com senha ativa e `encaminha_por_padrao = true`, **`Concluir e encaminhar`** (`#111318`) **substitui** `Chamar próxima pessoa` no topo (preservando teto de 4 botões) com link secundário `"Concluir sem encaminhar"`; com `encaminha_por_padrao = false`, mantém `Chamar próxima pessoa` (ou `Concluir atendimento` se fila vazia) com link discreto `"Encaminhar para outro destino"`.
  - Encaminhamento em 1 toque sobre overlay de **Destinos** (mostrando espera discreta em cada destino); aba segmentada na coluna direita (`Próximos na fila` | `Encaminhados`) permite **Reencaminhar Destino** em 2 cliques enquanto `esperando`. `Próximos na fila` é **100% somente leitura** (6–8 próximas senhas reais do motor).
- **Tela Enxuta de Etapa 2+ (`>= 360px`)**: sem coluna fixa de 30% (usa gaveta compacta do **Destino**), foco em `Chamar próximo` / `Concluir e chamar próximo` (ou `Concluir e encaminhar` se houver etapas posteriores) + 2 botões secundários (`Chamar de novo`, `Pular`) e link discreto `"Chamar senha específica / pulada"`.
- **Modais, Travas e Ergonomia**:
  - Trava anti-duplo-clique de **2 segundos** pós-chamada; fila vazia nunca conclui senha ativa acidentalmente; cooldown visível de **5 segundos** em `Chamar de novo` com lembrete gentil a partir da **3ª chamada**.
  - Modal `Chamar senha específica` gera prefixos dinamicamente das **Filas** ativas, restringe entrada por teclado físico **apenas** enquanto aberto, faz preview ao vivo (liberando exceção fora do filtro com aviso, bloqueando se `em_atendimento` em outra **Mesa**, `concluida` ou `expirada`) e lista `"Puladas recentemente"` do escopo atual com chamada em 1 clique.
  - Modal `Pular` sem campo obrigatório de motivo; cronômetro neutro sem alarme vermelho; zero rolagem vertical na coluna esquerda em `1366×768` mesmo com `Fonte Extra Grande` ativo.

#### Visão 3 — TV de Salão (`/tv`) vs. NOC Gerencial (`/noc`)
- **Isolamento em produção**: `/tv` nunca tem link ou botão para `/noc`; `/noc` exige login (`org_admin`/`unit_admin`) ou **Dispositivo Pareado** tipo `noc` somente-leitura.
- **TV de Salão**:
  - Filtro opcional de **Etapas**/**Destinos** configurado por **TV** pareada no Admin.
  - **Modo Privacidade LGPD (`modo_privacidade_lgpd = true`)**: oculta nome da **Fila** e especialidade/**Destino** tanto no payload SSE (redigido no servidor), quanto no DOM e na fala `Web Speech API` (`"Senha P zero quarenta e dois, Consultório zero quatro"`). Nunca exibe atrasos, SLA, TMA ou status `pulada`.
  - Palco **65%/35%** (`midia_tv = true` e mídia válida): vídeo institucional na esquerda + **Senha Atual** e **últimas 4 chamadas** à direita; cada chamada expande suavemente (`240ms`) por ~5s sobre o palco principal e retorna. Em **Modo Tela Cheia de Senha** (`midia_tv = false` ou fallback automático de erro/offline da URL), exibe **Senha Atual** gigante à esquerda + **últimas 5 chamadas** à direita. Barra local no canto superior direito auto-oculta após 5s de inatividade.
  - Mídia: MP4/WebM HTML5 (`crossorigin="anonymous"` com `GainNode`/`.volume`) e YouTube (`YT.Player` *best-effort*). Autoplay testa `AudioContext` e exibe overlay único de ativação se bloqueado. *Audio ducking* para **15%** (`200ms`) → campainha Web Audio 2 tons → voz `pt-BR` (*watchdog* 8s) → restaura **100%** (`300ms`).
  - **Fila local FIFO** de anúncios: mínimo 4s por anúncio, rechamada promove item no histórico sem duplicar na lista, descarte automático se a **Passagem** não estiver mais `em_atendimento` e teto de 1 item pendente por **Mesa**.
- **NOC Gerencial**:
  - Controle segmentado de escopo (`Todas as etapas` | `<Etapa 1>` | `<Etapa 2>` ...), alertas de incidente ativo no cabeçalho (**Dispositivo** offline `> 45s` ou **Mesa** travada por PIN) e 4 KPIs (`Fila Agora` com contagem acima do SLA, `Em Atendimento` `X / Y abertas` + pausa/fechadas, `TMA`, `Taxa de Conclusão`).
  - **SVG Customizado Animado (`0 KB`, sem bibliotecas externas de grafos)**: 4 colunas (Etapa Única ou filtro de Etapa) ou 5 colunas (`Todas as etapas` em Multi-Etapa). **`Alerta SLA` (`#f59e0b`) aplica-se estritamente a nós de Fila/Destino** com `sla_minutos != null` excedido; **nós de Mesa** exibem os 5 estados (`Aberta/Livre`, `Ocupada`, `Chamando` 5s `<= 3Hz`, `Pausa`, `Fechada`) e só destacam âmbar se `etapas.meta_tma_minutos != null` for excedida. 100% somente-leitura (clique abre popover informativo).
  - **3 Gráficos Recharts reais**: `Entradas vs. Concluídos por Hora` (eixo X dinâmico das horas reais do **Expediente**), `Distribuição por Filas` (Donut com 8 swatches sem fatia `"Ocioso"`) e `TMA por Mesa` (barra horizontal com média da **Etapa** e referência opcional `meta_tma_minutos`, nunca `sla_minutos`).

#### Visão 4 — Dashboard Admin (`/admin`), Organização (`/org`), Plataforma (`/platform`) e `/demo`
- **Dashboard Admin Bento (3 abas segmentadas)**:
  1. `Operação` (padrão): Card Executivo (`Recepção aberta / fechada` reversível, `Encerrar expediente` com resumo de pendências e escolha `drenar` vs. `imediato`, `horario_funcionamento` informativo), alertas reais, Cards de **Mesas** (criar/editar, `Trocar atendente`, modal `Forçar pausa` com 4 opções, botão estático `Destravar PIN`), e **Auditoria** (`Pendências e exceções` com `Reinserir na fila` / `Reencaminhar destino` em 1–2 cliques + `Linha do tempo` filtrável com `Exportar CSV`).
  2. `Filas e fluxo`: Cards de **Filas** + Drawer `+ Nova fila` (prefixo travado pós-criação, proteção total de `E`/`P`, 8 swatches AAA, `encaminha_por_padrao`, drenagem suave, botão `Testar` em sandbox local sem escrita no banco), gestão de **Etapas**/**Destinos** (`meta_tma_minutos`, drenagem suave), dicionário simples de rótulos e reaplicação de **Template de Nicho** (bloqueada se recepção aberta ou houver **Passagem** ativa).
  3. `Dispositivos e unidade`: Gestão de **Atendentes** (PIN único na **Unidade** anti-sequência trivial, `Redefinir PIN` exibição única), **Dispositivos Pareados** (confirmar código 6 chars, filtro de **Etapas**/**Destinos** por TV, `mesa_padrao_id` por `station`, status Online/Offline, revogação instantânea) e toggles globais da **Unidade**.
- **Organização (`org_admin`) e Plataforma (`super_admin`)**:
  - Seletor de **Unidade** no cabeçalho para quem possui `> 1` **Unidade**; tela `Organização` lista resumo em 1 linha por **Unidade**, wizard `+ Nova unidade` em 2 passos com **Template de Nicho** e gestão de usuários.
  - `/platform` (`super_admin`): listar/criar **Organizações**, gerar/reenviar convite 24h e suspender/reativar **Organizações**.
- **Modo Demonstração (`/demo`)**:
  - Executa `LocalDemoTransport` (`packages/domain` + `localStorage` + `BroadcastChannel('qflow-demo-v1')`), isolado de cookies/sessões de produção.
  - Topbar em linha única (`Split-Screen` | `Totem / Celular` | `Painel da Mesa` | `TV / NOC` | `Admin`), seletor de **Template de Nicho**, status estático `Modo demonstração local`, `+ Emitir senha de teste` (emissão ponderada manual, zero bot automático) e `Resetar cenário` (12 senhas, 5 mesas, 6h de histórico propagado a todas as abas).
  - **Split-Screen 2x2**: grade 2×2 real em `>= 1280px` via CSS `@container` com botão `Expandir` por quadrante, Visão 3 iniciando em `NOC Gerencial` (TV mutada por padrão) e alternância `Fluxo | Gráficos` em viewports estreitos; `< 1280px` alterna para abas em tela cheia.

### 5. Contrato de Dados, PostgreSQL 16+ / Drizzle, RLS, API REST e 5 Streams SSE

> **Evolução consolidada durante o mapeamento:** O [ADR 0004](../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md) inicial previu 4 streams SSE e 3 tipos de dispositivo; decisões subsequentes estenderam para **4 tipos de Dispositivo Pareado** (adicionando `noc` somente-leitura) e **5 streams SSE** (adicionando `/stream/totem` para atualização reativa do **Totem** sem expor chamadas de **Senhas**).

- **Convenções de Schema (23 tabelas em `snake_case` canônico)**:
  - **PKs**: `UUIDv7` em todas as tabelas + `seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY` em `eventos_senha` e `auditoria_plataforma`.
  - **Tabelas**: `organizacoes`, `convites_organizacao`, `unidades` (com `timezone`, `hora_virada_expediente`, `recepcao_aberta`, `template_nicho`, `modo_multi_etapa`, `dicionario_rotulos`, toggles), `usuarios`, `usuario_unidades`, `sessoes` (com `familia_id`), `atendentes` (com `pin_lookup_hmac`, `pin_pepper_version SMALLINT NOT NULL DEFAULT 1`, `pin_hash` e índice único parcial `uq_atendentes_unidade_pin_ativo`), `etapas` (com `meta_tma_minutos`), `destinos`, `filas` (com `prefixo` imutável, `encaminha_por_padrao`, `cor_swatch`), `mesas` (com `pin_tentativas_falhas`, `pin_bloqueada_ate`), `mesa_filas`, `dispositivos_pareados` (`totem`, `tv`, `station`, `noc`, `mesa_padrao_id`), `dispositivo_escopos`, `codigos_pareamento`, `expedientes`, `contadores_senha` (incremento atômico `INSERT ... ON CONFLICT DO UPDATE`), `swrr_scopes`, `senhas` (`codigo_verificador`, `token_publico` nulificável, `token_expira_em`), `passagens` (`sla_minutos_aplicado`, `estourou_sla` congelados em `chamada_em`), `eventos_senha` (append-only), `chaves_idempotencia` (TTL 24h) e `auditoria_plataforma` (append-only).
  - **Invariantes físicas de `passagens`**: `uq_passagens_mesa_ativa` (`UNIQUE (mesa_id) WHERE estado = 'em_atendimento'`) e `uq_passagens_senha_ativa` (`UNIQUE (senha_id) WHERE estado IN ('esperando', 'em_atendimento')`).
  - **Retenção e purga**: histórico operacional retido indefinidamente no v1; rotina *in-process* a cada 15 min purga efêmeros (`codigos_pareamento`, `convites_organizacao`, `chaves_idempotencia`, `sessoes` expiradas > 7 dias) e executa `UPDATE senhas SET token_publico = NULL WHERE token_expira_em < NOW()` preservando a linha da **Senha**.
- **RLS Nativo (2 roles + 4 funções `SECURITY DEFINER`)**:
  - Roles: `qflow_migrator` (owner, exclusivamente migrations) e `qflow_app` (`NOBYPASSRLS`, runtime da API).
  - `ENABLE` + `FORCE ROW LEVEL SECURITY` em toda tabela com `organizacao_id`, exigindo `organizacao_id = NULLIF(current_setting('app.organizacao_id', true), '')::uuid OR current_setting('app.rls_mode', true) = 'platform_admin'`. Rotas `/platform/*` exigem `super_admin`, definem `SET LOCAL app.rls_mode = 'platform_admin'` e gravam obrigatoriamente em `auditoria_plataforma` na mesma transação.
  - Fluxos sem tenant prévio usam estritamente 4 funções SQL `SECURITY DEFINER` *read-only*: `fn_lookup_senha_por_token`, `fn_lookup_senha_por_codigo`, `fn_lookup_usuario_login`, `fn_lookup_codigo_pareamento`.
- **API REST (`/api/v1/*` em `packages/contracts`)**:
  - Todo envelope de resposta, snapshot e erro inclui `server_now` (UTC de `NOW()` do PostgreSQL); erros padronizados com `{ error: { code, message, details?, request_id }, server_now }` e catálogo tipado (`QUEUE_EMPTY`, `RECEPTION_CLOSED`, `DESK_PIN_LOCKED`, `PIN_INVALID`, `PIN_TRIVIAL`, `PIN_DUPLICATE`, `RECALL_COOLDOWN`, `PASSAGEM_INVALID_STATE`, `MESA_OCCUPIED_CONFIRM_REQUIRED`, `PREFIX_IMMUTABLE`, `QUEUE_MANDATORY_PROTECTED`, `TEMPLATE_REAPPLY_BLOCKED`, `IDEMPOTENCY_CONFLICT`, `IDEMPOTENCY_IN_PROGRESS`, `DEVICE_REVOKED`, `ORG_SUSPENDED`, `TOKEN_EXPIRED`, `EXPORT_RANGE_EXCEEDED`).
  - `Idempotency-Key` obrigatória nas mutações operacionais críticas (`POST /senhas`, `chamar-proximo`, `chamar-especifica`, `pular`, `concluir`, `encaminhar`, `reencaminhar`, `reinserir`, `forcar-pausa`, `expediente/encerrar`), com replay idêntico em 24h, `409 IDEMPOTENCY_CONFLICT` e `409 IDEMPOTENCY_IN_PROGRESS`.
  - **Envelope Criptográfico por Tenant e Anti-CSRF / `bodyLimit`**: utilitário padronizado `encryptTenantSecret` / `decryptTenantSecret` (`node:crypto` `AES-256-GCM`, `key_version`, IV 12 bytes, Auth Tag 16 bytes) vinculando obrigatoriamente `organizacao_id` no **AAD (Additional Authenticated Data)** para impedir cópia ou decriptação cross-tenant; todas as rotas mutáveis autenticadas por cookie `HttpOnly` aplicam defesa ativa anti-CSRF via validação estrita de `Origin` (`APP_ORIGIN`) e `Sec-Fetch-Site` (`same-origin`/`same-site`) além de `SameSite=Lax`, e o servidor impõe `bodyLimit` estrito no Fastify.
  - Exportação CSV (`GET /auditoria/export.csv`): streaming direto do PostgreSQL, `UTF-8` com BOM `\uFEFF`, separador `;`, janela máxima de **90 dias** e sanitização anti-CSV-injection (`'` antes de `=`, `+`, `-`, `@`).
- **5 Streams SSE, `LISTEN/NOTIFY` e `QueueTransport`**:
  - Canal único `qflow_events` (`payload < 1 KB`) consumido por 1 conexão dedicada `LISTEN` no Fastify alimentando `EventBus` interno.
  - **Streams**: `/stream/totem` (configuração e filas ativas, zero senhas), `/stream/tv` (redação LGPD e supressão de SLA/TMA executadas **no servidor**), `/stream/station`, `/stream/noc`, e `/stream/ticket/:token` (recálculo de `pessoas_a_frente` com **debounce de 300ms por Unidade** em memória).
  - **Liveness e Resync**: servidor envia `: heartbeat\n\n` a cada **20s** (cliente detecta silêncio ~30s); **Dispositivo Pareado** envia `POST /api/v1/dispositivos/heartbeat` a cada **20s** (persistência throttled 60s; ausência `> 45s` marca `offline` e emite `device_status_changed`). Toda abertura/reconexão entrega `event: snapshot` com `last_seq` e `server_now`; cliente descarta eventos com `seq <= snapshot.last_seq`.
  - **`QueueTransport` vs. `DemoTransportControls`**: `ApiRealtimeTransport` e `LocalDemoTransport` compartilham estritamente `QueueTransport`; ações exclusivas de demonstração (`emitirSenhaTeste`, `resetarCenario`, `trocarTemplateDemo`) vivem na interface separada `DemoTransportControls`, inacessível em produção em tempo de compilação.

### 6. Observabilidade, Privacidade (LGPD), Segurança e Deploy Docker

- **Observabilidade leve (sem containers extras obrigatórios)**:
  - Logs estruturados `Pino` JSON (`request_id`, `organizacao_id`, `unidade_id`, `dispositivo_id`, `usuario_id`) com `redact` estrito de `authorization`, `cookie`, `x-device-secret`, `pin`, `senha`, `token_publico`, `device_secret`, `refresh_token`.
  - `GET /healthz` (liveness puro do Node) vs. `GET /readyz` (verifica `SELECT 1` no pool `qflow_app` **e** conexão `LISTEN qflow_events` ativa).
  - `GET /metrics` (`prom-client` protegido por `METRICS_TOKEN`/rede interna): conexões SSE ativas, lag `LISTEN/NOTIFY`, p95 `chamarProximo`, `409`/`429` e dispositivos offline.
- **Privacidade (LGPD), Criptografia e Hardening HTTP**:
  - PII zero de pessoas atendidas no v1; nulificação de `token_publico` após expiração.
  - Desativação de colaborador (`ativo = false`) revoga sessões e nulifica `pin_lookup_hmac`/`pin_hash` preservando `eventos_senha`; módulo CLI **`qflow-privacy`** (`node dist/cli/qflow-privacy.js`) oferece dois subcomandos auditados em `auditoria_plataforma` para Art. 18 LGPD: `export-titular` (gera pacote JSON estruturado com dados cadastrais, `usuario_unidades`, sessões e resumo de `eventos_senha` por `--usuario-id`/`--email`/`--atendente-id`) e `anonimizar-titular` (revoga sessões, limpa `pin_lookup_hmac`/`pin_hash`/`senha_hash` e anonimiza nome/e-mail para `Colaborador Anonimizado #<curto>` mantendo FKs e `eventos_senha`).
  - Rotação sem downtime de `QFLOW_PIN_PEPPER_CURRENT` / `QFLOW_PIN_PEPPER_PREVIOUS` via `atendentes.pin_pepper_version` + envelope `encryptTenantSecret`/`decryptTenantSecret` (`AES-256-GCM` com AAD `organizacao_id` e `QFLOW_TENANT_KEY_CURRENT`/`PREVIOUS`).
  - `@fastify/rate-limit` com `trustProxy` restrito a `TRUST_PROXY_CIDRS` e chaves compostas anti-NAT (`IP + slug` em `/u/:slug`, `10 req/10min` em `/pareamento/iniciar`, `IP + lower(email)` em `/auth/login`, `dispositivo_id + mesa_id` em `entrar-pin`).
  - `@fastify/helmet`: `HSTS`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, cookies `HttpOnly; Secure; SameSite=Lax`, validação ativa anti-CSRF (`Origin` + `Sec-Fetch-Site`) em rotas mutáveis com cookie, `bodyLimit` estrito no Fastify, `CSP` com `media-src 'self' https: blob:` e `frame-src https://www.youtube-nocookie.com https://www.youtube.com`, além de `X-Accel-Buffering: no` e `Cache-Control: no-cache, no-transform` nativos nos 5 streams `/stream/*`.
- **Empacotamento Docker e Operação**:
  - `Dockerfile` multi-stage (usuário não-root) compilando todo o monorepo e servindo o bundle SPA pelo próprio `qflow-app`.
  - `docker-compose.yml`: `postgres` (16+ com healthcheck), `qflow-migrate` (execução one-shot com `DATABASE_MIGRATOR_URL`), `qflow-app` (somente `DATABASE_URL` com `qflow_app` `NOBYPASSRLS`, graceful shutdown de SSE e `LISTEN`), e `caddy` opcional via `--profile proxy` (HTTPS + `flush_interval -1`) + snippet oficial Nginx.
  - **Fail-fast no boot**: `qflow-app` valida em `pg_roles` `NOT rolsuper AND NOT rolbypassrls`, exige `>= 32 bytes` em `QFLOW_PIN_PEPPER_CURRENT`, `QFLOW_TENANT_KEY_CURRENT`, `JWT_ACCESS_SECRET` e `COOKIE_SECRET` (e nas chaves `*_PREVIOUS` quando presentes), e exige `APP_ORIGIN`, `TRUST_PROXY_CIDRS` e `METRICS_TOKEN` em produção. `QFLOW_BACKUP_KEY` (`>= 32 bytes`) é mantida fora da VPS de produção/runtime do `qflow-app`.
  - **Bootstrap e Backup/Restore Cifrado `AES-256-GCM`**: CLI idempotente `bootstrap-admin` (transação `platform_admin` auditada); `scripts/backup-pg.sh` executa `pg_dump --format=custom --compress=9 --no-owner`, cifra localmente com **`AES-256-GCM`** autenticado usando `QFLOW_BACKUP_KEY` (IV/nonce único de 12 bytes + Auth Tag de 16 bytes + metadado de versão de formato) + checksum SHA-256 + retenção **7 diários / 4 semanais** + hook S3 opcional; `scripts/restore-pg.sh` valida obrigatoriamente Auth Tag GCM + SHA-256 antes do `pg_restore`, falhando com `exit 1` se adulterado ou com chave incorreta, reaplica grants de `qflow_app` e valida RLS.

---

## Testing Decisions

A estratégia de qualidade adota um gate bloqueante de **3 camadas** no CI, testando comportamento observável e invariantes reais nos limites (*seams*) mais altos de cada pacote, sem mocks de banco nos invariantes de concorrência e isolamento:

1. **Camada Unitária e Property-Based (`packages/domain`, `packages/contracts` e criptografia `apps/api` via `Vitest` + `fast-check`)**:
   - Seam puro de domínio (entrada: estado da **Unidade**/**Expediente**/**Passagens** + comando + `server_now`; saída: novo estado + eventos + decisão de chamada).
   - Garante todas as transições da máquina de 5 estados, encadeamento `1..N Passagens` e reencaminhamento preservando `entrada_em`, invariante de precedência legal (`peso(E) >= peso(P) >= 1`), balde de urgência **SLA** vs. **SWRR** sem dívida sob sequências aleatórias (`fast-check`), cálculo de `data_operacional` com `timezone` + `hora_virada_expediente`, rejeição de PINs triviais e sanitização anti-CSV-injection.
   - Garante em teste unitário dedicado que `encryptTenantSecret` / `decryptTenantSecret` falham obrigatoriamente ao tentar decriptar com `organizacao_id` divergente no AAD e suportam rotação limpa de `key_version`.
2. **Camada de Integração contra PostgreSQL 16 Real (`apps/api` via `Vitest` + container Postgres 16)**:
   - Seam HTTP REST / SSE e SQL transacional executando com o role de runtime **`qflow_app` (`NOBYPASSRLS`)**.
   - Garante ausência de dupla chamada sob corrida concorrente (`Promise.all` em `chamarProximo` com `FOR UPDATE SKIP LOCKED`), aplicação física de `uq_passagens_mesa_ativa`, `uq_passagens_senha_ativa` e `uq_atendentes_unidade_pin_ativo`, rotação sem downtime de `QFLOW_PIN_PEPPER_CURRENT`/`QFLOW_PIN_PEPPER_PREVIOUS` atualizando `pin_pepper_version`, replay/conflito de `Idempotency-Key` (24h), isolamento multi-tenant RLS entre duas **Organizações** + bypass auditado de `super_admin`, escopo mínimo das 4 funções `SECURITY DEFINER`, bloqueio/destrave de PIN na **Mesa**, entrega nos **5 streams SSE** via `LISTEN/NOTIFY` (`X-Accel-Buffering: no`) e redação LGPD no servidor em `/stream/tv`.
   - **Suíte dedicada de testes adversariais bloqueante no CI (`apps/api/test/ataque.test.ts`)**: valida explicitamente (a) IDOR cross-tenant e cross-unidade trocando `organizacao_id`, `unidade_id`, `mesa_id`, `fila_id`, `passagem_id` e `dispositivo_id` em todas as rotas REST e nos 5 streams SSE, (b) escalada vertical/horizontal (`attendant` e `Dispositivo Pareado` `tv`/`totem`/`station`/`noc` tentando rotas Admin, `/stream/noc` indevido ou `/api/v1/platform/*`), (c) defesa ativa anti-CSRF (`Origin` / `Sec-Fetch-Site`) em rotas mutáveis com cookie `HttpOnly` além de cookies/JWTs adulterados ou revogados, e (d) payloads malformados, oversized (`bodyLimit` estrito) e tentativas de CSV Injection.
3. **Camada E2E, Acessibilidade e Resiliência (`apps/web` + Docker via `Playwright` Chromium + `axe-core`)**:
   - Seam de navegador ponta a ponta e ciclo de vida de produção.
   - Cobre jornada completa **Totem** → Celular (`/s/<token>` e `/u/<slug>`) → **Painel da Mesa** (Etapa Única, Multi-Etapa e Etapa 2+ `360px`) → **TV de Salão** → **NOC Gerencial**; pareamento `/parear` + revogação `device_revoked`; trava de PIN + destrave 1 clique no Admin; **Matriz automatizada de vazamento zero LGPD na TV de Salão em 3 camadas** (wire SSE + DOM + string passada à `Web Speech API`); `/demo` Split-Screen 2x2 com `BroadcastChannel`; auditoria `axe-core` garantindo conformidade **WCAG AAA**; e smoke test de ciclo completo `backup-pg.sh (cifrado AES-256-GCM com QFLOW_BACKUP_KEY) → restore-pg.sh → /readyz + consulta RLS` mais validação negativa (`exit 1` diante de artefato adulterado ou chave incorreta).

---

## Out of Scope

- **Gerador automático de tráfego / bot de simulação**: excluído para não atrapalhar treinamentos presenciais com recepcionistas; `/demo` usa seed realista e emissão manual `+ Emitir senha de teste`.
- **Cobrança, planos e assinaturas automatizadas (Billing / Stripe / checkout self-serve)**: adiado para a v2; no v1 o provisionamento/suspensão de **Organizações** é feito por `super_admin`.
- **Aplicativos nativos iOS/Android e drivers nativos de SO**: o v1 opera 100% em navegador web usando APIs padrão (`@page`, `Web Serial` opcional, `Web Audio`, `Web Speech`, `Screen Wake Lock`).
- **Notificações externas (e-mail transacional, WhatsApp, SMS ou webhooks de saída)**: convites e códigos de pareamento são entregues diretamente na interface ou CLI no v1.
- **BI analítico consolidado entre múltiplas Unidades (`org_admin`)**: o v1 entrega visão operacional em 1 linha por **Unidade**, deixando comparativos gerenciais cross-unidade para a v2.

---

## Further Notes & Mapa de Tickets de Implementação

A construção do **QFlow SaaS v1** foi fatiada em **14 tickets verticais** em `.scratch/qflow-v1/issues/`, organizados em **6 fases de dependência** a partir dos contratos e do motor de domínio:

| Fase | Ticket | Bloqueado por | Entrega principal (vertical slice) |
|---|---|---|---|
| Fase 1 | [01: Monorepo pnpm, Motor de Domínio e Contratos Base](../qflow-v1/issues/01-monorepo-domain-engine-e-contratos-base.md) | — | Monorepo `pnpm`, `packages/domain` (5 estados, Multi-Etapa, SWRR/SLA, PIN, CSV, virada), `packages/contracts` (Zod) + `Vitest`/`fast-check` |
| Fase 2 | [02: Schema PostgreSQL 16+ (Drizzle), RLS e Infraestrutura Fastify](../qflow-v1/issues/02-schema-postgres-rls-e-infraestrutura-api.md) | [01](../qflow-v1/issues/01-monorepo-domain-engine-e-contratos-base.md) | 23 tabelas Drizzle/SQL (`pin_pepper_version`), índices parciais, `qflow_migrator`/`qflow_app` `NOBYPASSRLS`, `FORCE RLS`, 4 `SECURITY DEFINER`, envelope `AES-256-GCM` AAD, anti-CSRF `Origin`/`Sec-Fetch-Site`, `bodyLimit`, Pino, `/healthz`, `/readyz`, `/metrics` |
| Fase 3 | [03: Autenticação Humana, Plataforma/Organização e Pareamento de Dispositivos](../qflow-v1/issues/03-auth-plataforma-multiunidade-e-pareamento.md) | [02](../qflow-v1/issues/02-schema-postgres-rls-e-infraestrutura-api.md) | Auth (`Argon2id`, JWT 15m, refresh rotativo), anti-CSRF ativo, `/platform`, `/organizacao`, pareamento 6 chars + `device_secret` + heartbeat/revogação, rate-limits anti-NAT |
| Fase 3 | [04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV e 5 Streams SSE](../qflow-v1/issues/04-motor-operacional-api-concorrencia-e-5-streams-sse.md) | [03](../qflow-v1/issues/03-auth-plataforma-multiunidade-e-pareamento.md) | Endpoints operacionais Totem/Mesa/Admin/Público, rotação sem downtime `QFLOW_PIN_PEPPER_CURRENT`/`PREVIOUS`, `FOR UPDATE SKIP LOCKED`, `Idempotency-Key` 24h, CSV streaming, `LISTEN/NOTIFY`, 5 streams SSE (`X-Accel-Buffering: no`) e `apps/api/test/ataque.test.ts` |
| Fase 4 | [05: Fundação Web (Design System WCAG AAA, Polaridade e QueueTransport)](../qflow-v1/issues/05-fundacao-web-design-system-aaa-e-transports.md) | [01](../qflow-v1/issues/01-monorepo-domain-engine-e-contratos-base.md) | `apps/web` React/Vite/Tailwind v4, tokens `.stitch/DESIGN.md`, 2 fontes, 8 swatches, polaridade, `Fonte Extra Grande`, `QueueTransport` (`ApiRealtimeTransport` + núcleo `LocalDemoTransport` / `DemoTransportControls`) e `/parear` |
| Fase 5 | [06: Visão 1 — Totem Assistivo WCAG AAA, Emissão e Impressão 80mm](../qflow-v1/issues/06-visao-1-totem-wcag-aaa-e-impressao-80mm.md) | [04](../qflow-v1/issues/04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05](../qflow-v1/issues/05-fundacao-web-design-system-aaa-e-transports.md) | Tela `/totem`, layout adaptativo E/P no topo, anti-duplo-toque, Web Audio beep, QR, `@page` 80mm + `Web Serial` opcional, timers 7s/12s e bloqueio operacional |
| Fase 5 | [07: Visão 1 — Celular (/s/:token e /u/:slug) e Alerta "Chegou a sua vez"](../qflow-v1/issues/07-visao-1-celular-acompanhamento-e-alerta-voz.md) | [04](../qflow-v1/issues/04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05](../qflow-v1/issues/05-fundacao-web-design-system-aaa-e-transports.md) | `/s/:token` + `/u/:slug`, posição SWRR/SLA sem ETA, barra monotônica, Multi-Etapa, voz `pt-BR`, `Wake Lock`, vibração e tela alerta AAA travada |
| Fase 5 | [08: Visão 2 — Painel da Mesa (PIN, Etapa Única, Multi-Etapa e Etapa 2+ Enxuta)](../qflow-v1/issues/08-visao-2-painel-da-mesa-ergonomia-cognitiva.md) | [04](../qflow-v1/issues/04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05](../qflow-v1/issues/05-fundacao-web-design-system-aaa-e-transports.md) | `/mesa`, login PIN/Conta Individual, alternância por `encaminha_por_padrao`, Etapa 2+ `>= 360px`, modais, `Encaminhados`, travas 2s/5s e zero scroll em `1366×768` |
| Fase 5 | [09: Visão 3 — Modo TV de Salão (65%/35%, Mídia, Voz pt-BR e Privacidade LGPD)](../qflow-v1/issues/09-visao-3-tv-de-salao-midia-voz-e-lgpd.md) | [04](../qflow-v1/issues/04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05](../qflow-v1/issues/05-fundacao-web-design-system-aaa-e-transports.md) | `/tv` isolada, palco 65%/35% + expansão ~5s, MP4/WebM + YouTube + fallback, *ducking* 15% + voz `pt-BR` FIFO, barra 5s e privacidade LGPD |
| Fase 5 | [10: Visão 3 — Modo NOC Gerencial (4 KPIs, Fluxo SVG Customizado e 3 Gráficos Recharts)](../qflow-v1/issues/10-visao-3-noc-gerencial-svg-e-recharts.md) | [04](../qflow-v1/issues/04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05](../qflow-v1/issues/05-fundacao-web-design-system-aaa-e-transports.md) | `/noc` privado (`admin` + dispositivo `noc`), filtro por **Etapa**, 4 KPIs, diagrama SVG `0 KB` 4/5 colunas (`SLA` vs. `TMA`), 3 gráficos Recharts reais |
| Fase 5 | [11: Visão 4 — Dashboard Admin Bento, Organização Multi-Unidade e Painel /platform](../qflow-v1/issues/11-visao-4-dashboard-admin-multiunidade-e-platform.md) | [04](../qflow-v1/issues/04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [05](../qflow-v1/issues/05-fundacao-web-design-system-aaa-e-transports.md) | `/admin` (3 abas Bento, recepção/expediente, filas 8 swatches + sandbox `Testar`, PIN único/destrave, auditoria CSV), `/org` (`org_admin`) e `/platform` (`super_admin`) |
| Fase 5 | [12: Modo Demonstração (/demo), LocalDemoTransport e Split-Screen 2x2](../qflow-v1/issues/12-modo-demonstracao-e-split-screen-2x2.md) | [06](../qflow-v1/issues/06-visao-1-totem-wcag-aaa-e-impressao-80mm.md), [07](../qflow-v1/issues/07-visao-1-celular-acompanhamento-e-alerta-voz.md), [08](../qflow-v1/issues/08-visao-2-painel-da-mesa-ergonomia-cognitiva.md), [09](../qflow-v1/issues/09-visao-3-tv-de-salao-midia-voz-e-lgpd.md), [10](../qflow-v1/issues/10-visao-3-noc-gerencial-svg-e-recharts.md), [11](../qflow-v1/issues/11-visao-4-dashboard-admin-multiunidade-e-platform.md) | Rota `/demo` sobre `LocalDemoTransport` (`BroadcastChannel`) + `DemoTransportControls`, seed 12 senhas/5 mesas/6h, `+ Emitir senha de teste`, `Resetar cenário`, Split-Screen 2x2 `@container` |
| Fase 6 | [13: Empacotamento Docker, Hardening, CLIs LGPD/Admin e Backup/Restore PostgreSQL](../qflow-v1/issues/13-empacotamento-docker-lgpd-cli-backup-e-deploy.md) | [04](../qflow-v1/issues/04-motor-operacional-api-concorrencia-e-5-streams-sse.md), [11](../qflow-v1/issues/11-visao-4-dashboard-admin-multiunidade-e-platform.md) | `Dockerfile` multi-stage, `docker-compose.yml`, fail-fast `NOBYPASSRLS`, CLIs (`bootstrap-admin`, `qflow-privacy` `export-titular`/`anonimizar-titular`), `backup-pg.sh`/`restore-pg.sh` cifrados `AES-256-GCM` (`QFLOW_BACKUP_KEY`) |
| Fase 6 | [14: Suíte E2E Playwright, Auditoria WCAG AAA (axe-core), Matriz LGPD e Gate de CI](../qflow-v1/issues/14-suite-e2e-integrada-axe-aaa-e-ci-gate.md) | [12](../qflow-v1/issues/12-modo-demonstracao-e-split-screen-2x2.md), [13](../qflow-v1/issues/13-empacotamento-docker-lgpd-cli-backup-e-deploy.md) | E2E Playwright Chromium, `axe-core` AAA nas 4 visões, matriz LGPD 3 camadas na TV, pareamento/revogação, PIN lockout, `/demo` multi-aba, smoke test cifrado backup/restore + caso negativo e pipeline CI com `ataque.test.ts` |

```mermaid
flowchart TD
  T01["01: Monorepo, Domain Engine e Contratos"] --> T02["02: Schema Postgres, RLS e API Base"]
  T01 --> T05["05: Fundação Web WCAG AAA e QueueTransport"]
  T02 --> T03["03: Auth, Plataforma, Org e Pareamento"]
  T03 --> T04["04: Motor REST, Concorrência, CSV e 5 Streams SSE"]
  T04 --> T06["06: Visão 1 — Totem AAA e 80mm"]
  T05 --> T06
  T04 --> T07["07: Visão 1 — Celular e Alerta Voz"]
  T05 --> T07
  T04 --> T08["08: Visão 2 — Painel da Mesa"]
  T05 --> T08
  T04 --> T09["09: Visão 3 — TV de Salão e LGPD"]
  T05 --> T09
  T04 --> T10["10: Visão 3 — NOC Gerencial SVG/Recharts"]
  T05 --> T10
  T04 --> T11["11: Visão 4 — Admin Bento, Org e Platform"]
  T05 --> T11
  T06 --> T12["12: Modo Demonstração e Split-Screen 2x2"]
  T07 --> T12
  T08 --> T12
  T09 --> T12
  T10 --> T12
  T11 --> T12
  T04 --> T13["13: Docker, CLIs LGPD/Admin e Backup/Restore"]
  T11 --> T13
  T12 --> T14["14: Suíte E2E Playwright, axe-core AAA, ataque.test.ts e CI Gate"]
  T13 --> T14
```
