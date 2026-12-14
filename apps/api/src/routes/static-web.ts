import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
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

function cacheControlFor(pathname: string, filePath: string): string {
  if (path.extname(filePath).toLowerCase() === '.html') {
    return 'no-cache';
  }
  if (pathname.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=300';
}

/**
 * Serves the pre-built SPA static bundle from `webDistDir` with strict path-traversal
 * protection, immutable caching for hashed `/assets/*` files, and SPA fallback to
 * `index.html` for non-API routes.
 */
export async function registerStaticWebRoutes(
  app: FastifyInstance,
  webDistDir: string,
): Promise<void> {
  const rootDir = path.resolve(webDistDir);
  const indexHtmlPath = path.join(rootDir, 'index.html');

  try {
    const stat = await fsp.stat(indexHtmlPath);
    if (!stat.isFile()) {
      app.log.warn({ webDistDir: rootDir }, 'WEB_DIST_DIR index.html is not a file; skipping static web routes');
      return;
    }
  } catch {
    app.log.warn({ webDistDir: rootDir }, 'WEB_DIST_DIR index.html not found; skipping static web routes');
    return;
  }

  app.get('/*', async (request, reply) => {
    const rawPathname = request.url.split('?')[0] ?? '/';
    if (isReservedPath(rawPathname)) {
      return reply
        .code(404)
        .send(createErrorEnvelope(request.id, 'NOT_FOUND', 'Rota não encontrada'));
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPathname);
    } catch {
      return reply
        .code(400)
        .send(createErrorEnvelope(request.id, 'VALIDATION_ERROR', 'Caminho da URL inválido'));
    }

    if (decodedPath.includes('\0')) {
      return reply
        .code(400)
        .send(createErrorEnvelope(request.id, 'VALIDATION_ERROR', 'Caminho da URL inválido'));
    }

    const segments = decodedPath.split('/');
    if (segments.some((seg) => seg === '..')) {
      return reply
        .code(404)
        .send(createErrorEnvelope(request.id, 'NOT_FOUND', 'Recurso não encontrado'));
    }

    const relativePath = decodedPath.replace(/^\/+/, '');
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
      if (rawPathname.startsWith('/assets/') && path.extname(rawPathname) !== '') {
        return reply
          .code(404)
          .send(createErrorEnvelope(request.id, 'NOT_FOUND', 'Asset não encontrado'));
      }
      targetFile = indexHtmlPath;
    }

    const mimeType = resolveMimeType(targetFile);
    const cacheControl = cacheControlFor(rawPathname, targetFile);
    return reply
      .header('Content-Type', mimeType)
      .header('Cache-Control', cacheControl)
      .send(fs.createReadStream(targetFile));
  });
}
