# Módulos privados e extensões do core

O core público expõe “tomadas” genéricas para que a edição privada (site, pagamento,
etc.) seja plug-and-play sem importar código pago no repositório público.

## 1. Contrato `QFlowModule`

Definido em `apps/api/src/modules/types.ts` e exportado por `@qflow/api/lib`:

```ts
import type { QFlowModule } from '@qflow/api/modules/types';
import { z } from 'zod';

export const paymentModule: QFlowModule = {
  name: 'payment',
  envSchema: {
    PAYMENT_SECRET_KEY: z.string().min(1),
    PAYMENT_WEBHOOK_SECRET: z.string().min(1),
  },
  migrations: {
    folder: new URL('../migrations', import.meta.url).pathname,
    table: '__drizzle_migrations_payment',
  },
  rls: {
    sqlPath: new URL('../rls.sql', import.meta.url).pathname,
  },
  routes: async (app, context) => {
    app.post(
      '/api/v1/billing/webhooks/provider',
      { config: { csrfExempt: true, rawBody: true } },
      async (request) => {
        // request.rawBody (Buffer) + request.body
        return { ok: true };
      },
    );
  },
  organization: {
    beforeCreate: async (input, { tx, organizacaoId }) => {
      // Roda na mesma transação da criação da organização.
      return { plano: 'pro' };
    },
    afterCreate: async (event) => {
      // event.organizacao, event.organizacaoId, event.atorSuperAdminId, ...
    },
  },
  outboxHandlers: {
    organizacao_criada: async (event, context) => {
      // Handler assíncrono e idempotente (at-least-once).
    },
  },
  staticMounts: [
    {
      rootDir: new URL('../../site', import.meta.url).pathname,
      urlPrefix: '/',
      spaFallback: false,
    },
  ],
  onStart: async (context) => {},
  onStop: async (context) => {},
};
```

### Composition root privado (API)

```ts
import { parseEnvWithModules } from '@qflow/api/modules/compose';
import { buildServer } from '@qflow/api/server';
import { paymentModule } from './payment/module.js';

const modules = [paymentModule];
const env = parseEnvWithModules(process.env, modules); // core + env dos módulos
const { app } = await buildServer({ env, modules });
await app.listen({ host: env.HOST, port: env.PORT });
```

## 2. Env extensível

`parseEnv(rawEnv, extraSchemaShape)` / `parseEnvWithModules(rawEnv, modules)`:

- Validam o env do core e dos módulos em uma única passada.
- Rejeitam variáveis de módulo que colidam com variáveis do core ou entre módulos.
- `WEB_APP_BASE_PATH` (default `/`) define o prefixo da SPA do core (ex.: `/app`).
  No modo padrão (`/`), o mesmo bundle também responde em `/app` como alias de
  compatibilidade; com `WEB_APP_BASE_PATH=/app` o SPA fica apenas em `/app` para
  liberar `/` ao módulo de site privado.

## 3. Migrations e RLS

`runMigrate({ databaseUrl, modules })` aplica:

1. migrations do core (`__drizzle_migrations`) e `rls.sql` do core;
2. migrations de cada módulo com ledger isolado (default `__drizzle_migrations_<pasta>`);
3. RLS de cada módulo em seguida.

A verificação final exige todas as tabelas públicas do core, RLS + `FORCE ROW LEVEL
SECURITY` em todas as tabelas de `public` e `qflow_app` sem `SUPERUSER`/`BYPASSRLS`.

## 4. Organização + outbox

`POST /api/v1/platform/organizacoes` delega para `services/organizacao.ts`, que:

- executa hooks `organization.beforeCreate` / `afterCreate` na mesma transação;
- mantém a auditoria em `auditoria_plataforma`;
- grava `outbox_eventos` do tipo `organizacao_criada` na mesma transação.

O dispatcher do outbox usa lease + `FOR UPDATE SKIP LOCKED`, retry com backoff e
entrega at-least-once apenas quando há handlers registrados. Módulos podem reutilizar
`context.organizations.create(...)` no fluxo self-service (pagamento antes da org).

## 5. Webhooks: CSRF e raw body

Rotas de módulo podem declarar:

```ts
app.post('/rota', {
  config: { csrfExempt: true, rawBody: true },
}, handler);
```

- `csrfExempt` isenta apenas aquela rota do `createCsrfPreHandler`.
- `rawBody` preenche `request.rawBody: Buffer` (respeitando `BODY_LIMIT_BYTES`) para
  validação de assinatura.

## 6. Static mounts

`registerStaticWebRoutes(app, dir, { urlPrefix, spaFallback })` aceita múltiplos
mounts com prefixos únicos (colisão falha no boot):

- site em `/` com `spaFallback: false`;
- SPA em `/app` via `WEB_DIST_DIR` + `WEB_APP_BASE_PATH=/app`.

Cada mount injeta `<base data-qflow-base href="<prefixo>/">` no `index.html`.
Assim o mesmo build relativo (`base: './'`) funciona em `/` ou `/app`, inclusive
em rotas profundas como `/app/o/:org/u/:unit/admin`, sem precisar rebuildar o web
ao mudar `WEB_APP_BASE_PATH`.

## 7. Web composável

- Build: por padrão `base: './'` (relativo, agnóstico de prefixo). `VITE_APP_BASE=/app/`
  continua suportado para builds em CDN/subpath fixo.
- Router: `main.tsx` usa `getAppBasePath()` como `basename`; a função lê o
  `<base data-qflow-base>` injetado pelo servidor (fallback: `import.meta.env.BASE_URL`).
- Rotas privadas: `<AppRoutes extraRoutes={<Route path="/billing" element={...} />} />`.
- URLs absolutas: usar `withAppBase(path)` em âncoras/URLs copiadas.
- Pacote: `@qflow/web` exporta `AppRoutes`, `withAppBase`, `getAppBasePath` e `./*`.
