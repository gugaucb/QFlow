import crypto from 'node:crypto';
import { CODIGO_SEGURO_ALFABETO } from '@qflow/domain';
import type { ApiEnv } from '../config/env.js';

export const REFRESH_COOKIE_NAME = 'qflow_refresh';
export const DEVICE_COOKIE_NAME = 'qflow_device';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';
export const DEVICE_COOKIE_PATH = '/';
export const REFRESH_TTL_DAYS = 7;
export const DEVICE_COOKIE_TTL_DAYS = 30;
export const INVITE_TTL_HOURS = 24;
export const PAIRING_CODE_TTL_MINUTES = 10;

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Generates an unambiguous uppercase code from CODIGO_SEGURO_ALFABETO
 * (excluding 0/O/1/I/L) using rejection sampling to avoid modulo bias.
 */
export function generateSafeCode(length: number): string {
  const alphabetLength = CODIGO_SEGURO_ALFABETO.length;
  const maxUnbiased = Math.floor(256 / alphabetLength) * alphabetLength;
  let result = '';

  while (result.length < length) {
    const buf = crypto.randomBytes(length * 2);
    for (const byte of buf) {
      if (byte < maxUnbiased) {
        result += CODIGO_SEGURO_ALFABETO[byte % alphabetLength];
        if (result.length === length) {
          break;
        }
      }
    }
  }

  return result;
}

export function buildAuthCookieOptions(
  env: ApiEnv,
  maxAgeSeconds: number,
  cookiePath: string,
) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production' || env.APP_ORIGIN.startsWith('https://'),
    sameSite: 'lax' as const,
    path: cookiePath,
    maxAge: maxAgeSeconds,
  };
}
