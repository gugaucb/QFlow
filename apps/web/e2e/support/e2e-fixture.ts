import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const BOOTSTRAP_CLI = path.join(REPO_ROOT, 'apps/api/dist/cli/bootstrap-admin.js');

const APP_DB_URL =
  process.env.E2E_PG_APP_URL ??
  process.env.TEST_POSTGRES_APP_URL ??
  'postgres://qflow_app:app_pw@127.0.0.1:54329/qflow_test';

const SUPER_ADMIN_EMAIL = 'superadmin@qflow-e2e.test';
const SUPER_ADMIN_PASSWORD = 'SuperAdminE2E!2026';

export const E2E_APP_BASE_PATH = (() => {
  const trimmed = (process.env.E2E_APP_BASE_PATH ?? '/').trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, '') || '/';
})();

/** Prefixes an app-absolute path (`/login`) with `E2E_APP_BASE_PATH` when non-root. */
export function appPath(pathname: string): string {
  const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return E2E_APP_BASE_PATH === '/' ? normalized : `${E2E_APP_BASE_PATH}${normalized}`;
}

let cachedSuperAdminToken: string | null = null;

export interface E2eOrganizacaoInfo {
  readonly id: string;
  readonly nome: string;
  readonly slug: string;
}

export interface E2eUnidadeInfo {
  readonly id: string;
  readonly nome: string;
  readonly slug: string;
  readonly template_nicho: 'saude' | 'varejo' | 'direto';
  readonly modo_multi_etapa: boolean;
  readonly modo_privacidade_lgpd: boolean;
}

export interface E2eEtapaInfo {
  readonly id: string;
  readonly nome: string;
  readonly ordem: number;
  readonly rotulo_mesa: string;
}

export interface E2eDestinoInfo {
  readonly id: string;
  readonly etapa_id: string;
  readonly nome: string;
  readonly sla_minutos: number | null;
}

export interface E2eFilaInfo {
  readonly id: string;
  readonly nome: string;
  readonly prefixo: string;
  readonly obrigatoria: boolean;
  readonly peso: number;
  readonly encaminha_por_padrao: boolean;
}

export interface E2eMesaInfo {
  readonly id: string;
  readonly etapa_id: string;
  readonly destino_id: string;
  readonly nome: string;
  readonly fila_ids: readonly string[];
}

export interface E2eAtendenteInfo {
  readonly id: string;
  readonly nome: string;
  readonly pin: string;
}

export interface ProvisionedE2eUnit {
  readonly baseUrl: string;
  readonly organizacao: E2eOrganizacaoInfo;
  readonly unidade: E2eUnidadeInfo;
  readonly adminEmail: string;
  readonly adminPassword: string;
  readonly adminToken: string;
  readonly etapas: readonly E2eEtapaInfo[];
  readonly destinos: readonly E2eDestinoInfo[];
  readonly filas: readonly E2eFilaInfo[];
  readonly mesas: readonly E2eMesaInfo[];
  readonly atendentes: readonly E2eAtendenteInfo[];
  readonly recepcaoMesa: E2eMesaInfo;
  readonly consultorioMesa: E2eMesaInfo;
}

export async function apiRequest<T>(
  baseUrl: string,
  pathname: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    token?: string;
    body?: unknown;
    idempotencyKey?: string;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const response = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let parsed: { data?: T; error?: { code?: string; message?: string } } = {};
  try {
    parsed = text ? (JSON.parse(text) as typeof parsed) : {};
  } catch {
    throw new Error(
      `API ${options.method ?? 'GET'} ${pathname} returned non-JSON (${response.status}): ${text}`,
    );
  }

  if (!response.ok || parsed.data === undefined) {
    const code = parsed.error?.code ?? `HTTP_${response.status}`;
    const message = parsed.error?.message ?? text;
    throw new Error(`API ${options.method ?? 'GET'} ${pathname} failed [${code}]: ${message}`);
  }

  return parsed.data;
}

async function ensureSuperAdminToken(baseUrl: string): Promise<string> {
  if (cachedSuperAdminToken) {
    return cachedSuperAdminToken;
  }

  await execFileAsync(process.execPath, [BOOTSTRAP_CLI], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      DATABASE_URL: APP_DB_URL,
      BOOTSTRAP_ADMIN_EMAIL: SUPER_ADMIN_EMAIL,
      BOOTSTRAP_ADMIN_PASSWORD: SUPER_ADMIN_PASSWORD,
      BOOTSTRAP_ADMIN_NAME: 'Super Admin E2E',
    },
  });

  const loginRes = await apiRequest<{ access_token: string }>(
    baseUrl,
    '/api/v1/auth/login',
    {
      method: 'POST',
      body: {
        email: SUPER_ADMIN_EMAIL,
        senha: SUPER_ADMIN_PASSWORD,
      },
    },
  );
  cachedSuperAdminToken = loginRes.access_token;
  return cachedSuperAdminToken;
}

export async function provisionE2eUnit(
  baseUrl: string,
  options: {
    readonly template?: 'saude' | 'varejo' | 'direto';
    readonly modoPrivacidadeLgpd?: boolean;
    readonly vozSintetizada?: boolean;
    readonly impressaoTermica?: boolean;
    readonly midiaTv?: boolean;
    readonly locale?: 'en' | 'pt-BR' | 'es' | 'zh-CN';
    readonly prefix?: string;
  } = {},
): Promise<ProvisionedE2eUnit> {
  const suffix = crypto.randomBytes(4).toString('hex');
  const labelPrefix = options.prefix ?? 'e2e';
  const superToken = await ensureSuperAdminToken(baseUrl);

  const orgSlug = `org-${labelPrefix}-${suffix}`;
  const orgNome = `Clínica ${labelPrefix.toUpperCase()} ${suffix}`;

  const orgCreated = await apiRequest<{ organizacao: E2eOrganizacaoInfo }>(
    baseUrl,
    '/api/v1/platform/organizacoes',
    {
      method: 'POST',
      token: superToken,
      body: {
        nome: orgNome,
        slug: orgSlug,
      },
    },
  );

  const adminEmail = `admin-${labelPrefix}-${suffix}@qflow-e2e.test`;
  const adminPassword = 'AdminUnitE2E!2026';

  const inviteCreated = await apiRequest<{ token_convite: string }>(
    baseUrl,
    `/api/v1/platform/organizacoes/${orgCreated.organizacao.id}/convites`,
    {
      method: 'POST',
      token: superToken,
      body: {
        email: adminEmail,
        papel: 'org_admin',
      },
    },
  );

  const accepted = await apiRequest<{ access_token: string }>(
    baseUrl,
    '/api/v1/auth/convites/aceitar',
    {
      method: 'POST',
      body: {
        token: inviteCreated.token_convite,
        nome: `Gestora ${suffix}`,
        senha: adminPassword,
      },
    },
  );

  const adminToken = accepted.access_token;
  const unitSlug = `unidade-${labelPrefix}-${suffix}`;
  const unitNome = `Unidade Centro ${suffix}`;

  const createdUnit = await apiRequest<{
    unidade: E2eUnidadeInfo;
    etapas: E2eEtapaInfo[];
    destinos: E2eDestinoInfo[];
    filas: E2eFilaInfo[];
    mesas: E2eMesaInfo[];
  }>(baseUrl, '/api/v1/organizacao/unidades', {
    method: 'POST',
    token: adminToken,
    body: {
      nome: unitNome,
      slug: unitSlug,
      template_nicho: options.template ?? 'saude',
      locale: options.locale ?? 'pt-BR',
      timezone: 'America/Sao_Paulo',
      hora_virada_expediente: '00:00',
      horario_funcionamento: '07:00 às 19:00',
    },
  });

  const unidadeId = createdUnit.unidade.id;

  const updatedUnitRes = await apiRequest<{ unidade: E2eUnidadeInfo }>(
    baseUrl,
    `/api/v1/unidades/${unidadeId}/configuracoes`,
    {
      method: 'PATCH',
      token: adminToken,
      body: {
        horarios_funcionamento: null,
        voz_sintetizada: options.vozSintetizada ?? true,
        impressao_termica: options.impressaoTermica ?? false,
        midia_tv: options.midiaTv ?? false,
        modo_privacidade_lgpd:
          options.modoPrivacidadeLgpd ?? createdUnit.unidade.modo_privacidade_lgpd,
      },
    },
  );

  const recepcaoOpenRes = await apiRequest<{ unidade: E2eUnidadeInfo }>(
    baseUrl,
    `/api/v1/unidades/${unidadeId}/recepcao`,
    {
      method: 'PATCH',
      token: adminToken,
      body: {
        recepcao_aberta: true,
      },
    },
  );

  const atendente1 = await apiRequest<{ atendente: { id: string; nome: string } }>(
    baseUrl,
    `/api/v1/unidades/${unidadeId}/atendentes`,
    {
      method: 'POST',
      token: adminToken,
      body: {
        nome: 'Ana Recepção',
        modo_autenticacao: 'pin',
        pin: '2580',
      },
    },
  );

  const atendente2 = await apiRequest<{ atendente: { id: string; nome: string } }>(
    baseUrl,
    `/api/v1/unidades/${unidadeId}/atendentes`,
    {
      method: 'POST',
      token: adminToken,
      body: {
        nome: 'Dr. Carlos',
        modo_autenticacao: 'pin',
        pin: '3691',
      },
    },
  );

  const etapasSorted = [...createdUnit.etapas].sort((a, b) => a.ordem - b.ordem);
  const etapa1 = etapasSorted[0];
  const etapa2 = etapasSorted[1] ?? etapa1;
  const recepcaoMesa =
    createdUnit.mesas.find((m) => m.etapa_id === etapa1?.id) ?? createdUnit.mesas[0]!;
  const consultorioMesa =
    createdUnit.mesas.find(
      (m) => m.etapa_id === etapa2?.id && /consultorio/i.test(m.nome),
    ) ??
    createdUnit.mesas.find((m) => m.etapa_id === etapa2?.id) ??
    recepcaoMesa;

  return {
    baseUrl,
    organizacao: orgCreated.organizacao,
    unidade: recepcaoOpenRes.unidade ?? updatedUnitRes.unidade,
    adminEmail,
    adminPassword,
    adminToken,
    etapas: etapasSorted,
    destinos: createdUnit.destinos,
    filas: createdUnit.filas,
    mesas: createdUnit.mesas,
    atendentes: [
      { id: atendente1.atendente.id, nome: atendente1.atendente.nome, pin: '2580' },
      { id: atendente2.atendente.id, nome: atendente2.atendente.nome, pin: '3691' },
    ],
    recepcaoMesa,
    consultorioMesa,
  };
}

export async function loginAsAdminInPage(
  page: Page,
  unit: ProvisionedE2eUnit,
): Promise<void> {
  await page.goto(appPath('/login'));
  await page.locator('#login-email').fill(unit.adminEmail);
  await page.locator('#login-senha').fill(unit.adminPassword);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.waitForURL(
    new RegExp(`/o/${unit.organizacao.slug}/u/${unit.unidade.slug}/admin`),
  );
  await expect(page.getByRole('heading', { name: 'Painel administrativo' })).toBeVisible();
}

export async function pairDeviceViaUi(params: {
  readonly devicePage: Page;
  readonly adminPage: Page;
  readonly unit: ProvisionedE2eUnit;
  readonly tipo: 'totem' | 'tv' | 'station' | 'noc';
  readonly apelido: string;
  readonly mesaPadraoId?: string;
  readonly destinoCheckboxes?: readonly string[];
}): Promise<void> {
  const { devicePage, adminPage, unit, tipo, apelido, mesaPadraoId, destinoCheckboxes } =
    params;

  await devicePage.goto(appPath('/parear'));
  const codeEl = devicePage.getByTestId('pairing-code');
  await expect(codeEl).toBeVisible();
  const pairingCode = (await codeEl.innerText()).trim();
  expect(pairingCode).toMatch(/^[A-Z0-9]{6}$/);

  await adminPage.getByRole('tab', { name: 'Dispositivos e unidade' }).click();
  await adminPage.getByRole('button', { name: 'Parear dispositivo' }).click();

  await adminPage.locator('#device-pair-code-input').fill(pairingCode);
  await adminPage.locator('#device-tipo-select').selectOption(tipo);
  await adminPage.locator('#device-apelido-input').fill(apelido);

  if (tipo === 'station' && mesaPadraoId) {
    await adminPage.locator('#device-mesa-padrao-select').selectOption(mesaPadraoId);
  }

  if (tipo === 'tv' && destinoCheckboxes && destinoCheckboxes.length > 0) {
    for (const labelText of destinoCheckboxes) {
      await adminPage.getByLabel(labelText).check();
    }
  }

  await adminPage.getByRole('button', { name: 'Confirmar pareamento' }).click();
  await expect(adminPage.getByText(apelido)).toBeVisible();

  const surfaceSegment = tipo === 'station' ? 'mesa' : tipo;
  await devicePage.waitForURL(
    new RegExp(`/o/${unit.organizacao.slug}/u/${unit.unidade.slug}/${surfaceSegment}`),
    { timeout: 20_000 },
  );
}

export async function enterPinOnMesaPage(page: Page, pin: string): Promise<void> {
  const pinForm = page.locator('form').filter({ has: page.locator('#mesa-pin-input') });
  await expect(pinForm).toBeVisible();
  for (const digit of pin) {
    await pinForm.getByRole('button', { name: digit, exact: true }).click();
  }
  await pinForm.getByRole('button', { name: 'Entrar na mesa' }).click();
}

interface NocDiagnosticPassagem {
  readonly codigo?: string;
  readonly estado: string;
  readonly etapa_id: string;
  readonly mesa_id: string | null;
  readonly total_chamadas: number;
}

interface NocDiagnosticSnapshot {
  readonly expediente_status?: string;
  readonly etapas?: readonly { id: string; nome: string }[];
  readonly mesas?: readonly { id: string; nome: string }[];
  readonly passagens_expediente?: readonly NocDiagnosticPassagem[];
}

/**
 * Reads the first `snapshot` frame of `/stream/noc` and renders the current
 * Passagens as a compact one-line JSON. Used by failure messages so CI exposes
 * the real operational state instead of only the rendered KPI text.
 */
export async function describeNocState(
  baseUrl: string,
  unit: ProvisionedE2eUnit,
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(
      `${baseUrl}/api/v1/unidades/${unit.unidade.id}/stream/noc`,
      {
        headers: {
          Authorization: `Bearer ${unit.adminToken}`,
          Accept: 'text/event-stream',
        },
        signal: controller.signal,
      },
    );
    if (!response.ok || !response.body) {
      return `noc_stream_http=${response.status}`;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (!buffer.includes('\n\n') && buffer.length < 512 * 1024) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
    }
    void reader.cancel();

    const dataLine = buffer
      .split('\n')
      .find((line) => line.startsWith('data:'));
    if (!dataLine) {
      return 'noc_stream_without_snapshot';
    }

    const snapshot = JSON.parse(dataLine.slice(5).trim()) as NocDiagnosticSnapshot;
    const etapaNomes = new Map((snapshot.etapas ?? []).map((e) => [e.id, e.nome]));
    const mesaNomes = new Map((snapshot.mesas ?? []).map((m) => [m.id, m.nome]));
    const passagens = (snapshot.passagens_expediente ?? []).map((p) => ({
      codigo: p.codigo ?? null,
      estado: p.estado,
      etapa: etapaNomes.get(p.etapa_id) ?? p.etapa_id,
      mesa: p.mesa_id ? (mesaNomes.get(p.mesa_id) ?? p.mesa_id) : null,
      chamadas: p.total_chamadas,
    }));
    return JSON.stringify({
      expediente: snapshot.expediente_status ?? null,
      passagens,
    });
  } catch (error) {
    return `noc_stream_error=${error instanceof Error ? error.message : String(error)}`;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
