import crypto from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyLoggerOptions,
} from 'fastify';
import type { DestinationStream } from 'pino';
import { ZodError } from 'zod';
import { DomainError } from '@qflow/domain';
import type { ApiErrorEnvelope } from '@qflow/contracts';
import type { ApiEnv } from './config/env.js';
import {
  assertLeastPrivilegeDbRole,
  createDatabaseRuntime,
  type DatabaseRuntime,
} from './db/client.js';
import {
  createQFlowMetrics,
  type QFlowMetrics,
} from './observability/metrics.js';
import { registerHealthRoutes } from './routes/health.js';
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
}

export interface BuildServerOptions {
  readonly env: ApiEnv;
  readonly loggerStream?: DestinationStream;
  readonly registerExtraRoutes?: (
    app: FastifyInstance,
    context: AppSecurityContext,
  ) => Promise<void> | void;
}

function createErrorEnvelope(
  requestId: string,
  code: ApiErrorEnvelope['error']['code'],
  message: string,
  details?: Record<string, unknown>,
): ApiErrorEnvelope {
  return {
    error: {
      code,
      message,
      ...(details ? { details } : {}),
      request_id: requestId,
    },
    server_now: new Date().toISOString(),
  };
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
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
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
      return reply
        .code(409)
        .send(
          createErrorEnvelope(
            request.id,
            error.code,
            error.message,
            error.details,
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

  const context: AppSecurityContext = {
    env,
    tenantKeyRing,
    pinPepperConfig,
    dbRuntime,
    metrics,
  };

  await registerHealthRoutes(app, {
    dbRuntime,
    metrics,
    metricsToken: env.METRICS_TOKEN,
  });

  if (options.registerExtraRoutes) {
    await options.registerExtraRoutes(app, context);
  }

  app.addHook('onClose', async () => {
    await dbRuntime.close();
  });

  return { app, context };
}
