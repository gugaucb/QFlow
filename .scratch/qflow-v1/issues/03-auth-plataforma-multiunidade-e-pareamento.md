# 03: Autenticação Humana, Plataforma/Organização e Pareamento de Dispositivos

**Fase:** Fase 3 — API Fastify + Pareamento + 5 Streams SSE + `ataque.test.ts`

**What to build:** Implementar na API Fastify todo o ciclo de autenticação humana (`Argon2id`, JWT 15 min + Refresh Token rotativo em cookie `HttpOnly` com `familia_id` e proteção ativa anti-CSRF), as rotas de provisionamento de plataforma (`/api/v1/platform/*` com bypass auditado em `auditoria_plataforma`), gestão multi-unidade da **Organização** (`/api/v1/organizacao/*` com aplicação de **Templates de Nicho**), pareamento de **Dispositivos Pareados** (`totem`, `tv`, `station`, `noc`) com entrega única de `device_secret`, heartbeat/revogação e rate-limiting anti-NAT, conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [ADR 0004](../../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md).

**Pacotes / Arquivos afetados:**
- `apps/api/src/routes/auth.ts`, `apps/api/src/routes/platform.ts`, `apps/api/src/routes/organizacao.ts`
- `apps/api/src/routes/pareamento.ts`, `apps/api/src/routes/dispositivos.ts`
- `apps/api/src/jobs/purge-ephemerals.ts`, `apps/api/src/plugins/rate-limit.ts`
- `apps/api/test/auth-platform-pareamento.test.ts`

**Blocked by:** [02: Schema PostgreSQL 16+ (Drizzle), RLS e Infraestrutura Fastify](./02-schema-postgres-rls-e-infraestrutura-api.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Endpoints `/api/v1/auth/*` (`POST /login`, `POST /refresh` com detecção de reuso por `familia_id`, `POST /logout`, `POST /convites/aceitar`, `GET /me`) com bloqueio automático de login/pareamento quando `organizacoes.status = 'suspensa'` (`ORG_SUSPENDED`) e enforcement ativo anti-CSRF (`Origin` / `Sec-Fetch-Site`) nas mutações autenticadas por cookie `HttpOnly`.
- [ ] Endpoints `/api/v1/platform/*` exclusivos para `super_admin`: listar/criar **Organizações**, gerar/reenviar convite de uso único (TTL 24h), suspender/reativar **Organizações** e consultar `auditoria_plataforma`, sempre usando `SET LOCAL app.rls_mode = 'platform_admin'` e gravando auditoria na mesma transação.
- [ ] Endpoints `/api/v1/organizacao/*` (`org_admin`): resumo operacional em 1 linha por **Unidade**, criação de **Unidade** aplicando 1 dos 3 **Templates de Nicho** (`saude`, `varejo`, `direto`) com **Filas**, **Etapas**, **Destinos**, **Mesas** e rótulos iniciais, e CRUD de usuários (`org_admin`/`unit_admin`/`attendant`) com vínculo em `usuario_unidades`.
- [ ] Fluxo completo de pareamento (`/api/v1/pareamento/iniciar`, `/api/v1/pareamento/:codigo/status` com entrega única de `device_secret`, confirmação no Admin definindo `totem`/`tv`/`station`/`noc`, escopo opcional `dispositivo_escopos` para TV e `mesa_padrao_id` para `station`), `POST /api/v1/dispositivos/heartbeat`, `POST /api/v1/dispositivos/sessao/refresh` e revogação instantânea.
- [ ] Rate-limiting anti-NAT com `trustProxy` restrito a `TRUST_PROXY_CIDRS` cobrindo `/auth/login`, `/pareamento/iniciar`, `/publico/unidades/:slug/consultar` e `entrar-pin`, além de rotina *in-process* a cada 15 min para purga de efêmeros expirados e nulificação de `token_publico`.

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/api/test/auth-platform-pareamento.test.ts` contra PostgreSQL 16 real (`qflow_app` `NOBYPASSRLS`) passa 100% verificando:
  - Rotação de refresh token e revogação integral da `familia_id` em caso de reuso;
  - Bloqueio de mutações autenticadas por cookie quando `Origin` diverge de `APP_ORIGIN` ou `Sec-Fetch-Site: cross-site`;
  - Gravação obrigatória em `auditoria_plataforma` nas operações `super_admin` e bloqueio `ORG_SUSPENDED`;
  - Entrega única de `device_secret`, revogação imediata de dispositivo e aplicação completa dos 3 **Templates de Nicho** (`saude`, `varejo`, `direto`).
