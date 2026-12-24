import fastifyRateLimit, { type RateLimitOptions } from '@fastify/rate-limit';
import type {
  FastifyInstance,
  FastifyRequest,
  preHandlerAsyncHookHandler,
} from 'fastify';
import { ApiHttpError } from '../http/error-envelope.js';
import type { QFlowMetrics } from '../observability/metrics.js';
import { extractRawDeviceSecret } from '../security/auth-guard.js';
import { sha256Hex } from '../security/tokens.js';

const RATE_LIMITED_MESSAGE =
  'Muitas requisições em sequência. Aguarde antes de tentar novamente.';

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
        RATE_LIMITED_MESSAGE,
        {
          retry_after_ms: context.ttl,
          max: context.max,
        },
      );
    },
  });
}

/**
 * Second, client-scoped (per request.ip) rate-limit layer enforced alongside
 * the route's identity-scoped `config.rateLimit` (per e-mail/slug).
 *
 * The identity bucket protects a single account/unit from brute force without
 * blocking other users behind the same NAT; this client bucket bounds the
 * total volume from one source IP so rotating identifiers does not mint a
 * fresh global budget (password spraying / verifier-code guessing across many
 * e-mails or slugs).
 */
export function createClientRateLimitPreHandler(
  app: FastifyInstance,
  metrics: QFlowMetrics,
  options: RateLimitOptions,
): preHandlerAsyncHookHandler {
  const checkLimit = app.createRateLimit(options);

  return async (request, reply) => {
    const result = await checkLimit(request);
    if (result.isAllowed || !result.isExceeded) {
      return;
    }

    const route = request.routeOptions?.url ?? request.url;
    metrics.httpRateLimitedTotal.inc({ route });

    reply.header('x-ratelimit-limit', result.max);
    reply.header('x-ratelimit-remaining', 0);
    reply.header('x-ratelimit-reset', result.ttlInSeconds);
    reply.header('retry-after', result.ttlInSeconds);

    throw new ApiHttpError(429, 'RATE_LIMITED', RATE_LIMITED_MESSAGE, {
      retry_after_ms: result.ttl,
      max: result.max,
    });
  };
}

/**
 * Optional multiplier applied to every per-route limit (`QFLOW_RATE_LIMIT_SCALE`).
 * Kept at 1 in production. The E2E suite raises it because a single runner IP
 * provisions many devices (pairing codes) and polls public tracking endpoints for
 * dozens of ephemeral tenants, which is not representative of real abuse.
 */
function resolveLimitsScale(): number {
  const raw = Number(process.env.QFLOW_RATE_LIMIT_SCALE ?? '1');
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

const RATE_LIMIT_SCALE = resolveLimitsScale();

function scaleLimit(options: RateLimitOptions): RateLimitOptions {
  if (RATE_LIMIT_SCALE === 1 || typeof options.max !== 'number') {
    return options;
  }
  return { ...options, max: Math.ceil(options.max * RATE_LIMIT_SCALE) };
}

/** Anti-NAT composite key (IP + lower(email)) for human login attempts. */
export const AUTH_LOGIN_RATE_LIMIT: RateLimitOptions = scaleLimit({
  max: 10,
  timeWindow: '10 minutes',
  hook: 'preHandler',
  keyGenerator: (request) => {
    const email = readBodyField(request, 'email')?.toLowerCase() ?? 'unknown';
    return `auth-login:${request.ip}:${email}`;
  },
});

/**
 * Client-scoped ceiling for login attempts (30 per 10 minutes per IP), applied
 * on top of the per-(IP + e-mail) bucket so switching e-mail addresses from
 * the same source cannot bypass the 429 with unlimited password-spray budget.
 */
export const AUTH_LOGIN_CLIENT_RATE_LIMIT: RateLimitOptions = scaleLimit({
  max: 30,
  timeWindow: '10 minutes',
  hook: 'preHandler',
  keyGenerator: (request) => `auth-login-client:${request.ip}`,
});

/** 10 pairing code generations per 10 minutes per client IP. */
export const PAREAMENTO_INICIAR_RATE_LIMIT: RateLimitOptions = scaleLimit({
  max: 10,
  timeWindow: '10 minutes',
  hook: 'preHandler',
  keyGenerator: (request) => `pareamento-iniciar:${request.ip}`,
});

/** Anti-NAT composite key (IP + lower(slug)) for legacy public Senha lookup (/u/:slug). */
export const PUBLICO_CONSULTAR_RATE_LIMIT: RateLimitOptions = scaleLimit({
  max: 15,
  timeWindow: '1 minute',
  hook: 'preHandler',
  keyGenerator: (request) => {
    const slug = readParamField(request, 'slug')?.toLowerCase() ?? 'unknown';
    return `publico-consultar:${request.ip}:${slug}`;
  },
});

/** Anti-NAT composite key (IP + lower(orgSlug) + lower(unitSlug)) for scoped public Senha lookup. */
export const PUBLICO_CONSULTAR_ESCOPADO_RATE_LIMIT: RateLimitOptions = scaleLimit({
  max: 15,
  timeWindow: '1 minute',
  hook: 'preHandler',
  keyGenerator: (request) => {
    const orgSlug = readParamField(request, 'orgSlug')?.toLowerCase() ?? 'unknown';
    const unitSlug = readParamField(request, 'unitSlug')?.toLowerCase() ?? 'unknown';
    return `publico-consultar-escopado:${request.ip}:${orgSlug}:${unitSlug}`;
  },
});

/**
 * Client-scoped ceiling shared by the legacy and scoped public verification
 * lookup routes (45 per minute per IP), applied on top of each per-slug
 * bucket so switching slugs/org/unit from one source cannot bypass 429 with
 * unlimited verifier-code guessing budget.
 */
export const PUBLICO_CONSULTAR_CLIENT_RATE_LIMIT: RateLimitOptions = scaleLimit({
  max: 45,
  timeWindow: '1 minute',
  hook: 'preHandler',
  keyGenerator: (request) => `publico-consultar-client:${request.ip}`,
});

/** Anti-NAT composite key (device secret hash or IP + mesa_id) for desk PIN entry. */
export const ENTRAR_PIN_RATE_LIMIT: RateLimitOptions = scaleLimit({
  max: 15,
  timeWindow: '1 minute',
  hook: 'preHandler',
  keyGenerator: (request) => {
    const mesaId = readParamField(request, 'mesa_id') ?? 'unknown';
    const rawSecret = extractRawDeviceSecret(request);
    const actor = rawSecret ? sha256Hex(rawSecret).slice(0, 24) : request.ip;
    return `entrar-pin:${actor}:${mesaId}`;
  },
});
