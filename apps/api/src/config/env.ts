import { z } from 'zod';
import {
  MIN_CRYPTO_SECRET_BYTES,
  resolveRotationPair,
} from '../security/rotation.js';

const DISALLOWED_TRUST_PROXY_VALUES = new Set([
  'true',
  'false',
  '*',
  '0.0.0.0/0',
  '::/0',
]);

export class EnvValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid environment configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

export interface ApiEnv {
  readonly NODE_ENV: 'development' | 'test' | 'production';
  readonly HOST: string;
  readonly PORT: number;
  readonly LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  readonly BODY_LIMIT_BYTES: number;
  readonly DATABASE_URL: string;
  readonly QFLOW_PIN_PEPPER_CURRENT: string;
  readonly QFLOW_PIN_PEPPER_VERSION: number;
  readonly QFLOW_PIN_PEPPER_PREVIOUS?: string;
  readonly QFLOW_PIN_PEPPER_PREVIOUS_VERSION?: number;
  readonly QFLOW_TENANT_KEY_CURRENT: string;
  readonly QFLOW_TENANT_KEY_VERSION: number;
  readonly QFLOW_TENANT_KEY_PREVIOUS?: string;
  readonly QFLOW_TENANT_KEY_PREVIOUS_VERSION?: number;
  readonly JWT_ACCESS_SECRET: string;
  readonly COOKIE_SECRET: string;
  readonly APP_ORIGIN: string;
  readonly TRUST_PROXY_CIDRS: readonly string[];
  readonly METRICS_TOKEN?: string;
  readonly WEB_DIST_DIR?: string;
  /** URL prefix where the core SPA is served. Defaults to `/`; e.g. `/app`. */
  readonly WEB_APP_BASE_PATH: string;
}

const CORE_RESERVED_BASE_PREFIXES = ['/api', '/healthz', '/readyz', '/metrics'] as const;

function normalizeWebAppBasePath(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '/') {
    return '/';
  }
  if (!trimmed.startsWith('/')) {
    return null;
  }
  if (trimmed.includes('?') || trimmed.includes('#') || trimmed.includes('//')) {
    return null;
  }
  const normalized = trimmed.replace(/\/+$/, '') || '/';
  const segments = normalized.split('/').slice(1);
  if (
    segments.some(
      (segment) =>
        segment === '' ||
        segment === '.' ||
        segment === '..' ||
        !/^[A-Za-z0-9._~-]+$/.test(segment),
    )
  ) {
    return null;
  }
  for (const prefix of CORE_RESERVED_BASE_PREFIXES) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
      return null;
    }
  }
  return normalized;
}

function requiredSecret(name: string) {
  return z
    .string({ required_error: `${name} is required` })
    .refine((val) => Buffer.byteLength(val, 'utf8') >= MIN_CRYPTO_SECRET_BYTES, {
      message: `${name} must be at least ${MIN_CRYPTO_SECRET_BYTES} bytes`,
    });
}

function optionalSecret(name: string) {
  return z
    .string()
    .optional()
    .transform((val) => (val === undefined || val === '' ? undefined : val))
    .refine(
      (val) =>
        val === undefined ||
        Buffer.byteLength(val, 'utf8') >= MIN_CRYPTO_SECRET_BYTES,
      {
        message: `${name} must be at least ${MIN_CRYPTO_SECRET_BYTES} bytes when provided`,
      },
    );
}

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function parseTrustProxyCidrs(raw: string): string[] | null {
  const entries = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (entries.length === 0) {
    return null;
  }
  for (const entry of entries) {
    if (DISALLOWED_TRUST_PROXY_VALUES.has(entry.toLowerCase())) {
      return null;
    }
  }
  return entries;
}

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().trim().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(10_485_760).default(1_048_576),
  DATABASE_URL: z
    .string({ required_error: 'DATABASE_URL is required' })
    .regex(/^postgres(ql)?:\/\//i, 'DATABASE_URL must be a postgresql:// URI'),
  QFLOW_PIN_PEPPER_CURRENT: requiredSecret('QFLOW_PIN_PEPPER_CURRENT'),
  QFLOW_PIN_PEPPER_VERSION: z.coerce.number().int().min(1).max(32767).default(1),
  QFLOW_PIN_PEPPER_PREVIOUS: optionalSecret('QFLOW_PIN_PEPPER_PREVIOUS'),
  QFLOW_PIN_PEPPER_PREVIOUS_VERSION: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? undefined : Number(v)))
    .refine(
      (v) => v === undefined || (Number.isInteger(v) && v >= 1 && v <= 32767),
      'QFLOW_PIN_PEPPER_PREVIOUS_VERSION must be an integer between 1 and 32767',
    ),
  QFLOW_TENANT_KEY_CURRENT: requiredSecret('QFLOW_TENANT_KEY_CURRENT'),
  QFLOW_TENANT_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  QFLOW_TENANT_KEY_PREVIOUS: optionalSecret('QFLOW_TENANT_KEY_PREVIOUS'),
  QFLOW_TENANT_KEY_PREVIOUS_VERSION: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? undefined : Number(v)))
    .refine(
      (v) => v === undefined || (Number.isInteger(v) && v >= 1),
      'QFLOW_TENANT_KEY_PREVIOUS_VERSION must be a positive integer',
    ),
  JWT_ACCESS_SECRET: requiredSecret('JWT_ACCESS_SECRET'),
  COOKIE_SECRET: requiredSecret('COOKIE_SECRET'),
  APP_ORIGIN: z.string().optional(),
  TRUST_PROXY_CIDRS: z.string().optional(),
  METRICS_TOKEN: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim())),
  WEB_DIST_DIR: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim())),
  WEB_APP_BASE_PATH: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim())),
});

export const CORE_ENV_KEYS: readonly string[] = Object.keys(rawEnvSchema.shape);

export function coreEnvShape(): z.ZodRawShape {
  return rawEnvSchema.shape;
}

export type ParsedEnvWithExtensions<T extends z.ZodRawShape> = ApiEnv &
  z.infer<z.ZodObject<T>>;

/**
 * Parses and validates runtime environment variables, failing fast on short secrets,
 * insecure proxy settings, or missing production-mandatory variables.
 *
 * Modules can extend the schema by passing `extraSchemaShape`; keys colliding with
 * core variables are rejected so a private module cannot silently override core env.
 */
export function parseEnv(
  rawEnv?: Readonly<Record<string, string | undefined>>,
): ApiEnv;
export function parseEnv<T extends z.ZodRawShape>(
  rawEnv: Readonly<Record<string, string | undefined>>,
  extraSchemaShape: T,
): ParsedEnvWithExtensions<T>;
export function parseEnv(
  rawEnv: Readonly<Record<string, string | undefined>> = process.env,
  extraSchemaShape?: z.ZodRawShape,
): ApiEnv & Record<string, unknown> {
  const coreShape = rawEnvSchema.shape;
  let combinedSchema: z.ZodType<Record<string, unknown>> = rawEnvSchema as unknown as z.ZodType<
    Record<string, unknown>
  >;
  let extraKeys: readonly string[] = [];

  if (extraSchemaShape) {
    const collisions = Object.keys(extraSchemaShape).filter((key) => key in coreShape);
    if (collisions.length > 0) {
      throw new EnvValidationError(
        collisions.map(
          (key) => `${key}: module env schema cannot override a core environment variable`,
        ),
      );
    }
    extraKeys = Object.keys(extraSchemaShape);
    const extended = z.object({ ...coreShape, ...extraSchemaShape });
    combinedSchema = extended as unknown as z.ZodType<Record<string, unknown>>;
  }

  const parsed = combinedSchema.safeParse(rawEnv);
  if (!parsed.success) {
    throw new EnvValidationError(
      parsed.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`),
    );
  }

  const data = parsed.data as Record<string, unknown> & {
    NODE_ENV: ApiEnv['NODE_ENV'];
    HOST: string;
    PORT: number;
    LOG_LEVEL: ApiEnv['LOG_LEVEL'];
    BODY_LIMIT_BYTES: number;
    DATABASE_URL: string;
    QFLOW_PIN_PEPPER_CURRENT: string;
    QFLOW_PIN_PEPPER_VERSION: number;
    QFLOW_PIN_PEPPER_PREVIOUS?: string;
    QFLOW_PIN_PEPPER_PREVIOUS_VERSION?: number;
    QFLOW_TENANT_KEY_CURRENT: string;
    QFLOW_TENANT_KEY_VERSION: number;
    QFLOW_TENANT_KEY_PREVIOUS?: string;
    QFLOW_TENANT_KEY_PREVIOUS_VERSION?: number;
    JWT_ACCESS_SECRET: string;
    COOKIE_SECRET: string;
    APP_ORIGIN?: string;
    TRUST_PROXY_CIDRS?: string;
    METRICS_TOKEN?: string;
    WEB_DIST_DIR?: string;
    WEB_APP_BASE_PATH?: string;
  };
  const issues: string[] = [];
  const isProd = data.NODE_ENV === 'production';

  for (const rotationInput of [
    {
      currentSecret: data.QFLOW_PIN_PEPPER_CURRENT,
      currentVersion: data.QFLOW_PIN_PEPPER_VERSION,
      previousSecret: data.QFLOW_PIN_PEPPER_PREVIOUS,
      previousVersion: data.QFLOW_PIN_PEPPER_PREVIOUS_VERSION,
      maxVersion: 32767,
      currentSecretLabel: 'QFLOW_PIN_PEPPER_CURRENT',
      previousSecretLabel: 'QFLOW_PIN_PEPPER_PREVIOUS',
      currentVersionLabel: 'QFLOW_PIN_PEPPER_VERSION',
      previousVersionLabel: 'QFLOW_PIN_PEPPER_PREVIOUS_VERSION',
    },
    {
      currentSecret: data.QFLOW_TENANT_KEY_CURRENT,
      currentVersion: data.QFLOW_TENANT_KEY_VERSION,
      previousSecret: data.QFLOW_TENANT_KEY_PREVIOUS,
      previousVersion: data.QFLOW_TENANT_KEY_PREVIOUS_VERSION,
      currentSecretLabel: 'QFLOW_TENANT_KEY_CURRENT',
      previousSecretLabel: 'QFLOW_TENANT_KEY_PREVIOUS',
      currentVersionLabel: 'QFLOW_TENANT_KEY_VERSION',
      previousVersionLabel: 'QFLOW_TENANT_KEY_PREVIOUS_VERSION',
    },
  ]) {
    try {
      resolveRotationPair(rotationInput);
    } catch (error) {
      issues.push(error instanceof Error ? error.message : String(error));
    }
  }

  let appOrigin = 'http://localhost:5173';
  if (data.APP_ORIGIN !== undefined && data.APP_ORIGIN.trim() !== '') {
    const normalized = normalizeOrigin(data.APP_ORIGIN.trim());
    if (!normalized) {
      issues.push('APP_ORIGIN must be a valid http(s) origin URL');
    } else {
      appOrigin = normalized;
    }
  } else if (isProd) {
    issues.push('APP_ORIGIN is required when NODE_ENV=production');
  }

  let trustProxyCidrs: string[] = ['127.0.0.1/32', '::1/128'];
  if (data.TRUST_PROXY_CIDRS !== undefined && data.TRUST_PROXY_CIDRS.trim() !== '') {
    const cidrs = parseTrustProxyCidrs(data.TRUST_PROXY_CIDRS);
    if (!cidrs) {
      issues.push(
        'TRUST_PROXY_CIDRS must contain explicit CIDR/IP entries and never wildcards (true, *, 0.0.0.0/0, ::/0)',
      );
    } else {
      trustProxyCidrs = cidrs;
    }
  } else if (isProd) {
    issues.push('TRUST_PROXY_CIDRS is required when NODE_ENV=production');
  }

  if (isProd && data.METRICS_TOKEN === undefined) {
    issues.push('METRICS_TOKEN is required when NODE_ENV=production');
  }

  let webAppBasePath = '/';
  if (data.WEB_APP_BASE_PATH !== undefined) {
    const normalizedBasePath = normalizeWebAppBasePath(data.WEB_APP_BASE_PATH);
    if (!normalizedBasePath) {
      issues.push(
        'WEB_APP_BASE_PATH must be a simple absolute path prefix (e.g. /app) and cannot collide with /api, /healthz, /readyz or /metrics',
      );
    } else {
      webAppBasePath = normalizedBasePath;
    }
  }

  if (issues.length > 0) {
    throw new EnvValidationError(issues);
  }

  const coreEnv: ApiEnv = {
    NODE_ENV: data.NODE_ENV,
    HOST: data.HOST,
    PORT: data.PORT,
    LOG_LEVEL: data.LOG_LEVEL,
    BODY_LIMIT_BYTES: data.BODY_LIMIT_BYTES,
    DATABASE_URL: data.DATABASE_URL,
    QFLOW_PIN_PEPPER_CURRENT: data.QFLOW_PIN_PEPPER_CURRENT,
    QFLOW_PIN_PEPPER_VERSION: data.QFLOW_PIN_PEPPER_VERSION,
    QFLOW_PIN_PEPPER_PREVIOUS: data.QFLOW_PIN_PEPPER_PREVIOUS,
    QFLOW_PIN_PEPPER_PREVIOUS_VERSION: data.QFLOW_PIN_PEPPER_PREVIOUS_VERSION,
    QFLOW_TENANT_KEY_CURRENT: data.QFLOW_TENANT_KEY_CURRENT,
    QFLOW_TENANT_KEY_VERSION: data.QFLOW_TENANT_KEY_VERSION,
    QFLOW_TENANT_KEY_PREVIOUS: data.QFLOW_TENANT_KEY_PREVIOUS,
    QFLOW_TENANT_KEY_PREVIOUS_VERSION: data.QFLOW_TENANT_KEY_PREVIOUS_VERSION,
    JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET,
    COOKIE_SECRET: data.COOKIE_SECRET,
    APP_ORIGIN: appOrigin,
    TRUST_PROXY_CIDRS: trustProxyCidrs,
    METRICS_TOKEN: data.METRICS_TOKEN,
    WEB_DIST_DIR: data.WEB_DIST_DIR,
    WEB_APP_BASE_PATH: webAppBasePath,
  };

  if (extraKeys.length === 0) {
    return coreEnv as ApiEnv & Record<string, unknown>;
  }

  const extraValues: Record<string, unknown> = {};
  for (const key of extraKeys) {
    extraValues[key] = data[key];
  }
  return { ...coreEnv, ...extraValues };
}
