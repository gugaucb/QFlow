import type { FastifyReply, FastifyRequest } from 'fastify';
import { createErrorEnvelope } from '../http/error-envelope.js';
import { getRouteConfig } from '../http/raw-body.js';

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
 * Enforces Origin === APP_ORIGIN and Sec-Fetch-Site in {same-origin, same-site}.
 */
export function createCsrfPreHandler(appOrigin: string) {
  return async function csrfPreHandler(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    if (SAFE_HTTP_METHODS.has(request.method.toUpperCase())) {
      return;
    }

    // Routes can opt out explicitly (e.g. signed provider webhooks without cookies).
    if (getRouteConfig(request).csrfExempt === true) {
      return;
    }

    const cookieHeader = firstHeaderValue(request.headers.cookie);
    if (!cookieHeader || cookieHeader.trim() === '') {
      return;
    }

    const originHeader = firstHeaderValue(request.headers.origin);
    if (!originHeader || originHeader !== appOrigin) {
      return reply
        .code(403)
        .send(
          createErrorEnvelope(
            request.id,
            'FORBIDDEN',
            'Origem da requisição inválida ou ausente (proteção anti-CSRF)',
          ),
        );
    }

    const secFetchSite = firstHeaderValue(request.headers['sec-fetch-site']);
    if (
      !secFetchSite ||
      !ALLOWED_SEC_FETCH_SITES.has(secFetchSite.toLowerCase())
    ) {
      return reply
        .code(403)
        .send(
          createErrorEnvelope(
            request.id,
            'FORBIDDEN',
            'Cabeçalho Sec-Fetch-Site ausente ou não permitido para mutação autenticada por cookie',
          ),
        );
    }
  };
}
