import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EnvValidationError, parseEnv } from '../src/config/env.js';
import {
  parseEnvWithModules,
  validateQFlowModules,
} from '../src/modules/compose.js';
import type { QFlowModule } from '../src/modules/types.js';

const BASE_ENV_RAW = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://qflow_app:app_pw@127.0.0.1:54329/qflow_test',
  QFLOW_PIN_PEPPER_CURRENT: 'pin-pepper-current-at-least-32-bytes-long!',
  QFLOW_TENANT_KEY_CURRENT: 'tenant-key-current-at-least-32-bytes-long!',
  JWT_ACCESS_SECRET: 'jwt-access-secret-at-least-32-bytes-long!!',
  COOKIE_SECRET: 'cookie-secret-must-be-at-least-32-bytes-long!',
} as const;

function moduleWithEnv(
  name: string,
  envSchema: z.ZodRawShape,
): QFlowModule {
  return { name, envSchema };
}

describe('QFlowModule env composition', () => {
  it('merges module env schema with core env parsing and normalizes WEB_APP_BASE_PATH', () => {
    const sampleModule = moduleWithEnv('sample', {
      SAMPLE_API_KEY: z.string().min(3),
      SAMPLE_FLAG: z
        .string()
        .optional()
        .transform((value) => value === 'true'),
    });

    const parsed = parseEnvWithModules(
      {
        ...BASE_ENV_RAW,
        SAMPLE_API_KEY: 'sample_token_123',
        SAMPLE_FLAG: 'true',
        WEB_APP_BASE_PATH: '/app/',
      },
      [sampleModule],
    );

    expect(parsed.DATABASE_URL).toBe(BASE_ENV_RAW.DATABASE_URL);
    expect(parsed.WEB_APP_BASE_PATH).toBe('/app');
    expect(parsed.SAMPLE_API_KEY).toBe('sample_token_123');
    expect(parsed.SAMPLE_FLAG).toBe(true);
  });

  it('fails fast when a module env variable is missing or collides with core/another module', () => {
    const moduleA = moduleWithEnv('module-a', {
      MODULE_A_TOKEN: z.string().min(1),
    });
    expect(() =>
      parseEnvWithModules({ ...BASE_ENV_RAW }, [moduleA]),
    ).toThrow(EnvValidationError);

    const overridesCore = moduleWithEnv('overrides-core', {
      JWT_ACCESS_SECRET: z.string(),
    });
    expect(() =>
      parseEnvWithModules(
        { ...BASE_ENV_RAW, JWT_ACCESS_SECRET: 'custom-secret-value' },
        [overridesCore],
      ),
    ).toThrow(/cannot override a core environment variable/);

    const duplicateA = moduleWithEnv('duplicate-a', {
      SHARED_TOKEN: z.string(),
    });
    const duplicateB = moduleWithEnv('duplicate-b', {
      SHARED_TOKEN: z.string(),
    });
    expect(() =>
      parseEnvWithModules(
        { ...BASE_ENV_RAW, SHARED_TOKEN: 'x' },
        [duplicateA, duplicateB],
      ),
    ).toThrow(/declared by multiple modules/);
  });

  it('rejects duplicate module names', () => {
    expect(() =>
      validateQFlowModules([{ name: 'sample' }, { name: 'sample' }]),
    ).toThrow(/Duplicate QFlowModule name/);
    expect(() => validateQFlowModules([{ name: '   ' }])).toThrow(
      /non-empty name/,
    );
  });

  it('validates WEB_APP_BASE_PATH and rejects reserved or malformed prefixes', () => {
    expect(parseEnv({ ...BASE_ENV_RAW }).WEB_APP_BASE_PATH).toBe('/');
    expect(
      parseEnv({ ...BASE_ENV_RAW, WEB_APP_BASE_PATH: '/app' }).WEB_APP_BASE_PATH,
    ).toBe('/app');
    expect(
      parseEnv({ ...BASE_ENV_RAW, WEB_APP_BASE_PATH: '/area/app/' }).WEB_APP_BASE_PATH,
    ).toBe('/area/app');

    for (const invalid of ['app', '/api', '/api/v1', '/healthz', '/../app', '/a//b']) {
      expect(() =>
        parseEnv({ ...BASE_ENV_RAW, WEB_APP_BASE_PATH: invalid }),
      ).toThrow(EnvValidationError);
    }
  });
});
