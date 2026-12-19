import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiHttpError } from './error-envelope.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

export interface RouteRawBodyConfig {
  readonly rawBody?: boolean;
  readonly csrfExempt?: boolean;
}

export function getRouteConfig(request: FastifyRequest): RouteRawBodyConfig {
  const config = request.routeOptions?.config as RouteRawBodyConfig | undefined;
  return config ?? {};
}

/**
 * Optional raw-body capture for routes declaring `config: { rawBody: true }`.
 * Preserves the original bytes on `request.rawBody` for provider webhook signature
 * verification while still letting Fastify's content-type parser populate `body`.
 */
export function registerRawBodySupport(
  app: FastifyInstance,
  maxBytes: number,
): void {
  app.addHook('preParsing', async (request, _reply, payload) => {
    const config = getRouteConfig(request);
    if (config.rawBody !== true) {
      return payload;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of payload) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += buffer.length;
      if (total > maxBytes) {
        throw new ApiHttpError(
          413,
          'VALIDATION_ERROR',
          'Tamanho do payload excede o limite permitido pelo servidor',
          { max_bytes: maxBytes },
        );
      }
      chunks.push(buffer);
    }

    const raw = Buffer.concat(chunks);
    request.rawBody = raw;
    return Readable.from(raw);
  });
}
