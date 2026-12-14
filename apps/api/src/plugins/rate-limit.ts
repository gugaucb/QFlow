import fastifyRateLimit, { type RateLimitOptions } from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiHttpError } from '../http/error-envelope.js';
import type { QFlowMetrics } from '../observability/metrics.js';
import { extractRawDeviceSecret } from '../security/auth-guard.js';
import { sha256Hex } from '../security/tokens.js';

function readBodyField(request: FastifyRequest, field: string): string | undefined {
  if (typeof request.body !== 'object' || request.body === null) {
    return undefined;
  }
  const value = (request.body as Record<string, unknown>)[field];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function readParamField(request: FastifyRequest, field: string): string | undefined {
  if (typeof request.params !== 'object' || request.params === null) {
    return undefined;
  }
  const value = (request.params as Record<string, unknown>)[field];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Registers @fastify/rate-limit with global=false and maps exceeded limits
 * to canonical QFlow 429 RATE_LIMITED error envelopes while updating metrics.
 */
export async function registerRateLimitPlugin(
  app: FastifyInstance,
  metrics: QFlowMetrics,
): Promise<void> {
  await app.register(fastifyRateLimit, {
    global: false,
    errorResponseBuilder: (request, context) => {
      const route = request.routeOptions?.url ?? request.url;
      metrics.httpRateLimitedTotal.inc({ route });
      return new ApiHttpError(
        context.statusCode,
        'RATE_LIMITED',
        'Muitas requisições em sequência. Aguarde antes de tentar novamente.',
        {
          retry_after_ms: context.ttl,
          max: context.max,
        },
      );
    },
  });
}

/** Anti-NAT composite key (IP + lower(email)) for human login attempts. */
export const AUTH_LOGIN_RATE_LIMIT: RateLimitOptions = {
  max: 10,
  timeWindow: '10 minutes',
  hook: 'preHandler',
  keyGenerator: (request) => {
    const email = readBodyField(request, 'email')?.toLowerCase() ?? 'unknown';
    return `auth-login:${request.ip}:${email}`;
  },
};

/** 10 pairing code generations per 10 minutes per client IP. */
export const PAREAMENTO_INICIAR_RATE_LIMIT: RateLimitOptions = {
  max: 10,
  timeWindow: '10 minutes',
  hook: 'preHandler',
  keyGenerator: (request) => `pareamento-iniciar:${request.ip}`,
};

/** Anti-NAT composite key (IP + lower(slug)) for legacy public Senha lookup (/u/:slug). */
export const PUBLICO_CONSULTAR_RATE_LIMIT: RateLimitOptions = {
  max: 15,
  timeWindow: '1 minute',
  hook: 'preHandler',
  keyGenerator: (request) => {
    const slug = readParamField(request, 'slug')?.toLowerCase() ?? 'unknown';
    return `publico-consultar:${request.ip}:${slug}`;
  },
};

/** Anti-NAT composite key (IP + lower(orgSlug) + lower(unitSlug)) for scoped public Senha lookup. */
export const PUBLICO_CONSULTAR_ESCOPADO_RATE_LIMIT: RateLimitOptions = {
  max: 15,
  timeWindow: '1 minute',
  hook: 'preHandler',
  keyGenerator: (request) => {
    const orgSlug = readParamField(request, 'orgSlug')?.toLowerCase() ?? 'unknown';
    const unitSlug = readParamField(request, 'unitSlug')?.toLowerCase() ?? 'unknown';
    return `publico-consultar-escopado:${request.ip}:${orgSlug}:${unitSlug}`;
  },
};

/** Anti-NAT composite key (device secret hash or IP + mesa_id) for desk PIN entry. */
export const ENTRAR_PIN_RATE_LIMIT: RateLimitOptions = {
  max: 15,
  timeWindow: '1 minute',
  hook: 'preHandler',
  keyGenerator: (request) => {
    const mesaId = readParamField(request, 'mesa_id') ?? 'unknown';
    const rawSecret = extractRawDeviceSecret(request);
    const actor = rawSecret ? sha256Hex(rawSecret).slice(0, 24) : request.ip;
    return `entrar-pin:${actor}:${mesaId}`;
  },
};
