# Arquitetura SaaS Multi-Tenant, Realtime e Pareamento de Dispositivos

Type: grilling
Status: resolved
Blocked by: 01, 03

## Question

Com base nas descobertas de [Pesquisa de Stack SaaS, Realtime e Pareamento de Telas](./01-research-saas-realtime-stack.md) e nas regras fechadas de [Modelo de Domínio, Motor de Filas, Priorização e SLA](./03-dominio-motor-de-filas-e-sla.md), definir a arquitetura de produção do **QFlow SaaS v1** (registrando ADR em `docs/adr/` se houver escolha arquitetural de alto impacto):
1. **Stack escolhida**: banco de dados, backend/API, mecanismo de realtime, autenticação e plataforma de deploy;
2. **Multi-tenancy `Organização → Unidade` e papéis**: modelo de isolamento de dados entre organizações e unidades, papéis de usuário (SuperAdmin de plataforma para provisionamento v1, Admin da Organização/Unidade, Atendente) e regras de acesso;
3. **Pareamento de dispositivos desassistidos (Totem e TV de Salão) e PIN da Mesa**: fluxo de pareamento (código curto / QR / token persistente), revogação remota no Admin, renovação de sessão sem exigir login diário na TV/Totem e validação do PIN de 4 dígitos do **Atendente** na **Mesa**;
4. **Concorrência atômica e modo demonstração local**: como garantir `chamarProximo` atômico no servidor sobre `Passagens` + SWRR por escopo (**Unidade**/**Destino**), resync após queda de rede e convivência limpa entre o runtime conectado ao backend SaaS e o modo local multi-aba (`BroadcastChannel` + `localStorage`) para demonstração/treino offline.

## Answer

Arquitetura autossuficiente do **QFlow SaaS v1** fechada em consenso com o usuário (optando por stack própria em lugar de Supabase/BaaS externo):

### 1. Stack autossuficiente, Monorepo e Deploy (v1)
- **Backend e Banco**: backend próprio em **Node.js/TypeScript (`Fastify`) + PostgreSQL 16+ (`Drizzle ORM` + `postgres.js` + migrations SQL)** — zero Supabase, zero Convex, zero BaaS externo.
- **Monorepo (`pnpm workspaces`)**:
  - `apps/api`: servidor **Fastify** (Zod, cookies `HttpOnly`, rate-limit, Pino, graceful shutdown);
  - `apps/web`: SPA React + Vite + Tailwind + Zustand;
  - `packages/domain`: motor puro em TypeScript (máquina de 5 estados, balde de urgência **SLA** e **SWRR** sem dívida, testado em Vitest) reutilizado de forma idêntica pela API em produção e pelo modo `/demo`, garantindo zero divergência entre operação e treinamento;
  - `packages/contracts`: schemas Zod compartilhados da API REST e dos eventos SSE.
- **Empacotamento Docker e Deploy**: `Dockerfile` multi-stage + `docker-compose.yml` com **2 serviços essenciais** (`qflow-app`: API + SSE + assets estáticos do SPA; e `postgres`: PostgreSQL 16+ com rotina de backup `pg_dump`) atrás de proxy TLS com **HTTP/2** (Caddy/Nginx), hospedado no Brasil (`sa-east-1` / VPS nacional) e pronto para rodar *on-premise* em rede hospitalar fechada via `docker compose up`.

### 2. Multi-tenancy (`Organização → Unidade`), Papéis e Defesa em Profundidade
- **4 papéis humanos explícitos** (sem self-signup público no v1):
  1. `super_admin` (plataforma QFlow): provisiona **Organizações** (painel interno ou CLI) e gera convite de uso único (TTL 24h) para o primeiro `org_admin`;
  2. `org_admin`: gestão total de todas as **Unidades**, **Templates de Nicho**, usuários e **Dispositivos Pareados** da sua **Organização**;
  3. `unit_admin`: gestão restrita às **Unidades** atribuídas em `unidade_ids[]` (Dashboard Admin, **NOC Gerencial**, **Filas**, **Mesas**, **Expediente**, pareamento e **Atendentes** daquela **Unidade**);
  4. `attendant`: opera exclusivamente o **Painel da Mesa** nas **Unidades** atribuídas.
- **Isolamento em dupla camada**: middleware do Fastify valida `organizacao_id`, `unidade_ids` e `role` em toda rota **E** cada transação SQL executa `SET LOCAL app.organizacao_id = ...` protegido por **Row-Level Security (RLS) nativo do PostgreSQL** nas tabelas multi-tenant.
- **Sessões humanas**: hash de senha com `Argon2id`, **JWT curto (15 min) + Refresh Token rotativo em cookie `HttpOnly; Secure; SameSite=Lax`** persistido com hash no banco, permitindo revogação imediata no desligamento de funcionários.

### 3. Pareamento de Dispositivos, PIN de 4 dígitos e Celular do Usuário
- **Pareamento iniciado pelo Dispositivo Pareado (estilo Smart TV)** para **Totem**, **TV de Salão** e **Estação Compartilhada**:
  1. O dispositivo abre `/parear` e exibe código curto de **6 caracteres** sem ambiguidade visual (`0/O/1/I/L` excluídos, ex.: `K7M-4QP`, expiração **10 min**, rate-limit por IP);
  2. `org_admin` ou `unit_admin` digita o código no Dashboard Admin, escolhe o tipo (`tv`, `totem` ou `station`) e o apelido;
  3. O dispositivo recebe uma única vez seu `device_secret` persistente (armazenado apenas como hash SHA-256 no Postgres) + cookie `HttpOnly` de sessão com auto-renovação diária sem login humano.
  4. **Revogação remota instantânea**: revogar no Admin invalida o hash, dispara evento `device_revoked` fechando o stream SSE imediatamente e força o dispositivo a limpar credenciais e retornar a `/parear`.
- **Autenticação híbrida do Atendente na Mesa**:
  1. *Estação Compartilhada pareada (`station`) + PIN de 4 dígitos*: o **Atendente** seleciona sua **Mesa** e digita seu PIN de 4 dígitos (validado no servidor contra hash forte `Argon2id`/`scrypt` com salt individual, sem exigir e-mail corporativo), garantindo troca de turno em segundos com `atendente_id` fiel em `eventos_senha`. Aplica **trava anti-força-bruta de 5 minutos após 5 erros** com alerta no Admin/**NOC Gerencial**, acompanhada de ação em **1 clique para `unit_admin`/`org_admin` destravar imediatamente o bloqueio ou redefinir o PIN** no Dashboard Admin;
  2. *Conta Individual*: login padrão por e-mail/senha (ex.: consultório médico) operando diretamente sua **Mesa**.
- **Celular do Usuário ("Meu Acompanhamento", `/s/<token>`)**: acesso público sem cadastro via **token opaco de alta entropia** único da **Senha** (nunca sequencial), retornando estritamente a própria **Senha**/**Passagem** (posição estimada, **Mesa**/**Destino** chamado e alerta "Chegou a sua vez"), expirando automaticamente **2 horas** após a conclusão da jornada ou no encerramento do **Expediente**.

### 4. Realtime (REST + SSE HTTP/2), Concorrência Atômica e Resiliência
- **REST + SSE sobre HTTP/2**: mutações via `POST`/`PATCH` com validação Zod e header **`Idempotency-Key`** (impedindo emissão duplicada no **Totem** ou dupla chamada na **Mesa**); leitura em tempo real em **4 streams SSE segregados por privilégio** (`/stream/tv`, `/stream/station`, `/stream/noc`, `/stream/ticket/:token`) autenticados por cookie `HttpOnly` (ou ticket efêmero de 30s em cross-origin; token opaco no celular), com fan-out via `EventBus` + **`PostgreSQL LISTEN/NOTIFY`** (sem Redis obrigatório no v1).
- **Concorrência atômica em `chamarProximo`**: transação PostgreSQL trava **apenas a linha do escopo SWRR** (`SELECT ... FOR UPDATE` na **Unidade** na Etapa 1 e no **Destino** nas Etapas 2+) + `SELECT ... FOR UPDATE SKIP LOCKED` nas **Passagens** `esperando` elegíveis, executa `packages/domain` e grava `eventos_senha` atomicamente. Uma **Unidade** nunca bloqueia outra.
- **Relógio único de servidor**: todo cálculo de espera, **TMA** e **SLA** usa exclusivamente `NOW()` do PostgreSQL (enviando `server_now` no snapshot para offset visual local).
- **Queda de rede e telemetria**: **TV de Salão** mantém a última chamada congelada com indicador discreto de reconexão e executa **Snapshot-on-Reconnect** (backoff até 10s); **Totem** e **Painel da Mesa** exibem *"Sem conexão — reconectando..."* bloqueando escritas até reconectar para preservar a integridade da fila; heartbeat SSE a cada **20s** marca o **Dispositivo Pareado** como **Offline** no Admin/**NOC Gerencial** após **~45s** sem resposta.

### 5. Convivência Produção vs. Demonstração/Treinamento (`/demo`)
- **Ports & Adapters (`QueueTransport`)** abaixo do `useQueueStore`:
  - **`ApiRealtimeTransport` (Produção SaaS)**: 100% conectado ao backend Fastify + SSE, sem seed sintético, sem `+ Emitir Senha de Teste` e sem `Resetar cenário`;
  - **`LocalDemoTransport` (Rota `/demo`)**: roda `packages/domain` localmente com `localStorage` + `BroadcastChannel` (Split-Screen 2x2, sincronização multi-aba offline, seletor dos 3 **Templates de Nicho**, `+ Emitir Senha de Teste` e `Resetar cenário`) para demonstração e treinamento de atendentes sem tocar no banco de produção.

### Artefatos atualizados e criados
- [GLOSSARY.md](../../../GLOSSARY.md) (inclusão de **Dispositivo Pareado**)
- [ADR 0004 — Backend autossuficiente em Node/Fastify + PostgreSQL com RLS nativo, SSE e Pareamento Próprio](../../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md)
