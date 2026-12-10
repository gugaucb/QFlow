# 04: Motor Operacional REST, Concorrência Atômica, Auditoria CSV, 5 Streams SSE e Suíte Adversarial

**Fase:** Fase 3 — API Fastify + Pareamento + 5 Streams SSE + `ataque.test.ts`

**What to build:** Implementar toda a API operacional da **Unidade** (`/api/v1/unidades/:unidade_id/*` e `/api/v1/publico/*`), executando `packages/domain` em transações PostgreSQL atômicas (`chamarProximo` com `SELECT ... FOR UPDATE` no escopo SWRR + `FOR UPDATE SKIP LOCKED` nas **Passagens**), controle de `Idempotency-Key` (24h), autenticação por PIN único de 4 dígitos com rotação sem downtime (`QFLOW_PIN_PEPPER_CURRENT`/`QFLOW_PIN_PEPPER_PREVIOUS` + `pin_pepper_version`) e trava de 5 erros, virada automática de **Expediente**, streaming CSV UTF-8 BOM (`;`), os **5 streams SSE** via `PostgreSQL LISTEN/NOTIFY` (`qflow_events` com `X-Accel-Buffering: no` nativo), e a suíte adversarial bloqueante **`apps/api/test/ataque.test.ts`**, conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md) e [ADR 0004](../../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md).

**Pacotes / Arquivos afetados:**
- `apps/api/src/routes/unidade-totem.ts`, `apps/api/src/routes/unidade-mesa.ts`, `apps/api/src/routes/unidade-admin.ts`
- `apps/api/src/routes/publico.ts`, `apps/api/src/routes/auditoria.ts`, `apps/api/src/routes/streams.ts`
- `apps/api/src/services/idempotency.ts`, `apps/api/src/services/expediente-rollover.ts`, `apps/api/src/realtime/event-bus.ts`
- `apps/api/test/motor-operacional.test.ts`, `apps/api/test/ataque.test.ts`

**Blocked by:** [03: Autenticação Humana, Plataforma/Organização e Pareamento de Dispositivos](./03-auth-plataforma-multiunidade-e-pareamento.md)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Emissão no **Totem** (`POST /senhas`) com criação *lazy* atômica de **Expediente** (`timezone` + `hora_virada_expediente`), auto-encerramento silencioso do dia anterior na virada, incremento atômico em `contadores_senha`, geração de `codigo_verificador` (4 chars sem `0/O/1/I/L`) e `token_publico` (256 bits), respeitando `recepcao_aberta` e status do **Expediente**.
- [ ] Operações completas da **Mesa** (`entrar-pin` com lookup `pin_lookup_hmac` em `QFLOW_PIN_PEPPER_CURRENT` + fallback em `QFLOW_PIN_PEPPER_PREVIOUS` e atualização silenciosa de `pin_lookup_hmac` + `pin_pepper_version` após validar `Argon2id` + trava 5 erros / 5 min + confirmação `MESA_OCCUPIED_CONFIRM_REQUIRED`, `sair`, `chamar-proximo` atômico congelando `sla_minutos_aplicado`/`estourou_sla`, `senhas/:codigo/preview`, `chamar-especifica`, `rechamada` com cooldown 5s, `pular`, `concluir`, `encaminhar`, `reencaminhar`, `pausa`, `retomar`).
- [ ] Operações Admin da **Unidade**: switch `PATCH /recepcao`, `POST /expediente/encerrar` (`drenar` | `imediato`), `forcar-pausa` (3 desfechos), `trocar-atendente`, `destravar-pin`, `reinserir`, CRUD `filas`/`etapas`/`destinos`/`mesas`/`atendentes` (com `redefinir-pin`, checagem de unicidade considerando pepper atual/anterior, prefixo imutável, proteção `E`/`P`, drenagem suave e trava de reaplicação de **Template de Nicho**), `GET /auditoria/pendencias`, `GET /auditoria/eventos` e `GET /auditoria/export.csv` (streaming direto do Postgres, UTF-8 BOM `\uFEFF`, `;`, máximo 90 dias, anti-CSV-injection).
- [ ] Política de `Idempotency-Key` (24h) validando replay idêntico, `409 IDEMPOTENCY_CONFLICT` e `409 IDEMPOTENCY_IN_PROGRESS` nas mutações críticas, além de endpoints públicos `/api/v1/publico/senhas/:token` e `/api/v1/publico/unidades/:slug/consultar`.
- [ ] Conexão dedicada `LISTEN qflow_events` alimentando `EventBus` interno e servindo os **5 streams SSE** (`/stream/totem`, `/stream/tv`, `/stream/station`, `/stream/noc`, `/stream/ticket/:token`) enviando nativamente `X-Accel-Buffering: no` e `Cache-Control: no-cache, no-transform`, com `Snapshot-on-Reconnect` (`last_seq` + `server_now`), heartbeats `: heartbeat\n\n` a cada 20s, detecção offline de dispositivos `> 45s`, redação LGPD no servidor para `/stream/tv` e debounce de 300ms por **Unidade** em `/stream/ticket/:token`.
- [ ] Suíte adversarial dedicada **`apps/api/test/ataque.test.ts`** contra PostgreSQL 16 real com `qflow_app` (`NOBYPASSRLS`) cobrindo: (a) IDOR cross-tenant e cross-unidade trocando `organizacao_id`, `unidade_id`, `mesa_id`, `fila_id`, `passagem_id` e `dispositivo_id` entre Organizações A e B em todas as rotas REST e nos 5 streams SSE; (b) escalada vertical/horizontal (`attendant` e **Dispositivo Pareado** `tv`/`totem`/`station`/`noc` tentando rotas mutáveis do Admin, `/stream/noc` indevido ou `/api/v1/platform/*`); (c) defesa ativa anti-CSRF (`Origin` / `Sec-Fetch-Site`) em rotas mutáveis com cookie `HttpOnly`, mais cookies/JWTs adulterados ou revogados; e (d) payloads malformados, oversized (`bodyLimit`) e tentativas de CSV Injection em `GET /auditoria/export.csv`.

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `apps/api/test/motor-operacional.test.ts` contra PostgreSQL 16 real valida corrida concorrente `Promise.all` em `chamarProximo`, contrato de `Idempotency-Key`, rotação sem downtime de `QFLOW_PIN_PEPPER_CURRENT`/`PREVIOUS` atualizando `pin_pepper_version`, trava/destrave de PIN, entrega nos 5 streams SSE com header `X-Accel-Buffering: no`, redação LGPD em `/stream/tv` e streaming CSV anti-injection.
- [ ] `apps/api/test/ataque.test.ts` executa integralmente contra PostgreSQL 16 real (`qflow_app` `NOBYPASSRLS`) com 100% de aprovação para todos os cenários (a), (b), (c) e (d) sem falsos negativos nem bypass de RLS.
