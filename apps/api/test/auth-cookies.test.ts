import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { describe, expect, it } from 'vitest';
import {
  DEVICE_COOKIE_NAME,
  DEVICE_COOKIE_PATH,
  LEGACY_DEVICE_COOKIE_PATH,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  buildAuthCookieOptions,
  clearDeviceCookies,
} from '../src/security/tokens.js';

async function issueAuthCookies(appOrigin: string) {
  const app = Fastify();
  await app.register(fastifyCookie, {
    secret: 'cookie-secret-must-be-at-least-32-bytes-long!',
  });

  app.get('/issue', async (_request, reply) => {
    reply.setCookie(
      DEVICE_COOKIE_NAME,
      'device-secret-token',
      buildAuthCookieOptions({ APP_ORIGIN: appOrigin }, 86_400, DEVICE_COOKIE_PATH),
    );
    reply.setCookie(
      REFRESH_COOKIE_NAME,
      'refresh-secret-token',
      buildAuthCookieOptions({ APP_ORIGIN: appOrigin }, 86_400, REFRESH_COOKIE_PATH),
    );
    return { ok: true };
  });

  app.post('/clear-device', async (_request, reply) => {
    clearDeviceCookies(reply, { APP_ORIGIN: appOrigin });
    return { ok: true };
  });

  try {
    const issueRes = await app.inject({ method: 'GET', url: '/issue' });
    const clearRes = await app.inject({ method: 'POST', url: '/clear-device' });
    return { issueRes, clearRes };
  } finally {
    await app.close();
  }
}

describe('buildAuthCookieOptions', () => {
  it('omits Secure on plain HTTP origins even when NODE_ENV=production', async () => {
    for (const origin of ['http://localhost:3000', 'http://192.168.1.50:3000']) {
      const env = { NODE_ENV: 'production' as const, APP_ORIGIN: origin };
      const opts = buildAuthCookieOptions(
        env as Parameters<typeof buildAuthCookieOptions>[0],
        2_592_000,
        DEVICE_COOKIE_PATH,
      );
      expect(opts).toEqual({
        httpOnly: true,
        secure: false,
        sameSite: 'lax',
        path: '/api/v1',
        maxAge: 2_592_000,
      });

      const { issueRes: res } = await issueAuthCookies(origin);
      expect(res.statusCode).toBe(200);
      const setCookies = res.headers['set-cookie'];
      const items = Array.isArray(setCookies) ? setCookies : [setCookies!];
      expect(items).toHaveLength(2);

      const deviceCookie = items.find((c) => c.startsWith(`${DEVICE_COOKIE_NAME}=`));
      const refreshCookie = items.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`));

      expect(deviceCookie).toContain('HttpOnly');
      expect(deviceCookie).toContain('SameSite=Lax');
      expect(deviceCookie).toContain('Path=/api/v1');
      expect(deviceCookie).not.toContain('Path=/;');
      expect(deviceCookie).not.toContain('Domain=');
      expect(deviceCookie).not.toContain('Secure');

      expect(refreshCookie).toContain('HttpOnly');
      expect(refreshCookie).toContain('SameSite=Lax');
      expect(refreshCookie).toContain('Path=/api/v1/auth');
      expect(refreshCookie).not.toContain('Secure');
    }
  });

  it('sets Secure on HTTPS origins in production and test environments', async () => {
    for (const nodeEnv of ['production', 'test'] as const) {
      const origin = 'https://qflow.example.com';
      const env = { NODE_ENV: nodeEnv, APP_ORIGIN: origin };
      const opts = buildAuthCookieOptions(
        env as Parameters<typeof buildAuthCookieOptions>[0],
        2_592_000,
        DEVICE_COOKIE_PATH,
      );
      expect(opts).toEqual({
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/api/v1',
        maxAge: 2_592_000,
      });

      const { issueRes: res } = await issueAuthCookies(origin);
      expect(res.statusCode).toBe(200);
      const setCookies = res.headers['set-cookie'];
      const items = Array.isArray(setCookies) ? setCookies : [setCookies!];

      for (const item of items) {
        expect(item).toContain('HttpOnly');
        expect(item).toContain('SameSite=Lax');
        expect(item).toContain('Secure');
        expect(item).not.toContain('Domain=');
      }
    }
  });

  it('clears qflow_device on both /api/v1 and / preserving HttpOnly, SameSite=Lax, no Domain, and origin-based Secure', async () => {
    expect(DEVICE_COOKIE_PATH).toBe('/api/v1');
    expect(LEGACY_DEVICE_COOKIE_PATH).toBe('/');

    for (const [origin, expectSecure] of [
      ['http://localhost:3000', false],
      ['https://qflow.example.com', true],
    ] as const) {
      const { clearRes } = await issueAuthCookies(origin);
      expect(clearRes.statusCode).toBe(200);
      const setCookies = clearRes.headers['set-cookie'];
      const items = Array.isArray(setCookies) ? setCookies : [setCookies!];
      expect(items).toHaveLength(2);

      const pathApiV1 = items.find((c) => c.includes('Path=/api/v1'));
      const pathRoot = items.find((c) => /Path=\/(?:;|$)/.test(c));
      expect(pathApiV1).toBeDefined();
      expect(pathRoot).toBeDefined();

      for (const cookie of [pathApiV1!, pathRoot!]) {
        expect(cookie).toContain(`${DEVICE_COOKIE_NAME}=;`);
        expect(cookie).toContain('Max-Age=0');
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('SameSite=Lax');
        expect(cookie).not.toContain('Domain=');
        if (expectSecure) {
          expect(cookie).toContain('Secure');
        } else {
          expect(cookie).not.toContain('Secure');
        }
      }
    }
  });
});
