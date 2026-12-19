import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createErrorEnvelope } from '../http/error-envelope.js';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const RESERVED_PREFIXES = ['/api', '/healthz', '/readyz', '/metrics'] as const;

function isReservedPath(pathname: string): boolean {
  return RESERVED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function resolveMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function cacheControlFor(relativePathname: string, filePath: string): string {
  if (path.extname(filePath).toLowerCase() === '.html') {
    return 'no-cache';
  }
  if (relativePathname.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=300';
}

/**
 * Normalizes a static mount prefix: `''`/`undefined` => `/`, strips trailing slash,
 * requires a leading slash and rejects traversal-like segments.
 */
export function normalizeStaticUrlPrefix(prefix: string | undefined): string {
  const raw = (prefix ?? '/').trim() || '/';
  if (!raw.startsWith('/')) {
    throw new Error(`Static mount urlPrefix must start with "/": ${prefix}`);
  }
  const normalized = raw.replace(/\/+$/, '') || '/';
  if (normalized !== '/') {
    const segments = normalized.split('/').slice(1);
    if (
      segments.some(
        (segment) => segment === '' || segment === '.' || segment === '..',
      )
    ) {
      throw new Error(`Invalid static mount urlPrefix: ${prefix}`);
    }
  }
  return normalized;
}

export interface RegisterStaticWebRoutesOptions {
  /** URL prefix where the bundle is mounted; defaults to `/`. */
  readonly urlPrefix?: string;
  /** When true (default), unknown paths fall back to `index.html` (SPA). */
  readonly spaFallback?: boolean;
}

function normalizeRelativePathname(decoded: string): string {
  return decoded.startsWith('/') ? decoded : `/${decoded}`;
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Injects `<base data-qflow-base href="${urlPrefix}/">` into the SPA shell.
 * A relative Vite build (`base: './'`) then loads `/app/assets/...` regardless
 * of which mount prefix served the HTML, including deep SPA routes. The runtime
 * router reads the same tag to configure its basename.
 */
function injectAppBaseHref(indexHtml: string, urlPrefix: string): string {
  const baseHref = urlPrefix === '/' ? '/' : `${urlPrefix}/`;
  const baseTag = `<base data-qflow-base href="${escapeHtmlAttribute(baseHref)}">`;
  if (/<head[^>]*>/i.test(indexHtml)) {
    return indexHtml.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`);
  }
  return `${baseTag}${indexHtml}`;
}

/**
 * Serves a pre-built static bundle from `webDistDir` with strict path-traversal
 * protection, immutable caching for hashed `assets/*` files, and optional SPA
 * fallback. Can be mounted at any `urlPrefix` (e.g. `/` for the site, `/app` for
 * the SPA) so multiple bundles can coexist in the same server.
 */
export async function registerStaticWebRoutes(
  app: FastifyInstance,
  webDistDir: string,
  options: RegisterStaticWebRoutesOptions = {},
): Promise<void> {
  const urlPrefix = normalizeStaticUrlPrefix(options.urlPrefix);
  const spaFallback = options.spaFallback ?? true;
  const rootDir = path.resolve(webDistDir);
  const indexHtmlPath = path.join(rootDir, 'index.html');

  try {
    const stat = await fsp.stat(indexHtmlPath);
    if (!stat.isFile()) {
      app.log.warn(
        { webDistDir: rootDir, urlPrefix },
        'WEB_DIST_DIR index.html is not a file; skipping static web routes',
      );
      return;
    }
  } catch {
    app.log.warn(
      { webDistDir: rootDir, urlPrefix },
      'WEB_DIST_DIR index.html not found; skipping static web routes',
    );
    return;
  }

  const indexHtmlSource = await fsp.readFile(indexHtmlPath, 'utf8');
  const indexHtmlBuffer = Buffer.from(
    injectAppBaseHref(indexHtmlSource, urlPrefix),
    'utf8',
  );

  const handler = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<unknown> => {
    const rawPathname = request.url.split('?')[0] ?? '/';
    if (isReservedPath(rawPathname)) {
      return reply
        .code(404)
        .send(createErrorEnvelope(request.id, 'NOT_FOUND', 'Rota não encontrada'));
    }

    let mountRelativeRaw: string;
    if (urlPrefix === '/') {
      mountRelativeRaw = rawPathname;
    } else if (rawPathname === urlPrefix) {
      mountRelativeRaw = '/';
    } else if (rawPathname.startsWith(`${urlPrefix}/`)) {
      mountRelativeRaw = rawPathname.slice(urlPrefix.length);
    } else {
      return reply
        .code(404)
        .send(createErrorEnvelope(request.id, 'NOT_FOUND', 'Recurso não encontrado'));
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(mountRelativeRaw);
    } catch {
      return reply
        .code(400)
        .send(
          createErrorEnvelope(request.id, 'VALIDATION_ERROR', 'Caminho da URL inválido'),
        );
    }

    if (decodedPath.includes('\0')) {
      return reply
        .code(400)
        .send(
          createErrorEnvelope(request.id, 'VALIDATION_ERROR', 'Caminho da URL inválido'),
        );
    }

    const segments = decodedPath.split('/');
    if (segments.some((seg) => seg === '..')) {
      return reply
        .code(404)
        .send(createErrorEnvelope(request.id, 'NOT_FOUND', 'Recurso não encontrado'));
    }

    const relativePathname = normalizeRelativePathname(decodedPath);
    const relativePath = relativePathname.replace(/^\/+/, '');
    const candidatePath = path.resolve(rootDir, relativePath);
    if (candidatePath !== rootDir && !candidatePath.startsWith(rootDir + path.sep)) {
      return reply
        .code(404)
        .send(createErrorEnvelope(request.id, 'NOT_FOUND', 'Recurso não encontrado'));
    }

    let targetFile: string | null = null;
    if (candidatePath !== rootDir) {
      try {
        const stat = await fsp.stat(candidatePath);
        if (stat.isFile()) {
          targetFile = candidatePath;
        }
      } catch {
        targetFile = null;
      }
    }

    if (!targetFile) {
      if (relativePath === '') {
        targetFile = indexHtmlPath;
      } else if (!spaFallback) {
        return reply
          .code(404)
          .send(createErrorEnvelope(request.id, 'NOT_FOUND', 'Recurso não encontrado'));
      } else if (relativePathname.startsWith('/assets/') && path.extname(relativePathname) !== '') {
        return reply
          .code(404)
          .send(createErrorEnvelope(request.id, 'NOT_FOUND', 'Asset não encontrado'));
      } else {
        targetFile = indexHtmlPath;
      }
    }

    if (targetFile === indexHtmlPath) {
      return reply
        .header('Content-Type', 'text/html; charset=utf-8')
        .header('Cache-Control', 'no-cache')
        .send(indexHtmlBuffer);
    }

    const mimeType = resolveMimeType(targetFile);
    const cacheControl = cacheControlFor(relativePathname, targetFile);
    return reply
      .header('Content-Type', mimeType)
      .header('Cache-Control', cacheControl)
      .send(fs.createReadStream(targetFile));
  };

  if (urlPrefix === '/') {
    app.get('/*', handler);
  } else {
    app.get(urlPrefix, handler);
    app.get(`${urlPrefix}/*`, handler);
  }
}
