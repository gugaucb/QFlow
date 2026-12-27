import crypto from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { generateUuidV7 } from '../src/db/schema.js';
import { signAccessToken } from '../src/security/jwt.js';
import { hashPassword } from '../src/security/password.js';
import { buildServer } from '../src/server.js';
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
const JWT_ACCESS_SECRET = 'jwt-access-secret-at-least-32-bytes-long!!';
const METRICS_TOKEN = 'metrics-token-secret-1234';

const TEST_ENV = parseEnv({
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: '3000',
  LOG_LEVEL: 'silent',
  BODY_LIMIT_BYTES: '4096',
  DATABASE_URL: APP_URL,
  QFLOW_PIN_PEPPER_CURRENT: 'pin-pepper-current-at-least-32-bytes-long!',
  QFLOW_TENANT_KEY_CURRENT: 'tenant-key-current-at-least-32-bytes-long!',
  JWT_ACCESS_SECRET,
  COOKIE_SECRET: 'cookie-secret-must-be-at-least-32-bytes-long!',
  APP_ORIGIN,
  TRUST_PROXY_CIDRS: '127.0.0.1/32,::1/128',
  METRICS_TOKEN,
});

function extractCookieValue(
  setCookieHeader: string | string[] | undefined,
  cookieName: string,
): string | null {
  if (!setCookieHeader) return null;
  const items = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const item of items) {
    const prefix = `${cookieName}=`;
    if (item.startsWith(prefix)) {
      const semi = item.indexOf(';');
      return semi === -1 ? item.slice(prefix.length) : item.slice(prefix.length, semi);
    }
  }
  return null;
}

async function pairDevice(
  app: FastifyInstance,
  adminToken: string,
  unidadeId: string,
  tipo: 'totem' | 'tv' | 'station' | 'noc',
  apelido: string,
  mesaPadraoId?: string,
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
      tipo,
      apelido,
      ...(mesaPadraoId ? { mesa_padrao_id: mesaPadraoId } : {}),
    },
  });
  expect(confirmRes.statusCode).toBe(201);
  const dispositivoId = confirmRes.json().data.dispositivo.id as string;

  const statusRes = await app.inject({
    method: 'GET',
    url: `/api/v1/pareamento/${codigo}/status`,
  });
  expect(statusRes.statusCode).toBe(200);
  return {
    id: dispositivoId,
    secret: statusRes.json().data.device_secret as string,
  };
}

describe('Issue 04: Suíte Adversarial (ataque.test.ts) — RLS NOBYPASSRLS, IDOR, Escalada, Anti-CSRF & Injection', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let app: FastifyInstance;
  let baseUrl = '';

  const superAdminId = generateUuidV7();
  let superToken = '';

  // Organization A (Units A1 & A2)
  let orgAId = '';
  let orgAdminAId = '';
  let orgAdminAToken = '';
  let unitAdminA1Token = '';
  let attendantA1Token = '';
  let unitA1Id = '';
  let unitA2Id = '';
  let filaA1Id = '';
  let etapaA1Id = '';
  let destinoA1Id = '';
  let mesaA1Id = '';
  let mesaA2Id = '';
  let atendenteA1Id = '';
  let passagemA1Id = '';
  let senhaA1Token = '';
  let senhaA1Codigo = '';
  let totemA1: { id: string; secret: string };
  let tvA1: { id: string; secret: string };
  let stationA1: { id: string; secret: string };
  let nocA1: { id: string; secret: string };

  // Organization B (Unit B1)
  let orgBId = '';
  let orgAdminBToken = '';
  let orgAdminBRefreshCookie = '';
  let unitB1Id = '';
  let filaB1Id = '';
  let mesaB1Id = '';
  let atendenteB1Id = '';
  let totemB1: { id: string; secret: string };
  let tvB1: { id: string; secret: string };
  let stationB1: { id: string; secret: string };
  let nocB1: { id: string; secret: string };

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

    const superHash = await hashPassword('SuperAttack#2026!');
    await migratorSql`
      INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel, ativo)
      VALUES (${superAdminId}, NULL, 'Root', 'super@ataque.local', ${superHash}, 'super_admin', true)
    `;

    const built = await buildServer({ env: TEST_ENV });
    app = built.app;
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    const superLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'super@ataque.local', senha: 'SuperAttack#2026!' },
    });
    superToken = superLogin.json().data.access_token;

    // Provision Org A
    const orgARes = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/organizacoes',
      headers: { authorization: `Bearer ${superToken}` },
      payload: { nome: 'Org Alfa', slug: 'org-alfa' },
    });
    orgAId = orgARes.json().data.organizacao.id;
    const invARes = await app.inject({
      method: 'POST',
      url: `/api/v1/platform/organizacoes/${orgAId}/convites`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: { email: 'admin@alfa.local', papel: 'org_admin' },
    });
    const accARes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/convites/aceitar',
      payload: {
        token: invARes.json().data.token_convite,
        nome: 'Admin Alfa',
        senha: 'AdminAlfa#2026!',
      },
    });
    orgAdminAToken = accARes.json().data.access_token;
    orgAdminAId = accARes.json().data.usuario.id;

    // Create Unit A1 & Unit A2
    const uA1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAdminAToken}` },
      payload: { nome: 'Unidade A1', slug: 'unidade-a1', template_nicho: 'saude' },
    });
    const uA1 = uA1Res.json().data;
    unitA1Id = uA1.unidade.id;
    filaA1Id = uA1.filas[0].id;
    etapaA1Id = uA1.etapas[0].id;
    destinoA1Id = uA1.destinos[0].id;
    mesaA1Id = uA1.mesas[0].id;

    const uA2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAdminAToken}` },
      payload: { nome: 'Unidade A2', slug: 'unidade-a2', template_nicho: 'direto' },
    });
    const uA2 = uA2Res.json().data;
    unitA2Id = uA2.unidade.id;
    mesaA2Id = uA2.mesas[0].id;

    // Create scoped unit_admin & attendant bound ONLY to Unit A1
    await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/usuarios',
      headers: { authorization: `Bearer ${orgAdminAToken}` },
      payload: {
        nome: 'Unit Admin A1',
        email: 'unitadmin@alfa.local',
        senha: 'UnitAdmin#2026!',
        papel: 'unit_admin',
        unidade_ids: [unitA1Id],
      },
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/usuarios',
      headers: { authorization: `Bearer ${orgAdminAToken}` },
      payload: {
        nome: 'Attendant A1',
        email: 'attendant@alfa.local',
        senha: 'Attendant#2026!',
        papel: 'attendant',
        unidade_ids: [unitA1Id],
      },
    });

    unitAdminA1Token = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'unitadmin@alfa.local', senha: 'UnitAdmin#2026!' },
      })
    ).json().data.access_token;

    attendantA1Token = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'attendant@alfa.local', senha: 'Attendant#2026!' },
      })
    ).json().data.access_token;

    // Create attendant & devices & Senha in Unit A1
    const atA1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
      payload: { nome: 'Atendente A1', modo_autenticacao: 'pin', pin: '4829' },
    });
    atendenteA1Id = atA1Res.json().data.atendente.id;

    totemA1 = await pairDevice(app, orgAdminAToken, unitA1Id, 'totem', 'Totem A1');
    tvA1 = await pairDevice(app, orgAdminAToken, unitA1Id, 'tv', 'TV A1');
    stationA1 = await pairDevice(app, orgAdminAToken, unitA1Id, 'station', 'Station A1', mesaA1Id);
    nocA1 = await pairDevice(app, orgAdminAToken, unitA1Id, 'noc', 'NOC A1');

    await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unitA1Id}/recepcao`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
      payload: { recepcao_aberta: true },
    });
    const emitA1 = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/senhas`,
      headers: { 'x-device-secret': totemA1.secret, 'idempotency-key': 'seed-a1' },
      payload: { fila_id: filaA1Id },
    });
    passagemA1Id = emitA1.json().data.passagem.id;
    senhaA1Token = emitA1.json().data.token_publico;
    senhaA1Codigo = emitA1.json().data.senha.codigo;

    // Provision Org B (Unit B1)
    const orgBRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/organizacoes',
      headers: { authorization: `Bearer ${superToken}` },
      payload: { nome: 'Org Beta', slug: 'org-beta' },
    });
    orgBId = orgBRes.json().data.organizacao.id;
    const invBRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platform/organizacoes/${orgBId}/convites`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: { email: 'admin@beta.local', papel: 'org_admin' },
    });
    const accBRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/convites/aceitar',
      payload: {
        token: invBRes.json().data.token_convite,
        nome: 'Admin Beta',
        senha: 'AdminBeta#2026!',
      },
    });
    orgAdminBToken = accBRes.json().data.access_token;
    orgAdminBRefreshCookie = extractCookieValue(
      accBRes.headers['set-cookie'],
      'qflow_refresh',
    )!;

    const uB1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/organizacao/unidades',
      headers: { authorization: `Bearer ${orgAdminBToken}` },
      payload: { nome: 'Unidade B1', slug: 'unidade-b1', template_nicho: 'direto' },
    });
    const uB1 = uB1Res.json().data;
    unitB1Id = uB1.unidade.id;
    filaB1Id = uB1.filas[0].id;
    mesaB1Id = uB1.mesas[0].id;

    const atB1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitB1Id}/atendentes`,
      headers: { authorization: `Bearer ${orgAdminBToken}` },
      payload: { nome: 'Atendente B1', modo_autenticacao: 'pin', pin: '6371' },
    });
    atendenteB1Id = atB1Res.json().data.atendente.id;

    totemB1 = await pairDevice(app, orgAdminBToken, unitB1Id, 'totem', 'Totem B1');
    tvB1 = await pairDevice(app, orgAdminBToken, unitB1Id, 'tv', 'TV B1');
    stationB1 = await pairDevice(app, orgAdminBToken, unitB1Id, 'station', 'Station B1', mesaB1Id);
    nocB1 = await pairDevice(app, orgAdminBToken, unitB1Id, 'noc', 'NOC B1');

    await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unitB1Id}/recepcao`,
      headers: { authorization: `Bearer ${orgAdminBToken}` },
      payload: { recepcao_aberta: true },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitB1Id}/mesas/${mesaB1Id}/entrar-pin`,
      headers: { 'x-device-secret': stationB1.secret },
      payload: { pin: '6371' },
    });
  });

  afterAll(async () => {
    await app?.close();
    await migratorSql?.end({ timeout: 5 });
    await adminSql?.end({ timeout: 5 });
  });

  it('(a) IDOR cross-tenant and cross-unidade across all REST routes and all 5 SSE streams', async () => {
    // 1. Org B admin targeting Org A unit across REST routes -> 404 (RLS hides unitA1Id)
    const crossTenantAdminRequests = [
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/filas` },
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitA1Id}/recepcao`, payload: { recepcao_aberta: false } },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/expediente/encerrar`, headers: { 'idempotency-key': 'idor-1' }, payload: { modo: 'imediato' } },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/etapas` },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/destinos` },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/mesas` },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/atendentes` },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/dispositivos` },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/auditoria/pendencias` },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/auditoria/eventos` },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/auditoria/export.csv?de=2025-01-01&ate=2025-01-02` },
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitA1Id}/configuracoes`, payload: { nome: 'Hacked' } },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/template-nicho/reaplicar`, payload: { template_nicho: 'direto' } },
    ];

    for (const req of crossTenantAdminRequests) {
      const res = await app.inject({
        method: req.method,
        url: req.url,
        headers: {
          authorization: `Bearer ${orgAdminBToken}`,
          ...(req.headers ?? {}),
        },
        ...(req.payload ? { payload: req.payload } : {}),
      });
      expect([403, 404]).toContain(res.statusCode);
    }

    // 2. Org B devices targeting Org A unit -> 403 FORBIDDEN
    const crossDeviceTargets = [
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/senhas`, secret: totemB1.secret, headers: { 'idempotency-key': 'idor-dev-1' }, payload: { fila_id: filaA1Id } },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}/chamar-proximo`, secret: stationB1.secret, headers: { 'idempotency-key': 'idor-dev-2' }, payload: {} },
    ];
    for (const req of crossDeviceTargets) {
      const res = await app.inject({
        method: req.method,
        url: req.url,
        headers: { 'x-device-secret': req.secret, ...req.headers },
        payload: req.payload,
      });
      expect(res.statusCode).toBe(403);
    }

    // 3. Cross-tenant resource-ID swapping inside Org B's unitB1Id URL
    const swappedResourceTests = [
      { method: 'POST' as const, url: `/api/v1/unidades/${unitB1Id}/senhas`, headers: { 'x-device-secret': totemB1.secret, 'idempotency-key': 'swap-1' }, payload: { fila_id: filaA1Id }, expected: [400, 404, 409] },
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitB1Id}/filas/${filaA1Id}`, headers: { authorization: `Bearer ${orgAdminBToken}` }, payload: { nome: 'Hacked' }, expected: [404] },
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitB1Id}/etapas/${etapaA1Id}`, headers: { authorization: `Bearer ${orgAdminBToken}` }, payload: { nome: 'Hacked' }, expected: [404] },
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitB1Id}/destinos/${destinoA1Id}`, headers: { authorization: `Bearer ${orgAdminBToken}` }, payload: { nome: 'Hacked' }, expected: [404] },
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitB1Id}/mesas/${mesaA1Id}`, headers: { authorization: `Bearer ${orgAdminBToken}` }, payload: { nome: 'Hacked' }, expected: [404] },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitB1Id}/mesas/${mesaA1Id}/destravar-pin`, headers: { authorization: `Bearer ${orgAdminBToken}` }, expected: [404] },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitB1Id}/mesas/${mesaB1Id}/trocar-atendente`, headers: { authorization: `Bearer ${orgAdminBToken}` }, payload: { novo_atendente_id: atendenteA1Id }, expected: [404] },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitB1Id}/passagens/${passagemA1Id}/reinserir`, headers: { authorization: `Bearer ${orgAdminBToken}`, 'idempotency-key': 'swap-2' }, payload: {}, expected: [404] },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitB1Id}/passagens/${passagemA1Id}/reencaminhar`, headers: { 'x-device-secret': stationB1.secret, 'idempotency-key': 'swap-3' }, payload: { novo_destino_id: destinoA1Id }, expected: [404] },
      { method: 'DELETE' as const, url: `/api/v1/unidades/${unitB1Id}/dispositivos/${tvA1.id}`, headers: { authorization: `Bearer ${orgAdminBToken}` }, expected: [404] },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitB1Id}/atendentes/${atendenteA1Id}/redefinir-pin`, headers: { authorization: `Bearer ${orgAdminBToken}` }, payload: {}, expected: [404] },
      { method: 'PATCH' as const, url: `/api/v1/organizacao/usuarios/${orgAdminAId}`, headers: { authorization: `Bearer ${orgAdminBToken}` }, payload: { nome: 'Hacked' }, expected: [404] },
    ];

    for (const tc of swappedResourceTests) {
      const res = await app.inject({
        method: tc.method,
        url: tc.url,
        headers: tc.headers,
        ...(tc.payload ? { payload: tc.payload } : {}),
      });
      expect(tc.expected).toContain(res.statusCode);
    }

    // 4. Cross-tenant & cross-unit on all 5 SSE streams (via live fetch)
    const sseCrossChecks: Array<{
      url: string;
      headers: Record<string, string>;
      expected: number[];
    }> = [
      { url: `${baseUrl}/api/v1/unidades/${unitA1Id}/stream/totem`, headers: { 'x-device-secret': totemB1.secret }, expected: [403] },
      { url: `${baseUrl}/api/v1/unidades/${unitA1Id}/stream/tv`, headers: { 'x-device-secret': tvB1.secret }, expected: [403] },
      { url: `${baseUrl}/api/v1/unidades/${unitA1Id}/stream/station`, headers: { 'x-device-secret': stationB1.secret }, expected: [403] },
      { url: `${baseUrl}/api/v1/unidades/${unitA1Id}/stream/noc`, headers: { 'x-device-secret': nocB1.secret }, expected: [403] },
      { url: `${baseUrl}/api/v1/unidades/${unitA1Id}/stream/noc`, headers: { authorization: `Bearer ${orgAdminBToken}` }, expected: [404] },
      // Cross-unit inside Org A: unitAdminA1 / stationA1 / totemA1 / tvA1 / nocA1 -> Unit A2
      { url: `${baseUrl}/api/v1/unidades/${unitA2Id}/stream/totem`, headers: { 'x-device-secret': totemA1.secret }, expected: [403] },
      { url: `${baseUrl}/api/v1/unidades/${unitA2Id}/stream/tv`, headers: { 'x-device-secret': tvA1.secret }, expected: [403] },
      { url: `${baseUrl}/api/v1/unidades/${unitA2Id}/stream/station`, headers: { 'x-device-secret': stationA1.secret }, expected: [403] },
      { url: `${baseUrl}/api/v1/unidades/${unitA2Id}/stream/noc`, headers: { 'x-device-secret': nocA1.secret }, expected: [403] },
      { url: `${baseUrl}/api/v1/unidades/${unitA2Id}/stream/noc`, headers: { authorization: `Bearer ${unitAdminA1Token}` }, expected: [403] },
      // Public Senha SSE with forged token -> 410 TOKEN_EXPIRED
      { url: `${baseUrl}/api/v1/publico/stream/ticket/forged-token-that-does-not-exist-1234`, headers: {}, expected: [410] },
    ];
    for (const check of sseCrossChecks) {
      const res = await fetch(check.url, { headers: check.headers });
      expect(check.expected).toContain(res.status);
    }

    // 5. Cross-unit REST within Org A: unitAdminA1 & attendantA1 targeting Unit A2 -> 403 FORBIDDEN; swapping mesaA2Id into unitA1Id -> 404
    const unitAdminCross = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unitA2Id}/filas`,
      headers: { authorization: `Bearer ${unitAdminA1Token}` },
    });
    expect(unitAdminCross.statusCode).toBe(403);

    const swapMesaAcrossUnits = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA2Id}/destravar-pin`,
      headers: { authorization: `Bearer ${unitAdminA1Token}` },
    });
    expect(swapMesaAcrossUnits.statusCode).toBe(404);

    // Public slug/code cross-unit lookup (Unit B1 slug + Unit A1 code) -> 404 NOT_FOUND
    const crossPublicLookup = await app.inject({
      method: 'POST',
      url: '/api/v1/publico/unidades/unidade-b1/consultar',
      payload: { codigo: senhaA1Codigo, codigo_verificador: '2345' },
    });
    expect(crossPublicLookup.statusCode).toBe(404);
  });

  it('(b) Vertical and horizontal privilege escalation (attendant, unit_admin, org_admin, and paired devices)', async () => {
    // 1. attendant trying Admin routes, /stream/noc, /organizacao/*, /platform/* -> 403
    const attendantBlocked = [
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitA1Id}/recepcao`, payload: { recepcao_aberta: false } },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/expediente/encerrar`, headers: { 'idempotency-key': 'esc-1' }, payload: { modo: 'drenar' } },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/filas`, payload: { nome: 'Hack', prefixo: 'HK', peso: 1, sla_minutos: null, cor_swatch: 'slate' } },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}/forcar-pausa`, headers: { 'idempotency-key': 'esc-2' }, payload: {} },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}/destravar-pin` },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/atendentes`, payload: { nome: 'Hack', modo_autenticacao: 'pin', pin: '8293' } },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/auditoria/export.csv?de=2025-01-01&ate=2025-01-02` },
      { method: 'DELETE' as const, url: `/api/v1/unidades/${unitA1Id}/dispositivos/${totemA1.id}` },
      { method: 'GET' as const, url: '/api/v1/organizacao/unidades' },
      { method: 'GET' as const, url: '/api/v1/platform/organizacoes' },
    ];
    for (const req of attendantBlocked) {
      const res = await app.inject({
        method: req.method,
        url: req.url,
        headers: { authorization: `Bearer ${attendantA1Token}`, ...(req.headers ?? {}) },
        ...(req.payload ? { payload: req.payload } : {}),
      });
      expect(res.statusCode).toBe(403);
    }

    const attNocSse = await fetch(`${baseUrl}/api/v1/unidades/${unitA1Id}/stream/noc`, {
      headers: { authorization: `Bearer ${attendantA1Token}` },
    });
    expect(attNocSse.status).toBe(403);

    // 2. unit_admin & org_admin trying higher-tier routes -> 403
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/organizacao/unidades', headers: { authorization: `Bearer ${unitAdminA1Token}` } })).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/platform/organizacoes', headers: { authorization: `Bearer ${unitAdminA1Token}` } })).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/platform/organizacoes', headers: { authorization: `Bearer ${orgAdminAToken}` } })).statusCode,
    ).toBe(403);

    // 3. Paired devices (totem, tv, station, noc) attempting unauthorized mutations & streams -> 403
    const deviceEscalations = [
      // Totem cannot call next, toggle reception, read NOC, or stream TV/Station/NOC
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}/chamar-proximo`, secret: totemA1.secret, headers: { 'idempotency-key': 'dev-esc-1' }, payload: {} },
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitA1Id}/recepcao`, secret: totemA1.secret, payload: { recepcao_aberta: false } },
      // TV cannot emit Senhas, call next, or mutate anything
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/senhas`, secret: tvA1.secret, headers: { 'idempotency-key': 'dev-esc-2' }, payload: { fila_id: filaA1Id } },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}/chamar-proximo`, secret: tvA1.secret, headers: { 'idempotency-key': 'dev-esc-3' }, payload: {} },
      // Station cannot emit Senhas or run Admin routes
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/senhas`, secret: stationA1.secret, headers: { 'idempotency-key': 'dev-esc-4' }, payload: { fila_id: filaA1Id } },
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitA1Id}/recepcao`, secret: stationA1.secret, payload: { recepcao_aberta: false } },
      { method: 'GET' as const, url: `/api/v1/unidades/${unitA1Id}/auditoria/export.csv?de=2025-01-01&ate=2025-01-02`, secret: stationA1.secret },
      // NOC is strictly read-only: cannot emit, call, toggle reception, or access platform
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/senhas`, secret: nocA1.secret, headers: { 'idempotency-key': 'dev-esc-5' }, payload: { fila_id: filaA1Id } },
      { method: 'POST' as const, url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}/chamar-proximo`, secret: nocA1.secret, headers: { 'idempotency-key': 'dev-esc-6' }, payload: {} },
      { method: 'PATCH' as const, url: `/api/v1/unidades/${unitA1Id}/recepcao`, secret: nocA1.secret, payload: { recepcao_aberta: false } },
      { method: 'GET' as const, url: '/api/v1/platform/organizacoes', secret: nocA1.secret },
    ];
    for (const req of deviceEscalations) {
      const res = await app.inject({
        method: req.method,
        url: req.url,
        headers: { 'x-device-secret': req.secret, ...(req.headers ?? {}) },
        ...(req.payload ? { payload: req.payload } : {}),
      });
      expect([401, 403]).toContain(res.statusCode);
    }

    // Wrong device types on SSE streams -> 403
    const wrongStreamPairs = [
      { stream: 'noc', secret: totemA1.secret },
      { stream: 'noc', secret: tvA1.secret },
      { stream: 'noc', secret: stationA1.secret },
      { stream: 'station', secret: tvA1.secret },
      { stream: 'station', secret: nocA1.secret },
      { stream: 'tv', secret: totemA1.secret },
      { stream: 'totem', secret: tvA1.secret },
    ];
    for (const pair of wrongStreamPairs) {
      const res = await fetch(
        `${baseUrl}/api/v1/unidades/${unitA1Id}/stream/${pair.stream}`,
        { headers: { 'x-device-secret': pair.secret } },
      );
      expect(res.status).toBe(403);
    }
  });

  it('(c) Active anti-CSRF (Origin / Sec-Fetch-Site), tampered/revoked JWTs & devices, and ORG_SUSPENDED', async () => {
    // 1. Cookie-authenticated mutating routes require valid Origin === APP_ORIGIN and Sec-Fetch-Site
    const csrfBlockedCases = [
      { headers: { cookie: `qflow_device=${totemA1.secret}` } },
      { headers: { cookie: `qflow_device=${totemA1.secret}`, origin: 'https://evil.attacker', 'sec-fetch-site': 'same-origin' } },
      { headers: { cookie: `qflow_device=${totemA1.secret}`, origin: APP_ORIGIN, 'sec-fetch-site': 'cross-site' } },
      { headers: { cookie: `qflow_device=${totemA1.secret}`, origin: APP_ORIGIN } },
    ];
    for (const c of csrfBlockedCases) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/unidades/${unitA1Id}/senhas`,
        headers: { ...c.headers, 'idempotency-key': crypto.randomUUID() },
        payload: { fila_id: filaA1Id },
      });
      expect(res.statusCode).toBe(403);
    }

    // Valid Origin + Sec-Fetch-Site succeeds with HttpOnly cookie
    const csrfOk = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/senhas`,
      headers: {
        cookie: `qflow_device=${totemA1.secret}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'idempotency-key': 'csrf-ok-1',
      },
      payload: { fila_id: filaA1Id },
    });
    expect(csrfOk.statusCode).toBe(201);

    // 2. Tampered / forged / expired JWTs -> 401
    const forgedJwt = signAccessToken('wrong-signing-secret-must-fail-at-least-32-bytes!', {
      sub: orgAdminAId,
      papel: 'org_admin',
      organizacao_id: orgAId,
      sessao_id: generateUuidV7(),
    });
    const expiredJwt = signAccessToken(
      JWT_ACCESS_SECRET,
      {
        sub: orgAdminAId,
        papel: 'org_admin',
        organizacao_id: orgAId,
        sessao_id: generateUuidV7(),
      },
      -10,
    );
    const badSuperJwt = signAccessToken(JWT_ACCESS_SECRET, {
      sub: superAdminId,
      papel: 'super_admin',
      organizacao_id: orgAId,
      sessao_id: generateUuidV7(),
    });
    for (const badToken of [forgedJwt, expiredJwt, badSuperJwt, 'not.a.jwt']) {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/unidades/${unitA1Id}/filas`,
        headers: { authorization: `Bearer ${badToken}` },
      });
      expect(res.statusCode).toBe(401);
    }

    // 3. Revoked session (logout) rejects subsequent JWT / refresh
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        cookie: `qflow_refresh=${orgAdminBRefreshCookie}`,
        origin: APP_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(logoutRes.statusCode).toBe(200);
    const postLogoutUse = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unitB1Id}/filas`,
      headers: { authorization: `Bearer ${orgAdminBToken}` },
    });
    expect(postLogoutUse.statusCode).toBe(401);

    // 4. Revoked device returns 401 DEVICE_REVOKED
    await app.inject({
      method: 'DELETE',
      url: `/api/v1/unidades/${unitA1Id}/dispositivos/${tvA1.id}`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
    });
    const revokedDevRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dispositivos/heartbeat',
      headers: { 'x-device-secret': tvA1.secret },
      payload: {},
    });
    expect(revokedDevRes.statusCode).toBe(401);
    expect(revokedDevRes.json().error.code).toBe('DEVICE_REVOKED');

    // 5. Suspended Organization blocks human JWT, device secret, and public token -> 403 / 410
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/platform/organizacoes/${orgAId}/status`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: { status: 'suspensa' },
    });

    const suspendedHuman = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unitA1Id}/filas`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
    });
    expect(suspendedHuman.statusCode).toBe(403);
    expect(suspendedHuman.json().error.code).toBe('ORG_SUSPENDED');

    const suspendedDevice = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/senhas`,
      headers: { 'x-device-secret': totemA1.secret, 'idempotency-key': 'susp-1' },
      payload: { fila_id: filaA1Id },
    });
    expect(suspendedDevice.statusCode).toBe(403);
    expect(suspendedDevice.json().error.code).toBe('ORG_SUSPENDED');

    const suspendedPublic = await app.inject({
      method: 'GET',
      url: `/api/v1/publico/senhas/${senhaA1Token}`,
    });
    expect(suspendedPublic.statusCode).toBe(410);

    // Reactivate Org A for test (d)
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/platform/organizacoes/${orgAId}/status`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: { status: 'ativa' },
    });
  });

  it('(d) Malformed payloads, oversized bodyLimit (413), and CSV Injection sanitization', async () => {
    // 1. Malformed JSON syntax -> 400
    const badJsonRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/filas`,
      headers: {
        authorization: `Bearer ${orgAdminAToken}`,
        'content-type': 'application/json',
      },
      payload: '{"nome": "broken',
    });
    expect(badJsonRes.statusCode).toBe(400);

    // 2. Non-UUID path param & invalid strict payload -> 400
    const badUuidRes = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/not-a-uuid/filas`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
    });
    expect(badUuidRes.statusCode).toBe(400);

    const strictUnknownField = await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unitA1Id}/filas/${filaA1Id}`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
      payload: { campo_desconhecido: 'evil' },
    });
    expect(strictUnknownField.statusCode).toBe(400);

    // 3. Oversized payload exceeding BODY_LIMIT_BYTES (4096) -> 413
    const oversizedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/senhas`,
      headers: {
        'x-device-secret': totemA1.secret,
        'idempotency-key': 'oversized-1',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ fila_id: filaA1Id, junk: 'A'.repeat(6000) }),
    });
    expect(oversizedRes.statusCode).toBe(413);

    // 4. CSV Injection payloads neutralized across fila.nome and pular.motivo
    const injFilaRes = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/filas`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
      payload: {
        nome: '=HYPERLINK("http://evil.local","Click")',
        prefixo: 'IJ',
        peso: 1,
        sla_minutos: null,
        cor_swatch: 'crimson',
      },
    });
    expect(injFilaRes.statusCode).toBe(201);
    const injFilaId = injFilaRes.json().data.fila.id as string;

    // Link IJ queue to Mesa A1, emit, call, and skip with multiple formula prefixes
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
      payload: { fila_ids: [filaA1Id, injFilaId] },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}/entrar-pin`,
      headers: { 'x-device-secret': stationA1.secret },
      payload: { pin: '4829' },
    });
    const emitInj = await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/senhas`,
      headers: { 'x-device-secret': totemA1.secret, 'idempotency-key': 'inj-emit' },
      payload: { fila_id: injFilaId },
    });
    const injPassagemId = emitInj.json().data.passagem.id as string;
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}/chamar-especifica`,
      headers: { 'x-device-secret': stationA1.secret, 'idempotency-key': 'inj-call' },
      payload: { passagem_id: injPassagemId },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/unidades/${unitA1Id}/mesas/${mesaA1Id}/pular`,
      headers: { 'x-device-secret': stationA1.secret, 'idempotency-key': 'inj-skip' },
      payload: { motivo: `+cmd|' /C calc'!A0` },
    });

    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const csvRes = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unitA1Id}/auditoria/export.csv?de=${yesterday}&ate=${tomorrow}`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body).toContain(`"'=HYPERLINK(""http://evil.local"",""Click"")"`);
    expect(csvRes.body).toContain(`,'+cmd|' /C calc'!A0,`);
    // Ensure no unescaped formula cell follows a `,` separator
    expect(csvRes.body).not.toMatch(/,[=+\-@]/);

    // Also verify explicit pt-BR locale uses `;` delimiter and sanitizes formulas
    const csvPtRes = await app.inject({
      method: 'GET',
      url: `/api/v1/unidades/${unitA1Id}/auditoria/export.csv?de=${yesterday}&ate=${tomorrow}&locale=pt-BR`,
      headers: { authorization: `Bearer ${orgAdminAToken}` },
    });
    expect(csvPtRes.statusCode).toBe(200);
    expect(csvPtRes.body).toContain(`"'=HYPERLINK(""http://evil.local"",""Click"")"`);
    expect(csvPtRes.body).toContain(`;'+cmd|' /C calc'!A0;`);
    expect(csvPtRes.body).not.toMatch(/;[=+\-@]/);

    // Reference filaB1Id & atendenteB1Id to satisfy strict noUnusedLocals if any
    expect(filaB1Id).toBeTruthy();
    expect(atendenteB1Id).toBeTruthy();
  });
});
