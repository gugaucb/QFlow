import crypto from 'node:crypto';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';

export interface QFlowMetrics {
  readonly registry: Registry;
  readonly sseConnectionsActive: Gauge<'stream'>;
  readonly listenNotifyLagSeconds: Histogram;
  readonly chamarProximoDurationSeconds: Histogram;
  readonly httpConflictsTotal: Counter<'code'>;
  readonly httpRateLimitedTotal: Counter<'route'>;
  readonly dispositivosOfflineTotal: Gauge;
}

/** Creates an isolated Prometheus Registry and operational QFlow metrics. */
export function createQFlowMetrics(): QFlowMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: 'qflow_node_' });

  const sseConnectionsActive = new Gauge({
    name: 'qflow_sse_connections_active',
    help: 'Active SSE connections segregated by stream type',
    labelNames: ['stream'] as const,
    registers: [registry],
  });

  const listenNotifyLagSeconds = new Histogram({
    name: 'qflow_listen_notify_lag_seconds',
    help: 'PostgreSQL LISTEN/NOTIFY delivery lag in seconds',
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers: [registry],
  });

  const chamarProximoDurationSeconds = new Histogram({
    name: 'qflow_chamar_proximo_duration_seconds',
    help: 'Duration of transactional chamarProximo execution in seconds',
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
    registers: [registry],
  });

  const httpConflictsTotal = new Counter({
    name: 'qflow_http_conflicts_total',
    help: 'Total HTTP 409 conflict responses by domain error code',
    labelNames: ['code'] as const,
    registers: [registry],
  });

  const httpRateLimitedTotal = new Counter({
    name: 'qflow_http_rate_limited_total',
    help: 'Total HTTP 429 rate-limited responses by route',
    labelNames: ['route'] as const,
    registers: [registry],
  });

  const dispositivosOfflineTotal = new Gauge({
    name: 'qflow_dispositivos_offline_total',
    help: 'Number of paired devices currently offline (> 45s without heartbeat)',
    registers: [registry],
  });

  return {
    registry,
    sseConnectionsActive,
    listenNotifyLagSeconds,
    chamarProximoDurationSeconds,
    httpConflictsTotal,
    httpRateLimitedTotal,
    dispositivosOfflineTotal,
  };
}

/** Constant-time bearer token comparison against METRICS_TOKEN. */
export function isValidMetricsToken(
  authorizationHeader: string | undefined,
  expectedToken: string | undefined,
): boolean {
  if (!expectedToken || !authorizationHeader) {
    return false;
  }
  const prefix = 'Bearer ';
  if (!authorizationHeader.startsWith(prefix)) {
    return false;
  }
  const provided = authorizationHeader.slice(prefix.length);
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = crypto
    .createHash('sha256')
    .update(expectedToken, 'utf8')
    .digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}
