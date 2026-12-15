import type { FastifyHelmetOptions } from '@fastify/helmet';
import type { ApiEnv } from '../config/env.js';

/**
 * Builds @fastify/helmet options conditioned on whether APP_ORIGIN uses HTTPS.
 * Over plain HTTP (e.g. local Docker Compose at http://localhost:3000), omits HSTS
 * and disables Helmet's default `upgrade-insecure-requests` CSP directive so browsers
 * (notably Safari/WebKit) do not rewrite same-origin `/assets/*` requests to HTTPS
 * against a plain-HTTP port.
 */
export function buildHelmetOptions(
  env: Pick<ApiEnv, 'APP_ORIGIN'>,
): FastifyHelmetOptions {
  const isHttpsOrigin = env.APP_ORIGIN.startsWith('https://');

  return {
    global: true,
    referrerPolicy: { policy: 'no-referrer' },
    noSniff: true,
    hsts: isHttpsOrigin
      ? {
          maxAge: 31_536_000,
          includeSubDomains: true,
        }
      : false,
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
        ...(isHttpsOrigin ? {} : { upgradeInsecureRequests: null }),
      },
    },
  };
}
