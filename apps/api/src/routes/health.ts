import type { FastifyInstance } from 'fastify';
import type { DatabaseRuntime } from '../db/client.js';
import { createErrorEnvelope } from '../http/error-envelope.js';
import {
  isValidMetricsToken,
  type QFlowMetrics,
} from '../observability/metrics.js';

export interface HealthRoutesDeps {
  readonly dbRuntime: DatabaseRuntime;
  readonly metrics: QFlowMetrics;
  readonly metricsToken?: string;
}

/** Registers /healthz (liveness), /readyz (DB + LISTEN), and /metrics (Prometheus). */
export async function registerHealthRoutes(
  app: FastifyInstance,
  deps: HealthRoutesDeps,
): Promise<void> {
  app.get('/healthz', async () => {
    return {
      status: 'ok',
      server_now: new Date().toISOString(),
    };
  });

  app.get('/readyz', async (_request, reply) => {
    const readiness = await deps.dbRuntime.checkReadiness();
    const statusCode = readiness.ok ? 200 : 503;
    return reply.code(statusCode).send(readiness);
  });

  app.get('/metrics', async (request, reply) => {
    const authHeader =
      typeof request.headers.authorization === 'string'
        ? request.headers.authorization
        : undefined;

    if (!isValidMetricsToken(authHeader, deps.metricsToken)) {
      return reply
        .code(401)
        .send(
          createErrorEnvelope(
            request.id,
            'UNAUTHORIZED',
            'Token de métricas ausente ou inválido',
          ),
        );
    }

    const body = await deps.metrics.registry.metrics();
    return reply
      .header('Content-Type', deps.metrics.registry.contentType)
      .code(200)
      .send(body);
  });
}
