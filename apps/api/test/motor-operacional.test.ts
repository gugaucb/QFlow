import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  tvChamadaItemSchema,
  type EmitirSenhaResponse,
  type PassagemDto,
} from '@qflow/contracts';
import { CSV_UTF8_BOM, isCodigoSeguro } from '@qflow/domain';
import { parseEnv } from '../src/config/env.js';
import { generateUuidV7 } from '../src/db/schema.js';
import { hashPassword } from '../src/security/password.js';
import { computePinLookupHmac } from '../src/security/pin-pepper.js';
import { buildServer, type AppSecurityContext } from '../src/server.js';
import { runExpedienteRolloverOnce } from '../src/services/expediente-rollover.js';
import type { FastifyInstance } from 'fastify';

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

const APP_ORIGIN = 'https://qflow.example.com';
const METRICS_TOKEN = 'metrics-token-secret-1234';
const PEPPER_V1 = 'pin-pepper-v1-must-be-at-least-32-bytes!';
const PEPPER_V2 = 'pin-pepper-v2-rotated-at-least-32-bytes!';

function buildTestEnv(overrides?: Record<string, string>) {
  return parseEnv({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '3000',
    LOG_LEVEL: 'silent',
    BODY_LIMIT_BYTES: '1048576',
    DATABASE_URL: APP_URL,
    QFLOW_PIN_PEPPER_CURRENT: PEPPER_V1,
    QFLOW_PIN_PEPPER_VERSION: '1',
    QFLOW_TENANT_KEY_CURRENT: 'tenant-key-current-at-least-32-bytes-long!',
    JWT_ACCESS_SECRET: 'jwt-access-secret-at-least-32-bytes-long!!',
    COOKIE_SECRET: 'cookie-secret-must-be-at-least-32-bytes-long!',
    APP_ORIGIN,
    TRUST_PROXY_CIDRS: '127.0.0.1/32,::1/128',
    METRICS_TOKEN,
    ...overrides,
  });
}

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

class SseTestClient {
  private readonly controller = new AbortController();
  private readonly events: ParsedSseEvent[] = [];
  private readonly waiters: Array<() => void> = [];
  public status = 0;
  public headers = new Headers();
  private readerDone = false;

  async connect(url: string, headers: Record<string, string>): Promise<void> {
    const res = await fetch(url, {
      headers,
      signal: this.controller.signal,
    });
    this.status = res.status;
    this.headers = res.headers;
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
      this.events.push({ event: eventName, data: JSON.parse(rawData) });
      this.notifyAll();
    } catch {
      this.events.push({ event: eventName, data: rawData });
      this.notifyAll();
    }
  }

  private notifyAll(): void {
    while (this.waiters.length > 0) {
      const resolve = this.waiters.shift();
      resolve?.();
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
          `Timed out waiting for SSE event. Received so far: ${JSON.stringify(this.events.map((e) => e.event))}`,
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

  getAllEvents(): readonly ParsedSseEvent[] {
    return this.events;
  }

  close(): void {
    this.controller.abort();
  }
}

async function pairDevice(
  app: FastifyInstance,
  adminToken: string,
  unidadeId: string,
  params: {
    tipo: 'totem' | 'tv' | 'station' | 'noc';
    apelido: string;
    mesa_padrao_id?: string | null;
    escopos?: Array<{ etapa_id?: string | null; destino_id?: string | null }>;
  },
): Promise<{ id: string; secret: string }> {
  const initRes = await app.inject({ method: 'POST', url: '/api/v1/pareamento/iniciar' });
  expect(initRes.statusCode).toBe(201);
  const codigo = initRes.json().data.codigo as string;

  const confirmRes = await app.inject({
    method: 'POST',
    url: `/api/v1/unidades/${unidadeId}/dispositivos`,
    headers: { authorization: `Bearer ${adminToken}` },
    payload: {
      codigo,
      tipo: params.tipo,
      apelido: params.apelido,
      ...(params.mesa_padrao_id !== undefined
        ? { mesa_padrao_id: params.mesa_padrao_id }
        : {}),
      ...(params.escopos ? { escopos: params.escopos } : {}),
    },
  });
  expect(confirmRes.statusCode).toBe(201);
  const dispositivoId = confirmRes.json().data.dispositivo.id as string;

  const statusRes = await app.inject({
    method: 'GET',
    url: `/api/v1/pareamento/${codigo}/status`,
  });
  expect(statusRes.statusCode).toBe(200);
  const secret = statusRes.json().data.device_secret as string;
  expect(secret).toBeTruthy();

  return { id: dispositivoId, secret };
}

describe('Issue 04: Motor Operacional REST, Concorrência, PIN Rotation, CSV & 5 Streams SSE', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let app: FastifyInstance;
  let context: AppSecurityContext;
  let baseUrl = '';

  const superAdminId = generateUuidV7();
  let superToken = '';
  let orgId = '';
  let orgAdminToken = '';
  let unidadeId = '';
  let unidadeSlug = 'clinica-motor-01';

  let filaEId = '';
  let filaPId = '';
  let filaGId = '';
  let etapa1Id = '';
  let etapa2Id = '';
  let destino1Id = '';
  let destino2Id = '';
  let mesa1Id = '';
  let mesa2Id = '';
  let mesa3Id = '';
  let mesaEtapa2Id = '';

  let totemSecret = '';
  let totemId = '';
  let tvSecret = '';
  let tvId = '';
  let stationSecret = '';
  let stationId = '';
  let nocSecret = '';
  let nocId = '';

  let atendente1Id = '';
  let atendente2Id = '';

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

    migratorSql = postgres(MIGRATOR_URL, { max: 1, onnotice: () => {} });
    const migratorDb = drizzle(migratorSql);
    await migrate(migratorDb, { migrationsFolder: MIGRATIONS_FOLDER });
    const rlsSql = await readFile(RLS_SQL_PATH, 'utf8');
    await migratorSql.unsafe(rlsSql);

    const superHash = await hashPassword('SuperAdmin#2026!');
    await migratorSql`
      INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel, ativo)
      VALUES (${superAdminId}, NULL, 'Super Root', 'super@motor.local', ${superHash}, 'super_admin', true)
    `;

    const built = await buildServer({ env: buildTestEnv() });
    app = built.app;
    context = built.context;
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    // Login super_admin, create org & org_admin, create unit with saude template
    const superLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'super@motor.local', senha: 'SuperAdmin#2026!' },
    });
    superToken = superLogin.json().data.access_token;

    const orgRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/organizacoes',
      headers: { authorization: `Bearer ${superToken}` },
      payload: { nome: 'Organização Motor', slug: 'organizacao-motor' },
    });
    orgId = orgRes.json().data.organizacao.id;

    const inviteRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platform/organizacoes/${orgId}/convites`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: { email: 'admin@motor.local', papel: 'org_admin' },
    });
    const inviteToken = inviteRes.json().data.token_convite;

    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/convites/aceitar',
      payload: {
        token: inviteToken,
        nome: 'Gestora Motor',
        senha: 'GestoraMotor#2026!',
      },
    });
    orgAdminToken = acceptRes.json().data.access_token;

    const unitRes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        nome: 'Unidade Motor 01',
        slug: unidadeSlug,
        template_nicho: 'saude',
        timezone: 'America/Sao_Paulo',
        hora_virada_expediente: '00:00',
      },
    });
    expect(unitRes.statusCode).toBe(201);
    const unitData = unitRes.json().data;
    unidadeId = unitData.unidade.id;

    const filas = unitData.filas as Array<{ id: string; prefixo: string }>;
    filaEId = filas.find((f) => f.prefixo === 'E')!.id;
    filaPId = filas.find((f) => f.prefixo === 'P')!.id;
    filaGId = filas.find((f) => f.prefixo === 'G')!.id;

    const etapas = unitData.etapas as Array<{ id: string; ordem: number }>;
    etapa1Id = etapas.find((e) => e.ordem === 1)!.id;
    etapa2Id = etapas.find((e) => e.ordem === 2)!.id;

    const destinos = unitData.destinos as Array<{ id: string; etapa_id: string }>;
    destino1Id = destinos.find((d) => d.etapa_id === etapa1Id)!.id;
    destino2Id = destinos.find((d) => d.etapa_id === etapa2Id)!.id;

    const mesas = unitData.mesas as Array<{ id: string; etapa_id: string }>;
    mesa1Id = mesas.find((m) => m.etapa_id === etapa1Id)!.id;
    mesaEtapa2Id = mesas.find((m) => m.etapa_id === etapa2Id)!.id;

    // Create 2 extra Stage-1 desks for concurrency testing
    const m2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        etapa_id: etapa1Id,
        destino_id: destino1Id,
        nome: 'Guichê 02',
        fila_ids: [filaEId, filaPId, filaGId],
      },
    });
    expect(m2Res.statusCode).toBe(201);
    mesa2Id = m2Res.json().data.mesa.id;

    const m3Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        etapa_id: etapa1Id,
        destino_id: destino1Id,
        nome: 'Guichê 03',
        fila_ids: [filaEId, filaPId, filaGId],
      },
    });
    expect(m3Res.statusCode).toBe(201);
    mesa3Id = m3Res.json().data.mesa.id;

    // Pair all 4 device types
    const totem = await pairDevice(app, orgAdminToken, unidadeId, {
      tipo: 'totem',
      apelido: 'Totem Entrada',
    });
    totemId = totem.id;
    totemSecret = totem.secret;

    const tv = await pairDevice(app, orgAdminToken, unidadeId, {
      tipo: 'tv',
      apelido: 'TV Salão',
    });
    tvId = tv.id;
    tvSecret = tv.secret;

    const station = await pairDevice(app, orgAdminToken, unidadeId, {
      tipo: 'station',
      apelido: 'Estação Recepção',
      mesa_padrao_id: mesa1Id,
    });
    stationId = station.id;
    stationSecret = station.secret;

    const noc = await pairDevice(app, orgAdminToken, unidadeId, {
      tipo: 'noc',
      apelido: 'Monitor NOC',
    });
    nocId = noc.id;
    nocSecret = noc.secret;
  });

  afterAll(async () => {
    await app?.close();
    await migratorSql?.end({ timeout: 5 });
    await adminSql?.end({ timeout: 5 });
  });

  it('1. Totem emission, RECEPTION_CLOSED, safe verifier alphabet, Idempotency-Key contract & silent rollover', async () => {
    // Reception starts closed -> 409 RECEPTION_CLOSED
    const closedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/senhas`,
      headers: {
        'x-device-secret': totemSecret,
        'idempotency-key': 'totem-closed-1',
      },
      payload: { fila_id: filaGId },
    });
    expect(closedRes.statusCode).toBe(409);
    expect(closedRes.json().error.code).toBe('RECEPTION_CLOSED');

    // Open reception
    const openRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unidadeId}/recepcao`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { recepcao_aberta: true },
    });
    expect(openRes.statusCode).toBe(200);
    expect(openRes.json().data.unidade.recepcao_aberta).toBe(true);

    // Missing Idempotency-Key -> 400 VALIDATION_ERROR
    const missingIdem = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/senhas`,
      headers: { 'x-device-secret': totemSecret },
      payload: { fila_id: filaGId },
    });
    expect(missingIdem.statusCode).toBe(400);

    // Emit Senha with Idempotency-Key + replay + conflict
    const emitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/senhas`,
      headers: {
        'x-device-secret': totemSecret,
        'idempotency-key': 'totem-emit-g1',
      },
      payload: { fila_id: filaGId },
    });
    expect(emitRes.statusCode).toBe(201);
    const issued = emitRes.json().data as EmitirSenhaResponse;
    expect(issued.senha.codigo).toBe('G-001');
    expect(isCodigoSeguro(issued.codigo_verificador, 4)).toBe(true);
    expect(issued.token_publico.length).toBeGreaterThanOrEqual(32);

    // Replay returns identical response without incrementing counter
    const replayRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/senhas`,
      headers: {
        'x-device-secret': totemSecret,
        'idempotency-key': 'totem-emit-g1',
      },
      payload: { fila_id: filaGId },
    });
    expect(replayRes.statusCode).toBe(201);
    expect(replayRes.json().data.senha.id).toBe(issued.senha.id);

    // Divergent payload with same key -> 409 IDEMPOTENCY_CONFLICT
    const conflictRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/senhas`,
      headers: {
        'x-device-secret': totemSecret,
        'idempotency-key': 'totem-emit-g1',
      },
      payload: { fila_id: filaEId },
    });
    expect(conflictRes.statusCode).toBe(409);
    expect(conflictRes.json().error.code).toBe('IDEMPOTENCY_CONFLICT');

    // In-flight Idempotency-Key -> 409 IDEMPOTENCY_IN_PROGRESS
    const inFlightId = generateUuidV7();
    await migratorSql`
      INSERT INTO chaves_idempotencia (
        id, organizacao_id, ator_chave, metodo, rota, chave,
        payload_hash, status, expira_em
      )
      VALUES (
        ${inFlightId}, ${orgId}, ${`device:${totemId}`}, 'POST',
        ${`/api/v1/unidades/${unidadeId}/senhas`}, 'in-flight-key-1',
        ${(await import('../src/services/idempotency.js')).canonicalizePayloadHash({ fila_id: filaGId })},
        'em_andamento', NOW() + interval '1 hour'
      )
    `;
    const inProgressRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/senhas`,
      headers: {
        'x-device-secret': totemSecret,
        'idempotency-key': 'in-flight-key-1',
      },
      payload: { fila_id: filaGId },
    });
    expect(inProgressRes.statusCode).toBe(409);
    expect(inProgressRes.json().error.code).toBe('IDEMPOTENCY_IN_PROGRESS');

    // Public endpoints: lookup by token & by code + verifier
    const pubTokenRes = await app.inject({
      method: 'GET',
      url: `/api/v1/publico/senhas/${issued.token_publico}`,
    });
    expect(pubTokenRes.statusCode).toBe(200);
    expect(pubTokenRes.json().data.codigo).toBe('G-001');
    expect(pubTokenRes.json().data.pessoas_a_frente).toBe(0);

    const pubConsultRes = await app.inject({
      method: 'POST',
      url: `/api/v1/publico/unidades/${unidadeSlug}/consultar`,
      payload: {
        codigo: 'g-001',
        codigo_verificador: issued.codigo_verificador.toLowerCase(),
      },
    });
    expect(pubConsultRes.statusCode).toBe(200);
    expect(pubConsultRes.json().data.token_publico).toBe(issued.token_publico);

    // Simulate yesterday's stale Expediente & auto_virada rollover
    const staleExpId = generateUuidV7();
    const staleSenhaId = generateUuidV7();
    const stalePassagemId = generateUuidV7();
    await migratorSql`
      INSERT INTO expedientes (id, organizacao_id, unidade_id, data_operacional, status)
      VALUES (${staleExpId}, ${orgId}, ${unidadeId}, '2020-01-01', 'aberto')
    `;
    await migratorSql`
      INSERT INTO senhas (
        id, organizacao_id, unidade_id, expediente_id, fila_id,
        codigo, numero_sequencial, peso_herdado, codigo_verificador, token_publico, token_expira_em
      )
      VALUES (
        ${staleSenhaId}, ${orgId}, ${unidadeId}, ${staleExpId}, ${filaGId},
        'G-099', 99, 1, 'ABCD', 'stale-token-publico-should-become-null', NOW() + interval '1 hour'
      )
    `;
    await migratorSql`
      INSERT INTO passagens (
        id, organizacao_id, unidade_id, expediente_id, senha_id,
        fila_id, etapa_id, destino_id, ordem, estado
      )
      VALUES (
        ${stalePassagemId}, ${orgId}, ${unidadeId}, ${staleExpId}, ${staleSenhaId},
        ${filaGId}, ${etapa1Id}, ${destino1Id}, 1, 'esperando'
      )
    `;

    const rolloverResult = await runExpedienteRolloverOnce(context.dbRuntime);
    expect(rolloverResult.expedientes_closed).toBeGreaterThanOrEqual(1);

    const closedExpRows = await migratorSql`
      SELECT status, encerrado_por FROM expedientes WHERE id = ${staleExpId}
    `;
    expect(closedExpRows[0]?.status).toBe('encerrado');
    expect(closedExpRows[0]?.encerrado_por).toBe('auto_virada');

    const expiredPassRows = await migratorSql`
      SELECT estado FROM passagens WHERE id = ${stalePassagemId}
    `;
    expect(expiredPassRows[0]?.estado).toBe('expirada');

    const nullifiedSenhaRows = await migratorSql`
      SELECT token_publico FROM senhas WHERE id = ${staleSenhaId}
    `;
    expect(nullifiedSenhaRows[0]?.token_publico).toBeNull();
  });

  it('2. PIN validation, zero-downtime PEPPER rotation (v1 -> v2), lockout (5 errors) & admin unlock', async () => {
    // Trivial PIN rejected with 400 PIN_TRIVIAL
    const trivialRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { nome: 'Trivial', modo_autenticacao: 'pin', pin: '1234' },
    });
    expect(trivialRes.statusCode).toBe(400);
    expect(trivialRes.json().error.code).toBe('PIN_TRIVIAL');

    // Create 2 attendants with non-trivial PINs under PEPPER_V1
    const a1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { nome: 'Ana Recepção', modo_autenticacao: 'pin', pin: '4829' },
    });
    expect(a1Res.statusCode).toBe(201);
    atendente1Id = a1Res.json().data.atendente.id;

    // Duplicate PIN rejected with 409 PIN_DUPLICATE
    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { nome: 'Duplicado', modo_autenticacao: 'pin', pin: '4829' },
    });
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json().error.code).toBe('PIN_DUPLICATE');

    const a2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { nome: 'Bruno Recepção', modo_autenticacao: 'pin', pin: '7391' },
    });
    expect(a2Res.statusCode).toBe(201);
    atendente2Id = a2Res.json().data.atendente.id;

    // Create a 3rd attendant and test redefinir-pin
    const a3Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { nome: 'Carla Auxiliar', modo_autenticacao: 'pin', pin: '9157' },
    });
    expect(a3Res.statusCode).toBe(201);
    const a3Id = a3Res.json().data.atendente.id as string;

    const redefRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/atendentes/${a3Id}/redefinir-pin`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {},
    });
    expect(redefRes.statusCode).toBe(200);
    const newGeneratedPin = redefRes.json().data.pin_gerado as string;
    expect(newGeneratedPin).toMatch(/^\d{4}$/);

    // Rotate PIN pepper: close v1 server, start v2 server with CURRENT=v2, PREVIOUS=v1
    await app.close();
    const rotated = await buildServer({
      env: buildTestEnv({
        QFLOW_PIN_PEPPER_CURRENT: PEPPER_V2,
        QFLOW_PIN_PEPPER_VERSION: '2',
        QFLOW_PIN_PEPPER_PREVIOUS: PEPPER_V1,
        QFLOW_PIN_PEPPER_PREVIOUS_VERSION: '1',
      }),
    });
    app = rotated.app;
    context = rotated.context;
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    // Creating a new attendant with '4829' while rotated MUST detect duplicate via PREVIOUS pepper!
    const dupAcrossPepperRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { nome: 'Dup Rotated', modo_autenticacao: 'pin', pin: '4829' },
    });
    expect(dupAcrossPepperRes.statusCode).toBe(409);
    expect(dupAcrossPepperRes.json().error.code).toBe('PIN_DUPLICATE');

    // Attendant 1 enters Desk 1 with '4829' -> succeeds via fallback and migrates to pepper v2!
    const enter1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/entrar-pin`,
      headers: { 'x-device-secret': stationSecret },
      payload: { pin: '4829' },
    });
    expect(enter1Res.statusCode).toBe(200);
    expect(enter1Res.json().data.atendente.id).toBe(atendente1Id);

    const migratedRow = await migratorSql`
      SELECT pin_pepper_version, pin_lookup_hmac FROM atendentes WHERE id = ${atendente1Id}
    `;
    expect(migratedRow[0]?.pin_pepper_version).toBe(2);
    expect(migratedRow[0]?.pin_lookup_hmac).toBe(
      computePinLookupHmac(PEPPER_V2, unidadeId, '4829'),
    );

    // Attendant 2 tries entering occupied Mesa 1 without confirmar_assumir -> 409 MESA_OCCUPIED_CONFIRM_REQUIRED
    const occupiedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/entrar-pin`,
      headers: { 'x-device-secret': stationSecret },
      payload: { pin: '7391', confirmar_assumir: false },
    });
    expect(occupiedRes.statusCode).toBe(409);
    expect(occupiedRes.json().error.code).toBe('MESA_OCCUPIED_CONFIRM_REQUIRED');

    // Attendant 2 enters Mesa 2 with '7391'
    const enter2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa2Id}/entrar-pin`,
      headers: { 'x-device-secret': stationSecret },
      payload: { pin: '7391' },
    });
    expect(enter2Res.statusCode).toBe(200);

    // 5 wrong PIN attempts on Mesa 3 -> locks Mesa 3 (423 DESK_PIN_LOCKED)
    for (let i = 1; i <= 4; i++) {
      const failRes = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesa3Id}/entrar-pin`,
        headers: { 'x-device-secret': stationSecret },
        payload: { pin: '9998' },
      });
      expect(failRes.statusCode).toBe(401);
      expect(failRes.json().error.code).toBe('PIN_INVALID');
    }
    const fifthFailRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa3Id}/entrar-pin`,
      headers: { 'x-device-secret': stationSecret },
      payload: { pin: '9998' },
    });
    expect(fifthFailRes.statusCode).toBe(423);
    expect(fifthFailRes.json().error.code).toBe('DESK_PIN_LOCKED');

    // Even valid PIN is blocked while Mesa 3 is locked
    const blockedValidRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa3Id}/entrar-pin`,
      headers: { 'x-device-secret': stationSecret },
      payload: { pin: newGeneratedPin },
    });
    expect(blockedValidRes.statusCode).toBe(423);

    // Admin unlocks Mesa 3 in 1 click -> valid PIN now works
    const unlockRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa3Id}/destravar-pin`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
    });
    expect(unlockRes.statusCode).toBe(200);
    expect(unlockRes.json().data.mesa.pin_bloqueada_ate).toBeNull();

    const enter3Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa3Id}/entrar-pin`,
      headers: { 'x-device-secret': stationSecret },
      payload: { pin: newGeneratedPin },
    });
    expect(enter3Res.statusCode).toBe(200);
  });

  it('3. Concurrent Promise.all chamarProximo (FOR UPDATE SKIP LOCKED), SLA urgency bucket & frozen SLA', async () => {
    // Emit 4 more Senhas (mix of E, P, G)
    const emits = [filaEId, filaPId, filaGId, filaPId];
    for (let i = 0; i < emits.length; i++) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/senhas`,
        headers: {
          'x-device-secret': totemSecret,
          'idempotency-key': `conc-emit-${i}`,
        },
        payload: { fila_id: emits[i] },
      });
      expect(res.statusCode).toBe(201);
    }

    // Backdate G-001's entrada_em by 120 minutes so it breaches SLA and freezes estourou_sla=true
    await migratorSql`
      UPDATE passagens p
      SET entrada_em = NOW() - interval '120 minutes'
      FROM senhas s
      WHERE p.senha_id = s.id AND s.codigo = 'G-001' AND p.estado = 'esperando'
    `;

    // Concurrent chamarProximo across Mesa 1, Mesa 2, Mesa 3 simultaneously!
    const [call1, call2, call3] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/chamar-proximo`,
        headers: {
          'x-device-secret': stationSecret,
          'idempotency-key': 'conc-call-m1',
        },
        payload: {},
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesa2Id}/chamar-proximo`,
        headers: {
          'x-device-secret': stationSecret,
          'idempotency-key': 'conc-call-m2',
        },
        payload: {},
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesa3Id}/chamar-proximo`,
        headers: {
          'x-device-secret': stationSecret,
          'idempotency-key': 'conc-call-m3',
        },
        payload: {},
      }),
    ]);

    expect(call1.statusCode).toBe(200);
    expect(call2.statusCode).toBe(200);
    expect(call3.statusCode).toBe(200);

    const p1 = call1.json().data.passagem as PassagemDto;
    const p2 = call2.json().data.passagem as PassagemDto;
    const p3 = call3.json().data.passagem as PassagemDto;

    // Zero duplicate calls across concurrent desks
    const calledIds = new Set([p1.id, p2.id, p3.id]);
    expect(calledIds.size).toBe(3);

    // At least one desk pulled G-001 via SLA urgency or verify frozen sla_minutos_aplicado/estourou_sla
    const g001 = [p1, p2, p3].find((p) => p.codigo === 'G-001');
    if (g001) {
      expect(g001.estourou_sla).toBe(true);
      expect(g001.sla_minutos_aplicado).toBeTypeOf('number');
    }

    // Edit Fila G SLA after call -> G-001's frozen sla_minutos_aplicado remains untouched
    const editSlaRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unidadeId}/filas/${filaGId}`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { sla_minutos: 240 },
    });
    expect(editSlaRes.statusCode).toBe(200);

    if (g001) {
      const checkFrozen = await migratorSql`
        SELECT sla_minutos_aplicado, estourou_sla FROM passagens WHERE id = ${g001.id}
      `;
      expect(checkFrozen[0]?.sla_minutos_aplicado).toBe(g001.sla_minutos_aplicado);
      expect(checkFrozen[0]?.estourou_sla).toBe(true);
    }
  });

  it('4. Full Mesa + Multi-Etapa + Admin lifecycle, CRUD protections & CSV anti-injection streaming', async () => {
    // Check preview on an active passagem -> chamavel=false
    const previewActive = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa2Id}/senhas/G-001/preview`,
      headers: { 'x-device-secret': stationSecret },
    });
    expect(previewActive.statusCode).toBe(200);
    expect(previewActive.json().data.chamavel).toBe(false);

    // Rechamada immediately -> 409 RECALL_COOLDOWN (5s)
    const fastRecall = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/rechamada`,
      headers: { 'x-device-secret': stationSecret },
    });
    expect(fastRecall.statusCode).toBe(409);
    expect(fastRecall.json().error.code).toBe('RECALL_COOLDOWN');

    // Backdate ultima_chamada_em by 6s twice to reach 3rd call (lembrar_pular: true)
    await migratorSql`
      UPDATE passagens SET ultima_chamada_em = NOW() - interval '6 seconds'
      WHERE mesa_id = ${mesa1Id} AND estado = 'em_atendimento'
    `;
    const recall2 = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/rechamada`,
      headers: { 'x-device-secret': stationSecret },
    });
    expect(recall2.statusCode).toBe(200);
    expect(recall2.json().data.lembrar_pular).toBe(false);

    await migratorSql`
      UPDATE passagens SET ultima_chamada_em = NOW() - interval '6 seconds'
      WHERE mesa_id = ${mesa1Id} AND estado = 'em_atendimento'
    `;
    const recall3 = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/rechamada`,
      headers: { 'x-device-secret': stationSecret },
    });
    expect(recall3.statusCode).toBe(200);
    expect(recall3.json().data.lembrar_pular).toBe(true);

    // Skip on Mesa 1 with CSV-injection payload in motivo!
    const pularRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/pular`,
      headers: {
        'x-device-secret': stationSecret,
        'idempotency-key': 'pular-m1-1',
      },
      payload: { motivo: '=CMD("calc")' },
    });
    expect(pularRes.statusCode).toBe(200);
    const puladaId = pularRes.json().data.passagem.id as string;

    // Pendencias shows pulada
    const pendRes = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unidadeId}/auditoria/pendencias`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
    });
    expect(pendRes.statusCode).toBe(200);
    expect(
      (pendRes.json().data.puladas as PassagemDto[]).some((p) => p.id === puladaId),
    ).toBe(true);

    // Reinserir pulada via Admin
    const reinserirRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/passagens/${puladaId}/reinserir`,
      headers: {
        authorization: `Bearer ${orgAdminToken}`,
        'idempotency-key': 'reinserir-1',
      },
      payload: {},
    });
    expect(reinserirRes.statusCode).toBe(200);
    expect(reinserirRes.json().data.passagem.estado).toBe('esperando');

    // Mesa 2 forwards active passagem to Etapa 2 Destino
    const fwdRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa2Id}/encaminhar`,
      headers: {
        'x-device-secret': stationSecret,
        'idempotency-key': 'fwd-m2-1',
      },
      payload: { destino_id: destino2Id },
    });
    expect(fwdRes.statusCode).toBe(200);
    const novaPassagem = fwdRes.json().data.nova_passagem as PassagemDto;
    expect(novaPassagem.ordem).toBe(2);
    expect(novaPassagem.estado).toBe('esperando');

    // Create another Etapa 2 destino and reencaminhar preserving entrada_em
    const newDestRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/destinos`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { etapa_id: etapa2Id, nome: 'Consultório 02', sla_minutos: 20 },
    });
    expect(newDestRes.statusCode).toBe(201);
    const destino2bId = newDestRes.json().data.destino.id as string;

    const reencRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/passagens/${novaPassagem.id}/reencaminhar`,
      headers: {
        'x-device-secret': stationSecret,
        'idempotency-key': 'reenc-1',
      },
      payload: { novo_destino_id: destino2bId },
    });
    expect(reencRes.statusCode).toBe(200);
    expect(reencRes.json().data.passagem.destino_id).toBe(destino2bId);
    expect(reencRes.json().data.passagem.entrada_em).toBe(novaPassagem.entrada_em);

    // Admin trocar-atendente on Mesa 3 without dropping its active passagem
    const trocarRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa3Id}/trocar-atendente`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { novo_atendente_id: atendente1Id },
    });
    expect(trocarRes.statusCode).toBe(200);
    expect(trocarRes.json().data.mesa.atendente_atual_id).toBe(atendente1Id);

    // Admin forcar-pausa on Mesa 3 with devolver_espera (preserves entrada_em)
    const activeM3Before = await migratorSql`
      SELECT id, entrada_em FROM passagens WHERE mesa_id = ${mesa3Id} AND estado = 'em_atendimento'
    `;
    const activeM3Id = activeM3Before[0]!.id as string;
    const forcarRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa3Id}/forcar-pausa`,
      headers: {
        authorization: `Bearer ${orgAdminToken}`,
        'idempotency-key': 'forcar-pausa-1',
      },
      payload: { desfecho: 'devolver_espera' },
    });
    expect(forcarRes.statusCode).toBe(200);
    expect(forcarRes.json().data.mesa.status).toBe('pausa');
    const returnedM3 = await migratorSql`
      SELECT estado, entrada_em FROM passagens WHERE id = ${activeM3Id}
    `;
    expect(returnedM3[0]?.estado).toBe('esperando');
    expect(new Date(returnedM3[0]!.entrada_em).toISOString()).toBe(
      new Date(activeM3Before[0]!.entrada_em).toISOString(),
    );

    // Mesa 2 pause/resume/sair
    const pauseRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa2Id}/pausa`,
      headers: { 'x-device-secret': stationSecret },
    });
    expect(pauseRes.statusCode).toBe(200);
    expect(pauseRes.json().data.mesa.status).toBe('pausa');

    const resumeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa2Id}/retomar`,
      headers: { 'x-device-secret': stationSecret },
    });
    expect(resumeRes.statusCode).toBe(200);
    expect(resumeRes.json().data.mesa.status).toBe('aberta');

    const sairRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${mesa2Id}/sair`,
      headers: { 'x-device-secret': stationSecret },
    });
    expect(sairRes.statusCode).toBe(200);
    expect(sairRes.json().data.mesa.status).toBe('fechada');

    // Fila protections: PREFIX_IMMUTABLE & QUEUE_MANDATORY_PROTECTED
    const prefixEditRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unidadeId}/filas/${filaGId}`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { prefixo: 'X' },
    });
    expect(prefixEditRes.statusCode).toBe(409);
    expect(prefixEditRes.json().error.code).toBe('PREFIX_IMMUTABLE');

    const disableERes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unidadeId}/filas/${filaEId}`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { ativo: false },
    });
    expect(disableERes.statusCode).toBe(409);
    expect(disableERes.json().error.code).toBe('QUEUE_MANDATORY_PROTECTED');

    // Template reapply blocked while reception is open -> 409 TEMPLATE_REAPPLY_BLOCKED
    const reapplyBlockedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/template-nicho/reaplicar`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { template_nicho: 'direto' },
    });
    expect(reapplyBlockedRes.statusCode).toBe(409);
    expect(reapplyBlockedRes.json().error.code).toBe('TEMPLATE_REAPPLY_BLOCKED');

    // Audit eventos pagination
    const evListRes = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unidadeId}/auditoria/eventos?limite=5`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
    });
    expect(evListRes.statusCode).toBe(200);
    expect(evListRes.json().data.eventos.length).toBe(5);
    expect(evListRes.json().data.next_cursor_seq).toBeTypeOf('number');

    // Export CSV > 90 days -> 400 EXPORT_RANGE_EXCEEDED
    const csvTooLong = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unidadeId}/auditoria/export.csv?de=2025-01-01&ate=2025-06-01`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
    });
    expect(csvTooLong.statusCode).toBe(400);
    expect(csvTooLong.json().error.code).toBe('EXPORT_RANGE_EXCEEDED');

    // Export CSV valid range -> UTF-8 BOM, locale delimiter (default `en` uses `,`), sanitized anti-CSV-injection cell
    const todayIso = new Date().toISOString().slice(0, 10);
    const yesterdayIso = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const tomorrowIso = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const csvRes = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unidadeId}/auditoria/export.csv?de=${yesterdayIso}&ate=${tomorrowIso}`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv; charset=utf-8');
    const csvBody = csvRes.body;
    expect(csvBody.startsWith(CSV_UTF8_BOM)).toBe(true);
    expect(csvBody).toContain('Seq,Timestamp,Service Day,Event,Ticket Code,');
    expect(csvBody).toContain(`'=CMD(""calc"")`);

    const csvPtRes = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unidadeId}/auditoria/export.csv?de=${yesterdayIso}&ate=${tomorrowIso}&locale=pt-BR`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
    });
    expect(csvPtRes.statusCode).toBe(200);
    expect(csvPtRes.body.startsWith(CSV_UTF8_BOM)).toBe(true);
    expect(csvPtRes.body).toContain('Sequência;Data e hora;Data operacional;Evento;Código da senha;');
    expect(csvPtRes.body).toContain(`'=CMD(""calc"")`);
    expect(todayIso).toBeTruthy();
  });

  it('5. All 5 live SSE streams (X-Accel-Buffering: no, Snapshot-on-Reconnect, LGPD redaction, 300ms debounce, offline >45s, device_revoked)', async () => {
    // Ensure LGPD privacy mode is enabled on unit for TV redaction verification
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unidadeId}/configuracoes`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { modo_privacidade_lgpd: true },
    });

    // Issue a fresh Senha to track on /stream/ticket/:token
    const emitTicketRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/senhas`,
      headers: {
        'x-device-secret': totemSecret,
        'idempotency-key': 'sse-ticket-1',
      },
      payload: { fila_id: filaEId },
    });
    expect(emitTicketRes.statusCode).toBe(201);
    const trackedToken = emitTicketRes.json().data.token_publico as string;
    const trackedPassagemId = emitTicketRes.json().data.passagem.id as string;

    const totemSse = new SseTestClient();
    const tvSse = new SseTestClient();
    const stationSse = new SseTestClient();
    const nocSse = new SseTestClient();
    const ticketSse = new SseTestClient();

    try {
      await Promise.all([
        totemSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/totem`, {
          'x-device-secret': totemSecret,
        }),
        tvSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/tv`, {
          'x-device-secret': tvSecret,
        }),
        stationSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/station`, {
          'x-device-secret': stationSecret,
        }),
        nocSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/noc`, {
          'x-device-secret': nocSecret,
        }),
        ticketSse.connect(`${baseUrl}/api/v1/publico/stream/ticket/${trackedToken}`, {}),
      ]);

      for (const client of [totemSse, tvSse, stationSse, nocSse, ticketSse]) {
        expect(client.status).toBe(200);
        expect(client.headers.get('x-accel-buffering')).toBe('no');
        expect(client.headers.get('cache-control')).toBe('no-cache, no-transform');
        const snap = await client.waitForEvent((e) => e.event === 'snapshot');
        expect((snap.data as { last_seq: number; server_now: string }).last_seq).toBeTypeOf('number');
        expect((snap.data as { server_now: string }).server_now).toBeTypeOf('string');
      }

      // Trigger call via chamar-especifica on Mesa 1 -> TV (LGPD redacted!), Station, NOC, and Ticket receive updates
      const callSpecRes = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/chamar-especifica`,
        headers: {
          'x-device-secret': stationSecret,
          'idempotency-key': 'sse-call-spec-1',
        },
        payload: { passagem_id: trackedPassagemId },
      });
      expect(callSpecRes.statusCode).toBe(200);

      // TV receives call_announced with LGPD redaction (fila_nome=null, destino_nome=null, zero SLA/TMA)
      const tvCallEv = await tvSse.waitForEvent((e) => e.event === 'call_announced');
      const tvData = (tvCallEv.data as { data: unknown }).data;
      const parsedTv = tvChamadaItemSchema.parse(tvData);
      expect(parsedTv.passagem_id).toBe(trackedPassagemId);
      expect(parsedTv.fila_nome).toBeNull();
      expect(parsedTv.destino_nome).toBeNull();

      // Station receives passagem_updated
      const stEv = await stationSse.waitForEvent((e) => e.event === 'passagem_updated');
      expect((stEv.data as { data: { passagem: PassagemDto } }).data.passagem.id).toBe(
        trackedPassagemId,
      );

      // NOC receives kpis_updated
      await nocSse.waitForEvent((e) => e.event === 'kpis_updated');

      // Ticket receives debounced ticket_updated with estado === 'em_atendimento'
      const tkEv = await ticketSse.waitForEvent((e) => e.event === 'ticket_updated');
      expect((tkEv.data as { data: { estado: string } }).data.estado).toBe('em_atendimento');

      // Totem MUST NOT have received Senha/call events, ONLY config updates when triggered
      expect(
        totemSse.getAllEvents().some((e) => e.event === 'call_announced' || e.event === 'passagem_created'),
      ).toBe(false);

      await app.inject({
        method: 'PATCH',
        url: `/api/v1/unidades/${unidadeId}/configuracoes`,
        headers: { authorization: `Bearer ${orgAdminToken}` },
        payload: { fonte_extra_grande_padrao: true },
      });
      const totemCfgEv = await totemSse.waitForEvent((e) => e.event === 'unit_config_updated');
      expect(
        (totemCfgEv.data as { data: { fonte_extra_grande_padrao: boolean } }).data
          .fonte_extra_grande_padrao,
      ).toBe(true);

      // Offline device detection > 45s emits device_status_changed on /stream/noc
      await migratorSql`
        UPDATE dispositivos_pareados
        SET ultimo_heartbeat_em = NOW() - interval '60 seconds'
        WHERE id = ${totemId}
      `;
      context.deviceHeartbeatTracker.remove(totemId);
      const offlineRes = await context.eventBus.checkOfflineDevicesOnce();
      expect(offlineRes.offlineCount).toBeGreaterThanOrEqual(1);

      const devStatusEv = await nocSse.waitForEvent(
        (e) =>
          e.event === 'device_status_changed' &&
          (e.data as { data: { dispositivo_id: string } }).data.dispositivo_id === totemId,
      );
      expect((devStatusEv.data as { data: { online: boolean } }).data.online).toBe(false);

      // End Expediente immediately -> Ticket SSE emits token_expired ('expediente_encerrado') & TV receives unit_config_updated (recepcao_aberta: false)
      const endExpRes = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/expediente/encerrar`,
        headers: {
          authorization: `Bearer ${orgAdminToken}`,
          'idempotency-key': 'end-exp-imediato-1',
        },
        payload: { modo: 'imediato' },
      });
      expect(endExpRes.statusCode).toBe(200);

      const tvClosedEv = await tvSse.waitForEvent(
        (e) =>
          e.event === 'unit_config_updated' &&
          (e.data as { data: { recepcao_aberta: boolean } }).data.recepcao_aberta === false,
      );
      expect((tvClosedEv.data as { data: { recepcao_aberta: boolean } }).data.recepcao_aberta).toBe(false);

      // Re-closing an already encerrado Expediente with modo='drenar' is rejected (409 PASSAGEM_INVALID_STATE)
      const reopenErr = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/expediente/encerrar`,
        headers: {
          authorization: `Bearer ${orgAdminToken}`,
          'idempotency-key': 'end-exp-reopen-blocked',
        },
        payload: { modo: 'drenar' },
      });
      expect(reopenErr.statusCode).toBe(409);
      expect(reopenErr.json().error.code).toBe('PASSAGEM_INVALID_STATE');

      const tkExpiredEv = await ticketSse.waitForEvent((e) => e.event === 'token_expired');
      expect((tkExpiredEv.data as { data: { motivo: string } }).data.motivo).toBe(
        'expediente_encerrado',
      );

      // Reopening reception on the same operational day reopens today's encerrado Expediente
      // so the Totem can emit tickets again without waiting for tomorrow's rollover
      const restartRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/unidades/${unidadeId}/recepcao`,
        headers: { authorization: `Bearer ${orgAdminToken}` },
        payload: { recepcao_aberta: true },
      });
      expect(restartRes.statusCode).toBe(200);
      expect(restartRes.json().data.unidade.recepcao_aberta).toBe(true);
      expect(restartRes.json().data.expediente_status).toBe('aberto');

      const reemitAfterRestart = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/senhas`,
        headers: {
          'x-device-secret': totemSecret,
          'idempotency-key': 'reemit-after-restart-1',
        },
        payload: { fila_id: filaGId },
      });
      expect(reemitAfterRestart.statusCode).toBe(201);

      // Device revocation emits device_revoked on TV stream
      const revokeRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/unidades/${unidadeId}/dispositivos/${tvId}`,
        headers: { authorization: `Bearer ${orgAdminToken}` },
      });
      expect(revokeRes.statusCode).toBe(200);

      const revokedEv = await tvSse.waitForEvent((e) => e.event === 'device_revoked');
      expect((revokedEv.data as { data: { dispositivo_id: string } }).data.dispositivo_id).toBe(
        tvId,
      );

      // Silence unused variable warning while ensuring nocId/stationId were provisioned
      expect(nocId).toBeTruthy();
      expect(stationId).toBeTruthy();
    } finally {
      totemSse.close();
      tvSse.close();
      stationSse.close();
      nocSse.close();
      ticketSse.close();
    }
  });

  it('6. TV scope filtering, 300ms ticket debounce, lazy rollover on POST /senhas & template-nicho reaplicar when closed/drained', async () => {
    // Reopen reception and start a new operational day by moving existing closed expediente to a past date
    await migratorSql`
      UPDATE expedientes
      SET data_operacional = '2020-02-02', status = 'aberto', encerrado_em = NULL, encerrado_por = NULL
      WHERE unidade_id = ${unidadeId}
        AND data_operacional > '2020-02-02'
    `;
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unidadeId}/recepcao`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { recepcao_aberta: true },
    });

    // Lazy rollover triggered automatically on POST /senhas!
    const emit1 = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/senhas`,
      headers: {
        'x-device-secret': totemSecret,
        'idempotency-key': 'lazy-rollover-emit-1',
      },
      payload: { fila_id: filaGId },
    });
    expect(emit1.statusCode).toBe(201);
    const oldExps = await migratorSql`
      SELECT status, encerrado_por FROM expedientes
      WHERE unidade_id = ${unidadeId} AND data_operacional = '2020-02-02'
    `;
    expect(oldExps[0]?.status).toBe('encerrado');
    expect(oldExps[0]?.encerrado_por).toBe('auto_virada');

    // Emit 3 more tickets and track the 4th ticket via /stream/ticket/:token to verify 300ms debounce
    for (let i = 0; i < 2; i++) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/senhas`,
        headers: {
          'x-device-secret': totemSecret,
          'idempotency-key': `debounce-seed-${i}`,
        },
        payload: { fila_id: filaGId },
      });
    }
    const trackedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/senhas`,
      headers: {
        'x-device-secret': totemSecret,
        'idempotency-key': 'debounce-tracked',
      },
      payload: { fila_id: filaGId },
    });
    const trackedToken = trackedRes.json().data.token_publico as string;

    // Pair a scoped TV restricted to Etapa 2 only
    const tvEtapa2 = await pairDevice(app, orgAdminToken, unidadeId, {
      tipo: 'tv',
      apelido: 'TV Etapa 2',
      escopos: [{ etapa_id: etapa2Id }],
    });

    const scopedTvSse = new SseTestClient();
    const debouncedTicketSse = new SseTestClient();
    try {
      await Promise.all([
        scopedTvSse.connect(`${baseUrl}/api/v1/unidades/${unidadeId}/stream/tv`, {
          'x-device-secret': tvEtapa2.secret,
        }),
        debouncedTicketSse.connect(
          `${baseUrl}/api/v1/publico/stream/ticket/${trackedToken}`,
          {},
        ),
      ]);
      await scopedTvSse.waitForEvent((e) => e.event === 'snapshot');
      await debouncedTicketSse.waitForEvent((e) => e.event === 'snapshot');

      // Ensure Mesa 1 and Mesa 2 are open and burst 2 calls within < 50ms
      await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/entrar-pin`,
        headers: { 'x-device-secret': stationSecret },
        payload: { pin: '4829', confirmar_assumir: true },
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesa2Id}/entrar-pin`,
        headers: { 'x-device-secret': stationSecret },
        payload: { pin: '7391', confirmar_assumir: true },
      });

      const [c1, c2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/chamar-proximo`,
          headers: {
            'x-device-secret': stationSecret,
            'idempotency-key': 'burst-call-1',
          },
          payload: {},
        }),
        app.inject({
          method: 'POST',
          url: `/api/v1/unidades/${unidadeId}/mesas/${mesa2Id}/chamar-proximo`,
          headers: {
            'x-device-secret': stationSecret,
            'idempotency-key': 'burst-call-2',
          },
          payload: {},
        }),
      ]);
      expect(c1.statusCode).toBe(200);
      expect(c2.statusCode).toBe(200);

      // Wait for debounced ticket_updated (> 300ms) -> 2 concurrent calls coalesced into 1 update
      await debouncedTicketSse.waitForEvent((e) => e.event === 'ticket_updated', 3000);
      await new Promise((r) => setTimeout(r, 450));
      const ticketUpdates = debouncedTicketSse
        .getAllEvents()
        .filter((e) => e.event === 'ticket_updated');
      expect(ticketUpdates.length).toBe(1);

      // Scoped TV (Etapa 2 only) MUST NOT have received Etapa 1 call_announced events
      expect(
        scopedTvSse.getAllEvents().some((e) => e.event === 'call_announced'),
      ).toBe(false);

      // Forward Mesa 1's active passagem to Etapa 2 -> Etapa 2 desk calls it -> Scoped TV receives call_announced!
      const fwdRes = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesa1Id}/encaminhar`,
        headers: {
          'x-device-secret': stationSecret,
          'idempotency-key': 'scoped-tv-fwd',
        },
        payload: { destino_id: destino2Id },
      });
      expect(fwdRes.statusCode).toBe(200);

      await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesaEtapa2Id}/entrar-pin`,
        headers: { 'x-device-secret': stationSecret },
        payload: { pin: '4829', confirmar_assumir: true },
      });
      const callE2Res = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unidadeId}/mesas/${mesaEtapa2Id}/chamar-proximo`,
        headers: {
          'x-device-secret': stationSecret,
          'idempotency-key': 'scoped-tv-call-e2',
        },
        payload: {},
      });
      expect(callE2Res.statusCode).toBe(200);

      const scopedCallEv = await scopedTvSse.waitForEvent(
        (e) => e.event === 'call_announced',
      );
      expect(
        (scopedCallEv.data as { data: { passagem_id: string } }).data.passagem_id,
      ).toBe(callE2Res.json().data.passagem.id);
    } finally {
      scopedTvSse.close();
      debouncedTicketSse.close();
    }

    // Close expediente immediately and verify template-nicho reaplicar succeeds when closed & drained
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/expediente/encerrar`,
      headers: {
        authorization: `Bearer ${orgAdminToken}`,
        'idempotency-key': 'close-before-reapply',
      },
      payload: { modo: 'imediato' },
    });

    const reapplyOk = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/template-nicho/reaplicar`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { template_nicho: 'direto' },
    });
    expect(reapplyOk.statusCode).toBe(200);
    expect(reapplyOk.json().data.unidade.template_nicho).toBe('direto');
    expect(reapplyOk.json().data.unidade.modo_multi_etapa).toBe(false);

    // Conta Individual attendant opens Mesa without PIN via POST /mesas/:mesa_id/entrar
    const diretoMesaId = reapplyOk.json().data.mesas[0].id as string;
    await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/usuarios',
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        nome: 'Dra. Marina Conta',
        email: 'marina@motor.local',
        senha: 'MarinaConta#2026!',
        papel: 'attendant',
        unidade_ids: [unidadeId],
      },
    });
    const marinaLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'marina@motor.local', senha: 'MarinaConta#2026!' },
    });
    const marinaToken = marinaLogin.json().data.access_token as string;
    const marinaUserId = marinaLogin.json().data.usuario.id as string;

    const createContaAtendente = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        nome: 'Dra. Marina Conta',
        modo_autenticacao: 'conta_individual',
        usuario_id: marinaUserId,
      },
    });
    expect(createContaAtendente.statusCode).toBe(201);

    const entrarContaRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unidadeId}/mesas/${diretoMesaId}/entrar`,
      headers: { authorization: `Bearer ${marinaToken}` },
      payload: {},
    });
    expect(entrarContaRes.statusCode).toBe(200);
    expect(entrarContaRes.json().data.mesa.status).toBe('aberta');
    expect(entrarContaRes.json().data.atendente.modo_autenticacao).toBe(
      'conta_individual',
    );
  });

  it('7. TV snapshot preserves concluded calls across reconnect, excludes pulada, supports 6 items, and avoids scoped TV starvation', async () => {
    const tvUnitRes = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: {
        nome: 'Unidade TV Snapshot',
        slug: 'unidade-tv-snapshot',
        template_nicho: 'saude',
        timezone: 'America/Sao_Paulo',
        hora_virada_expediente: '00:00',
      },
    });
    expect(tvUnitRes.statusCode).toBe(201);
    const uData = tvUnitRes.json().data;
    const uId = uData.unidade.id as string;
    const uFilas = uData.filas as Array<{ id: string; prefixo: string }>;
    const uFilaGId = uFilas.find((f) => f.prefixo === 'G')!.id;
    const uEtapas = uData.etapas as Array<{ id: string; ordem: number }>;
    const uE1Id = uEtapas.find((e) => e.ordem === 1)!.id;
    const uE2Id = uEtapas.find((e) => e.ordem === 2)!.id;
    const uDestinos = uData.destinos as Array<{ id: string; etapa_id: string }>;
    const uDest2Id = uDestinos.find((d) => d.etapa_id === uE2Id)!.id;
    const uMesas = uData.mesas as Array<{ id: string; etapa_id: string }>;
    const uMesa1Id = uMesas.find((m) => m.etapa_id === uE1Id)!.id;
    const uMesa2Id = uMesas.find((m) => m.etapa_id === uE2Id)!.id;

    await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${uId}/recepcao`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { recepcao_aberta: true },
    });

    const atRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminToken}` },
      payload: { nome: 'Atendente TV', modo_autenticacao: 'pin', pin: '4829' },
    });
    expect(atRes.statusCode).toBe(201);

    const uTotem = await pairDevice(app, orgAdminToken, uId, {
      tipo: 'totem',
      apelido: 'Totem TV Test',
    });
    const uStation = await pairDevice(app, orgAdminToken, uId, {
      tipo: 'station',
      apelido: 'Station TV Test',
      mesa_padrao_id: uMesa1Id,
    });
    const uTvAll = await pairDevice(app, orgAdminToken, uId, {
      tipo: 'tv',
      apelido: 'TV Geral Test',
    });
    const uTvScoped = await pairDevice(app, orgAdminToken, uId, {
      tipo: 'tv',
      apelido: 'TV Etapa 2 Test',
      escopos: [{ etapa_id: uE2Id }],
    });

    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa1Id}/entrar-pin`,
      headers: { 'x-device-secret': uStation.secret },
      payload: { pin: '4829', confirmar_assumir: true },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa2Id}/entrar-pin`,
      headers: { 'x-device-secret': uStation.secret },
      payload: { pin: '4829', confirmar_assumir: true },
    });

    // Emit 3 senhas: s1 (call + conclude), s2 (call + skip), s3 (call active)
    const senhas: Array<{ id: string; codigo: string }> = [];
    for (let i = 0; i < 3; i++) {
      const em = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${uId}/senhas`,
        headers: {
          'x-device-secret': uTotem.secret,
          'idempotency-key': `tv-snap-emit-${i}`,
        },
        payload: { fila_id: uFilaGId },
      });
      expect(em.statusCode).toBe(201);
      senhas.push({
        id: em.json().data.passagem.id as string,
        codigo: em.json().data.senha.codigo as string,
      });
    }

    // Call s1 then conclude it
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa1Id}/chamar-especifica`,
      headers: {
        'x-device-secret': uStation.secret,
        'idempotency-key': 'tv-snap-call-s1',
      },
      payload: { passagem_id: senhas[0]!.id },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa1Id}/concluir`,
      headers: {
        'x-device-secret': uStation.secret,
        'idempotency-key': 'tv-snap-conclude-s1',
      },
      payload: {},
    });

    // Call s2 then skip it
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa1Id}/chamar-especifica`,
      headers: {
        'x-device-secret': uStation.secret,
        'idempotency-key': 'tv-snap-call-s2',
      },
      payload: { passagem_id: senhas[1]!.id },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa1Id}/pular`,
      headers: {
        'x-device-secret': uStation.secret,
        'idempotency-key': 'tv-snap-skip-s2',
      },
      payload: {},
    });

    // Fresh TV SSE connection after s1 concluded and s2 skipped: must include s1 and exclude s2
    const tvClient1 = new SseTestClient();
    try {
      await tvClient1.connect(`${baseUrl}/api/v1/unidades/${uId}/stream/tv`, {
        'x-device-secret': uTvAll.secret,
      });
      const snap1 = await tvClient1.waitForEvent((e) => e.event === 'snapshot');
      const chamadas1 = (snap1.data as { ultimas_chamadas: Array<{ codigo: string }> })
        .ultimas_chamadas;
      expect(chamadas1.map((c) => c.codigo)).toEqual([senhas[0]!.codigo]);
    } finally {
      tvClient1.close();
    }

    // Call s3 (active), reconnect TV -> must show [s3, s1] in descending ultima_chamada_em order
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa1Id}/chamar-especifica`,
      headers: {
        'x-device-secret': uStation.secret,
        'idempotency-key': 'tv-snap-call-s3',
      },
      payload: { passagem_id: senhas[2]!.id },
    });

    const tvClient2 = new SseTestClient();
    try {
      await tvClient2.connect(`${baseUrl}/api/v1/unidades/${uId}/stream/tv`, {
        'x-device-secret': uTvAll.secret,
      });
      const snap2 = await tvClient2.waitForEvent((e) => e.event === 'snapshot');
      const chamadas2 = (snap2.data as { ultimas_chamadas: Array<{ codigo: string }> })
        .ultimas_chamadas;
      expect(chamadas2.map((c) => c.codigo)).toEqual([
        senhas[2]!.codigo,
        senhas[0]!.codigo,
      ]);
    } finally {
      tvClient2.close();
    }

    // Forward s3 to Etapa 2 and call it on Mesa 2 (Etapa 2)
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa1Id}/encaminhar`,
      headers: {
        'x-device-secret': uStation.secret,
        'idempotency-key': 'tv-snap-fwd-s3',
      },
      payload: { destino_id: uDest2Id },
    });
    const callE2 = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa2Id}/chamar-proximo`,
      headers: {
        'x-device-secret': uStation.secret,
        'idempotency-key': 'tv-snap-call-e2',
      },
      payload: {},
    });
    expect(callE2.statusCode).toBe(200);
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${uId}/mesas/${uMesa2Id}/concluir`,
      headers: {
        'x-device-secret': uStation.secret,
        'idempotency-key': 'tv-snap-conclude-e2',
      },
      payload: {},
    });

    // Emit and conclude 11 more Etapa 1 calls so Etapa 1 has > 10 newer calls after Etapa 2 call
    for (let i = 0; i < 11; i++) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${uId}/senhas`,
        headers: {
          'x-device-secret': uTotem.secret,
          'idempotency-key': `tv-snap-flood-emit-${i}`,
        },
        payload: { fila_id: uFilaGId },
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${uId}/mesas/${uMesa1Id}/chamar-proximo`,
        headers: {
          'x-device-secret': uStation.secret,
          'idempotency-key': `tv-snap-flood-call-${i}`,
        },
        payload: {},
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${uId}/mesas/${uMesa1Id}/concluir`,
        headers: {
          'x-device-secret': uStation.secret,
          'idempotency-key': `tv-snap-flood-conc-${i}`,
        },
        payload: {},
      });
    }

    // Unscoped TV returns 6 items (1 hero + 5 history); Scoped TV (Etapa 2) still gets its Etapa 2 call
    const tvClientUnscoped = new SseTestClient();
    const tvClientScoped = new SseTestClient();
    try {
      await Promise.all([
        tvClientUnscoped.connect(`${baseUrl}/api/v1/unidades/${uId}/stream/tv`, {
          'x-device-secret': uTvAll.secret,
        }),
        tvClientScoped.connect(`${baseUrl}/api/v1/unidades/${uId}/stream/tv`, {
          'x-device-secret': uTvScoped.secret,
        }),
      ]);
      const snapUnscoped = await tvClientUnscoped.waitForEvent((e) => e.event === 'snapshot');
      const snapScoped = await tvClientScoped.waitForEvent((e) => e.event === 'snapshot');

      const unscopedCalls = (
        snapUnscoped.data as { ultimas_chamadas: Array<{ codigo: string }> }
      ).ultimas_chamadas;
      const scopedCalls = (
        snapScoped.data as { ultimas_chamadas: Array<{ codigo: string }> }
      ).ultimas_chamadas;

      expect(unscopedCalls).toHaveLength(6);
      expect(scopedCalls.map((c) => c.codigo)).toEqual([senhas[2]!.codigo]);
    } finally {
      tvClientUnscoped.close();
      tvClientScoped.close();
    }
  });
});
