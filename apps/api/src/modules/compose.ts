import type { z } from 'zod';
import {
  EnvValidationError,
  parseEnv,
  type ApiEnv,
  type ParsedEnvWithExtensions,
} from '../config/env.js';
import type { QFlowModule } from './types.js';

export function validateQFlowModules(
  modules: readonly QFlowModule[],
): void {
  const names = new Set<string>();
  for (const mod of modules) {
    const name = mod.name?.trim();
    if (!name) {
      throw new Error('QFlowModule requires a non-empty name');
    }
    if (names.has(name)) {
      throw new Error(`Duplicate QFlowModule name: "${name}"`);
    }
    names.add(name);
  }
}

/**
 * Merges every module's `envSchema` into a single Zod raw shape.
 * Duplicate variables across modules are rejected.
 */
export function collectModuleEnvSchema(
  modules: readonly QFlowModule[],
): z.ZodRawShape {
  const merged: z.ZodRawShape = {};
  const owners = new Map<string, string>();
  for (const mod of modules) {
    if (!mod.envSchema) {
      continue;
    }
    for (const [key, schema] of Object.entries(mod.envSchema)) {
      const existingOwner = owners.get(key);
      if (existingOwner) {
        throw new EnvValidationError([
          `${key}: env variable declared by multiple modules (${existingOwner}, ${mod.name})`,
        ]);
      }
      owners.set(key, mod.name);
      merged[key] = schema;
    }
  }
  return merged;
}

/**
 * Parses core + module environment variables in one pass.
 * Usage in a private composition root:
 *   const env = parseEnvWithModules(process.env, [paymentModule, siteModule]);
 */
export function parseEnvWithModules(
  rawEnv: Readonly<Record<string, string | undefined>>,
  modules: readonly QFlowModule[],
): ApiEnv & Readonly<Record<string, unknown>> {
  validateQFlowModules(modules);
  const extraShape = collectModuleEnvSchema(modules);
  if (Object.keys(extraShape).length === 0) {
    return parseEnv(rawEnv) as ApiEnv & Readonly<Record<string, unknown>>;
  }
  return parseEnv(rawEnv, extraShape) as ParsedEnvWithExtensions<z.ZodRawShape>;
}
