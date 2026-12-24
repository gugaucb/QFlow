import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  publicoSenhaResponseSchema,
  ticketStreamEventSchema,
  ticketStreamSnapshotSchema,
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

  async connect(url: string): Promise<void> {
    const res = await fetch(url, { signal: this.controller.signal });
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

interface IssuedTicketSeed {
  unidadeId: string;
  mesaId: string;
  codigo: string;
  verificador: string;
  tokenPublico: string;
}

describe('Seam 2: Consulta pública escopada, fallback seguro /u/:slug, metadados de ticket e cobertura adversarial', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let appSql: postgres.Sql;
  let app: FastifyInstance;
  let baseUrl = '';

  const superAdminId = generateUuidV7();
  const superAdminEmail = 'super-publico@qflow.local';
  const superAdminPassword = 'SuperAdmin#Password2026';

  let superAdminToken = '';
  let orgAId = '';
  let orgBId = '';
  let orgAAdminToken = '';
  let orgBAdminToken = '';

  let alfaMatrizTicket!: IssuedTicketSeed;
  let betaMatrizTicket!: IssuedTicketSeed;
  let alfaExclusivaTicket!: IssuedTicketSeed;
  let alfaSulTicket!: IssuedTicketSeed;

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

    appSql = postgres(APP_URL, { max: 2, onnotice: () => {} });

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
    superAdminToken = loginRes.json().data.access_token as string;

    const provisionOrg = async (nome: string, slug: string, email: string) => {
      const orgRes = await app.inject({
        method: 'POST',
        url: '/api/v1/platform/organizacoes',
        headers: { authorization: `Bearer ${superAdminToken}` },
        payload: { nome, slug },
      });
      expect(orgRes.statusCode).toBe(201);
      const orgId = orgRes.json().data.organizacao.id as string;

      const invRes = await app.inject({
        method: 'POST',
        url: `/api/v1/platform/organizacoes/${orgId}/convites`,
        headers: { authorization: `Bearer ${superAdminToken}` },
        payload: { email, papel: 'org_admin' },
      });
      expect(invRes.statusCode).toBe(201);

      const accRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/convites/aceitar',
        payload: {
          token: invRes.json().data.token_convite,
          nome: `Admin ${nome}`,
          senha: 'OrgAdmin#Password2026',
        },
      });
      expect(accRes.statusCode).toBe(201);

      return {
        orgId,
        adminToken: accRes.json().data.access_token as string,
      };
    };

    const orgA = await provisionOrg('Clínica Alfa', 'org-alfa', 'alfa@publico.local');
    orgAId = orgA.orgId;
    orgAAdminToken = orgA.adminToken;

    const orgB = await provisionOrg('Clínica Beta', 'org-beta', 'beta@publico.local');
    orgBId = orgB.orgId;
    orgBAdminToken = orgB.adminToken;

    const createUnitAndIssueTicket = async (
      adminToken: string,
      nome: string,
      slug: string,
      idemKey: string,
    ): Promise<IssuedTicketSeed> => {
      const unitRes = await app.inject({
        method: 'POST',
        url: '/api/v1/organizacao/unidades',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { nome, slug, template_nicho: 'direto' },
      });
      expect(unitRes.statusCode).toBe(201);
      const unitData = unitRes.json().data;
      const unidadeId = unitData.unidade.id as string;
      const filaId = (
        unitData.filas.find((f: { prefixo: string }) => f.prefixo === 'G') ??
        unitData.filas[0]
      ).id as string;
      const mesaId = unitData.mesas[0].id as string;

      const openRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/unidades/${unidadeId}/recepcao`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { recepcao_aberta: true },
      });
      expect(openRes.statusCode).toBe(200);

      const emitRes = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/senhas`,
        headers: {
          authorization: `Bearer ${adminToken}`,
          'idempotency-key': idemKey,
        },
        payload: { fila_id: filaId },
      });
      expect(emitRes.statusCode).toBe(201);
      const emitData = emitRes.json().data;

      return {
        unidadeId,
        mesaId,
        codigo: emitData.senha.codigo as string,
        verificador: emitData.codigo_verificador as string,
        tokenPublico: emitData.token_publico as string,
      };
    };

    alfaMatrizTicket = await createUnitAndIssueTicket(
      orgAAdminToken,
      'Matriz Alfa',
      'matriz',
      'seed-alfa-matriz',
    );
    betaMatrizTicket = await createUnitAndIssueTicket(
      orgBAdminToken,
      'Matriz Beta',
      'matriz',
      'seed-beta-matriz',
    );
    alfaExclusivaTicket = await createUnitAndIssueTicket(
      orgAAdminToken,
      'Unidade Exclusiva Alfa',
      'unidade-exclusiva-alfa',
      'seed-alfa-exclusiva',
    );
    alfaSulTicket = await createUnitAndIssueTicket(
      orgAAdminToken,
      'Unidade Sul Alfa',
      'unidade-sul',
      'seed-alfa-sul',
    );

    // Ensure both matriz units emitted the exact same Senha code (G-001)
    expect(alfaMatrizTicket.codigo).toBe('G-001');
    expect(betaMatrizTicket.codigo).toBe('G-001');
    expect(alfaMatrizTicket.tokenPublico).not.toBe(betaMatrizTicket.tokenPublico);
  }, 45_000);

  afterAll(async () => {
    await app?.close();
    await Promise.allSettled([
      appSql?.end({ timeout: 5 }),
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
  });

  it('1. isolates POST /api/v1/publico/o/:orgSlug/u/:unitSlug/consultar across orgs with identical unitSlug & Senha and enforces composite IP+orgSlug+unitSlug rate limit', async () => {
    // Scoped lookup for Org Alfa / matriz succeeds (case-insensitive)
    const alfaLookup = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/o/org-alfa/u/matriz/consultar',
      payload: {
        codigo: alfaMatrizTicket.codigo.toLowerCase(),
        codigo_verificador: alfaMatrizTicket.verificador.toLowerCase(),
      },
    });
    expect(alfaLookup.statusCode).toBe(200);
    expect(alfaLookup.json().data.token_publico).toBe(alfaMatrizTicket.tokenPublico);

    // Scoped lookup for Org Beta / matriz succeeds independently
    const betaLookup = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/o/org-beta/u/matriz/consultar',
      payload: {
        codigo: betaMatrizTicket.codigo,
        codigo_verificador: betaMatrizTicket.verificador,
      },
    });
    expect(betaLookup.statusCode).toBe(200);
    expect(betaLookup.json().data.token_publico).toBe(betaMatrizTicket.tokenPublico);

    // Cross-tenant probe: Alfa verifier against Beta URL & vice-versa -> 404 NOT_FOUND
    const crossTenantAlfaToBeta = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/o/org-beta/u/matriz/consultar',
      payload: {
        codigo: alfaMatrizTicket.codigo,
        codigo_verificador: alfaMatrizTicket.verificador,
      },
    });
    expect(crossTenantAlfaToBeta.statusCode).toBe(404);
    expect(crossTenantAlfaToBeta.json().error.code).toBe('NOT_FOUND');

    const crossTenantBetaToAlfa = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/o/org-alfa/u/matriz/consultar',
      payload: {
        codigo: betaMatrizTicket.codigo,
        codigo_verificador: betaMatrizTicket.verificador,
      },
    });
    expect(crossTenantBetaToAlfa.statusCode).toBe(404);
    expect(crossTenantBetaToAlfa.json().error.code).toBe('NOT_FOUND');

    // Cross-unit probe within same org -> 404 NOT_FOUND
    const crossUnit = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/o/org-alfa/u/unidade-sul/consultar',
      payload: {
        codigo: alfaMatrizTicket.codigo,
        codigo_verificador: alfaMatrizTicket.verificador,
      },
    });
    expect(crossUnit.statusCode).toBe(404);
    expect(crossUnit.json().error.code).toBe('NOT_FOUND');

    // Invalid slugs rejected with 400 VALIDATION_ERROR
    for (const [orgSlug, unitSlug] of [
      ['a', 'matriz'],
      ['-bad', 'matriz'],
      ['org-alfa', 'bad--slug'],
      ['org-alfa', 'x'],
    ]) {
      const invalidRes = await app.inject({
        method: 'POST',
        url: `/api/v1/publico/o/${orgSlug}/u/${unitSlug}/consultar`,
        payload: {
          codigo: 'G-001',
          codigo_verificador: '7K9M',
        },
      });
      expect(invalidRes.statusCode).toBe(400);
      expect(invalidRes.json().error.code).toBe('VALIDATION_ERROR');
    }

    // Composite rate limit (IP + orgSlug + unitSlug): use dedicated X-Forwarded-For IP
    // from TRUST_PROXY_CIDRS? Let's test from a clean synthetic IP header or direct remoteAddress.
    // Fastify inject defaults remoteAddress to 127.0.0.1 which matches TRUST_PROXY_CIDRS.
    // Using remoteAddress per client avoids interfering with earlier tests.
    const rateIp = '198.51.100.42';
    for (let i = 0; i < 15; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/publico/o/org-alfa/u/matriz/consultar',
        remoteAddress: rateIp,
        payload: {
          codigo: 'G-001',
          codigo_verificador: 'ZZZZ',
        },
      });
      expect(res.statusCode).toBe(404);
    }

    // 16th request on same IP + org-alfa + matriz -> 429 RATE_LIMITED
    const limitedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/o/org-alfa/u/matriz/consultar',
      remoteAddress: rateIp,
      payload: {
        codigo: alfaMatrizTicket.codigo,
        codigo_verificador: alfaMatrizTicket.verificador,
      },
    });
    expect(limitedRes.statusCode).toBe(429);
    expect(limitedRes.json().error.code).toBe('RATE_LIMITED');

    // Same IP on different orgSlug (org-beta/matriz) is NOT rate-limited
    const otherOrgSameIp = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/o/org-beta/u/matriz/consultar',
      remoteAddress: rateIp,
      payload: {
        codigo: betaMatrizTicket.codigo,
        codigo_verificador: betaMatrizTicket.verificador,
      },
    });
    expect(otherOrgSameIp.statusCode).toBe(200);
    expect(otherOrgSameIp.json().data.token_publico).toBe(betaMatrizTicket.tokenPublico);

    // Same IP and same orgSlug on different unitSlug (org-alfa/unidade-sul) is NOT rate-limited
    const otherUnitSameIp = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/o/org-alfa/u/unidade-sul/consultar',
      remoteAddress: rateIp,
      payload: {
        codigo: alfaSulTicket.codigo,
        codigo_verificador: alfaSulTicket.verificador,
      },
    });
    expect(otherUnitSameIp.statusCode).toBe(200);
    expect(otherUnitSameIp.json().data.token_publico).toBe(alfaSulTicket.tokenPublico);

    // Shared client-scoped ceiling (45/min per IP across legacy + scoped lookup routes)
    // stops verifier-code guessing by rotating slug/org/unit identifiers.
    let lookupSprayBlocked = 0;
    let lookupSprayBlockedMax: number | undefined;
    for (let i = 0; i < 35; i++) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/publico/o/spray-org-${i}/u/spray-unit-${i}/consultar`,
        remoteAddress: rateIp,
        payload: { codigo: 'G-001', codigo_verificador: 'ZZZZ' },
      });
      if (res.statusCode === 429) {
        lookupSprayBlocked += 1;
        lookupSprayBlockedMax ??= res.json().error.details.max as number;
      } else {
        expect(res.statusCode).toBe(404);
      }
    }
    expect(lookupSprayBlocked).toBeGreaterThanOrEqual(5);
    expect(lookupSprayBlockedMax).toBe(45);
  });

  it('2. hardens legacy POST /api/v1/publico/unidades/:slug/consultar to fail safely when slug is ambiguous across active Organizations', async () => {
    // Unambiguous slug succeeds
    const unambiguous = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/unidades/unidade-exclusiva-alfa/consultar',
      payload: {
        codigo: alfaExclusivaTicket.codigo,
        codigo_verificador: alfaExclusivaTicket.verificador,
      },
    });
    expect(unambiguous.statusCode).toBe(200);
    expect(unambiguous.json().data.token_publico).toBe(alfaExclusivaTicket.tokenPublico);

    // Ambiguous slug (`matriz` active in both org-alfa and org-beta) MUST fail safely for BOTH
    const ambiguousAlfa = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/unidades/matriz/consultar',
      payload: {
        codigo: alfaMatrizTicket.codigo,
        codigo_verificador: alfaMatrizTicket.verificador,
      },
    });
    expect(ambiguousAlfa.statusCode).toBe(404);
    expect(ambiguousAlfa.json().error.code).toBe('NOT_FOUND');

    const ambiguousBeta = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/unidades/matriz/consultar',
      payload: {
        codigo: betaMatrizTicket.codigo,
        codigo_verificador: betaMatrizTicket.verificador,
      },
    });
    expect(ambiguousBeta.statusCode).toBe(404);
    expect(ambiguousBeta.json().error.code).toBe('NOT_FOUND');
    // Same opaque message (zero leakage of ambiguity or third-party Org existence)
    expect(ambiguousAlfa.json().error.message).toBe(
      ambiguousBeta.json().error.message,
    );

    // Suspend Org Beta -> `matriz` now belongs to only ONE active Organization (`org-alfa`)
    const suspendBeta = await app.inject({
      method: 'PATCH',
      url: `/api/v1/platform/organizacoes/${orgBId}/status`,
      headers: { authorization: `Bearer ${superAdminToken}` },
      payload: { status: 'suspensa' },
    });
    expect(suspendBeta.statusCode).toBe(200);

    try {
      const legacyAfterSuspend = await app.inject({
        method: 'POST',
        url: '/api/v1/publico/unidades/matriz/consultar',
        payload: {
          codigo: alfaMatrizTicket.codigo,
          codigo_verificador: alfaMatrizTicket.verificador,
        },
      });
      expect(legacyAfterSuspend.statusCode).toBe(200);
      expect(legacyAfterSuspend.json().data.token_publico).toBe(
        alfaMatrizTicket.tokenPublico,
      );

      // Beta ticket remains inaccessible across legacy, scoped, GET token, and ticket stream
      const betaLegacy = await app.inject({
        method: 'POST',
        url: '/api/v1/publico/unidades/matriz/consultar',
        payload: {
          codigo: betaMatrizTicket.codigo,
          codigo_verificador: betaMatrizTicket.verificador,
        },
      });
      expect(betaLegacy.statusCode).toBe(404);

      const betaScoped = await app.inject({
        method: 'POST',
        url: '/api/v1/publico/o/org-beta/u/matriz/consultar',
        payload: {
          codigo: betaMatrizTicket.codigo,
          codigo_verificador: betaMatrizTicket.verificador,
        },
      });
      expect(betaScoped.statusCode).toBe(404);

      const betaTokenRes = await app.inject({
        method: 'GET',
        url: `/api/v1/publico/senhas/${betaMatrizTicket.tokenPublico}`,
      });
      expect(betaTokenRes.statusCode).toBe(410);

      const betaStreamRes = await app.inject({
        method: 'GET',
        url: `/api/v1/publico/stream/ticket/${betaMatrizTicket.tokenPublico}`,
      });
      expect(betaStreamRes.statusCode).toBe(410);
    } finally {
      const reactivateBeta = await app.inject({
        method: 'PATCH',
        url: `/api/v1/platform/organizacoes/${orgBId}/status`,
        headers: { authorization: `Bearer ${superAdminToken}` },
        payload: { status: 'ativa' },
      });
      expect(reactivateBeta.statusCode).toBe(200);
    }

    // Once Org Beta is active again, legacy /unidades/matriz/consultar returns 404 again
    const ambiguousAgain = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/unidades/matriz/consultar',
      payload: {
        codigo: alfaMatrizTicket.codigo,
        codigo_verificador: alfaMatrizTicket.verificador,
      },
    });
    expect(ambiguousAgain.statusCode).toBe(404);
  });

  it('3. enriches GET /api/v1/publico/senhas/:token and /api/v1/publico/stream/ticket/:token with Organização & Unidade metadata and zero PII', async () => {
    const tokenRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publico/senhas/${alfaMatrizTicket.tokenPublico}`,
    });
    expect(tokenRes.statusCode).toBe(200);

    const parsedTokenData = publicoSenhaResponseSchema.parse(tokenRes.json().data);
    expect(parsedTokenData.organizacao_nome).toBe('Clínica Alfa');
    expect(parsedTokenData.organizacao_slug).toBe('org-alfa');
    expect(parsedTokenData.unidade_nome).toBe('Matriz Alfa');
    expect(parsedTokenData.unidade_slug).toBe('matriz');
    expect(parsedTokenData).not.toHaveProperty('codigo_verificador');
    expect(parsedTokenData).not.toHaveProperty('email');
    expect(parsedTokenData).not.toHaveProperty('atendente_nome');

    // Open live SSE ticket stream for Org Alfa / Matriz
    const sse = new SseTestClient();
    await sse.connect(
      `${baseUrl}/api/v1/publico/stream/ticket/${alfaMatrizTicket.tokenPublico}`,
    );
    expect(sse.status).toBe(200);

    try {
      const snapEvent = await sse.waitForEvent((ev) => ev.event === 'snapshot');
      const snapshot = ticketStreamSnapshotSchema.parse(snapEvent.data);
      expect(snapshot.organizacao_nome).toBe('Clínica Alfa');
      expect(snapshot.organizacao_slug).toBe('org-alfa');
      expect(snapshot.unidade_nome).toBe('Matriz Alfa');
      expect(snapshot.unidade_slug).toBe('matriz');
      expect(snapEvent.rawData).not.toContain(alfaMatrizTicket.verificador);

      // Create PIN atendente, open Mesa via /entrar-pin, and call next Senha in Org Alfa / Matriz
      const createAtendente = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${alfaMatrizTicket.unidadeId}/atendentes`,
        headers: { authorization: `Bearer ${orgAAdminToken}` },
        payload: { nome: 'Atendente Alfa', modo_autenticacao: 'pin', pin: '4829' },
      });
      expect(createAtendente.statusCode).toBe(201);

      const openMesa = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${alfaMatrizTicket.unidadeId}/mesas/${alfaMatrizTicket.mesaId}/entrar-pin`,
        headers: { authorization: `Bearer ${orgAAdminToken}` },
        payload: { pin: '4829' },
      });
      expect(openMesa.statusCode).toBe(200);

      const callNext = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${alfaMatrizTicket.unidadeId}/mesas/${alfaMatrizTicket.mesaId}/chamar-proximo`,
        headers: {
          authorization: `Bearer ${orgAAdminToken}`,
          'idempotency-key': 'call-next-alfa-1',
        },
      });
      expect(callNext.statusCode).toBe(200);

      const updateEvent = await sse.waitForEvent(
        (ev) => ev.event === 'ticket_updated',
      );
      const parsedUpdate = ticketStreamEventSchema.parse(updateEvent.data);
      expect(parsedUpdate.type).toBe('ticket_updated');
      if (parsedUpdate.type === 'ticket_updated') {
        expect(parsedUpdate.data.estado).toBe('em_atendimento');
        expect(parsedUpdate.data.organizacao_nome).toBe('Clínica Alfa');
        expect(parsedUpdate.data.organizacao_slug).toBe('org-alfa');
        expect(parsedUpdate.data.unidade_nome).toBe('Matriz Alfa');
        expect(parsedUpdate.data.unidade_slug).toBe('matriz');
      }
      expect(updateEvent.rawData).not.toContain('alfa@publico.local');
      expect(updateEvent.rawData).not.toContain(alfaMatrizTicket.verificador);
    } finally {
      sse.close();
    }
  });

  it('4. verifies SECURITY DEFINER functions and qflow_app NOBYPASSRLS isolation directly in PostgreSQL', async () => {
    const scopedAlfa = await appSql`
      SELECT * FROM fn_lookup_senha_por_codigo_escopado(
        'ORG-ALFA',
        'MATRIZ',
        ${alfaMatrizTicket.codigo.toLowerCase()},
        ${alfaMatrizTicket.verificador.toLowerCase()}
      )
    `;
    expect(scopedAlfa).toHaveLength(1);
    expect(Object.keys(scopedAlfa[0] ?? {})).toEqual(['token_publico']);
    expect(scopedAlfa[0]?.token_publico).toBe(alfaMatrizTicket.tokenPublico);

    // Ambiguous legacy lookup returns 0 rows even directly via SQL function
    const legacyAmbiguous = await appSql`
      SELECT * FROM fn_lookup_senha_por_codigo(
        'matriz',
        ${alfaMatrizTicket.codigo},
        ${alfaMatrizTicket.verificador}
      )
    `;
    expect(legacyAmbiguous).toHaveLength(0);

    // Token lookup exposes Org & Unit metadata without verifier
    const tokenRows = await appSql`
      SELECT * FROM fn_lookup_senha_por_token(${alfaMatrizTicket.tokenPublico})
    `;
    expect(tokenRows).toHaveLength(1);
    expect(tokenRows[0]?.organizacao_nome).toBe('Clínica Alfa');
    expect(tokenRows[0]?.organizacao_slug).toBe('org-alfa');
    expect(tokenRows[0]?.unidade_nome).toBe('Matriz Alfa');
    expect(tokenRows[0]?.unidade_slug).toBe('matriz');
    expect(tokenRows[0]).not.toHaveProperty('codigo_verificador');

    // Direct SELECT without tenant GUC under qflow_app returns 0 rows across RLS tables
    expect(await appSql`SELECT id FROM senhas`).toHaveLength(0);
    expect(await appSql`SELECT id FROM unidades`).toHaveLength(0);
    expect(await appSql`SELECT id FROM organizacoes`).toHaveLength(0);
  });
});
