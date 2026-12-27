import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tvStreamEventSchema, tvStreamSnapshotSchema } from '@qflow/contracts';
import { parseEnv } from '../src/config/env.js';
import { generateUuidV7 } from '../src/db/schema.js';
import { hashPassword } from '../src/security/password.js';
import { buildServer } from '../src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_FOLDER = path.resolve(__dirname, '../src/db/migrations');
const RLS_SQL_PATH = path.resolve(__dirname, '../src/db/rls.sql');

const SUPERUSER_URL =
  process.env.TEST_POSTGRES_SUPERUSER_URL ??
  'postgres://postgres:qflow_test@127.0.0.1:54329/qflow_test';
const MIGRATOR_URL =
  process.env.TEST_POSTGRES_MIGRATOR_URL ??
  'postgres://qflow_migrator:migrator_pw@127.0.0.1:54329/qflow_test';
const APP_URL =
  process.env.TEST_POSTGRES_APP_URL ??
  'postgres://qflow_app:app_pw@127.0.0.1:54329/qflow_test';

const BASE_ENV = parseEnv({
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: '3000',
  LOG_LEVEL: 'silent',
  BODY_LIMIT_BYTES: '1048576',
  DATABASE_URL: APP_URL,
  QFLOW_PIN_PEPPER_CURRENT: 'pin-pepper-current-at-least-32-bytes-long!',
  QFLOW_TENANT_KEY_CURRENT: 'tenant-key-current-at-least-32-bytes-long!',
  JWT_ACCESS_SECRET: 'jwt-access-secret-at-least-32-bytes-long!!',
  COOKIE_SECRET: 'cookie-secret-must-be-at-least-32-bytes-long!',
  APP_ORIGIN: 'https://qflow.example.com',
  TRUST_PROXY_CIDRS: '127.0.0.1/32,::1/128',
  METRICS_TOKEN: 'metrics-token-secret-1234',
});

interface ParsedSseEvent {
  event: string;
  rawData: string;
  data: unknown;
}

class SseTestClient {
  private readonly controller = new AbortController();
  private readonly events: ParsedSseEvent[] = [];
  private readonly waiters: Array<() => void> = [];
  public status = 0;
  private readerDone = false;

  async connect(url: string, headers: Record<string, string>): Promise<void> {
    const res = await fetch(url, {
      headers,
      signal: this.controller.signal,
    });
    this.status = res.status;
    if (!res.ok || !res.body) {
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    void (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          let sepIdx = buffer.indexOf('\n\n');
          while (sepIdx !== -1) {
            const rawFrame = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            this.parseFrame(rawFrame);
            sepIdx = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // Stream aborted or closed.
      } finally {
        this.readerDone = true;
        this.notifyAll();
      }
    })();
  }

  private parseFrame(frame: string): void {
    const lines = frame.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith(':')) {
        continue;
      }
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trim());
      }
    }
    if (dataLines.length === 0) {
      return;
    }
    const rawData = dataLines.join('\n');
    try {
      this.events.push({ event: eventName, rawData, data: JSON.parse(rawData) });
    } catch {
      this.events.push({ event: eventName, rawData, data: rawData });
    }
    this.notifyAll();
  }

  private notifyAll(): void {
    while (this.waiters.length > 0) {
      this.waiters.shift()?.();
    }
  }

  async waitForEvent(
    predicate: (ev: ParsedSseEvent) => boolean,
    timeoutMs = 5000,
  ): Promise<ParsedSseEvent> {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const found = this.events.find(predicate);
      if (found) {
        return found;
      }
      if (this.readerDone || Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting for SSE event. Received: ${JSON.stringify(this.events.map((e) => e.event))}`,
        );
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(100, Math.max(10, deadline - Date.now())));
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  close(): void {
    this.controller.abort();
  }
}

describe('Seam 2: /stream/tv authoritative organizacao/unidade metadata & LGPD-redacted escopo_ativo', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let app: FastifyInstance;
  let baseUrl = '';

  const superAdminId = generateUuidV7();
  const superAdminEmail = 'super-tv-stream@qflow.local';
  const superAdminPassword = 'SuperAdmin#Password2026';

  let orgAdminToken = '';
  let unidadeId = '';
  let etapaId = '';
  let sensitiveDestinoId = '';
  let unscopedTvSecret = '';
  let scopedTvSecret = '';

  async function pairTvDevice(params: {
    apelido: string;
    escopos?: Array<{ etapa_id?: string | null; destino_id?: string | null }>;
  }): Promise<string> {
    const initRes = await app.inject({
      method: 'POST',
      url: '/api/v1/pareamento/iniciar',
    });
    expect(initRes.statusCode).toBe(201);
    const code = initRes.json().data.codigo as string;

    const confirmRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/dispositivos`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        codigo: code,
        tipo: 'tv',
        apelido: params.apelido,
        ...(params.escopos ? { escopos: params.escopos } : {}),
      },
    });
    expect(confirmRes.statusCode).toBe(201);

    const statusRes = await app.inject({
      method: 'GET',
      url: `/api/v1/pareamento/${code}/status`,
    });
    expect(statusRes.statusCode).toBe(200);
    const secret = statusRes.json().data.device_secret as string;
    expect(secret).toBeTruthy();
    return secret;
  }

  beforeAll(async () => {
    adminSql = postgres(SUPERUSER_URL, { max: 2, onnotice: () => {} });
    await adminSql.unsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qflow_migrator') THEN
          CREATE ROLE qflow_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD 'migrator_pw';
        ELSE
          ALTER ROLE qflow_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD 'migrator_pw';
        END IF;

        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qflow_app') THEN
          CREATE ROLE qflow_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'app_pw';
        ELSE
          ALTER ROLE qflow_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'app_pw';
        END IF;
      END
      $$;
      DROP SCHEMA IF EXISTS drizzle CASCADE;
      DROP SCHEMA IF EXISTS public CASCADE;
      CREATE SCHEMA public;
      ALTER SCHEMA public OWNER TO qflow_migrator;
      GRANT USAGE ON SCHEMA public TO PUBLIC;
      GRANT ALL ON DATABASE qflow_test TO qflow_migrator;
      GRANT ALL ON SCHEMA public TO qflow_migrator;
    `);

    migratorSql = postgres(MIGRATOR_URL, { max: 2, onnotice: () => {} });
    const migratorDb = drizzle(migratorSql);
    await migrate(migratorDb, { migrationsFolder: MIGRATIONS_FOLDER });

    const rlsSql = await readFile(RLS_SQL_PATH, 'utf8');
    await migratorSql.unsafe(rlsSql);

    const superHash = await hashPassword(superAdminPassword);
    await migratorSql`
      INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel, ativo)
      VALUES (${superAdminId}, NULL, 'Super Admin', ${superAdminEmail}, ${superHash}, 'super_admin', true)
    `;

    const built = await buildServer({ env: BASE_ENV });
    app = built.app;
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: superAdminEmail, senha: superAdminPassword },
    });
    expect(loginRes.statusCode).toBe(200);
    const superToken = loginRes.json().data.access_token as string;

    const orgRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/organizacoes',
      headers: { authorization: `Bearer ${superToken}` },
      payload: { nome: 'Clínica Aurora', slug: 'clinica-aurora' },
    });
    expect(orgRes.statusCode).toBe(201);
    const orgId = orgRes.json().data.organizacao.id as string;

    const inviteRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platform/organizacoes/${orgId}/convites`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: { email: 'admin@aurora.local', papel: 'org_admin' },
    });
    expect(inviteRes.statusCode).toBe(201);
    const tokenConvite = inviteRes.json().data.token_convite as string;

    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/convites/aceitar',
      payload: {
        token: tokenConvite,
        nome: 'Admin Aurora',
        senha: 'OrgAdmin#Password2026',
      },
    });
    expect(acceptRes.statusCode).toBe(201);
    orgAdminToken = acceptRes.json().data.access_token as string;

    const unitRes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        nome: 'Unidade Centro',
        slug: 'centro',
        template_nicho: 'saude',
      },
    });
    expect(unitRes.statusCode).toBe(201);
    unidadeId = unitRes.json().data.unidade.id as string;

    const etapaRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/etapas`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        nome: 'Consultório Especializado',
        ordem: 3,
        rotulo_mesa: 'Consultório',
      },
    });
    expect(etapaRes.statusCode).toBe(201);
    etapaId = etapaRes.json().data.etapa.id as string;

    const destinoRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/destinos`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        etapa_id: etapaId,
        nome: 'Oncologia Pediátrica',
        sla_minutos: 15,
      },
    });
    expect(destinoRes.statusCode).toBe(201);
    sensitiveDestinoId = destinoRes.json().data.destino.id as string;

    unscopedTvSecret = await pairTvDevice({ apelido: 'TV Recepção Geral' });
    scopedTvSecret = await pairTvDevice({
      apelido: 'TV Ala Específica',
      escopos: [{ destino_id: sensitiveDestinoId }],
    });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
  });

  it('includes authoritative organizacao and unidade metadata with filtrado=false for unscoped TV and org_admin', async () => {
    const deviceSse = new SseTestClient();
    const humanSse = new SseTestClient();

    try {
      await Promise.all([
        deviceSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/tv`, {
          'x-device-secret': unscopedTvSecret,
        }),
        humanSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/tv`, {
          authorization: `Bearer ${orgAdminToken}`,
        }),
      ]);

      expect(deviceSse.status).toBe(200);
      expect(humanSse.status).toBe(200);

      for (const client of [deviceSse, humanSse]) {
        const snapEv = await client.waitForEvent((e) => e.event === 'snapshot');
        const snap = tvStreamSnapshotSchema.parse(snapEv.data);
        expect(snap.organizacao).toEqual({
          nome: 'Clínica Aurora',
          slug: 'clinica-aurora',
        });
        expect(snap.unidade).toEqual({
          nome: 'Unidade Centro',
          slug: 'centro',
          locale: 'en',
          timezone: 'America/Sao_Paulo',
        });
        expect(snap.escopo_ativo).toEqual({
          filtrado: false,
          quantidade_filtros: 0,
          rotulos: [],
        });
      }
    } finally {
      deviceSse.close();
      humanSse.close();
    }
  });

  it('redacts escopo_ativo labels when modo_privacidade_lgpd = true and exposes labels only when false', async () => {
    const scopedSse = new SseTestClient();
    const reopenedSse = new SseTestClient();

    try {
      await scopedSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/tv`, {
        'x-device-secret': scopedTvSecret,
      });
      expect(scopedSse.status).toBe(200);

      // 1. Default saude template starts with modo_privacidade_lgpd = true -> strict redaction
      const initialSnapEv = await scopedSse.waitForEvent((e) => e.event === 'snapshot');
      expect(initialSnapEv.rawData).not.toContain('Oncologia');
      const initialSnap = tvStreamSnapshotSchema.parse(initialSnapEv.data);
      expect(initialSnap.modo_privacidade_lgpd).toBe(true);
      expect(initialSnap.organizacao).toEqual({
        nome: 'Clínica Aurora',
        slug: 'clinica-aurora',
      });
      expect(initialSnap.unidade).toEqual({
        nome: 'Unidade Centro',
        slug: 'centro',
        locale: 'en',
        timezone: 'America/Sao_Paulo',
      });
      expect(initialSnap.escopo_ativo).toEqual({
        filtrado: true,
        quantidade_filtros: 1,
        rotulos: [],
      });

      // 2. Disable LGPD privacy mode -> live unit_config_updated & fresh snapshot expose label
      const disableLgpdRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/unidades/${unidadeId}/configuracoes`,
        headers: { authorization: `Bearer ${orgAdminToken}` },
        payload: { modo_privacidade_lgpd: false },
      });
      expect(disableLgpdRes.statusCode).toBe(200);

      const liveOpenEv = await scopedSse.waitForEvent(
        (e) =>
          e.event === 'unit_config_updated' &&
          (e.data as { data?: { modo_privacidade_lgpd?: boolean } }).data
            ?.modo_privacidade_lgpd === false,
      );
      const parsedOpenEvt = tvStreamEventSchema.parse(liveOpenEv.data);
      expect(parsedOpenEvt.type).toBe('unit_config_updated');
      if (parsedOpenEvt.type === 'unit_config_updated') {
        expect(parsedOpenEvt.data.escopo_ativo).toEqual({
          filtrado: true,
          quantidade_filtros: 1,
          rotulos: ['Oncologia Pediátrica'],
        });
      }

      await reopenedSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/tv`, {
        'x-device-secret': scopedTvSecret,
      });
      const openSnapEv = await reopenedSse.waitForEvent((e) => e.event === 'snapshot');
      const openSnap = tvStreamSnapshotSchema.parse(openSnapEv.data);
      expect(openSnap.modo_privacidade_lgpd).toBe(false);
      expect(openSnap.escopo_ativo).toEqual({
        filtrado: true,
        quantidade_filtros: 1,
        rotulos: ['Oncologia Pediátrica'],
      });

      // 3. Re-enable LGPD privacy mode -> live unit_config_updated redacts labels again
      const enableLgpdRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/unidades/${unidadeId}/configuracoes`,
        headers: { authorization: `Bearer ${orgAdminToken}` },
        payload: { modo_privacidade_lgpd: true },
      });
      expect(enableLgpdRes.statusCode).toBe(200);

      const liveClosedEv = await scopedSse.waitForEvent(
        (e) =>
          e.event === 'unit_config_updated' &&
          (e.data as { data?: { modo_privacidade_lgpd?: boolean } }).data
            ?.modo_privacidade_lgpd === true,
      );
      expect(liveClosedEv.rawData).not.toContain('Oncologia');
      const parsedClosedEvt = tvStreamEventSchema.parse(liveClosedEv.data);
      if (parsedClosedEvt.type === 'unit_config_updated') {
        expect(parsedClosedEvt.data.escopo_ativo).toEqual({
          filtrado: true,
          quantidade_filtros: 1,
          rotulos: [],
        });
      }
    } finally {
      scopedSse.close();
      reopenedSse.close();
    }
  });
});
