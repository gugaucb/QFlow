import type {
  ApiErrorEnvelope,
  ApiSuccessEnvelope,
  PublicoSenhaResponse,
} from '@qflow/contracts';
import { buildApiTransportError } from './transport-error.js';

export interface PublicoApiOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  onClockSync?: (serverNow: string) => void;
}

async function callPublicoApi<T>(
  path: string,
  init: RequestInit,
  options: PublicoApiOptions = {},
): Promise<T> {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
  const response = await fetchImpl(`${baseUrl}${path}`, {
    ...init,
    credentials: 'omit',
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
      'Não foi possível consultar a senha informada.',
    );
  }

  return (parsed as ApiSuccessEnvelope<T>).data;
}

export function consultarSenhaPorCodigo(
  slug: string,
  input: { codigo: string; codigo_verificador: string },
  options?: PublicoApiOptions,
): Promise<{ token_publico: string }> {
  const safeSlug = encodeURIComponent(slug.trim().toLowerCase());
  return callPublicoApi(
    `/api/v1/publico/unidades/${safeSlug}/consultar`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    options,
  );
}

export function consultarSenhaPorCodigoEscopado(
  orgSlug: string,
  unitSlug: string,
  input: { codigo: string; codigo_verificador: string },
  options?: PublicoApiOptions,
): Promise<{ token_publico: string }> {
  const safeOrgSlug = encodeURIComponent(orgSlug.trim().toLowerCase());
  const safeUnitSlug = encodeURIComponent(unitSlug.trim().toLowerCase());
  return callPublicoApi(
    `/api/v1/publico/o/${safeOrgSlug}/u/${safeUnitSlug}/consultar`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    options,
  );
}

export function buscarSenhaPublica(
  token: string,
  options?: PublicoApiOptions,
): Promise<PublicoSenhaResponse> {
  const safeToken = encodeURIComponent(token.trim());
  return callPublicoApi(
    `/api/v1/publico/senhas/${safeToken}`,
    { method: 'GET' },
    options,
  );
}
