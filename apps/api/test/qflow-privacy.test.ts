import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapSuperAdmin } from '../src/cli/bootstrap-admin.js';
import { runMigrate } from '../src/cli/migrate.js';
import {
  anonimizarTitular,
  exportTitular,
  parsePrivacyCliArgs,
} from '../src/cli/qflow-privacy.js';
import { parseEnv } from '../src/config/env.js';
import { generateUuidV7 } from '../src/db/schema.js';
import { hashPassword, verifyPassword } from '../src/security/password.js';
import { computePinLookupHmac } from '../src/security/pin-pepper.js';
import { buildServer } from '../src/server.js';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_ROOT = path.resolve(__dirname, '..');

const SUPERUSER_URL =
  process.env.TEST_POSTGRES_SUPERUSER_URL ??
  'postgres://postgres:qflow_test@127.0.0.1:54329/qflow_test';
const MIGRATOR_URL =
  process.env.TEST_POSTGRES_MIGRATOR_URL ??
  'postgres://qflow_migrator:migrator_pw@127.0.0.1:54329/qflow_test';
const APP_URL =
  process.env.TEST_POSTGRES_APP_URL ??
  'postgres://qflow_app:app_pw@127.0.0.1:54329/qflow_test';

const PEPPER_CURRENT = 'pin-pepper-current-at-least-32-bytes-long!';

function buildTestEnv(extra: Record<string, string> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '3000',
    LOG_LEVEL: 'silent',
    BODY_LIMIT_BYTES: '1048576',
    DATABASE_URL: APP_URL,
    QFLOW_PIN_PEPPER_CURRENT: PEPPER_CURRENT,
    QFLOW_TENANT_KEY_CURRENT: 'tenant-key-current-at-least-32-bytes-long!',
    JWT_ACCESS_SECRET: 'jwt-access-secret-at-least-32-bytes-long!!',
    COOKIE_SECRET: 'cookie-secret-must-be-at-least-32-bytes-long!',
    APP_ORIGIN: 'https://qflow.example.com',
    TRUST_PROXY_CIDRS: '127.0.0.1/32,::1/128',
    METRICS_TOKEN: 'metrics-token-secret-1234',
    ...extra,
  });
}

describe('CLIs (migrate, bootstrap-admin, qflow-privacy), SPA static serving & SSE shutdown', () => {
  let adminSql: postgres.Sql;
  let migratorSql: postgres.Sql;
  let appSql: postgres.Sql;
  let tempWebDir: string;

  const orgId = generateUuidV7();
  const unidadeId = generateUuidV7();
  const etapaId = generateUuidV7();
  const destinoId = generateUuidV7();
  const filaId = generateUuidV7();
  const mesaId = generateUuidV7();
  const expedienteId = generateUuidV7();
  const senhaId = generateUuidV7();
  const passagemId = generateUuidV7();

  const user1Id = generateUuidV7();
  const user2Id = generateUuidV7();
  const att1Id = generateUuidV7();
  const att2Id = generateUuidV7();
  const attPinOnlyId = generateUuidV7();

  const user1Email = 'Ana.Atendente@ClinicaTeste.com.br';
  const user1OriginalName = 'Ana Carolina Silva';
  const user1OriginalPassword = 'SenhaSuperSegura!2026';

  const user2Email = 'bruno.recepcao@clinicateste.com.br';
  const user2OriginalName = 'Bruno Oliveira';
  const user2OriginalPassword = 'OutraSenhaSegura!2026';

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

    const migrateResult = await runMigrate({ databaseUrl: MIGRATOR_URL });
    expect(migrateResult.appliedRls).toBe(true);
    expect(migrateResult.tablesWithForceRls).toBe(23);

    migratorSql = postgres(MIGRATOR_URL, { max: 2, onnotice: () => {} });
    appSql = postgres(APP_URL, { max: 4, onnotice: () => {} });

    const user1PassHash = await hashPassword(user1OriginalPassword);
    const user2PassHash = await hashPassword(user2OriginalPassword);
    const pin1Hash = await hashPassword('2580');
    const pin2Hash = await hashPassword('7391');
    const pin3Hash = await hashPassword('4826');

    const pin1Hmac = computePinLookupHmac(PEPPER_CURRENT, unidadeId, '2580');
    const pin2Hmac = computePinLookupHmac(PEPPER_CURRENT, unidadeId, '7391');
    const pin3Hmac = computePinLookupHmac(PEPPER_CURRENT, unidadeId, '4826');

    await migratorSql`
      INSERT INTO organizacoes (id, nome, slug, status)
      VALUES (${orgId}, 'Clínica Teste LGPD', 'clinica-teste-lgpd', 'ativa')
    `;

    await migratorSql`
      INSERT INTO unidades (id, organizacao_id, nome, slug, template_nicho, modo_multi_etapa, dicionario_rotulos)
      VALUES (${unidadeId}, ${orgId}, 'Unidade Matriz', 'unidade-matriz', 'saude', true, '{"rotulo_pessoa":"Paciente"}'::jsonb)
    `;

    await migratorSql`
      INSERT INTO usuarios (id, organizacao_id, nome, email, senha_hash, papel, ativo)
      VALUES
        (${user1Id}, ${orgId}, ${user1OriginalName}, ${user1Email}, ${user1PassHash}, 'attendant', true),
        (${user2Id}, ${orgId}, ${user2OriginalName}, ${user2Email}, ${user2PassHash}, 'attendant', true)
    `;

    await migratorSql`
      INSERT INTO usuario_unidades (usuario_id, unidade_id, organizacao_id)
      VALUES
        (${user1Id}, ${unidadeId}, ${orgId}),
        (${user2Id}, ${unidadeId}, ${orgId})
    `;

    await migratorSql`
      INSERT INTO sessoes (id, usuario_id, organizacao_id, refresh_token_hash, familia_id, user_agent, ip, expira_em, revogada_em)
      VALUES
        (${generateUuidV7()}, ${user1Id}, ${orgId}, 'raw-refresh-hash-active-1', ${generateUuidV7()}, 'Mozilla/5.0 Test', '10.0.0.15', NOW() + interval '5 days', NULL),
        (${generateUuidV7()}, ${user1Id}, ${orgId}, 'raw-refresh-hash-revoked-2', ${generateUuidV7()}, 'Mozilla/5.0 Old', '10.0.0.16', NOW() + interval '5 days', NOW() - interval '1 day'),
        (${generateUuidV7()}, ${user2Id}, ${orgId}, 'raw-refresh-hash-active-3', ${generateUuidV7()}, 'Mozilla/5.0 Two', '10.0.0.17', NOW() + interval '5 days', NULL)
    `;

    await migratorSql`
      INSERT INTO etapas (id, organizacao_id, unidade_id, nome, ordem, rotulo_mesa)
      VALUES (${etapaId}, ${orgId}, ${unidadeId}, 'Recepção', 1, 'Guichê')
    `;

    await migratorSql`
      INSERT INTO destinos (id, organizacao_id, unidade_id, etapa_id, nome, sla_minutos)
      VALUES (${destinoId}, ${orgId}, ${unidadeId}, ${etapaId}, 'Recepção Principal', 15)
    `;

    await migratorSql`
      INSERT INTO filas (id, organizacao_id, unidade_id, nome, prefixo, obrigatoria, peso, icone, cor_swatch)
      VALUES (${filaId}, ${orgId}, ${unidadeId}, 'Prioridade 80+', 'E', true, 3, 'accessibility', 'crimson')
    `;

    await migratorSql`
      INSERT INTO atendentes (id, organizacao_id, unidade_id, usuario_id, nome, modo_autenticacao, pin_lookup_hmac, pin_pepper_version, pin_hash, ativo)
      VALUES
        (${att1Id}, ${orgId}, ${unidadeId}, ${user1Id}, ${user1OriginalName}, 'conta_individual', ${pin1Hmac}, 1, ${pin1Hash}, true),
        (${att2Id}, ${orgId}, ${unidadeId}, ${user2Id}, ${user2OriginalName}, 'pin', ${pin2Hmac}, 1, ${pin2Hash}, true),
        (${attPinOnlyId}, ${orgId}, ${unidadeId}, NULL, 'Carlos Somente PIN', 'pin', ${pin3Hmac}, 1, ${pin3Hash}, true)
    `;

    await migratorSql`
      INSERT INTO mesas (id, organizacao_id, unidade_id, etapa_id, destino_id, nome, status, atendente_atual_id)
      VALUES (${mesaId}, ${orgId}, ${unidadeId}, ${etapaId}, ${destinoId}, 'Guichê 01', 'aberta', ${att1Id})
    `;

    await migratorSql`
      INSERT INTO expedientes (id, organizacao_id, unidade_id, data_operacional, status)
      VALUES (${expedienteId}, ${orgId}, ${unidadeId}, '2026-12-13', 'aberto')
    `;

    await migratorSql`
      INSERT INTO senhas (id, organizacao_id, unidade_id, expediente_id, fila_id, codigo, numero_sequencial, peso_herdado, codigo_verificador, token_publico, token_expira_em)
      VALUES (${senhaId}, ${orgId}, ${unidadeId}, ${expedienteId}, ${filaId}, 'E-001', 1, 3, '7K2M', 'tok-lgpd-test-001', NOW() + interval '2 hours')
    `;

    await migratorSql`
      INSERT INTO passagens (id, organizacao_id, unidade_id, expediente_id, senha_id, fila_id, etapa_id, destino_id, ordem, estado, mesa_id, atendente_id, chamada_em, finalizada_em, total_chamadas)
      VALUES (${passagemId}, ${orgId}, ${unidadeId}, ${expedienteId}, ${senhaId}, ${filaId}, ${etapaId}, ${destinoId}, 1, 'concluida', ${mesaId}, ${att1Id}, NOW() - interval '5 minutes', NOW(), 1)
    `;

    await migratorSql`
      INSERT INTO eventos_senha (id, organizacao_id, unidade_id, expediente_id, senha_id, passagem_id, tipo, mesa_id, atendente_id, ator_usuario_id, payload)
      VALUES
        (${generateUuidV7()}, ${orgId}, ${unidadeId}, ${expedienteId}, ${senhaId}, ${passagemId}, 'chamada', ${mesaId}, ${att1Id}, ${user1Id}, '{"codigo":"E-001"}'::jsonb),
        (${generateUuidV7()}, ${orgId}, ${unidadeId}, ${expedienteId}, ${senhaId}, ${passagemId}, 'conclusao', ${mesaId}, ${att1Id}, ${user1Id}, '{"codigo":"E-001"}'::jsonb),
        (${generateUuidV7()}, ${orgId}, ${unidadeId}, ${expedienteId}, ${senhaId}, ${passagemId}, 'rechamada', ${mesaId}, ${attPinOnlyId}, NULL, '{"codigo":"E-001"}'::jsonb)
    `;

    tempWebDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qflow-web-dist-'));
    await fsp.mkdir(path.join(tempWebDir, 'assets'), { recursive: true });
    await fsp.writeFile(
      path.join(tempWebDir, 'index.html'),
      '<!doctype html><html><body><div id="root">QFlow SPA</div></body></html>',
      'utf8',
    );
    await fsp.writeFile(
      path.join(tempWebDir, 'assets', 'app-abc123.js'),
      'console.log("qflow-asset");',
      'utf8',
    );
  }, 30_000);

  afterAll(async () => {
    if (tempWebDir) {
      await fsp.rm(tempWebDir, { recursive: true, force: true });
    }
    await Promise.allSettled([
      appSql?.end({ timeout: 5 }),
      migratorSql?.end({ timeout: 5 }),
      adminSql?.end({ timeout: 5 }),
    ]);
  });

  it('bootstrap-admin creates super_admin once and is idempotent on repeat calls', async () => {
    const first = await bootstrapSuperAdmin(appSql, {
      email: 'Root@QFlow.local',
      password: 'BootstrapSuperSecret!2026',
      name: 'Root Operacional',
    });

    expect(first.status).toBe('created');
    expect(first.usuario.email).toBe('root@qflow.local');

    const storedRows = await migratorSql<
      { id: string; senha_hash: string; papel: string; organizacao_id: string | null }[]
    >`
      SELECT id, senha_hash, papel, organizacao_id
      FROM usuarios
      WHERE id = ${first.usuario.id}
    `;
    expect(storedRows).toHaveLength(1);
    expect(storedRows[0]!.papel).toBe('super_admin');
    expect(storedRows[0]!.organizacao_id).toBeNull();
    expect(
      await verifyPassword('BootstrapSuperSecret!2026', storedRows[0]!.senha_hash),
    ).toBe(true);

    // Second run without credentials must succeed as safe no-op
    const second = await bootstrapSuperAdmin(appSql);
    expect(second.status).toBe('already_exists');
    expect(second.usuario.id).toBe(first.usuario.id);

    const auditRows = await migratorSql<{ acao: string; ator_super_admin_id: string }[]>`
      SELECT acao, ator_super_admin_id
      FROM auditoria_plataforma
      WHERE acao = 'bootstrap_super_admin'
    `;
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]!.ator_super_admin_id).toBe(first.usuario.id);
  });

  it('qflow-privacy export-titular returns structured Art. 18 LGPD package without secret hashes and audits access', async () => {
    const pkgByEmail = await exportTitular(appSql, {
      selector: { email: user1Email.toLowerCase() },
    });

    expect(pkgByEmail.base_legal).toBe('LGPD Art. 18');
    expect(pkgByEmail.titular.usuario?.id).toBe(user1Id);
    expect(pkgByEmail.titular.usuario?.nome).toBe(user1OriginalName);
    expect(pkgByEmail.titular.atendentes).toHaveLength(1);
    expect(pkgByEmail.titular.atendentes[0]?.id).toBe(att1Id);
    expect(pkgByEmail.titular.atendentes[0]?.pin_configurado).toBe(true);
    expect(pkgByEmail.usuario_unidades).toHaveLength(1);
    expect(pkgByEmail.usuario_unidades[0]?.unidade_id).toBe(unidadeId);

    // Sessions include active and revoked, never raw refresh_token_hash
    expect(pkgByEmail.sessoes).toHaveLength(2);
    expect(pkgByEmail.sessoes.some((s) => s.ativa)).toBe(true);
    expect(pkgByEmail.sessoes.some((s) => !s.ativa && s.revogada_em !== null)).toBe(
      true,
    );

    // Eventos resumo aggregates counts without modifying eventos_senha
    expect(pkgByEmail.eventos_senha_resumo.total).toBe(2);
    expect(pkgByEmail.eventos_senha_resumo.por_tipo).toEqual({
      chamada: 1,
      conclusao: 1,
    });

    const serialized = JSON.stringify(pkgByEmail);
    expect(serialized).not.toContain('raw-refresh-hash');
    expect(serialized).not.toContain(pinHashLeakSentinel(pin1ValueForTest()));
    expect(serialized).not.toContain('senha_hash');
    expect(serialized).not.toContain('pin_lookup_hmac');
    expect(serialized).not.toContain('pin_hash');

    // Also test lookup by --atendente-id for PIN-only attendant
    const pkgPinOnly = await exportTitular(appSql, {
      selector: { atendenteId: attPinOnlyId },
    });
    expect(pkgPinOnly.titular.usuario).toBeNull();
    expect(pkgPinOnly.titular.atendentes[0]?.id).toBe(attPinOnlyId);
    expect(pkgPinOnly.eventos_senha_resumo.total).toBe(1);
    expect(pkgPinOnly.eventos_senha_resumo.por_tipo).toEqual({ rechamada: 1 });

    const auditExports = await migratorSql<{ acao: string; organizacao_alvo_id: string }[]>`
      SELECT acao, organizacao_alvo_id
      FROM auditoria_plataforma
      WHERE acao = 'lgpd_export_titular'
      ORDER BY seq ASC
    `;
    expect(auditExports).toHaveLength(2);
    expect(auditExports[0]!.organizacao_alvo_id).toBe(orgId);
  });

  it('qflow-privacy anonimizar-titular revokes sessions, wipes credentials, keeps eventos_senha/FKs, preserves UNIQUE lower(email), and audits without PII', async () => {
    const res1 = await anonimizarTitular(appSql, {
      selector: { usuarioId: user1Id },
    });
    expect(res1.status).toBe('anonimizado');
    expect(res1.nome_anonimizado).toMatch(/^Colaborador Anonimizado #[0-9A-F]{8}$/);
    expect(res1.sessoes_revogadas).toBe(1);
    expect(res1.atendentes_anonimizados).toBe(1);
    expect(res1.eventos_preservados).toBe(2);
    expect(res1.auditoria_registrada).toBe(true);

    // Anonymizing a second user must not collide on UNIQUE lower(email)
    const res2 = await anonimizarTitular(appSql, {
      selector: { email: user2Email },
    });
    expect(res2.email_anonimizado).not.toBe(res1.email_anonimizado);

    // Verify user1 DB state
    const userRows = await migratorSql<
      { nome: string; email: string; senha_hash: string; ativo: boolean }[]
    >`
      SELECT nome, email, senha_hash, ativo
      FROM usuarios
      WHERE id = ${user1Id}
    `;
    expect(userRows[0]!.nome).toBe(res1.nome_anonimizado);
    expect(userRows[0]!.email).toBe(res1.email_anonimizado);
    expect(userRows[0]!.ativo).toBe(false);
    expect(await verifyPassword(user1OriginalPassword, userRows[0]!.senha_hash)).toBe(
      false,
    );

    // Verify all sessions revoked
    const activeSessions = await migratorSql<{ count: number }[]>`
      SELECT COUNT(*)::int AS count
      FROM sessoes
      WHERE usuario_id = ${user1Id} AND revogada_em IS NULL
    `;
    expect(activeSessions[0]!.count).toBe(0);

    // Verify attendant credentials wiped and mesa cleared
    const attRows = await migratorSql<
      { nome: string; ativo: boolean; pin_lookup_hmac: string | null; pin_hash: string | null }[]
    >`
      SELECT nome, ativo, pin_lookup_hmac, pin_hash
      FROM atendentes
      WHERE id = ${att1Id}
    `;
    expect(attRows[0]!.nome).toBe(res1.nome_anonimizado);
    expect(attRows[0]!.ativo).toBe(false);
    expect(attRows[0]!.pin_lookup_hmac).toBeNull();
    expect(attRows[0]!.pin_hash).toBeNull();

    const mesaRows = await migratorSql<{ atendente_atual_id: string | null }[]>`
      SELECT atendente_atual_id FROM mesas WHERE id = ${mesaId}
    `;
    expect(mesaRows[0]!.atendente_atual_id).toBeNull();

    // Verify eventos_senha & passagens FKs and counts remain intact
    const eventosRows = await migratorSql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total
      FROM eventos_senha
      WHERE ator_usuario_id = ${user1Id} AND atendente_id = ${att1Id}
    `;
    expect(eventosRows[0]!.total).toBe(2);

    const passagensRows = await migratorSql<{ atendente_id: string | null; estado: string }[]>`
      SELECT atendente_id, estado FROM passagens WHERE id = ${passagemId}
    `;
    expect(passagensRows[0]!.atendente_id).toBe(att1Id);
    expect(passagensRows[0]!.estado).toBe('concluida');

    // Verify audit log recorded without leaking original PII
    const auditRows = await migratorSql<{ acao: string; payload: Record<string, unknown> }[]>`
      SELECT acao, payload
      FROM auditoria_plataforma
      WHERE acao = 'lgpd_anonimizar_titular'
      ORDER BY seq ASC
    `;
    expect(auditRows.length).toBeGreaterThanOrEqual(2);
    const auditSerialized = JSON.stringify(auditRows);
    expect(auditSerialized).not.toContain(user1OriginalName);
    expect(auditSerialized).not.toContain(user1Email.toLowerCase());
    expect(auditSerialized).not.toContain(user2OriginalName);
    expect(auditSerialized).not.toContain(user2Email.toLowerCase());

    // Invoke compiled CLI directly for PIN-only attendant
    const parsedArgs = parsePrivacyCliArgs([
      'export-titular',
      '--atendente-id',
      attPinOnlyId,
    ]);
    expect(parsedArgs.command).toBe('export-titular');

    const { stdout } = await execFileAsync(
      process.execPath,
      [
        path.join(API_ROOT, 'dist/cli/qflow-privacy.js'),
        'anonimizar-titular',
        '--atendente-id',
        attPinOnlyId,
      ],
      {
        env: {
          ...process.env,
          DATABASE_URL: APP_URL,
        },
      },
    );
    const cliResult = JSON.parse(stdout);
    expect(cliResult.status).toBe('anonimizado');
    expect(cliResult.atendentes_anonimizados).toBe(1);
    expect(cliResult.eventos_preservados).toBe(1);
  });

  it('serves static SPA bundle with traversal protection and closes SSE streams cleanly on shutdown', async () => {
    const env = buildTestEnv({ WEB_DIST_DIR: tempWebDir });
    const { app } = await buildServer({ env });

    // SPA routes and assets work; API 404 still returns JSON envelope
    const rootRes = await app.inject({ method: 'GET', url: '/' });
    expect(rootRes.statusCode).toBe(200);
    expect(rootRes.headers['content-type']).toContain('text/html');
    expect(rootRes.body).toContain('QFlow SPA');

    const spaRouteRes = await app.inject({ method: 'GET', url: '/totem' });
    expect(spaRouteRes.statusCode).toBe(200);
    expect(spaRouteRes.body).toContain('QFlow SPA');

    const assetRes = await app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(assetRes.statusCode).toBe(200);
    expect(assetRes.headers['cache-control']).toContain('immutable');
    expect(assetRes.body).toContain('qflow-asset');

    const missingAssetRes = await app.inject({
      method: 'GET',
      url: '/assets/does-not-exist.js',
    });
    expect(missingAssetRes.statusCode).toBe(404);

    const apiMissingRes = await app.inject({
      method: 'GET',
      url: '/api/v1/nao-existe',
    });
    expect(apiMissingRes.statusCode).toBe(404);
    expect(apiMissingRes.json().error.code).toBe('NOT_FOUND');

    const traversalRes = await app.inject({
      method: 'GET',
      url: '/..%2f..%2fetc/passwd',
    });
    expect([400, 404]).toContain(traversalRes.statusCode);

    // Real TCP listen + open SSE stream must close immediately during app.close()
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const sseReq = http.get(
      `${address}/api/v1/unidades/${unidadeId}/stream/totem`,
      (res) => {
        res.resume();
      },
    );

    // Wait briefly until stream is established
    await new Promise((resolve) => setTimeout(resolve, 150));

    const closeStart = Date.now();
    await app.close();
    const closeElapsedMs = Date.now() - closeStart;
    sseReq.destroy();

    expect(closeElapsedMs).toBeLessThan(3000);
  });
});

function pin1ValueForTest(): string {
  return '2580';
}

function pinHashLeakSentinel(pin: string): string {
  return computePinLookupHmac(PEPPER_CURRENT, 'unused', pin);
}
