# QFlow

Sistema SaaS agnóstico de fila virtual assistiva para atendimento presencial, coordenando a jornada do usuário da emissão da **Senha** até a conclusão de todas as suas **Passagens** nas **Mesas** de uma **Unidade**, adaptado por **Template de Nicho**.

## Language

**Organização**:
Cliente do QFlow que reúne uma ou mais **Unidades** de atendimento.
_Avoid_: Clínica, Empresa, Conta, Tenant

**Unidade**:
Local físico de atendimento pertencente a uma **Organização**, configurado por um **Template de Nicho** com conjunto próprio de **Filas**, **Etapas**, **Destinos**, **Mesas**, **Totens**, **TVs de Salão** e **Expedientes**.
_Avoid_: Filial, Sala, Ambiente

**Template de Nicho**:
Conjunto pré-configurado de **Etapas**, **Filas** iniciais, regras de privacidade e rótulos de interface aplicado no onboarding de uma **Unidade** sem alterar o motor de filas.
_Avoid_: Vertical, Perfil fixo, Fork

**Etapa**:
Fase lógica do fluxo de atendimento de uma **Unidade** (como recepção, consultório, coleta ou caixa), com rótulo de interface próprio para suas **Mesas**.
_Avoid_: Status, Estágio hardcoded

**Destino**:
Fila lógica de uma **Etapa** para a qual uma **Senha** é encaminhada, atendida por uma ou mais **Mesas** que compartilham o mesmo ciclo de chamada.
_Avoid_: Subfila, Sala fixa

**Mesa**:
Termo canônico do domínio para qualquer posto físico de atendimento em uma **Unidade** (recepção, consultório, box de coleta ou caixa), operado por um **Atendente** e exibido na interface com o rótulo configurado na sua **Etapa**.
_Avoid_: Guichê, Balcão, Caixa

**Atendente**:
Profissional que opera uma **Mesa** e conduz a chamada, o encaminhamento e a conclusão das **Passagens** atribuídas a ela.
_Avoid_: Operador de guichê, Agente

**Fila**:
Categoria inicial de atendimento de uma **Unidade** com prefixo, peso de prioridade legal e **SLA** próprios, abrangendo filas obrigatórias por lei e filas criadas sob demanda.
_Avoid_: Tipo de senha, Categoria

**Senha**:
Identificador sequencial emitido no **Expediente** para uma pessoa em uma **Fila**, preservando o mesmo código e peso de prioridade ao longo de uma ou mais **Passagens**.
_Avoid_: Ticket, Cupom, Ficha

**Passagem**:
Parada individual de uma **Senha** em um **Destino**, com ciclo de vida próprio (da entrada em espera até a conclusão, o pulo ou a expiração), relógio de **SLA** e métricas independentes.
_Avoid_: Atendimento parcial, Subsenha

**Expediente**:
Ciclo operacional diário de uma **Unidade**, delimitado pelo seu fuso horário local, que escopa a numeração sequencial das **Senhas** e o encerramento de pendências.
_Avoid_: Turno, Sessão, Lote

**SLA**:
Tempo máximo de espera opcionalmente configurado para uma **Fila** ou **Destino** antes que a **Passagem** receba alerta operacional e impulso na ordem de chamada.
_Avoid_: Timeout, Limite

**TMA**:
Tempo Médio de Atendimento medido por **Passagem**, contado da chamada da **Senha** na **Mesa** até a conclusão daquela etapa.
_Avoid_: Tempo total na clínica

**Totem**:
Dispositivo na entrada da **Unidade** onde a pessoa escolhe uma **Fila** e retira sua **Senha**.
_Avoid_: Kiosk, Terminal

**TV de Salão**:
Tela pública da sala de espera que exibe a **Senha** atual, a **Mesa** ou **Destino** chamado, as últimas chamadas e mídia institucional opcional, sem expor indicadores internos da equipe nem dados pessoais sensíveis.
_Avoid_: Painel gerencial, NOC

**NOC Gerencial**:
Painel privado da gestão da **Unidade** com visão em tempo real do fluxo de **Filas**, **Etapas**, ocupação das **Mesas**, alertas de **SLA** e gráficos operacionais.
_Avoid_: TV de Salão, Painel da recepção

**Dispositivo Pareado**:
Equipamento físico dedicado de uma **Unidade** — **Totem**, **TV de Salão**, estação compartilhada de **Mesa** ou painel somente-leitura de **NOC Gerencial** — vinculado de forma persistente e revogável para operar sem login humano recorrente.
_Avoid_: Terminal anônimo, Aparelho logado, Kiosk fixo
