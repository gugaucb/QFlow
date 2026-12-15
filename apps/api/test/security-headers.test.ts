import Fastify from 'fastify';
import fastifyHelmet from '@fastify/helmet';
import { describe, expect, it } from 'vitest';
import { buildHelmetOptions } from '../src/security/helmet.js';

async function fetchRootHeaders(appOrigin: string) {
  const app = Fastify();
  await app.register(fastifyHelmet, buildHelmetOptions({ APP_ORIGIN: appOrigin }));
  app.get('/', async () => ({ ok: true }));

  try {
    return await app.inject({ method: 'GET', url: '/' });
  } finally {
    await app.close();
  }
}

describe('buildHelmetOptions', () => {
  it('omits HSTS and upgrade-insecure-requests when APP_ORIGIN is plain HTTP', async () => {
    const res = await fetchRootHeaders('http://localhost:3000');

    expect(res.statusCode).toBe(200);
    expect(res.headers['strict-transport-security']).toBeUndefined();
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-content-type-options']).toBe('nosniff');

    const csp = res.headers['content-security-policy'];
    expect(typeof csp).toBe('string');
    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("media-src 'self' https: blob:");
    expect(csp).toContain('https://www.youtube-nocookie.com');
  });

  it('enforces HSTS and upgrade-insecure-requests when APP_ORIGIN uses HTTPS', async () => {
    const res = await fetchRootHeaders('https://qflow.example.com');

    expect(res.statusCode).toBe(200);
    expect(res.headers['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );

    const csp = res.headers['content-security-policy'];
    expect(typeof csp).toBe('string');
    expect(csp).toContain('upgrade-insecure-requests');
  });
});
