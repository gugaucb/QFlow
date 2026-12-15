import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CODIGO_SEGURO_ALFABETO } from '@qflow/domain';
import type { ApiEnv } from '../config/env.js';

export const REFRESH_COOKIE_NAME = 'qflow_refresh';
export const DEVICE_COOKIE_NAME = 'qflow_device';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';
export const DEVICE_COOKIE_PATH = '/api/v1';
export const LEGACY_DEVICE_COOKIE_PATH = '/';
export const DEVICE_COOKIE_CLEAR_PATHS = [
  DEVICE_COOKIE_PATH,
  LEGACY_DEVICE_COOKIE_PATH,
] as const;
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

/**
 * Builds HttpOnly auth cookie options aligned with `buildHelmetOptions`:
 * sets `Secure` whenever `APP_ORIGIN` uses HTTPS, and omits it over plain HTTP
 * (e.g. local Docker Compose at `http://localhost:3000` or trusted LAN HTTP)
 * so browsers such as Safari/WebKit do not silently discard `qflow_device`
 * and `qflow_refresh` cookies.
 */
export function buildAuthCookieClearOptions(
  env: Pick<ApiEnv, 'APP_ORIGIN'>,
  cookiePath: string,
) {
  return {
    httpOnly: true,
    secure: env.APP_ORIGIN.startsWith('https://'),
    sameSite: 'lax' as const,
    path: cookiePath,
  };
}

export function buildAuthCookieOptions(
  env: Pick<ApiEnv, 'APP_ORIGIN'>,
  maxAgeSeconds: number,
  cookiePath: string,
) {
  return {
    ...buildAuthCookieClearOptions(env, cookiePath),
    maxAge: maxAgeSeconds,
  };
}

/** Extracts a non-empty trimmed `qflow_device` cookie value from a request. */
export function extractDeviceCookie(
  request: Pick<FastifyRequest, 'cookies'>,
): string | null {
  const raw = request.cookies?.[DEVICE_COOKIE_NAME];
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return null;
}

/** Clears `qflow_device` on both `/api/v1` and legacy `/` paths. */
export function clearDeviceCookies(
  reply: Pick<FastifyReply, 'clearCookie'>,
  env: Pick<ApiEnv, 'APP_ORIGIN'>,
): void {
  for (const cookiePath of DEVICE_COOKIE_CLEAR_PATHS) {
    reply.clearCookie(
      DEVICE_COOKIE_NAME,
      buildAuthCookieClearOptions(env, cookiePath),
    );
  }
}
