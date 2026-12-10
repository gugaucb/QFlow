import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiErrorEnvelope } from '@qflow/contracts';

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ALLOWED_SEC_FETCH_SITES = new Set(['same-origin', 'same-site']);

function firstHeaderValue(
  value: string | string[] | undefined,
): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value[0];
  }
  return undefined;
}

/**
 * Active anti-CSRF preHandler for mutating requests carrying HttpOnly cookies.
 * Enforces Origin === APP_ORIGIN and Sec-Fetch-Site in {same-origin, same-site}
 * when Sec-Fetch-Site is supplied by the user agent.
 */
export function createCsrfPreHandler(appOrigin: string) {
  return async function csrfPreHandler(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    if (SAFE_HTTP_METHODS.has(request.method.toUpperCase())) {
      return;
    }

    const cookieHeader = firstHeaderValue(request.headers.cookie);
    if (!cookieHeader || cookieHeader.trim() === '') {
      return;
    }

    const originHeader = firstHeaderValue(request.headers.origin);
    if (!originHeader || originHeader !== appOrigin) {
      const body: ApiErrorEnvelope = {
        error: {
          code: 'FORBIDDEN',
          message: 'Origem da requisição inválida ou ausente (proteção anti-CSRF)',
          request_id: request.id,
        },
        server_now: new Date().toISOString(),
      };
      return reply.code(403).send(body);
    }

    const secFetchSite = firstHeaderValue(request.headers['sec-fetch-site']);
    if (
      secFetchSite !== undefined &&
      !ALLOWED_SEC_FETCH_SITES.has(secFetchSite.toLowerCase())
    ) {
      const body: ApiErrorEnvelope = {
        error: {
          code: 'FORBIDDEN',
          message: 'Cabeçalho Sec-Fetch-Site não permitido para mutação autenticada por cookie',
          request_id: request.id,
        },
        server_now: new Date().toISOString(),
      };
      return reply.code(403).send(body);
    }
  };
}
