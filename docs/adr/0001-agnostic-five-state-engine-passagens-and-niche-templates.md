# Motor agnóstico de 5 estados, Passagens encadeadas e Templates de Nicho

O núcleo do QFlow modela toda jornada de atendimento com uma única máquina de **5 estados universais** (`esperando`, `em_atendimento`, `concluida`, `pulada`, `expirada`) aplicada a cada **Passagem** de uma **Senha** em um **Destino**, sem criar estado separado `chamada` nem estados específicos de nicho (`em_consultorio`, `no_caixa`). A especialização para Saúde, Varejo ou Atendimento Direto vive apenas em **Templates de Nicho** de configuração (ativação de Multi-Etapa, dicionário de rótulos da UI por **Etapa**, filas iniciais e modo privacidade LGPD).

## Considered Options

- **Estado separado `chamada` + botão "Paciente chegou"**: Rejeitado porque atendentes com baixa fluência digital esquecem o segundo clique enquanto já recebem documentos no balcão, corrompendo o TMA; o deslocamento integra o tempo real de ocupação da **Mesa**.
- **Estados hardcoded por nicho na tabela de Senhas**: Rejeitado porque engessa o SaaS em clínicas médicas, impede fluxos com retorno (ex.: Recepção → Consultório → Raio-X → Retorno Consultório) e mistura o TMA da recepção com o tempo do médico.

## Consequences

- Cada **Senha** (`P-042`) preserva seu código e seu peso legal de origem por toda a **Unidade**, enquanto gera `1..N` **Passagens** independentes com relógio de **SLA** zerado e **TMA** isolado por **Etapa**.
- O banco e o código mantêm vocabulário canônico único (**Organização**, **Unidade**, **Mesa**, **Etapa**, **Destino**, **Passagem**), enquanto a UI renderiza rótulos amigáveis por **Template de Nicho** (ex.: *Mesa*/*Guichê*, *Consultório/Sala*, *Balcão*, *Caixa*).
