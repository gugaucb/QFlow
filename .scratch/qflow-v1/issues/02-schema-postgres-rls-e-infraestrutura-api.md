# 02: Schema PostgreSQL 16+ (Drizzle), RLS e Infraestrutura Fastify

**Fase:** Fase 2 — Schema Drizzle/Postgres 16 + RLS `NOBYPASSRLS` + Criptografia/HMAC/AAD + Hardening HTTP

**What to build:** Implementar o schema físico completo de 23 tabelas no PostgreSQL 16+ com Drizzle ORM + migrations SQL (incluindo `atendentes.pin_pepper_version`), políticas nativas de Row-Level Security (`NOBYPASSRLS` + `FORCE RLS` + 4 funções `SECURITY DEFINER`), o núcleo criptográfico da API (`encryptTenantSecret` / `decryptTenantSecret` `AES-256-GCM` com AAD `organizacao_id` e rotação `key_version`, além do utilitário de pepper de PIN com `QFLOW_PIN_PEPPER_CURRENT`/`QFLOW_PIN_PEPPER_PREVIOUS`), e a fundação do servidor Fastify (`apps/api`) com validação fail-fast no boot, defesa ativa anti-CSRF (`Origin` + `Sec-Fetch-Site`), `bodyLimit` estrito, logs Pino com redação de segredos, `/healthz`, `/readyz` e `/metrics`, conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [ADR 0004](../../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md).

**Pacotes / Arquivos afetados:**
- `apps/api/package.json`, `apps/api/drizzle.config.ts`
- `apps/api/src/db/schema.ts`, `apps/api/src/db/migrations/**`, `apps/api/src/db/rls.sql`
- `apps/api/src/security/tenant-secret.ts`, `apps/api/src/security/pin-pepper.ts`, `apps/api/src/security/csrf.ts`
- `apps/api/src/config/env.ts`, `apps/api/src/server.ts`, `apps/api/src/routes/health.ts`
- `apps/api/test/tenant-secret.test.ts`, `apps/api/test/rls-schema.test.ts`

**Blocked by:** [01: Monorepo pnpm, Motor de Domínio e Contratos Base](./01-monorepo-domain-engine-e-contratos-base.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Migrations Drizzle/SQL criando as 23 tabelas em `snake_case` canônico com chaves `UUIDv7` + `seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY` em `eventos_senha` e `auditoria_plataforma`, `atendentes.pin_pepper_version SMALLINT NOT NULL DEFAULT 1`, tabelas de junção reais (`usuario_unidades`, `mesa_filas`, `dispositivo_escopos`) e índices compostos de performance.
- [ ] Índices únicos parciais físicos validados no PostgreSQL: `uq_passagens_mesa_ativa`, `uq_passagens_senha_ativa` e `uq_atendentes_unidade_pin_ativo` (`WHERE ativo = true AND pin_lookup_hmac IS NOT NULL`).
- [ ] Separação dos 2 roles (`qflow_migrator` proprietário exclusivo das migrations; `qflow_app` com `NOBYPASSRLS` em runtime), `ENABLE` + `FORCE ROW LEVEL SECURITY` em todas as tabelas com `organizacao_id` e as 4 funções `SECURITY DEFINER` *read-only* (`fn_lookup_senha_por_token`, `fn_lookup_senha_por_codigo`, `fn_lookup_usuario_login`, `fn_lookup_codigo_pareamento`).
- [ ] Núcleo criptográfico `apps/api/src/security/tenant-secret.ts` implementando `encryptTenantSecret` e `decryptTenantSecret` (`node:crypto` `AES-256-GCM` com `key_version`, IV/nonce aleatório de 12 bytes, Auth Tag de 16 bytes e vínculo obrigatório de `organizacao_id` no **AAD**) + `apps/api/src/security/pin-pepper.ts` carregando `QFLOW_PIN_PEPPER_CURRENT` e `QFLOW_PIN_PEPPER_PREVIOUS` (opcional).
- [ ] Servidor Fastify configurado com validação Zod, `bodyLimit` estrito, defesa ativa anti-CSRF em rotas mutáveis autenticadas por cookie `HttpOnly` (validando `Origin` contra `APP_ORIGIN` e `Sec-Fetch-Site` `same-origin`/`same-site` além de `SameSite=Lax`), `@fastify/helmet` (`Referrer-Policy: no-referrer`, `CSP` incluindo `media-src 'self' https: blob:` e `frame-src` YouTube, `HSTS`, `nosniff`), Pino com `redact` estrito (`authorization`, `cookie`, `x-device-secret`, `pin`, `senha`, `token_publico`, `device_secret`, `refresh_token`), `GET /healthz`, `GET /readyz` e `GET /metrics` protegido por `METRICS_TOKEN`.
- [ ] Validação fail-fast no boot recusando iniciar se o usuário do banco possuir `rolsuper` ou `rolbypassrls`, se segredos (`QFLOW_PIN_PEPPER_CURRENT`, `QFLOW_TENANT_KEY_CURRENT`, `JWT_ACCESS_SECRET`, `COOKIE_SECRET`, e `*_PREVIOUS` quando presentes) tiverem `< 32 bytes` ou se variáveis obrigatórias de produção (`APP_ORIGIN`, `TRUST_PROXY_CIDRS`, `METRICS_TOKEN`) estiverem ausentes.

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/api/test/tenant-secret.test.ts` (`Vitest`) comprova falha criptográfica imediata ao tentar `decryptTenantSecret` com `organizacao_id` divergente no AAD, falha por adulteração de Auth Tag/ciphertext e decriptação bem-sucedida durante rotação de `key_version` (`QFLOW_TENANT_KEY_PREVIOUS` → `QFLOW_TENANT_KEY_CURRENT`).
- [ ] `apps/api/test/rls-schema.test.ts` contra PostgreSQL 16 real (sem mocks) comprova bloqueio cross-tenant com `qflow_app` (`NOBYPASSRLS`), erro de constraint ao violar os 3 índices únicos parciais, escopo mínimo das 4 funções `SECURITY DEFINER`, boot recusado quando conectado com role privilegiado ou segredo curto, e retorno `413` em payload acima de `bodyLimit`.
