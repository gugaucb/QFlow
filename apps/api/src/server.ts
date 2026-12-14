import crypto from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import Fastify, {
  LogController,
  type FastifyError,
  type FastifyInstance,
  type FastifyLoggerOptions,
} from 'fastify';
import type { DestinationStream } from 'pino';
import { ZodError } from 'zod';
import { DomainError } from '@qflow/domain';
import type { ApiEnv } from './config/env.js';
import {
  assertLeastPrivilegeDbRole,
  createDatabaseRuntime,
  type DatabaseRuntime,
} from './db/client.js';
import {
  ApiHttpError,
  createErrorEnvelope,
  extractPgCode,
  mapDomainErrorStatus,
} from './http/error-envelope.js';
import { startPurgeEphemeralsJob } from './jobs/purge-ephemerals.js';
import {
  createQFlowMetrics,
  type QFlowMetrics,
} from './observability/metrics.js';
import { registerRateLimitPlugin } from './plugins/rate-limit.js';
import { QFlowEventBus } from './realtime/event-bus.js';
import { registerAuditoriaRoutes } from './routes/auditoria.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerDispositivosRoutes } from './routes/dispositivos.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerOrganizacaoRoutes } from './routes/organizacao.js';
import { registerPareamentoRoutes } from './routes/pareamento.js';
import { registerPlatformRoutes } from './routes/platform.js';
import { registerPublicoRoutes } from './routes/publico.js';
import { registerStaticWebRoutes } from './routes/static-web.js';
import { registerStreamsRoutes } from './routes/streams.js';
import { registerUnidadeAdminRoutes } from './routes/unidade-admin.js';
import { registerUnidadeMesaRoutes } from './routes/unidade-mesa.js';
import { registerUnidadeTotemRoutes } from './routes/unidade-totem.js';
import { DeviceHeartbeatTracker } from './services/device-heartbeat.js';
import { startExpedienteRolloverJob } from './services/expediente-rollover.js';
import { createCsrfPreHandler } from './security/csrf.js';
import {
  createPinPepperConfig,
  type PinPepperConfig,
} from './security/pin-pepper.js';
import {
  createTenantKeyRing,
  type TenantKeyRing,
} from './security/tenant-secret.js';

const SECRET_FIELD_NAMES = [
  'authorization',
  'cookie',
  'x-device-secret',
  'pin',
  'senha',
  'token_publico',
  'device_secret',
  'refresh_token',
] as const;

function buildPinoRedactPaths(): string[] {
  const paths = new Set<string>([
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-device-secret"]',
    'res.headers["set-cookie"]',
  ]);

  for (const field of SECRET_FIELD_NAMES) {
    const keyExpr = field.includes('-') ? `["${field}"]` : field;
    const dotExpr = field.includes('-') ? `["${field}"]` : `.${field}`;
    paths.add(keyExpr);
    paths.add(`*${dotExpr}`);
    paths.add(`*.*${dotExpr}`);
    paths.add(`*.*.*${dotExpr}`);
  }

  return Array.from(paths);
}

export const PINO_REDACT_PATHS = buildPinoRedactPaths();

export interface AppSecurityContext {
  readonly env: ApiEnv;
  readonly tenantKeyRing: TenantKeyRing;
  readonly pinPepperConfig: PinPepperConfig;
  readonly dbRuntime: DatabaseRuntime;
  readonly metrics: QFlowMetrics;
  readonly deviceHeartbeatTracker: DeviceHeartbeatTracker;
  readonly eventBus: QFlowEventBus;
}

export interface BuildServerOptions {
  readonly env: ApiEnv;
  readonly loggerStream?: DestinationStream;
  readonly registerExtraRoutes?: (
    app: FastifyInstance,
    context: AppSecurityContext,
  ) => Promise<void> | void;
}

/**
 * Builds and validates the Fastify API server:
 * 1. Connects to PostgreSQL and fails fast if role has SUPERUSER or BYPASSRLS;
 * 2. Starts the dedicated LISTEN qflow_events channel;
 * 3. Configures Pino secret redaction, strict bodyLimit, trustProxy CIDRs,
 *    @fastify/helmet (CSP, HSTS, Referrer-Policy, nosniff), cookies, and anti-CSRF.
 */
export async function buildServer(
  options: BuildServerOptions,
): Promise<{ app: FastifyInstance; context: AppSecurityContext }> {
  const { env } = options;

  const tenantKeyRing = createTenantKeyRing({
    currentSecret: env.QFLOW_TENANT_KEY_CURRENT,
    currentVersion: env.QFLOW_TENANT_KEY_VERSION,
    previousSecret: env.QFLOW_TENANT_KEY_PREVIOUS,
    previousVersion: env.QFLOW_TENANT_KEY_PREVIOUS_VERSION,
  });

  const pinPepperConfig = createPinPepperConfig({
    currentPepper: env.QFLOW_PIN_PEPPER_CURRENT,
    currentVersion: env.QFLOW_PIN_PEPPER_VERSION,
    previousPepper: env.QFLOW_PIN_PEPPER_PREVIOUS,
    previousVersion: env.QFLOW_PIN_PEPPER_PREVIOUS_VERSION,
  });

  const dbRuntime = createDatabaseRuntime(env.DATABASE_URL);
  try {
    await assertLeastPrivilegeDbRole(dbRuntime.sql);
    await dbRuntime.startListen();
  } catch (error) {
    await dbRuntime.close();
    throw error;
  }

  const metrics = createQFlowMetrics();

  const loggerOptions: FastifyLoggerOptions & Record<string, unknown> = {
    level: env.LOG_LEVEL,
    redact: {
      paths: PINO_REDACT_PATHS,
      censor: '[REDACTED]',
    },
    ...(options.loggerStream ? { stream: options.loggerStream } : {}),
  };

  const app = Fastify({
    logger: loggerOptions,
    bodyLimit: env.BODY_LIMIT_BYTES,
    trustProxy: [...env.TRUST_PROXY_CIDRS],
    logController: new LogController({
      requestIdLogLabel: 'request_id',
    }),
    genReqId: () => crypto.randomUUID(),
  });

  await app.register(fastifyHelmet, {
    global: true,
    referrerPolicy: { policy: 'no-referrer' },
    noSniff: true,
    hsts: {
      maxAge: 31_536_000,
      includeSubDomains: true,
    },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        connectSrc: ["'self'"],
        mediaSrc: ["'self'", 'https:', 'blob:'],
        frameSrc: [
          'https://www.youtube-nocookie.com',
          'https://www.youtube.com',
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  });

  await app.register(fastifyCookie, {
    secret: env.COOKIE_SECRET,
  });

  await registerRateLimitPlugin(app, metrics);

  app.addHook('preHandler', createCsrfPreHandler(env.APP_ORIGIN));

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if ('code' in error && error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply
        .code(413)
        .send(
          createErrorEnvelope(
            request.id,
            'VALIDATION_ERROR',
            'Tamanho do payload excede o limite permitido pelo servidor',
            { max_bytes: env.BODY_LIMIT_BYTES },
          ),
        );
    }

    if (error instanceof ApiHttpError) {
      if (error.statusCode === 409) {
        metrics.httpConflictsTotal.inc({ code: error.code });
      }
      return reply
        .code(error.statusCode)
        .send(
          createErrorEnvelope(
            request.id,
            error.code,
            error.message,
            error.details,
          ),
        );
    }

    if (error instanceof ZodError) {
      return reply
        .code(400)
        .send(
          createErrorEnvelope(
            request.id,
            'VALIDATION_ERROR',
            'Dados de entrada inválidos',
            { issues: error.issues },
          ),
        );
    }

    if (error instanceof DomainError) {
      const status = mapDomainErrorStatus(error.code);
      if (status === 409) {
        metrics.httpConflictsTotal.inc({ code: error.code });
      }
      return reply
        .code(status)
        .send(
          createErrorEnvelope(
            request.id,
            error.code,
            error.message,
            error.details,
          ),
        );
    }

    const pgCode = extractPgCode(error);
    if (pgCode === '23505') {
      metrics.httpConflictsTotal.inc({ code: 'VALIDATION_ERROR' });
      return reply
        .code(409)
        .send(
          createErrorEnvelope(
            request.id,
            'VALIDATION_ERROR',
            'Registro duplicado viola restrição de unicidade',
          ),
        );
    }
    if (pgCode === '22P02') {
      return reply
        .code(400)
        .send(
          createErrorEnvelope(
            request.id,
            'VALIDATION_ERROR',
            'Identificador ou formato de parâmetro inválido',
          ),
        );
    }

    if ('statusCode' in error && typeof error.statusCode === 'number') {
      const status = error.statusCode;
      if (status >= 400 && status < 500) {
        return reply
          .code(status)
          .send(
            createErrorEnvelope(
              request.id,
              'VALIDATION_ERROR',
              error.message,
            ),
          );
      }
    }

    request.log.error({ err: error }, 'Unhandled request error');
    return reply
      .code(500)
      .send(
        createErrorEnvelope(
          request.id,
          'INTERNAL_ERROR',
          'Erro interno do servidor',
        ),
      );
  });

  const deviceHeartbeatTracker = new DeviceHeartbeatTracker();
  const eventBus = new QFlowEventBus({
    dbRuntime,
    deviceHeartbeatTracker,
    metrics,
    logger: app.log,
  });

  const context: AppSecurityContext = {
    env,
    tenantKeyRing,
    pinPepperConfig,
    dbRuntime,
    metrics,
    deviceHeartbeatTracker,
    eventBus,
  };

  await registerHealthRoutes(app, {
    dbRuntime,
    metrics,
    metricsToken: env.METRICS_TOKEN,
  });

  await registerAuthRoutes(app, context);
  await registerPlatformRoutes(app, context);
  await registerOrganizacaoRoutes(app, context);
  await registerPareamentoRoutes(app, context);
  await registerDispositivosRoutes(app, context);
  await registerUnidadeTotemRoutes(app, context);
  await registerUnidadeMesaRoutes(app, context);
  await registerUnidadeAdminRoutes(app, context);
  await registerAuditoriaRoutes(app, context);
  await registerPublicoRoutes(app, context);
  await registerStreamsRoutes(app, context);

  if (options.registerExtraRoutes) {
    await options.registerExtraRoutes(app, context);
  }

  if (env.WEB_DIST_DIR) {
    await registerStaticWebRoutes(app, env.WEB_DIST_DIR);
  }

  const purgeJob = startPurgeEphemeralsJob(dbRuntime, app.log);
  const rolloverJob = startExpedienteRolloverJob(dbRuntime, app.log);
  eventBus.startOfflineDeviceMonitor();

  app.addHook('preClose', async () => {
    eventBus.closeAllStreams();
  });

  app.addHook('onClose', async () => {
    purgeJob.stop();
    rolloverJob.stop();
    eventBus.close();
    await dbRuntime.close();
  });

  return { app, context };
}
