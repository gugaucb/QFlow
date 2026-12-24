import Fastify, { type FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { ApiHttpError, createErrorEnvelope } from '../src/http/error-envelope.js';
import { createQFlowMetrics } from '../src/observability/metrics.js';
import {
  AUTH_LOGIN_CLIENT_RATE_LIMIT,
  AUTH_LOGIN_RATE_LIMIT,
  PUBLICO_CONSULTAR_CLIENT_RATE_LIMIT,
  PUBLICO_CONSULTAR_ESCOPADO_RATE_LIMIT,
  PUBLICO_CONSULTAR_RATE_LIMIT,
  createClientRateLimitPreHandler,
  registerRateLimitPlugin,
} from '../src/plugins/rate-limit.js';

async function buildLayeredRateLimitApp(): Promise<{
  app: FastifyInstance;
  metrics: ReturnType<typeof createQFlowMetrics>;
}> {
  const app = Fastify({ logger: false });
  const metrics = createQFlowMetrics();
  await registerRateLimitPlugin(app, metrics);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiHttpError) {
      return reply
        .code(error.statusCode)
        .send(
          createErrorEnvelope(request.id, error.code, error.message, error.details),
        );
    }
    return reply
      .code(500)
      .send(createErrorEnvelope(request.id, 'INTERNAL_ERROR', 'Erro interno'));
  });

  app.post(
    '/api/v1/auth/login',
    {
      config: { rateLimit: AUTH_LOGIN_RATE_LIMIT },
      preHandler: createClientRateLimitPreHandler(
        app,
        metrics,
        AUTH_LOGIN_CLIENT_RATE_LIMIT,
      ),
    },
    async () => ({ ok: true }),
  );

  const enforcePublicClientLimit = createClientRateLimitPreHandler(
    app,
    metrics,
    PUBLICO_CONSULTAR_CLIENT_RATE_LIMIT,
  );
  app.post(
    '/api/v1/publico/unidades/:slug/consultar',
    {
      config: { rateLimit: PUBLICO_CONSULTAR_RATE_LIMIT },
      preHandler: enforcePublicClientLimit,
    },
    async () => ({ ok: true }),
  );
  app.post(
    '/api/v1/publico/o/:orgSlug/u/:unitSlug/consultar',
    {
      config: { rateLimit: PUBLICO_CONSULTAR_ESCOPADO_RATE_LIMIT },
      preHandler: enforcePublicClientLimit,
    },
    async () => ({ ok: true }),
  );

  return { app, metrics };
}

function loginRequest(app: FastifyInstance, email: string, remoteAddress?: string) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    ...(remoteAddress ? { remoteAddress } : {}),
    payload: { email, senha: 'WrongPass123!' },
  });
}

describe('client-scoped rate limit layer (anti password-spraying)', () => {
  it('caps login attempts per IP even when every attempt uses a fresh e-mail', async () => {
    const { app, metrics } = await buildLayeredRateLimitApp();

    try {
      for (let i = 0; i < 30; i += 1) {
        const res = await loginRequest(app, `spray-${i}@example.invalid`);
        expect(res.statusCode).toBe(200);
      }

      // 31st attempt with an untouched e-mail is blocked by the client ceiling.
      const blocked = await loginRequest(app, 'spray-fresh@example.invalid', '127.0.0.1');
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error.code).toBe('RATE_LIMITED');
      expect(blocked.json().error.details.max).toBe(30);
      expect(blocked.headers['x-ratelimit-limit']).toBe('30');
      expect(blocked.headers['x-ratelimit-remaining']).toBe('0');
      expect(blocked.headers['retry-after']).toBeDefined();

      // Rotating/spoofing X-Forwarded-For from an untrusted peer does not reset the bucket.
      const spoofed = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.45' },
        payload: { email: 'spray-spoofed@example.invalid', senha: 'WrongPass123!' },
      });
      expect(spoofed.statusCode).toBe(429);

      // A different source IP keeps its own budget.
      const otherClient = await loginRequest(app, 'spray-other@example.invalid', '198.51.100.7');
      expect(otherClient.statusCode).toBe(200);

      const metricsBody = await metrics.registry.metrics();
      expect(metricsBody).toContain('qflow_http_rate_limited_total');
    } finally {
      await app.close();
    }
  });

  it('still enforces the per-email bucket without blocking a different NAT neighbour', async () => {
    const { app } = await buildLayeredRateLimitApp();

    try {
      for (let i = 0; i < 10; i += 1) {
        const res = await loginRequest(app, 'alice@nat.example');
        expect(res.statusCode).toBe(200);
      }

      const aliceBlocked = await loginRequest(app, 'ALICE@NAT.EXAMPLE');
      expect(aliceBlocked.statusCode).toBe(429);
      expect(aliceBlocked.json().error.code).toBe('RATE_LIMITED');

      // Bob behind the same IP still has budget until the client ceiling is reached.
      const bobAllowed = await loginRequest(app, 'bob@nat.example');
      expect(bobAllowed.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('shares the public lookup client ceiling across legacy and scoped routes', async () => {
    const { app } = await buildLayeredRateLimitApp();

    try {
      for (let i = 0; i < 30; i += 1) {
        const legacy = await app.inject({
          method: 'POST',
          url: `/api/v1/publico/unidades/slug-${i}/consultar`,
          payload: { codigo: 'P-001', codigo_verificador: 'ABCD' },
        });
        expect(legacy.statusCode).toBe(200);
      }
      for (let i = 0; i < 15; i += 1) {
        const scoped = await app.inject({
          method: 'POST',
          url: `/api/v1/publico/o/org-${i}/u/unit-${i}/consultar`,
          payload: { codigo: 'P-001', codigo_verificador: 'ABCD' },
        });
        expect(scoped.statusCode).toBe(200);
      }

      // 46th lookup with a never-seen slug/org/unit pair is blocked by the shared client bucket.
      const blocked = await app.inject({
        method: 'POST',
        url: '/api/v1/publico/unidades/brand-new-slug/consultar',
        payload: { codigo: 'P-001', codigo_verificador: 'ABCD' },
      });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error.code).toBe('RATE_LIMITED');
      expect(blocked.json().error.details.max).toBe(45);

      const otherClient = await app.inject({
        method: 'POST',
        url: '/api/v1/publico/unidades/brand-new-slug/consultar',
        remoteAddress: '198.51.100.8',
        payload: { codigo: 'P-001', codigo_verificador: 'ABCD' },
      });
      expect(otherClient.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
