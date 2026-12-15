import type { ApiErrorEnvelope, ApiSuccessEnvelope } from '@qflow/contracts';
import { buildApiTransportError } from './transport-error.js';

export interface AuthedApiOptions {
  baseUrl?: string;
  getAccessToken?: () => string | null;
  onUnauthorized?: (failedToken: string | null) => Promise<string | null>;
  fetchImpl?: typeof fetch;
  onClockSync?: (serverNow: string) => void;
}

export async function callAuthedJson<T>(
  path: string,
  init: RequestInit & { bodyJson?: unknown },
  options: AuthedApiOptions = {},
  fallbackError = 'Erro na comunicação com o servidor',
): Promise<T> {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));

  const execute = async (retriedAuth: boolean): Promise<T> => {
    const headers = new Headers(init.headers);
    const token = options.getAccessToken?.() ?? null;
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (init.bodyJson !== undefined) {
      headers.set('Content-Type', 'application/json');
    }

    const response = await fetchImpl(`${baseUrl}${path}`, {
      ...init,
      headers,
      credentials: 'include',
      ...(init.bodyJson !== undefined ? { body: JSON.stringify(init.bodyJson) } : {}),
    });

    const parsed = (await response.json()) as
      | ApiSuccessEnvelope<T>
      | ApiErrorEnvelope;

    if ('server_now' in parsed && typeof parsed.server_now === 'string') {
      options.onClockSync?.(parsed.server_now);
    }

    if (!response.ok) {
      const errEnvelope = parsed as ApiErrorEnvelope;
      const errCode = errEnvelope.error?.code;
      if (
        response.status === 401 &&
        token &&
        !retriedAuth &&
        (errCode === undefined || errCode === 'UNAUTHORIZED') &&
        options.onUnauthorized
      ) {
        const freshToken = await options.onUnauthorized(token);
        if (freshToken) {
          return execute(true);
        }
      }
      throw buildApiTransportError(
        response.status,
        errEnvelope,
        fallbackError,
      );
    }

    return (parsed as ApiSuccessEnvelope<T>).data;
  };

  return execute(false);
}

export async function callAuthedText(
  path: string,
  options: AuthedApiOptions = {},
  fallbackError = 'Erro ao baixar arquivo',
): Promise<{ content: string; contentDisposition: string | null }> {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));

  const execute = async (
    retriedAuth: boolean,
  ): Promise<{ content: string; contentDisposition: string | null }> => {
    const headers = new Headers();
    const token = options.getAccessToken?.() ?? null;
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: 'GET',
      headers,
      credentials: 'include',
    });

    if (!response.ok) {
      let errEnvelope: Partial<ApiErrorEnvelope> = {};
      try {
        errEnvelope = (await response.json()) as ApiErrorEnvelope;
        if (typeof errEnvelope.server_now === 'string') {
          options.onClockSync?.(errEnvelope.server_now);
        }
      } catch {
        // Ignore non-JSON error body
      }
      const errCode = errEnvelope.error?.code;
      if (
        response.status === 401 &&
        token &&
        !retriedAuth &&
        (errCode === undefined || errCode === 'UNAUTHORIZED') &&
        options.onUnauthorized
      ) {
        const freshToken = await options.onUnauthorized(token);
        if (freshToken) {
          return execute(true);
        }
      }
      throw buildApiTransportError(response.status, errEnvelope, fallbackError);
    }

    const content = await response.text();
    return {
      content,
      contentDisposition: response.headers.get('Content-Disposition'),
    };
  };

  return execute(false);
}
