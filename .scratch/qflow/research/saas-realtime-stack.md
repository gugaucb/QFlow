# Pesquisa de Stack SaaS, Realtime e Pareamento de Telas — QFlow v1

> **Escopo:** Comparação técnica baseada em documentação primária oficial das alternativas de backend e realtime para o **QFlow** (SaaS multi-tenant de fila virtual para clínicas médicas com frontend React + Vite + Tailwind + Zustand).

---

## 1. Recomendação Arquitetural Executiva

**Recomendação principal para o QFlow SaaS v1:** **Supabase** (PostgreSQL + RLS + Auth com Custom Access Token Hook + Edge Functions + RPC PL/pgSQL com `FOR UPDATE SKIP LOCKED` + Realtime **Private Broadcast via Database Triggers** + **Snapshot-on-Reconnect** no Zustand).

### Por que o Supabase vence para o v1 do QFlow
1. **Concorrência atômica de nível bancário sem infra extra:** A operação `chamarProximo` exige simultaneamente evitar duas **Mesas** puxando a mesma **Senha** e preservar o ponteiro do ciclo de pesos e boost de **SLA** da **Unidade**. Uma função RPC transacional em PostgreSQL usando `SELECT ... FOR UPDATE SKIP LOCKED` combinado com lock de linha no estado do ciclo da **Unidade** resolve isso em microssegundos, dentro do próprio banco ([PostgreSQL `SELECT`](https://www.postgresql.org/docs/current/sql-select.html), [Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html)).
2. **Isolamento hierárquico nativo (`Clínica → Unidade`):** Usuários humanos (**Admin**, **Atendente**) usam Supabase Auth + **Custom Access Token Hook** para injetar `clinica_id`, `unidade_ids` e `role` no JWT, permitindo políticas RLS O(1) sem subqueries repetidas ([Custom Access Token Hook](https://supabase.com/docs/guides/auth/custom-access-token-hook)). Dispositivos desassistidos (**Totem**, **TV de Salão**) recebem um JWT dedicado (assinado via Signing Keys / Edge Function no pareamento por código) acoplado a `supabase.realtime.setAuth()` e validado via RLS em `realtime.messages` ([JWT Signing Keys](https://supabase.com/docs/guides/auth/jwts), [Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization)).
3. **Realtime escalável evitando o gargalo de `postgres_changes`:** Em vez de `postgres_changes` (single-threaded na WAL, não recomendado acima de ~1.000 assinantes concorrentes), usar **Broadcast a partir de triggers do Postgres** (`realtime.broadcast_changes()`) em canais privados (`private: true`) com **Broadcast Replay** (retenção de 72h, até 25 mensagens) somado a **Snapshot-on-Reconnect** no Zustand garante zero perda de estado em quedas de Wi-Fi ([Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes), [Broadcast](https://supabase.com/docs/guides/realtime/broadcast), [Realtime Limits](https://supabase.com/docs/guides/realtime/limits)).
4. **Economia previsível e baixo lock-in:** O plano Pro custa **\$25/mês** com 100.000 MAUs, 500 conexões Realtime simultâneas (suficiente para dezenas de **Unidades** ativas em paralelo antes do add-on de \$10 por 1.000 conexões) e 5M de mensagens/mês ([Supabase Pricing](https://supabase.com/pricing)). O núcleo de dados e transações fica em **PostgreSQL padrão**, preservando portabilidade caso o QFlow migre futuramente para um backend dedicado.

**Quando preferir alternativas:**
- **Backend Node/TS dedicado (Hono/Fastify + Postgres):** Escolha se o QFlow precisar de integrações síncronas complexas com sistemas legados locais (HL7/FHIR), regras de negócio muito extensas difíceis de manter em PL/pgSQL, ou se ultrapassar dezenas de milhares de conexões WebSocket permanentes onde o custo por conexão/mensagem em PaaS gerenciado compensar infra própria.
- **Convex:** Excelente DX reativa e OCC serializável, mas exige hospedar emissor JWT/JWKS próprio para pareamento sem OIDC ou passar tokens manualmente em cada query/mutation, além de impor alto lock-in de modelo de dados e cobrança por assento de dev (\$25/dev/mês no Pro) ([Convex Pricing](https://www.convex.dev/pricing), [Custom JWT](https://docs.convex.dev/auth/advanced/custom-jwt)).
- **Firebase (Firestore / RTDB):** Menos indicado para o QFlow — transações client-side no Firestore não suportam queries dinâmicas arbitrárias sem Cloud Functions, `createCustomToken()` expira em 1h exigindo fluxo de troca/persistência, e a cobrança por leitura de documentos em listeners de múltiplas **TVs de Salão** e **NOC Gerencial** gera custo imprevisível ([Firestore Transactions](https://firebase.google.com/docs/firestore/manage-data/transactions), [Firebase Pricing](https://firebase.google.com/docs/pricing)).

---

## 2. Matriz Comparativa Geral

| Dimensão | Supabase (Postgres + Auth + Realtime + RPC/Edge) | Backend Node/TS Dedicado (Fastify/Hono + Postgres + WS/SSE) | Convex | Firebase (Firestore + Auth / RTDB) |
| :--- | :--- | :--- | :--- | :--- |
| **Isolamento Multi-tenant (`Clínica → Unidade`)** | RLS nativo no Postgres + Custom Claims no JWT via Hook | Middleware HTTP/WS no servidor + filtro obrigatório nas queries (ou RLS com `SET LOCAL`) | Verificação imperativa em cada `query`/`mutation` via `ctx.auth.getUserIdentity()` | Firestore Security Rules (`request.auth.token` claims); `get()` extra gera cobrança de leitura |
| **Pareamento de Dispositivos (Totem / TV)** | Código curto trocado via Edge Function por JWT assinado (JWKS) + `realtime.setAuth()` (evitar Anonymous Sign-In puro) | Token opaco de longa duração (hash no Postgres) emitido no pareamento e revogável instantaneamente | Custom JWT exige endpoint JWKS externo, ou validação manual de `deviceToken` passado como argumento | `createCustomToken()` (expira em 1h) trocado por `signInWithCustomToken()` com Refresh Token persistente |
| **Atomicidade em `chamarProximo`** | RPC `SECURITY DEFINER` com `FOR UPDATE SKIP LOCKED` + lock na linha de estado da `Unidade` | Transação Postgres (`pg`/`postgres.js`) com `FOR UPDATE SKIP LOCKED` + lock na linha da `Unidade` | `mutation` ACID com isolamento serializável via **OCC** (retry automático em conflito; limite 1s / 1 MiB) | `runTransaction()` serializável (leituras antes de escritas; sem query dinâmica no client SDK → exige Cloud Function ou doc índice) |
| **Confiabilidade Realtime & Queda de Wi-Fi** | WebSocket com heartbeat **25s**, backoff configurável, Broadcast Replay (72h / max 25 msgs) + Snapshot-on-Reconnect | Controle total: SSE (`EventSource` + `Last-Event-ID` nativo) ou WS (`ws`); escala horizontal exige Redis ou `LISTEN/NOTIFY` (< 8.000 bytes) | WebSocket gerenciado pelo `ConvexReactClient` com reconexão e resync automático de todas as `useQuery` | Listeners `onSnapshot` / RTDB com reconexão automática e cache offline local |
| **Custo Inicial SaaS** | Free (\$0, 200 conn) / **Pro \$25/mês** (500 conn, 5M msgs, 100k MAU, 8 GB DB) | VPS/PaaS + Postgres gerenciado (~\$15–\$40/mês) + tempo de engenharia de auth/realtime | Free/Starter (\$0, 1k sessões, 1M calls) / **Pro \$25/dev/mês** (10k sessões, 25M calls) | Spark (\$0, 50k reads/dia; RTDB cap 100 conn) / **Blaze** (pay-as-you-go por leituras/escritas) |
| **Vendor Lock-in** | Baixo-médio (Postgres padrão; Realtime/Auth portáveis ou self-hostable) | Mínimo (HTTP, Postgres, WS/SSE padrão) | Alto (runtime e DB proprietários; open-source self-hosted com limite padrão de 16 conc.) | Alto (NoSQL, Security Rules e SDKs proprietários) |
| **Fit React + Vite + Zustand** | Alto (`@supabase/supabase-js` alimenta stores Zustand via Broadcast + RPC) | Alto (fetch/React Query + WebSocket/SSE alimentando Zustand) | Médio-alto (`useQuery` sobrepõe parcialmente o papel de cache do Zustand) | Médio (listeners acoplados ao ciclo de vida React/Zustand) |

---

## 3. Análise Detalhada por Critério

### 3.1 Isolamento Multi-tenant (`Clínica → Unidade`) e Pareamento de Dispositivos

#### A. Supabase
- **Usuários humanos (`Admin`, `Atendente`):**
  - Autenticação padrão via Supabase Auth. Um **Custom Access Token Hook** (função Postgres registrada em `Authentication -> Hooks`) intercepta a emissão/renovação do JWT e injeta `clinica_id`, `unidade_ids` e `role` diretamente nos claims ([Custom Access Token Hook](https://supabase.com/docs/guides/auth/custom-access-token-hook)).
  - Políticas de Row-Level Security (RLS) leem `(auth.jwt() ->> 'clinica_id')::uuid` sem precisar fazer `JOIN` em tabelas de membros a cada leitura, mantendo alta performance e isolamento estrito entre **Clínicas** e **Unidades**.
- **Dispositivos de longa duração (`Totem`, `TV de Salão`):**
  - **Por que NÃO usar apenas Anonymous Sign-Ins:** O login anônimo do Supabase cria um usuário em `auth.users` com claim `is_anonymous: true` ([Anonymous Sign-Ins](https://supabase.com/docs/guides/auth/auth-anonymous-sign-ins)), mas a documentação alerta explicitamente que contas anônimas **não sobrevivem a limpeza de dados do navegador, troca de dispositivo ou sign-out**. Em uma TV com navegador embarcado ou Totem reiniciado, isso quebraria o pareamento.
  - **Ciclo de tokens:** Access tokens (JWT) têm vida curta (5 min a 1h) e refresh tokens são de **uso único com rotação** ([JWTs](https://supabase.com/docs/guides/auth/jwts), Auth Session docs). Além disso, ao revogar uma sessão globalmente, access tokens já emitidos continuam válidos até seu `exp` expirar, a menos que verificados no banco.
  - **Padrão recomendado no Supabase:**
    1. O **Admin** gera no **NOC Gerencial** um código de pareamento de curta duração (ex.: 6 dígitos, válido por 10 min) vinculado a `(clinica_id, unidade_id, tipo_dispositivo)`.
    2. A **TV de Salão** ou **Totem** envia o código para uma **Edge Function** (`parear-dispositivo`), que registra o dispositivo em `dispositivos_pareados`, gera um `device_secret` opaco de longa duração (armazenado com hash no banco e retornado ao dispositivo para persistência local) e emite um JWT assinado com a **Signing Key** do projeto ([JWT Signing Keys](https://supabase.com/docs/guides/auth/jwt-signing-keys)) contendo `role: 'authenticated'`, `clinica_id`, `unidade_id`, `device_id` e `device_type: 'tv' | 'totem'`.
    3. Sempre que o JWT curto expirar (ou o dispositivo reiniciar após dias desligado), o cliente troca automaticamente seu `device_secret` na Edge Function por um novo JWT fresco (que falha imediatamente se `dispositivos_pareados.revogado_em IS NOT NULL`) e injeta o token no cliente Realtime via `supabase.realtime.setAuth(jwt)` ([Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization)).
    4. Nas políticas RLS de `realtime.messages` e das tabelas (`senhas`, `filas`), `device_type = 'tv'` só tem `SELECT` no canal `unidade:<id>:tv` (jamais acessa o canal privado do **NOC Gerencial**), e `device_type = 'totem'` só executa a RPC de emissão de **Senha** na sua `unidade_id`.

#### B. Backend Node/TS Dedicado (Fastify / Hono + Postgres)
- **Usuários humanos:** JWT ou sessão em cookie `HttpOnly` validada por middleware do Fastify/Hono, extraindo `clinica_id` e `unidade_ids`.
- **Dispositivos:** Suporte nativo e direto a **tokens opacos de longa duração** (`qflow_dev_...`) armazenados como hash SHA-256 em `dispositivos_pareados`. Não há limitação de expiração de 1h no token do dispositivo nem dependência de rotação de refresh token de sessão de usuário: basta enviar o token na abertura da conexão (cookie `HttpOnly` gravado no pareamento para `EventSource`/WS no mesmo domínio, ou ticket efêmero de handshake WS). Revogação é imediata ao fechar o socket ativo quando o **Admin** revoga o dispositivo.

#### C. Convex
- **Usuários humanos:** Suporte nativo a OIDC (Clerk, Auth0, WorkOS) ou Convex Auth; `ctx.auth.getUserIdentity()` identifica o usuário nas funções ([Custom JWT](https://docs.convex.dev/auth/advanced/custom-jwt)).
- **Dispositivos:** O Convex aceita **Custom JWT** em `convex/auth.config.ts`, porém exige que o token tenha `kid`, `alg`, `typ`, `sub`, `iss`, `exp`, `iat` e seja validável via um **endpoint JWKS (`RS256`)** externo ([Custom JWT](https://docs.convex.dev/auth/advanced/custom-jwt)). Sem um servidor próprio servindo JWKS, o pareamento de Totem/TV recai em passar um `deviceToken` como parâmetro explícito em toda `query` e `mutation` — o que funciona, mas transfere 100% da responsabilidade de checagem multi-tenant para o código de cada handler, sem uma barreira declarativa equivalente ao RLS.

#### D. Firebase (Firestore / RTDB)
- **Usuários humanos e Dispositivos:** O Admin SDK gera Custom Tokens via `createCustomToken(uid, claims)` (hard-coded para expirar em **1 hora**, [Create Custom Tokens](https://firebase.google.com/docs/auth/admin/create-custom-tokens)), que o Totem/TV troca uma única vez via `signInWithCustomToken()`. O SDK passa então a manter um **Refresh Token persistente** localmente, renovando o ID Token de 1h automaticamente em segundo plano até revogação explícita via `revokeRefreshTokens()`.
- **Multi-tenancy:** Regras do Firestore (`allow read: if request.auth.token.unidade_id == resource.data.unidade_id`) funcionam bem para dados planos, mas consultas relacionais entre documentos via `get()` dentro de Security Rules **consomem e cobram operações extras de leitura** ([Firestore Security Rules](https://firebase.google.com/docs/firestore/security/get-started), [Firestore Pricing](https://firebase.google.com/docs/pricing)).

---

### 3.2 Concorrência Atômica na Operação `chamarProximo`

O requisito crítico do QFlow não é apenas "não chamar duas vezes a mesma **Senha**", mas também **respeitar o ciclo de pesos entre Filas** e o **impulso de SLA** quando duas **Mesas** clicam simultaneamente na mesma **Unidade**.

#### A. PostgreSQL (Supabase RPC ou Backend Node/TS)
A documentação do PostgreSQL define exatamente a primitiva necessária para filas concorrentes em [`SELECT ... FOR UPDATE SKIP LOCKED`](https://www.postgresql.org/docs/current/sql-select.html) e [Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html):
- `FOR UPDATE` trava as linhas selecionadas contra alterações/leituras bloqueantes até o `COMMIT` ou `ROLLBACK`.
- `SKIP LOCKED` faz transações concorrentes omitirem linhas já travadas em vez de ficarem paradas esperando.
- **Armadilha sutil no QFlow:** Se duas **Mesas** usarem apenas `SKIP LOCKED` na tabela `senhas` sem serializar a leitura/avanço do ponteiro de pesos da **Unidade**, ambas poderiam escolher a mesma **Fila** do ciclo (ex.: consumindo 2 senhas seguidas da Fila Prioritária quando o peso era 1).
- **Padrão correto (100% atômico em transação única):**
  1. Travar apenas o estado de escalonamento da **Unidade** (`SELECT ... FROM unidade_estado_chamada WHERE unidade_id = p_unidade_id FOR UPDATE`). Isso serializa chamadas **apenas dentro da mesma Unidade** (outras **Unidades** e **Clínicas** não sofrem bloqueio algum).
  2. Avaliar elegibilidade das **Filas** atribuídas à `p_mesa_id`: verificar primeiro **Senhas** com **SLA** estourado (se aplicável à regra de impulso) ou aplicar o próximo passo do ciclo de pesos.
  3. Selecionar a próxima **Senha** aguardando com `FOR UPDATE SKIP LOCKED LIMIT 1` (proteção adicional contra workers de cancelamento/pulo concorrentes).
  4. Atualizar `senhas` (`status = 'chamada'`, `mesa_id = p_mesa_id`, `chamada_em = now()`), atualizar `unidade_estado_chamada` (novo índice/contadores do ciclo) e retornar a **Senha** no `COMMIT`.
- **Diferença Supabase vs. Node/TS:** No Supabase isso roda via RPC PL/pgSQL (`supabase.rpc('chamar_proximo', ...)`) com zero round-trip de rede entre queries; no Node/TS roda dentro de `BEGIN ... COMMIT` via `pg`/`postgres.js` com lógica em TypeScript (mais fácil de testar unitariamente, porém com múltiplos round-trips Node ↔ Postgres por chamada, mitigáveis por pool local na mesma região).

#### B. Convex
- Todas as `mutation` executam em **isolamento serializável ACID** usando **Optimistic Concurrency Control (OCC)** ([OCC Docs](https://docs.convex.dev/database/advanced/occ)).
- Se a Mesa 1 e a Mesa 2 executarem `chamarProximo` simultaneamente na mesma **Unidade**, ambas lerão o mesmo documento `unidade_estado_chamada` e a mesma **Senha** candidata; a segunda a commitar detectará conflito de escrita no conjunto de leitura e o Convex fará **rollback automático e reexecução transparente** com os novos dados commitados.
- **Limitações documentadas:** Mutação tem limite de **1 segundo de execução e 1 MiB de tamanho de transação** ([OCC Docs](https://docs.convex.dev/database/advanced/occ)). Para uma clínica (poucas chamadas por segundo por Unidade), a taxa de conflito é baixíssima e o OCC funciona muito bem — desde que o estado de leitura seja escopado por `Unidade` (nunca um documento global compartilhado entre clínicas).

#### C. Firebase Firestore
- `runTransaction()` oferece isolamento serializável por timestamp de commit e retry automático em contenção, com erro `ABORTED` após esgotar tentativas ([Firestore Transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)).
- **Restrição severa:** No Firestore, **todas as leituras devem ocorrer antes de qualquer escrita**, e os **SDKs de cliente Web/Mobile não executam queries arbitrárias dentro de `runTransaction()`** (apenas leituras por referência direta de documento, enquanto queries em transação exigem Admin SDK no servidor, ex.: Cloud Function). Logo, `chamarProximo` no Firebase exigiria ou uma Cloud Function HTTP (adicionando cold start e custo de Functions) ou manter listas/filas desnormalizadas em um único documento por **Unidade** (arriscando o limite de 1 MiB por documento e contenção de escrita em horários de pico).

---

### 3.3 Confiabilidade Realtime, Heartbeats e Recuperação de Wi-Fi em TVs e Totens

#### A. Supabase Realtime
- **Por que `Broadcast` via Database Triggers e NÃO `postgres_changes`:**
  - `postgres_changes` consome a replicação lógica (WAL) do Postgres em **uma única thread** para garantir ordenação estrita, criando gargalo sob picos de escrita ou acima de ~1.000 assinantes simultâneos ([Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes)). Além disso, se o payload de alteração exceder **1.024 KB**, colunas > 64 bytes são omitidas ([Realtime Limits](https://supabase.com/docs/guides/realtime/limits)).
  - A recomendação oficial do Supabase para escala é usar **Broadcast a partir do banco** (`realtime.broadcast_changes()` ou `realtime.send()` em triggers) sobre **canais privados (`private: true`)** protegidos por RLS em `realtime.messages` ([Broadcast](https://supabase.com/docs/guides/realtime/broadcast), [Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization)).
- **Heartbeats e Reconexão:**
  - O protocolo mantém a conexão viva via heartbeat no tópico `phoenix` — o padrão documentado de `heartbeatIntervalMs` é **25.000 ms (25s)**, e `reconnectAfterMs` aceita função de backoff exponencial configurável no `createClient` ([Realtime Limits](https://supabase.com/docs/guides/realtime/limits), [Subscribe JS Reference](https://supabase.com/docs/reference/javascript/subscribe)).
  - O callback de `.subscribe((status, err) => ...)` reporta explicitamente `SUBSCRIBED`, `CHANNEL_ERROR`, `TIMED_OUT` e `CLOSED`.
- **Broadcast Replay & Lacuna em quedas longas:**
  - Canais privados suportam **Broadcast Replay** (`config.broadcast.replay: { since, limit }`), recuperando eventos persistidos em `realtime.messages` por até **72 horas**, porém limitados a **no máximo 25 mensagens por requisição** ([Broadcast](https://supabase.com/docs/guides/realtime/broadcast), [Realtime Limits](https://supabase.com/docs/guides/realtime/limits)).
  - **Consequência arquitetural para TVs de Salão e Totens:** Se uma TV perder Wi-Fi por 2 horas numa clínica movimentada, 25 mensagens de replay podem não cobrir todas as chamadas perdidas, ou um evento de limpeza/cancelamento pode ter ficado para trás. Portanto, o cliente Zustand **deve executar um Snapshot-on-Reconnect** (uma chamada RPC `get_estado_unidade`) toda vez que o status voltar para `SUBSCRIBED` após uma queda (`CHANNEL_ERROR`/`TIMED_OUT`/`CLOSED`) ou evento `window.online`.

#### B. Backend Node/TS Dedicado (Fastify / Hono + WS / SSE)
- **SSE (`EventSource`):** A especificação WHATWG do `EventSource` define reconexão automática nativa com diretiva `retry:` (ms), rastreamento de `id:` de evento e envio automático do header `Last-Event-ID` na reconexão HTTP ([WHATWG Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html)). Hono (`streamSSE`, [Hono Streaming](https://hono.dev/docs/helpers/streaming)) e Fastify (`@fastify/sse`, [Fastify SSE](https://github.com/fastify/sse)) suportam isso nativamente. Ideal para **TV de Salão** (fluxo apenas servidor → TV). Limitação: `EventSource` nativo não envia header `Authorization` customizado (exige cookie `HttpOnly` no mesmo domínio ou token na URL).
- **WebSockets:** `@fastify/websocket` ([Fastify WebSocket](https://github.com/fastify/fastify-websocket)) ou `upgradeWebSocket` no Hono ([Hono WebSocket](https://hono.dev/docs/helpers/websocket)). Permite ping/pong explícito e telemetria bidirecional, mas o cliente precisa implementar toda a máquina de estados de reconexão, backoff, heartbeat e snapshot.
- **Infraestrutura e timeouts:**
  - Se rodar em serverless/containers gerenciados como **Google Cloud Run**, WebSockets têm timeout máximo rígido de **60 minutos (3.600s)** — após 1h o servidor derruba o socket e o cliente precisa reconectar ([Cloud Run WebSockets](https://cloud.google.com/run/docs/triggering/websockets)).
  - Se escalar para >1 instância Node, é obrigatório sincronizar fan-out via **Redis Pub/Sub** ou **`LISTEN/NOTIFY` do Postgres** — lembrando que `NOTIFY` tem limite padrão de **8.000 bytes** de payload, exigindo enviar apenas o ID/tipo do evento e buscar o estado no banco ([PostgreSQL `NOTIFY`](https://www.postgresql.org/docs/current/sql-notify.html)).

#### C. Convex e Firebase
- **Convex:** `ConvexReactClient` mantém um WebSocket persistente com reconexão automática e re-execução transparente de todas as assinaturas `useQuery` ativas no servidor após queda de Wi-Fi, garantindo que a **TV de Salão** receba sempre o **estado completo consistente** sem lógica manual de replay ou snapshot ([Convex React Client](https://docs.convex.dev/client/react)).
- **Firebase:** Listeners `onSnapshot` (Firestore) e `.on('value')` (RTDB) reconectam automaticamente ao restaurar rede e sincronizam o delta do servidor.

---

### 3.4 Custo Operacional, Quotas, Lock-in e Fit com React + Vite + Tailwind + Zustand

#### Comparativo de Quotas e Preços (Fontes Primárias)

1. **Supabase** ([Supabase Pricing](https://supabase.com/pricing), [Realtime Limits](https://supabase.com/docs/guides/realtime/limits), [Functions Limits](https://supabase.com/docs/guides/functions/limits)):
   - **Free (\$0):** 200 conexões Realtime simultâneas, 100 msg/s, 2M mensagens/mês, payload Broadcast 256 KB, Edge Functions max 150s wall-clock. (Projetos Free pausam por inatividade — inviável para produção).
   - **Pro (\$25/mês por org):** Inclui \$10 de crédito de compute (cobre 1 instância Micro: 1 GB RAM, shared CPU), **100.000 MAUs**, **8 GB disco**, **250 GB egress**, **500 conexões Realtime simultâneas** (escalável até 10.000+ com add-on de **\$10 por 1.000 conexões de pico**), **500 msg/s** (Team/Enterprise 2.500+ msg/s), **5M mensagens/mês** (**\$2,50 por 1M adicional**), payload Broadcast 3.000 KB. Edge Functions: **\$2 por 1M invocações** excedentes (2s CPU, 400s wall-clock no Pro, 256 MB RAM).
   - **Projeção QFlow:** Uma **Unidade** média (1 Totem + 2 TVs + 4 Mesas + 1 NOC = **8 conexões simultâneas**). No Pro (\$25/mês), **500 conexões comportam ~60 Unidades operando simultaneamente**. Se cada atendimento gerar ~4 eventos (emitir, chamar, iniciar/concluir, atualizar NOC) entregues a 8 listeners (= ~36 msgs Realtime por Senha), 5M mensagens/mês cobrem **~138.000 Senhas/mês** dentro da franquia base.

2. **Convex** ([Convex Pricing](https://www.convex.dev/pricing), [Convex Limits](https://docs.convex.dev/production/state/limits)):
   - **Free / Starter (\$0 base):** Tier S16 — 1.000 sessões concorrentes, 16 queries concorrentes, 64 actions concorrentes, 0,5 GB DB, 1M function calls/mês, 1 GB egress (Starter cobra excedentes em pay-as-you-go).
   - **Professional (\$25/desenvolvedor/mês):** Tier S256 — 10.000 sessões concorrentes, 256 queries concorrentes, 512 actions concorrentes, 50 GB DB (\$0,20/GB extra), 25M function calls/mês (\$2/1M extra), 50 GB egress (\$0,12/GB extra) + fator regional 1,3x fora dos EUA.
   - **Atenção:** No modelo reativo do Convex, cada `mutation` que altera a fila re-executa as `useQuery` assinadas em todos os clientes daquela **Unidade**, contando como chamadas de função/DB I/O. Para um time pequeno (1–2 devs), \$25–\$50/mês é competitivo, mas cresce com número de desenvolvedores e lock-in de runtime.

3. **Firebase** ([Firebase Pricing](https://firebase.google.com/docs/pricing), [Firestore Quotas](https://firebase.google.com/docs/firestore/quotas), [RTDB Limits](https://firebase.google.com/docs/database/usage/limits)):
   - **Firestore Spark (Free):** 1 GiB storage, 50k leituras/dia, 20k escritas/dia, 20k deletes/dia (1 DB gratuito por projeto).
   - **Firestore Blaze:** Pay-as-you-go por 100k leituras/escritas/deletes + storage + egress. **Risco para o QFlow:** Se o **NOC Gerencial** e múltiplas **TVs de Salão** mantiverem `onSnapshot` em coleções de **Senhas** do dia inteiro, ou reconectarem frequentemente sem cache persistente, o volume de leituras faturadas cresce quadraticamente com o número de telas abertas.
   - **RTDB:** Spark tem hard cap de **100 conexões simultâneas**. Blaze sobe para **200.000 conexões simultâneas**, cobrando \$5/GB armazenado e \$1/GB baixado — barato para estado simples de painel, mas péssimo para queries relacionais do **NOC Gerencial** e histórico de **SLA**.

4. **Backend Node/TS Dedicado:**
   - Custo de infra previsível (ex.: container + Postgres gerenciado entre \$15 e \$50/mês sem cobrança por conexão WebSocket até o limite de memória/sockets da VM), porém **alto custo oculto de engenharia no v1**: implementar Auth, RBAC, fluxo de pareamento, heartbeats, backoff, fan-out Pub/Sub e snapshot resync do zero.

#### Fit com React + Vite + Tailwind + Zustand
- **Supabase + Zustand** forma uma combinação limpa e idiomática:
  - A store Zustand (`useQueueStore`) mantém o estado normalizado da **Unidade** (filas, última senha chamada, histórico recente da TV, alertas de **SLA**).
  - Um serviço fino (`realtimeSync.ts`) gerencia a assinatura no canal privado `unidade:<id>` e, a cada evento de Broadcast ou transição para `SUBSCRIBED`, atualiza ou hidrata a store Zustand via RPC `get_estado_unidade` — sem acoplar lógica de banco dentro de componentes React.
  - Em contraste, o Convex já fornece `useQuery` reativo acoplado ao `ConvexProvider`, tornando parte do Zustand redundante ou obrigando a sincronizar manualmente hooks React com a store.

---

## 4. Desenho Recomendado para o QFlow v1 (Supabase)

1. **Banco & Concorrência (PostgreSQL):**
   - Tabelas isoladas por `clinica_id` e `unidade_id` com índices compostos `(unidade_id, status, fila_id, criada_em)`.
   - RPCs `SECURITY DEFINER` para operações críticas: `emitir_senha`, `chamar_proximo` (`FOR UPDATE` no ciclo da **Unidade** + `FOR UPDATE SKIP LOCKED` na **Senha**), `finalizar_atendimento` e `get_estado_unidade`.
2. **Auth & Pareamento:**
   - **Admin / Atendente:** Supabase Auth + `custom_access_token_hook` injetando `clinica_id`, `unidade_ids` e `role` no JWT.
   - **Totem / TV de Salão:** Código curto criado no **NOC Gerencial** → Edge Function `pair-device` cria registro em `dispositivos_pareados`, devolve `device_secret` persistido no dispositivo e assina JWT com escopo restrito (`device_type: 'tv' | 'totem'`) usando as chaves de assinatura do projeto; renovação automática na inicialização ou antes do `exp` via Edge Function `refresh-device-token` + `supabase.realtime.setAuth(jwt)`.
3. **Realtime Resiliente:**
   - Trigger `AFTER INSERT OR UPDATE ON senhas` chama `realtime.broadcast_changes()` para tópicos privados segregados: `unidade:<id>:tv` (payload mínimo público: número da **Senha**, **Mesa** de destino, últimas chamadas) e `unidade:<id>:noc` (indicadores completos de **SLA** e ocupação das **Mesas**).
   - Políticas RLS em `realtime.messages` restringem `SELECT` por `clinica_id`, `unidade_id` e `device_type` do JWT.
   - Cliente configurado com `heartbeatIntervalMs: 25000`, `reconnectAfterMs` com backoff capado em 10s, **Broadcast Replay** (`since` da última mensagem recebida, `limit: 25`) + **Snapshot-on-Reconnect** via `get_estado_unidade` sempre que `status === 'SUBSCRIBED'` após desconexão ou evento `online` do navegador.

---

## 5. Referências Primárias

- **Supabase Realtime Limits:** https://supabase.com/docs/guides/realtime/limits
- **Supabase Realtime Broadcast:** https://supabase.com/docs/guides/realtime/broadcast
- **Supabase Realtime Postgres Changes:** https://supabase.com/docs/guides/realtime/postgres-changes
- **Supabase Realtime Authorization:** https://supabase.com/docs/guides/realtime/authorization
- **Supabase JS `subscribe()` Reference:** https://supabase.com/docs/reference/javascript/subscribe
- **Supabase Auth Custom Access Token Hook:** https://supabase.com/docs/guides/auth/custom-access-token-hook
- **Supabase Auth JWTs & Signing Keys:** https://supabase.com/docs/guides/auth/jwts / https://supabase.com/docs/guides/auth/jwt-signing-keys
- **Supabase Auth Anonymous Sign-Ins:** https://supabase.com/docs/guides/auth/auth-anonymous-sign-ins
- **Supabase Edge Functions Limits:** https://supabase.com/docs/guides/functions/limits
- **Supabase Pricing:** https://supabase.com/pricing
- **PostgreSQL `SELECT` (`FOR UPDATE` / `SKIP LOCKED`):** https://www.postgresql.org/docs/current/sql-select.html
- **PostgreSQL Explicit Locking:** https://www.postgresql.org/docs/current/explicit-locking.html
- **PostgreSQL `NOTIFY` / `LISTEN`:** https://www.postgresql.org/docs/current/sql-notify.html / https://www.postgresql.org/docs/current/sql-listen.html
- **Hono WebSocket & Streaming Helpers:** https://hono.dev/docs/helpers/websocket / https://hono.dev/docs/helpers/streaming
- **Fastify Ecosystem (`@fastify/websocket`, `@fastify/sse`):** https://fastify.dev/ecosystem/ / https://github.com/fastify/fastify-websocket / https://github.com/fastify/sse
- **WHATWG Server-Sent Events (`EventSource` & `Last-Event-ID`):** https://html.spec.whatwg.org/multipage/server-sent-events.html
- **Google Cloud Run WebSockets:** https://cloud.google.com/run/docs/triggering/websockets
- **Convex OCC Transactions:** https://docs.convex.dev/database/advanced/occ
- **Convex Limits:** https://docs.convex.dev/production/state/limits
- **Convex Custom JWT Auth:** https://docs.convex.dev/auth/advanced/custom-jwt
- **Convex React Client:** https://docs.convex.dev/client/react
- **Convex Pricing:** https://www.convex.dev/pricing
- **Firebase Firestore Transactions:** https://firebase.google.com/docs/firestore/manage-data/transactions
- **Firebase Firestore Security Rules:** https://firebase.google.com/docs/firestore/security/get-started
- **Firebase Firestore Quotas:** https://firebase.google.com/docs/firestore/quotas
- **Firebase Auth Custom Tokens:** https://firebase.google.com/docs/auth/admin/create-custom-tokens
- **Firebase Realtime Database Limits:** https://firebase.google.com/docs/database/usage/limits
- **Firebase Pricing:** https://firebase.google.com/docs/pricing
