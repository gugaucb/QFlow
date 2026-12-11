import type { FastifyRequest } from 'fastify';
import type postgres from 'postgres';
import type { DatabaseRuntime } from '../db/client.js';
import { generateUuidV7 } from '../db/schema.js';
import { ApiHttpError } from '../http/error-envelope.js';
import { sha256Hex } from '../security/tokens.js';

interface IdempotencyRow {
  id: string;
  payload_hash: string;
  status: 'em_andamento' | 'concluida';
  status_http: number | null;
  resposta_json: unknown;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const v = record[key];
      if (v !== undefined) {
        out[key] = canonicalizeValue(v);
      }
    }
    return out;
  }
  return value;
}

export function canonicalizePayloadHash(payload: unknown): string {
  const normalized = canonicalizeValue(payload ?? {});
  return sha256Hex(JSON.stringify(normalized));
}

export function extractIdempotencyKey(request: FastifyRequest): string {
  const raw = request.headers['idempotency-key'];
  const headerValue = Array.isArray(raw) ? raw[0] : raw;
  if (typeof headerValue !== 'string') {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Cabeçalho Idempotency-Key é obrigatório para esta operação',
    );
  }
  const trimmed = headerValue.trim();
  if (trimmed.length === 0 || trimmed.length > 255) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Cabeçalho Idempotency-Key deve ter entre 1 e 255 caracteres',
    );
  }
  return trimmed;
}

export interface IdempotentExecutionResult<TBody> {
  readonly statusCode: number;
  readonly body: TBody;
  readonly replayed: boolean;
}

/**
 * Executes an operational mutation under the 24-hour Idempotency-Key contract:
 * - Same key + same payload after completion -> replays saved status + body.
 * - Same key + different payload -> 409 IDEMPOTENCY_CONFLICT.
 * - Same key + in-flight request -> 409 IDEMPOTENCY_IN_PROGRESS.
 */
export async function executeWithIdempotency<TBody>(params: {
  readonly dbRuntime: DatabaseRuntime;
  readonly organizacaoId: string;
  readonly atorChave: string;
  readonly metodo: string;
  readonly rota: string;
  readonly chave: string;
  readonly payload: unknown;
  readonly execute: (
    tx: postgres.Sql,
  ) => Promise<{ readonly statusCode: number; readonly body: TBody }>;
}): Promise<IdempotentExecutionResult<TBody>> {
  const {
    dbRuntime,
    organizacaoId,
    atorChave,
    metodo,
    rota,
    chave,
    payload,
    execute,
  } = params;
  const payloadHash = canonicalizePayloadHash(payload);

  type SlotOutcome =
    | { readonly kind: 'acquired'; readonly recordId: string }
    | {
        readonly kind: 'replay';
        readonly statusCode: number;
        readonly body: TBody;
      };

  let slot: SlotOutcome | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    slot = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await tx`
        DELETE FROM chaves_idempotencia
        WHERE organizacao_id = ${organizacaoId}
          AND ator_chave = ${atorChave}
          AND metodo = ${metodo}
          AND rota = ${rota}
          AND chave = ${chave}
          AND expira_em <= NOW()
      `;

      const recordId = generateUuidV7();
      const inserted = await tx<{ id: string }[]>`
        INSERT INTO chaves_idempotencia (
          id, organizacao_id, ator_chave, metodo, rota, chave,
          payload_hash, status, expira_em
        )
        VALUES (
          ${recordId},
          ${organizacaoId},
          ${atorChave},
          ${metodo},
          ${rota},
          ${chave},
          ${payloadHash},
          'em_andamento',
          NOW() + interval '24 hours'
        )
        ON CONFLICT (organizacao_id, ator_chave, metodo, rota, chave) DO NOTHING
        RETURNING id
      `;

      if (inserted[0]) {
        return { kind: 'acquired' as const, recordId: inserted[0].id };
      }

      const existingRows = await tx<IdempotencyRow[]>`
        SELECT id, payload_hash, status, status_http, resposta_json
        FROM chaves_idempotencia
        WHERE organizacao_id = ${organizacaoId}
          AND ator_chave = ${atorChave}
          AND metodo = ${metodo}
          AND rota = ${rota}
          AND chave = ${chave}
        LIMIT 1
      `;
      const existing = existingRows[0];
      if (!existing) {
        return null;
      }

      if (existing.payload_hash !== payloadHash) {
        throw new ApiHttpError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key já utilizada com payload diferente',
        );
      }

      if (existing.status === 'em_andamento') {
        throw new ApiHttpError(
          409,
          'IDEMPOTENCY_IN_PROGRESS',
          'Requisição idêntica ainda está em andamento',
        );
      }

      return {
        kind: 'replay' as const,
        statusCode: existing.status_http ?? 200,
        body: existing.resposta_json as TBody,
      };
    });

    if (slot !== null) {
      break;
    }
  }

  if (slot === null) {
    throw new ApiHttpError(
      409,
      'IDEMPOTENCY_IN_PROGRESS',
      'Não foi possível adquirir trava de idempotência para a requisição',
    );
  }

  if (slot.kind === 'replay') {
    return {
      statusCode: slot.statusCode,
      body: slot.body,
      replayed: true,
    };
  }

  const recordId = slot.recordId;
  try {
    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      const outcome = await execute(tx);
      const serialized = JSON.stringify(outcome.body);
      await tx`
        UPDATE chaves_idempotencia
        SET
          status = 'concluida',
          status_http = ${outcome.statusCode},
          resposta_json = ${serialized}::jsonb
        WHERE id = ${recordId}
      `;
      return outcome;
    });

    return {
      statusCode: result.statusCode,
      body: result.body,
      replayed: false,
    };
  } catch (error) {
    try {
      await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await tx`
          DELETE FROM chaves_idempotencia
          WHERE id = ${recordId}
            AND status = 'em_andamento'
        `;
      });
    } catch {
      // Best-effort cleanup so original error surfaces untouched.
    }
    throw error;
  }
}
