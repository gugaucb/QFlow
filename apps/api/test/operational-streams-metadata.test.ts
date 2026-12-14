import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  nocStreamSnapshotSchema,
  stationStreamSnapshotSchema,
  totemStreamSnapshotSchema,
} from '@qflow/contracts';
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
        const timer = setTimeout(
          resolve,
          Math.min(100, Math.max(10, deadline - Date.now())),
        );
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

describe('Seam 2: /stream/totem, /stream/station & /stream/noc authoritative metadata and strict isolation', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let app: FastifyInstance;
  let baseUrl = '';

  const superAdminId = generateUuidV7();
  const superAdminEmail = 'super-op-streams@qflow.local';
  const superAdminPassword = 'SuperAdmin#Password2026';

  let orgAdminToken = '';
  let attendantToken = '';
  let unidadeId = '';
  let totemSecret = '';
  let stationSecret = '';
  let nocSecret = '';

  async function pairDevice(params: {
    tipo: 'totem' | 'station' | 'noc';
    apelido: string;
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
        tipo: params.tipo,
        apelido: params.apelido,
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

    const createAttendantRes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/usuarios',
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        nome: 'Atendente Aurora',
        email: 'atendente@aurora.local',
        senha: 'Attendant#Password2026',
        papel: 'attendant',
        unidade_ids: [unidadeId],
      },
    });
    expect(createAttendantRes.statusCode).toBe(201);

    const attendantLoginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'atendente@aurora.local',
        senha: 'Attendant#Password2026',
      },
    });
    expect(attendantLoginRes.statusCode).toBe(200);
    attendantToken = attendantLoginRes.json().data.access_token as string;

    totemSecret = await pairDevice({ tipo: 'totem', apelido: 'Totem Centro' });
    stationSecret = await pairDevice({ tipo: 'station', apelido: 'Estação Centro 1' });
    nocSecret = await pairDevice({ tipo: 'noc', apelido: 'NOC Centro' });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
  });

  it('includes authoritative organizacao and unidade metadata in /stream/totem, /stream/station, and /stream/noc snapshots', async () => {
    const totemDeviceSse = new SseTestClient();
    const totemAdminSse = new SseTestClient();
    const stationDeviceSse = new SseTestClient();
    const stationAttendantSse = new SseTestClient();
    const nocDeviceSse = new SseTestClient();
    const nocAdminSse = new SseTestClient();

    try {
      await Promise.all([
        totemDeviceSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/totem`, {
          'x-device-secret': totemSecret,
        }),
        totemAdminSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/totem`, {
          authorization: `Bearer ${orgAdminToken}`,
        }),
        stationDeviceSse.connect(
          `${baseUrl}/api/v1/unidades/${unidadeId}/stream/station`,
          { 'x-device-secret': stationSecret },
        ),
        stationAttendantSse.connect(
          `${baseUrl}/api/v1/unidades/${unidadeId}/stream/station`,
          { authorization: `Bearer ${attendantToken}` },
        ),
        nocDeviceSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/noc`, {
          'x-device-secret': nocSecret,
        }),
        nocAdminSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/noc`, {
          authorization: `Bearer ${orgAdminToken}`,
        }),
      ]);

      expect(totemDeviceSse.status).toBe(200);
      expect(totemAdminSse.status).toBe(200);
      expect(stationDeviceSse.status).toBe(200);
      expect(stationAttendantSse.status).toBe(200);
      expect(nocDeviceSse.status).toBe(200);
      expect(nocAdminSse.status).toBe(200);

      for (const client of [totemDeviceSse, totemAdminSse]) {
        const ev = await client.waitForEvent((e) => e.event === 'snapshot');
        const snap = totemStreamSnapshotSchema.parse(ev.data);
        expect(snap.organizacao).toEqual({
          nome: 'Clínica Aurora',
          slug: 'clinica-aurora',
        });
        expect(snap.unidade.nome).toBe('Unidade Centro');
        expect(snap.unidade.slug).toBe('centro');
      }

      for (const client of [stationDeviceSse, stationAttendantSse]) {
        const ev = await client.waitForEvent((e) => e.event === 'snapshot');
        const snap = stationStreamSnapshotSchema.parse(ev.data);
        expect(snap.organizacao).toEqual({
          nome: 'Clínica Aurora',
          slug: 'clinica-aurora',
        });
        expect(snap.unidade).toEqual({
          nome: 'Unidade Centro',
          slug: 'centro',
        });
      }

      for (const client of [nocDeviceSse, nocAdminSse]) {
        const ev = await client.waitForEvent((e) => e.event === 'snapshot');
        const snap = nocStreamSnapshotSchema.parse(ev.data);
        expect(snap.organizacao).toEqual({
          nome: 'Clínica Aurora',
          slug: 'clinica-aurora',
        });
        expect(snap.unidade).toEqual({
          nome: 'Unidade Centro',
          slug: 'centro',
        });
      }
    } finally {
      totemDeviceSse.close();
      totemAdminSse.close();
      stationDeviceSse.close();
      stationAttendantSse.close();
      nocDeviceSse.close();
      nocAdminSse.close();
    }
  });

  it('enforces strict isolation between station (Painel da Mesa) and noc (NOC Gerencial) streams', async () => {
    const stationOnNoc = await fetch(
      `${baseUrl}/api/v1/unidades/${unidadeId}/stream/noc`,
      { headers: { 'x-device-secret': stationSecret } },
    );
    expect(stationOnNoc.status).toBe(403);

    const nocOnStation = await fetch(
      `${baseUrl}/api/v1/unidades/${unidadeId}/stream/station`,
      { headers: { 'x-device-secret': nocSecret } },
    );
    expect(nocOnStation.status).toBe(403);

    const attendantOnNoc = await fetch(
      `${baseUrl}/api/v1/unidades/${unidadeId}/stream/noc`,
      { headers: { authorization: `Bearer ${attendantToken}` } },
    );
    expect(attendantOnNoc.status).toBe(403);
  });
});
