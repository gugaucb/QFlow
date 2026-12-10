Você é um Engenheiro de Software Principal especialista em React, TypeScript e Design de Sistemas Assistivos. Sua tarefa é construir uma aplicação web completa (Single-Page Application de nível de produção) em React + Vite + Tailwind CSS + Lucide Icons + Recharts + React Flow / SVG Flow animado + Zustand, implementando o Sistema de Fila Virtual Assistiva (baseado no QFlow Design System).

A aplicação deve ser totalmente funcional, reativa, com dados sincronizados globalmente em tempo real entre 4 interfaces simultâneas ou alternáveis.

---

### 1. ARQUITETURA DE ESTADO GLOBAL (Zustand / React Context)
Implemente um store reativo unificado `useQueueStore` que sincronize em tempo real:
- `senhas`: Array de tickets `{ id, codigo, tipo, status: 'esperando'|'atendimento'|'concluido'|'pulado', dataCriacao, mesaId, tempoEspera, tempoAtendimento, chamadas: number }`.
  - Tipos: 'E' (Especial 80+), 'P' (Prioritária 60+/PCD/Gestante), 'G' (Geral), 'R' (Retirada Rápida).
- `mesas`: Array de mesas `{ id: 'MESA 01'..'MESA 04', operador: string, status: 'aberta'|'pausa'|'fechada', senhaAtual: string | null, tempoAtendimentoAtual: number, filasAtendidas: string[], atendimentosDia: number, tmaSegundos: number }`.
- `configuracoes`: `{ pesoPrioridade: '3:1'|'2:1', vozSintetizada: boolean, fonteExtraGrande: boolean, impressaoTermica: boolean, midiaTV: boolean, videoPropagandaUrl: string }`.
- `historicoAtendimentos`: Dados horários agregados das 08:00 às 18:00 para os gráficos do Recharts.
- `acoes`: `emitirSenha(tipo)`, `chamarProximo(mesaId)`, `chamarNovamente(mesaId)`, `pularSenha(mesaId)`, `chamarSenhaEspecifica(mesaId, codigo)`, `alternarMesaStatus(mesaId, status)`, `atualizarConfiguracao(chave, valor)`, `criarFila(...)`, `reinserirSenha(codigo)`.
- Popule inicialmente com: 12 senhas aguardando (intercaladas entre E, P, G), 4 mesas operacionais com atendimentos em andamento, e dados de histórico de fluxo das últimas 6 horas.

---

### 2. ESTRUTURA DO LAYOUT & BARRA DE CONTROLE SUPERIOR
- Cabeçalho global discreto com o seletor de visão:
  - Logo `qflow` + `SISTEMA DE FILA VIRTUAL • SIMULADOR MULTI-VISÃO`.
  - Seletor de visualização (Abas / Segmented Control):
    * "🖥️ Split-Screen (4 Telas Juntas)" -> Divide a tela em grid 2x2 responsivo para teste simultâneo.
    * "📱 1. Totem / Celular do Idoso" -> Visão cheia do cliente.
    * "💻 2. Painel do Atendente" -> Visão do operador de guichê.
    * "📺 3. Painel Gerencial (TV/NOC)" -> Visão de monitoramento.
    * "⚙️ 4. Dashboard Admin" -> Visão de configuração modular.
  - Indicador de Telemetria: "● ESTADO GLOBAL SINCRONIZADO" (pulsando verde) + Botão de atalho rápido "[+ Emitir Senha de Teste]".

---

### 3. IMPLEMENTAÇÃO DAS 4 VISÕES (REQUISITOS RÍGIDOS)

#### VISÃO 1: Totem / Celular do Idoso (Acessibilidade WCAG AAA)
- UI em tema claro de altíssimo contraste (#F8FAFC, #FFFFFF, texto #09090B, bordas grossas #CBD5E1).
- Botões de ação gigantes com altura mínima de 84px, `rounded-2xl`, borda inferior tátil de 4px, ícones grandes (32px) e textos descritivos explícitos em caixa alta e fonte grande (24px a 28px).
- Modos:
  - "Modo Totem / Retirar Senha": 4 botões gigantes verticais ("👵 PRIORIDADE ESPECIAL 80+", "♿ PRIORIDADE LEGAL 60+ / PCD / GESTANTE", "👤 ATENDIMENTO GERAL", "📦 RETIRADA RÁPIDA"). Ao tocar, simula som ("beep"), imprime ticket animado em tela ("Cupom P-043") e mostra contagem regressiva.
  - "Modo Meu Acompanhamento": Mostra a senha atual do usuário gigante ("P-042" em JetBrains Mono ~80px), barra de progresso visual de espessura grossa ("Faltam 2 pessoas na sua frente"), mesa que está atendendo agora.
  - Alerta "CHEGOU A SUA VEZ": Tela cheia intermitente com fundo verde claro (#ECFDF5), moldura pulsante, texto gigante "VÁ PARA A MESA X" com setas animadas e áudio simulado via Web Speech API (opcional/toggle).

#### VISÃO 2: Painel do Atendente Simplificado (Ergonomia Cognitiva p/ Baixa Fluência Digital)
- Tela em duas colunas assimétricas (70% Painel de Comando | 30% Próximos na Fila).
- Card Principal da Senha Atual: Caixa de alto destaque, código gigante "P-042" (JetBrains Mono ~88px), tag azul "PRIORIDADE 60+ ANOS", timer de atendimento correndo em tempo real.
- Apenas 4 botões gigantes de ação com altura mínima de 76px, cantos rounded-2xl, borda inferior tátil de 4px e rótulos diretos:
  1. Verde (#059669): "CHAMAR PRÓXIMA PESSOA DA FILA" (Seta/Megafone, ocupa largura total).
  2. Azul (#2563EB): "CHAMAR DE NOVO A MESMA SENHA" (Sino/Alto-falante).
  3. Âmbar (#D97706): "PULAR ESTA SENHA (NÃO VEIO)" -> Abre mini-confirmação simples em overlay ("Deseja mesmo pular? [Sim, pular] [Cancelar]").
  4. Violeta (#7C3AED): "CHAMAR UMA SENHA ESPECÍFICA" -> Abre overlay modal com teclado numérico gigante (botões 0-9 grandes, teclas "G - Geral", "P - Prioridade", "E - Especial 80+", botão "APAGAR" e botão verde "CHAMAR SENHA") + lista lateral rápida "Senhas Puladas Recentemente (Chamar com 1 clique)".
- Coluna lateral direita: Próximas 6 senhas esperando, com botão rápido "Chamar Este" em cada card.

#### VISÃO 3: Painel de Gerenciamento Visual (NOC Dark Mode #09090B / #18181B)
- Wallboard profissional imersivo para TV / Centro de Operações.
- Cabeçalho de telemetria: 4 KPIs com JetBrains Mono e Framer Motion/count-up: Fila Agora (18), Em Atendimento (6/8), TMA (06m 14s), Taxa Conclusão (94.2%).
- Diagrama de Fluxo Reativo (estilo React Flow / SVG Canvas com grid pontilhado):
  - Nós dinâmicos: Entrada/Totem (142 emitidas) -> Filas (Fila Prioritária [5], Fila Geral [13]) -> Guichês (Mesa 01 Ocupada, Mesa 02 Ocupada, Mesa 03 Alerta SLA em âmbar, Mesa 04 Chamando pulsante, Mesa 05 Pausa) -> Desfecho (Concluídos [118], Pulados [6]).
  - Conexões com animação de partículas SVG tracejadas (`stroke-dasharray`) fluindo em tempo real do ponto de origem até o destino.
- Analytics em Recharts:
  1. Gráfico de Área com gradiente transparente (#10B981 e #3B82F6): "Entradas vs. Atendimentos Concluídos por Hora (08h - 18h)".
  2. Gráfico Donut/Radial: "Distribuição e Ocupação Operacional" (Geral, Prioridade 60+, Especial 80+, Ocioso).
  3. Gráfico de Barras Horizontais: "Tempo Médio de Atendimento por Guichê" com destaque de SLA estourado em âmbar.

#### VISÃO 4: Dashboard Administrativo em Cards (Bento Grid Modular)
- Layout 100% modular em cards acionáveis (#FFFFFF, bordas #E2E8F0, hover #10B981):
  - Card Executivo: Master Switch "Recepção Aberta/Fechada" (08:00 - 18:00) + botão "Encerrar Expediente".
  - Cards de Filas: Gerenciamento individual de E, P, G, R com switches de ativação, sliders de SLA máximo, pesos de prioridade (ex: 2:1), botões "Editar", "Zerar", "Testar".
  - Cards de Guichês: Monitoramento de Mesa 01 a 04 com status ao vivo, operador, TMA, toggles de filas atendidas ([✓ P] [✓ G]), botão "Trocar Atendente", "Forçar Pausa" e PIN de 4 dígitos.
  - Card de Dispositivos e Acessibilidade: Toggles para Voz Sintetizada, Fonte Extra Grande e Impressão Térmica.
  - Card de Auditoria: Histórico recente de senhas puladas/canceladas com botão "Reinserir na Fila".
  - Drawer Lateral (Shadcn UI / Slide-over): Formulário funcional para "+ Nova Fila" (Nome, Prefixo, Cor, SLA, Peso).

---

### 4. REQUISITOS TÉCNICOS DE CÓDIGO
- Escreva código TypeScript robusto, modular e limpo em arquivos funcionais ou um único arquivo SPA integrado e resiliente com tratamento de erros.
- Use `framer-motion` (ou transições nativas Tailwind CSS `duration-300 ease-out`) para animações e atualizações de estado fluidas.
- Garanta que qualquer ação realizada em uma visão (ex: emitir senha no totem, chamar próximo no guichê, pular senha ou pausar mesa no admin) atualize instantaneamente a contagem de pessoas, o fluxo do diagrama, as listas e os gráficos em todas as visões.
- Siga rigorosamente a paleta QFlow: Emerald (#059669 / #10B981), Navy/Blue (#1E3A8A / #2563EB / #3B82F6), Amber (#D97706 / #F59E0B), Slate/Zinc (#09090B, #18181B, #F8FAFC).