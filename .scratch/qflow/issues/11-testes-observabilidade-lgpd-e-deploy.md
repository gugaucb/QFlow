# Estratégia de Testes, Observabilidade, Privacidade (LGPD) e Deploy em Produção

Type: grilling
Status: resolved
Blocked by: 03, 05, 10

## Question

Fechar a estratégia completa de qualidade, operação e publicação em produção do **QFlow SaaS v1**, com base no motor de domínio ([Modelo de Domínio, Motor de Filas, Priorização e SLA](./03-dominio-motor-de-filas-e-sla.md)), na arquitetura autossuficiente ([Arquitetura SaaS Multi-Tenant, Realtime e Pareamento de Dispositivos](./05-arquitetura-saas-multitenant-realtime-pareamento.md)) e no contrato fechado em [Contrato de Dados, Schema PostgreSQL/Drizzle, API REST e Streams SSE](./10-contrato-de-dados-schema-api-e-streams-sse.md):
1. **Pirâmide de testes e garantias de correção**: testes unitários/property-based de `packages/domain` (5 estados, balde de urgência SLA com precedência legal, SWRR sem dívida, virada de expediente), testes de integração contra PostgreSQL real (concorrência de `chamarProximo` com `FOR UPDATE SKIP LOCKED`, 2 índices únicos parciais de `Passagem`, `Idempotency-Key` 24h, isolamento multi-tenant via RLS com `qflow_app` `NOBYPASSRLS` e funções `SECURITY DEFINER`, `pin_lookup_hmac` + trava de 5 erros) e testes E2E essenciais (Totem → Celular `/s/<token>` → Painel da Mesa → TV de Salão com LGPD → NOC Gerencial → `/demo` Split-Screen 2x2);
2. **Observabilidade e telemetria operacional**: logs estruturados (`Pino` com `request_id`, `organizacao_id`, `unidade_id`, redação de PIN/tokens/senhas), healthchecks (`/healthz`, `/readyz`), monitoramento de conexões SSE ativas, lag do `LISTEN/NOTIFY` e alertas operacionais de **Dispositivos Pareados** offline (`> 45s`);
3. **Verificação prática de privacidade (LGPD) e segurança**: matriz de vazamento zero na **TV de Salão** (wire SSE + voz), expiração e nulificação de `token_publico`, headers de segurança (`CSP`, `HSTS`, cookies `HttpOnly`), rate-limiting por rota (`/u/:slug`, `/parear`, `/auth/login`, `entrar-pin`) e rastreabilidade em `auditoria_plataforma`;
4. **Empacotamento Docker e checklist de deploy SaaS / On-Premise**: `Dockerfile` multi-stage + `docker-compose.yml` (2 serviços `qflow-app` + `postgres` atrás de Caddy/Nginx com HTTP/2 e `proxy_buffering off` para SSE), variáveis de ambiente obrigatórias (`PIN_PEPPER`, chaves JWT, DSNs `qflow_migrator`/`qflow_app`), estratégia de migrations Drizzle no boot/CI, rotina de backup/restore `pg_dump` e bootstrap CLI do primeiro `super_admin`.

## Answer

Estratégia completa de qualidade, observabilidade, privacidade/segurança (LGPD) e operação em produção do **QFlow SaaS v1** fechada em consenso com o usuário, alinhada a [Modelo de Domínio, Motor de Filas, Priorização e SLA](./03-dominio-motor-de-filas-e-sla.md), [Arquitetura SaaS Multi-Tenant, Realtime e Pareamento de Dispositivos](./05-arquitetura-saas-multitenant-realtime-pareamento.md), [Contrato de Dados, Schema PostgreSQL/Drizzle, API REST e Streams SSE](./10-contrato-de-dados-schema-api-e-streams-sse.md) e [GLOSSARY.md](../../../GLOSSARY.md):

### 1. Pirâmide de Testes e Gate Bloqueante no CI (3 Camadas)
Todas as 3 camadas rodam obrigatoriamente a cada PR/push no CI, sem mocks de banco nos invariantes críticos de concorrência e isolamento:
1. **Unitários + Property-based (`Vitest` + `fast-check`) em `packages/domain`, `packages/contracts` e `apps/api` (núcleo criptográfico)**:
   - Máquina de 5 estados (`esperando`, `em_atendimento`, `concluida`, `pulada`, `expirada`) e Multi-Etapa (`1..N Passagens` por **Senha**);
   - Balde de urgência **SLA** com precedência legal (`peso(E) >= peso(P) >= 1`) e **SWRR** sem dívida sob sequências aleatórias;
   - Cálculo de `data_operacional` e virada de **Expediente** (`hora_virada_expediente` + `timezone`), validação de PIN anti-sequência trivial e sanitização anti-CSV-injection;
   - Testes unitários dedicados de `encryptTenantSecret` / `decryptTenantSecret` (`AES-256-GCM` com `key_version`, IV 12 bytes, Auth Tag 16 bytes e AAD `organizacao_id`) validando falha obrigatória de decriptação cross-tenant (quando `organizacao_id` no AAD diverge) e rotação de chave entre `QFLOW_TENANT_KEY_PREVIOUS` e `QFLOW_TENANT_KEY_CURRENT`.
2. **Integração contra PostgreSQL 16 real (`Vitest` + container Postgres 16 no CI)**:
   - Corrida concorrente (`Promise.all`) em `chamarProximo` validando `SELECT ... FOR UPDATE` no escopo `swrr_scopes` + `FOR UPDATE SKIP LOCKED` nas **Passagens** elegíveis (zero dupla chamada da mesma **Passagem**);
   - Aplicação física dos 2 índices únicos parciais (`uq_passagens_mesa_ativa` e `uq_passagens_senha_ativa`);
   - Contrato `Idempotency-Key` (TTL 24h): replay idêntico, `409 IDEMPOTENCY_CONFLICT` para payload divergente e `409 IDEMPOTENCY_IN_PROGRESS` em concorrência simultânea;
   - Isolamento multi-tenant RLS executando com o role `qflow_app` (`NOBYPASSRLS`) entre duas **Organizações** distintas, validando bloqueio cruzado de leitura/escrita, bypass auditado de `super_admin` com registro obrigatório em `auditoria_plataforma` e escopo mínimo das 4 funções `SECURITY DEFINER` (`fn_lookup_senha_por_token`, `fn_lookup_senha_por_codigo`, `fn_lookup_usuario_login`, `fn_lookup_codigo_pareamento`);
   - Autenticação por `pin_lookup_hmac` + rotação sem downtime de `QFLOW_PIN_PEPPER_CURRENT` / `QFLOW_PIN_PEPPER_PREVIOUS` (fallback na versão anterior + atualização silenciosa de `pin_lookup_hmac` e `pin_pepper_version` após validar `Argon2id`) + trava de 5 erros / 5 min na **Mesa** + destrave em 1 clique e entrega nos **5 streams SSE** via `PostgreSQL LISTEN/NOTIFY`;
   - **Suíte dedicada de testes adversariais bloqueante no CI (`apps/api/test/ataque.test.ts`)** contra PostgreSQL 16 real com `qflow_app` (`NOBYPASSRLS`) cobrindo:
     a) **IDOR cross-tenant e cross-unidade**: troca sistemática de `organizacao_id`, `unidade_id`, `mesa_id`, `fila_id`, `passagem_id` e `dispositivo_id` entre Organizações A e B (e entre Unidades da mesma Organização para `unit_admin`/`attendant`) em todas as rotas REST e nos 5 streams SSE;
     b) **Escalada vertical e horizontal de privilégio**: `attendant` e **Dispositivo Pareado** (`tv`, `totem`, `station`, `noc`) tentando acessar rotas mutáveis do Admin, `/stream/noc` indevido ou `/api/v1/platform/*`;
     c) **Defesa ativa anti-CSRF e tokens inválidos**: requisições mutáveis autenticadas por cookie `HttpOnly` com `Origin` divergente/ausente ou `Sec-Fetch-Site: cross-site`, além de cookies e JWTs adulterados, expirados ou de sessões/dispositivos revogados;
     d) **Payloads malformados, oversized e CSV Injection**: payloads JSON malformados, requisições acima do `bodyLimit` estrito do Fastify e tentativas de CSV Injection (`=`, `+`, `-`, `@`) em `GET /auditoria/export.csv`.
3. **E2E enxuto (`Playwright` Chromium + `axe-core` WCAG AAA)**:
   - Jornada ponta a ponta: **Totem** → Celular `/s/<token>` → **Painel da Mesa** (incluindo Multi-Etapa) → **TV de Salão** (com asserções LGPD em rede, DOM e fala) → **NOC Gerencial**;
   - Fluxo de pareamento (`/parear` → confirmação no Admin) e revogação remota instantânea via SSE (`device_revoked`);
   - Bloqueio de PIN após 5 erros na **Mesa** + destrave em 1 clique no Dashboard Admin;
   - Smoke do modo `/demo` Split-Screen 2x2 validando sincronização multi-aba via `BroadcastChannel` sem tocar no backend;
   - Auditoria automatizada `axe-core` garantindo ausência de regressões de contraste **WCAG AAA** nas 4 visões.

### 2. Observabilidade Leve e Telemetria Operacional (Sem Containers Extras Obrigatórios)
- **Logs estruturados (`Pino` JSON)**: campos obrigatórios `request_id`, `organizacao_id`, `unidade_id`, `dispositivo_id` e `usuario_id`, com **redação estrita (`redact`)** de `authorization`, `cookie`, `x-device-secret`, `pin`, `senha`, `token_publico`, `device_secret` e `refresh_token` (nunca gravados em logs ou stack traces).
- **Healthchecks separados**:
  - `GET /healthz`: liveness puro do processo Node (`200 OK` sem depender do PostgreSQL, evitando reinícios em cascata durante picos transitórios do banco);
  - `GET /readyz`: readiness verificando `SELECT 1` no pool `qflow_app` **e** estado ativo da conexão dedicada `LISTEN qflow_events` (detectando imediatamente eventual queda silenciosa do canal realtime).
- **Métricas Prometheus (`GET /metrics` via `prom-client`)**: endpoint leve protegido por rede interna ou bearer token (`METRICS_TOKEN`), sem containers adicionais obrigatórios no `docker-compose.yml` base, expondo conexões SSE ativas por stream, lag do `LISTEN/NOTIFY`, latência p95 de `chamarProximo`, contadores de `409`/`429` e **Dispositivos Pareados** offline (`> 45s`).
- **Alertas operacionais no v1**: exibidos em tempo real no **NOC Gerencial** e no Dashboard Admin (**Dispositivo Pareado** offline `> 45s` e trava de PIN na **Mesa**), mantendo zero dependência de APIs externas de notificação (e-mail/WhatsApp/webhook ficam fora do v1).

### 3. Privacidade (LGPD), Rate-Limiting Anti-NAT e Hardening HTTP
- **Minimização de dados (PII zero de pessoas atendidas no v1)**: o schema não coleta nem armazena nome, CPF ou telefone em `senhas`, `passagens` ou `eventos_senha`; o acesso público usa apenas `token_publico` de alta entropia nulificado para `NULL` após 2h da conclusão ou no encerramento do **Expediente**.
- **Matriz automatizada de vazamento zero na TV de Salão**: testes de integração + Playwright com `modo_privacidade_lgpd = true` validam em **3 camadas** que nome da **Fila** e especialidade/**Destino** nunca trafegam nem são expostos: (1) no payload JSON do stream `/stream/tv` (redação no servidor), (2) no DOM renderizado e (3) na string enviada à `Web Speech API`.
- **Ciclo de vida de dados pessoais de colaboradores (`usuarios`, `atendentes`) e módulo CLI `qflow-privacy` (Art. 18 LGPD)**:
  - Ao desativar (`ativo = false`), o sistema revoga imediatamente todas as `sessoes` e nulifica `pin_lookup_hmac`/`pin_hash` (liberando o PIN de 4 dígitos para reuso na **Unidade**), preservando `eventos_senha` para integridade de KPIs e auditoria;
  - Módulo CLI administrativo **`qflow-privacy`** (`node dist/cli/qflow-privacy.js`) com dois subcomandos executados em transação `SET LOCAL app.rls_mode = 'platform_admin'` e auditados obrigatoriamente em `auditoria_plataforma`:
    a) `export-titular` (por `--usuario-id`, `--email` ou `--atendente-id`): gera pacote JSON estruturado com dados cadastrais, vínculos `usuario_unidades`, sessões ativas/históricas (sem tokens/hashes brutos) e resumo de eventos vinculados ao colaborador (`eventos_senha`) para atendimento de portabilidade/acesso (Art. 18 LGPD);
    b) `anonimizar-titular` (por `--usuario-id`, `--email` ou `--atendente-id`): revoga `sessoes`, limpa credenciais/hashes de PIN (`pin_lookup_hmac = NULL`, `pin_hash = NULL`, invalida `senha_hash`) e anonimiza nome/e-mail (`Colaborador Anonimizado #<curto>` + e-mail anonimizado único preservando `UNIQUE` em `lower(email)`), mantendo FKs e integridade estatística/temporal de `eventos_senha`.
- **Criptografia de segredos e rotação sem downtime**:
  - **Rotação de `PIN_PEPPER`**: `atendentes.pin_pepper_version SMALLINT NOT NULL DEFAULT 1` + variáveis `QFLOW_PIN_PEPPER_CURRENT` e `QFLOW_PIN_PEPPER_PREVIOUS` (opcional) no boot; login por PIN tenta HMAC atual e cai para o anterior durante a janela de rotação, atualizando silenciosamente `pin_lookup_hmac` e `pin_pepper_version` após validar `Argon2id`.
  - **Envelope `AES-256-GCM` vinculado ao Tenant**: utilitário `encryptTenantSecret` / `decryptTenantSecret` (`node:crypto`, suporte a `key_version` via `QFLOW_TENANT_KEY_CURRENT`/`QFLOW_TENANT_KEY_PREVIOUS`, IV de 12 bytes, Auth Tag de 16 bytes) vinculando obrigatoriamente `organizacao_id` no **AAD (Additional Authenticated Data)** para impedir cópia ou decriptação cross-tenant.
- **Rate-limiting resiliente a NAT compartilhado (`@fastify/rate-limit` em memória + `trustProxy` restrito a `TRUST_PROXY_CIDRS`, nunca `trustProxy: true` aberto)**:
  - `POST /api/v1/publico/unidades/:slug/consultar`: chave composta `IP + slug` (`20 req/min` + penalidade progressiva em verificadores inválidos), evitando falso positivo no Wi-Fi compartilhado da **Unidade**;
  - `POST /api/v1/pareamento/iniciar`: `10 req / 10 min` por IP;
  - `POST /api/v1/auth/login`: chave dupla `10 tentativas / 15 min` por `IP + lower(email)` + teto amplo de `60 / 15 min` por IP;
  - `POST /api/v1/unidades/:unidade_id/mesas/:mesa_id/entrar-pin`: chave composta `dispositivo_id + mesa_id` (`15 req/min`), complementando a trava de domínio de 5 erros / 5 min na **Mesa** sem bloquear o IP inteiro da **Unidade**.
- **Hardening HTTP (`@fastify/helmet` + anti-CSRF + `bodyLimit` + headers SSE)**:
  - `HSTS` em HTTPS, `X-Content-Type-Options: nosniff`, **`Referrer-Policy: no-referrer`** (impedindo vazamento da URL `/s/<token>` em cabeçalhos `Referer`), cookies `HttpOnly; Secure; SameSite=Lax`;
  - **Defesa ativa anti-CSRF e `bodyLimit` estrito**: rotas mutáveis (`POST`, `PATCH`, `PUT`, `DELETE`) autenticadas por cookie `HttpOnly` validam estritamente `Origin` (igual a `APP_ORIGIN`) e `Sec-Fetch-Site` (`same-origin`/`same-site`) no Fastify além de `SameSite=Lax`; `bodyLimit` estrito aplicado no Fastify para mitigar payloads oversized;
  - **`CSP` estrita** incluindo **`media-src 'self' https: blob:`** (suportando vídeos institucionais hospedados localmente no próprio domínio/servidor *on-premise* ou HTTPS externo) e `frame-src https://www.youtube-nocookie.com https://www.youtube.com` para mídia opcional da **TV de Salão**;
  - Fastify envia nativamente `X-Accel-Buffering: no` e `Cache-Control: no-cache, no-transform` em todas as respostas dos 5 streams `/stream/*`.

### 4. Empacotamento Docker, Menor Privilégio no Boot, Backup/Restore e Deploy SaaS / On-Premise
- **`Dockerfile` multi-stage** (usuário não-root, build `pnpm` compilando `packages/domain`, `packages/contracts`, `apps/api` e bundle estático de `apps/web` servido pelo próprio `qflow-app`).
- **Topologia `docker-compose.yml` (2 serviços persistentes + 1 job one-shot + proxy opcional)**:
  - `postgres`: PostgreSQL 16+ com `healthcheck` (`pg_isready`) e volume persistente;
  - `qflow-migrate`: mesma imagem em execução one-shot (`node dist/cli/migrate.js`, `restart: "no"`, `depends_on: postgres: service_healthy`), único serviço que recebe `DATABASE_MIGRATOR_URL` (`qflow_migrator`);
  - `qflow-app`: `depends_on: qflow-migrate: service_completed_successfully`, recebe **apenas** `DATABASE_URL` (`qflow_app` com `NOBYPASSRLS`) e executa *graceful shutdown* em `SIGTERM`/`SIGINT` (fechando streams SSE, conexão `LISTEN` e pool Postgres);
  - `caddy` (opcional via `--profile proxy`): HTTPS automático, HTTP/2 e `flush_interval -1` para SSE sem buffering; mais snippet oficial **Nginx** documentado (`proxy_http_version 1.1`, `proxy_buffering off`, `X-Accel-Buffering: no`, `proxy_read_timeout 1h`) para ambientes *on-premise* com proxy corporativo existente.
- **Variáveis de ambiente obrigatórias e validação fail-fast no boot de `qflow-app`**:
  - Verifica em `pg_roles` que o usuário conectado por `DATABASE_URL` satisfaz `NOT rolsuper AND NOT rolbypassrls` — recusando iniciar com erro explícito se alguém configurar um superusuário ou role com `BYPASSRLS`;
  - Valida entropia mínima (`>= 32 bytes`) em `QFLOW_PIN_PEPPER_CURRENT`, `QFLOW_TENANT_KEY_CURRENT`, `JWT_ACCESS_SECRET` e `COOKIE_SECRET` (e também em `QFLOW_PIN_PEPPER_PREVIOUS` / `QFLOW_TENANT_KEY_PREVIOUS` quando definidos), além de exigir `APP_ORIGIN` e `TRUST_PROXY_CIDRS` explícitos em produção (`NODE_ENV=production`) e `METRICS_TOKEN` quando `/metrics` estiver exposto. `QFLOW_BACKUP_KEY` (`>= 32 bytes`) **não** fica armazenada no runtime do `qflow-app` nem na VPS de produção; é injetada exclusivamente no fluxo seguro de backup/restore.
- **Bootstrap CLI do primeiro `super_admin`**: `docker compose exec qflow-app node dist/cli/bootstrap-admin.js` — idempotente (no-op seguro se já existir `super_admin` ativo), lê credenciais via prompt interativo ou variáveis efêmeras (nunca credenciais fixas em seed/código), executa em transação `SET LOCAL app.rls_mode = 'platform_admin'` sob `qflow_app` e grava o evento de criação em `auditoria_plataforma`.
- **Backup Cifrado Nativo com AES-256-GCM, Restore e verificação de recuperação (`pg_dump`)**:
  - `scripts/backup-pg.sh`: executa `pg_dump --format=custom --compress=9 --no-owner` e cifra localmente o artefato antes da gravação final em disco/envio externo usando **`AES-256-GCM` autenticado** com chave dedicada **`QFLOW_BACKUP_KEY`** (`>= 32 bytes`, mantida fora da VPS de produção), gravando **IV/nonce único de 12 bytes + Auth Tag de 16 bytes + metadado de versão de formato** + arquivo/manifesto de checksum **SHA-256**, política de retenção local configurável (padrão **7 diários + 4 semanais**) e hook opcional de envio para bucket S3-compatível (`rclone`/AWS CLI) no deploy SaaS;
  - `scripts/restore-pg.sh`: valida obrigatoriamente a autenticidade criptográfica (**Auth Tag GCM + checksum SHA-256**) antes de iniciar o `pg_restore` e falha imediatamente (`exit 1`) em caso de artefato adulterado ou `QFLOW_BACKUP_KEY` incorreta; apenas após verificação íntegra, decifra em stream/arquivo efêmero seguro, restaura em banco limpo (`pg_restore`), reaplica grants mínimos do role `qflow_app` e valida integridade do schema/RLS;
  - **Smoke test de backup/restore cifrado no checklist de release/CI**: valida o ciclo completo `backup-pg.sh (cifragem AES-256-GCM) → restore-pg.sh em PostgreSQL vazio → reaplicação de grants de qflow_app → /readyz + consulta RLS`, incluindo caso negativo verificando falha imediata (`exit 1`) diante de artefato adulterado ou chave incorreta.
