import type {
  AceitarConviteInput,
  ApiErrorEnvelope,
  ApiSuccessEnvelope,
  DispositivoPareadoContextoDto,
  LoginInput,
  LoginResponse,
  OrganizacaoResumoDto,
  UnidadeDto,
  UsuarioDto,
} from '@qflow/contracts';
import type { PareamentoStatus, QFlowLocale } from '@qflow/domain';
import { useAuthStore } from '../stores/auth-store.js';
import { ensureFreshHumanAccessToken } from './human-session-manager.js';
import { callAuthedJson, type AuthedApiOptions } from './http-client.js';
import { buildApiTransportError } from './transport-error.js';

export interface IniciarPareamentoResult {
  codigo: string;
  status: PareamentoStatus;
  expira_em: string;
}

export interface StatusPareamentoResult {
  codigo: string;
  status: PareamentoStatus;
  expira_em: string;
  dispositivo: DispositivoPareadoContextoDto | null;
  device_secret: string | null;
}

export interface AuthMeResult {
  usuario: UsuarioDto;
  organizacao: OrganizacaoResumoDto | null;
  unidades: UnidadeDto[];
}

export interface AuthApiOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  onClockSync?: (serverNow: string) => void;
}

async function callAuthApi<T>(
  path: string,
  init: RequestInit,
  options: AuthApiOptions = {},
): Promise<T> {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
  const response = await fetchImpl(`${baseUrl}${path}`, {
    ...init,
    credentials: 'include',
  });

  const parsed = (await response.json()) as
    | ApiSuccessEnvelope<T>
    | ApiErrorEnvelope;

  if ('server_now' in parsed && typeof parsed.server_now === 'string') {
    options.onClockSync?.(parsed.server_now);
  }

  if (!response.ok) {
    const errEnvelope = parsed as ApiErrorEnvelope;
    throw buildApiTransportError(
      response.status,
      errEnvelope,
      'Erro ao autenticar',
    );
  }

  return (parsed as ApiSuccessEnvelope<T>).data;
}

export function iniciarPareamento(
  options?: AuthApiOptions,
): Promise<IniciarPareamentoResult> {
  return callAuthApi(
    '/api/v1/pareamento/iniciar',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    },
    options,
  );
}

export function consultarStatusPareamento(
  codigo: string,
  options?: AuthApiOptions,
): Promise<StatusPareamentoResult> {
  return callAuthApi(
    `/api/v1/pareamento/${encodeURIComponent(codigo.trim().toUpperCase())}/status`,
    { method: 'GET' },
    options,
  );
}

export function renovarSessaoDispositivo(
  options?: AuthApiOptions,
): Promise<{ ok: true; dispositivo: DispositivoPareadoContextoDto }> {
  return callAuthApi(
    '/api/v1/dispositivos/sessao/refresh',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    options,
  );
}

export function loginHumano(
  input: LoginInput,
  options?: AuthApiOptions,
): Promise<LoginResponse> {
  return callAuthApi(
    '/api/v1/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    options,
  );
}

export function refreshSessaoHumana(
  options?: AuthApiOptions,
): Promise<{ access_token: string }> {
  return callAuthApi(
    '/api/v1/auth/refresh',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    },
    options,
  );
}

export function logoutHumano(options?: AuthApiOptions): Promise<{ ok: true }> {
  return callAuthApi(
    '/api/v1/auth/logout',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    },
    options,
  );
}

export function aceitarConvite(
  input: AceitarConviteInput,
  options?: AuthApiOptions,
): Promise<LoginResponse> {
  return callAuthApi(
    '/api/v1/auth/convites/aceitar',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    options,
  );
}

export function buscarMe(
  accessToken: string,
  options?: AuthApiOptions,
): Promise<AuthMeResult> {
  return callAuthApi(
    '/api/v1/auth/me',
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    options,
  );
}

export function updateUsuarioLocale(
  locale: QFlowLocale | null,
  options: AuthedApiOptions = {},
): Promise<{ usuario: UsuarioDto }> {
  return callAuthedJson(
    '/api/v1/auth/me/locale',
    {
      method: 'PATCH',
      bodyJson: { locale },
    },
    {
      getAccessToken: () => useAuthStore.getState().accessToken,
      onUnauthorized: (failedToken) =>
        ensureFreshHumanAccessToken(
          failedToken,
          options.onClockSync ? { onClockSync: options.onClockSync } : {},
        ),
      ...options,
    },
  );
}
