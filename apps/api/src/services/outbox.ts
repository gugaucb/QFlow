import type { FastifyBaseLogger } from 'fastify';
import type postgres from 'postgres';
import type { DatabaseRuntime } from '../db/client.js';
import { generateUuidV7 } from '../db/schema.js';

export interface NewOutboxEvent {
  readonly id?: string;
  readonly tipo: string;
  readonly agregadoId: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface OutboxEvent {
  readonly id: string;
  readonly tipo: string;
  readonly agregadoId: string;
  readonly payload: Record<string, unknown>;
  readonly tentativas: number;
  readonly criadoEm: string;
}

export type OutboxHandler = (event: OutboxEvent) => Promise<void> | void;

export interface OutboxProcessOptions {
  readonly limit?: number;
}

export interface OutboxStartOptions {
  readonly intervalMs?: number;
  readonly batchSize?: number;
}

export interface OutboxService {
  enqueue(tx: postgres.Sql, event: NewOutboxEvent): Promise<string>;
  registerHandler(tipo: string, handler: OutboxHandler): void;
  hasHandlers(): boolean;
  processOnce(options?: OutboxProcessOptions): Promise<number>;
  start(options?: OutboxStartOptions): void;
  stop(): Promise<void>;
}

export interface CreateOutboxServiceOptions {
  readonly dbRuntime: DatabaseRuntime;
  readonly logger?: FastifyBaseLogger;
  readonly defaultIntervalMs?: number;
}

interface ClaimedOutboxRow {
  id: string;
  tipo: string;
  agregado_id: string;
  payload: unknown;
  tentativas: number;
  criado_em: Date | string;
}

const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_BATCH_SIZE = 25;
const LEASE_SECONDS = 60;
const MAX_BACKOFF_SECONDS = 300;

function parsePayload(raw: unknown): Record<string, unknown> {
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function backoffSeconds(tentativas: number): number {
  return Math.min(MAX_BACKOFF_SECONDS, 2 ** Math.min(tentativas + 1, 8));
}

/**
 * Transactional outbox for core/module integration.
 * Producers enqueue events inside their DB transaction; module handlers are invoked
 * at-least-once by a leased polling dispatcher (no external I/O inside core transactions).
 */
export function createOutboxService(
  options: CreateOutboxServiceOptions,
): OutboxService {
  const handlers = new Map<string, OutboxHandler[]>();
  let interval: ReturnType<typeof setInterval> | null = null;
  let inFlight: Promise<void> | null = null;
  let stopped = true;

  function registerHandler(tipo: string, handler: OutboxHandler): void {
    const current = handlers.get(tipo);
    if (current) {
      current.push(handler);
    } else {
      handlers.set(tipo, [handler]);
    }
  }

  async function enqueue(tx: postgres.Sql, event: NewOutboxEvent): Promise<string> {
    const id = event.id ?? generateUuidV7();
    await tx`
      INSERT INTO outbox_eventos (id, tipo, agregado_id, payload)
      VALUES (${id}, ${event.tipo}, ${event.agregadoId}, ${JSON.stringify(event.payload)}::jsonb)
    `;
    return id;
  }

  async function claimDue(limit: number): Promise<OutboxEvent[]> {
    const tipos = Array.from(handlers.keys());
    if (tipos.length === 0) {
      return [];
    }

    const rows = await options.dbRuntime.withPlatformAdminTransaction(async (tx) => {
      return tx<ClaimedOutboxRow[]>`
        WITH due AS (
          SELECT id
          FROM outbox_eventos
          WHERE processado_em IS NULL
            AND proxima_tentativa_em <= NOW()
            AND (reservado_ate IS NULL OR reservado_ate <= NOW())
            AND tipo IN (
              SELECT jsonb_array_elements_text(${JSON.stringify(tipos)}::jsonb)
            )
          ORDER BY criado_em, id
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        UPDATE outbox_eventos o
        SET reservado_ate = NOW() + make_interval(secs => ${LEASE_SECONDS})
        FROM due
        WHERE o.id = due.id
        RETURNING o.id, o.tipo, o.agregado_id, o.payload, o.tentativas, o.criado_em
      `;
    });

    return rows
      .map((row) => ({
        id: row.id,
        tipo: row.tipo,
        agregadoId: row.agregado_id,
        payload: parsePayload(row.payload),
        tentativas: Number(row.tentativas),
        criadoEm: toIsoString(row.criado_em),
      }))
      .sort((a, b) =>
        a.criadoEm === b.criadoEm
          ? a.id.localeCompare(b.id)
          : a.criadoEm.localeCompare(b.criadoEm),
      );
  }

  async function markProcessed(event: OutboxEvent): Promise<void> {
    await options.dbRuntime.withPlatformAdminTransaction(async (tx) => {
      await tx`
        UPDATE outbox_eventos
        SET processado_em = NOW(),
            reservado_ate = NULL,
            ultimo_erro = NULL
        WHERE id = ${event.id}
      `;
    });
  }

  async function markFailed(event: OutboxEvent, error: unknown): Promise<void> {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
    const delaySeconds = backoffSeconds(event.tentativas);
    await options.dbRuntime.withPlatformAdminTransaction(async (tx) => {
      await tx`
        UPDATE outbox_eventos
        SET tentativas = tentativas + 1,
            reservado_ate = NULL,
            ultimo_erro = ${message},
            proxima_tentativa_em = NOW() + make_interval(secs => ${delaySeconds})
        WHERE id = ${event.id}
      `;
    });
  }

  async function processOnce(
    processOptions: OutboxProcessOptions = {},
  ): Promise<number> {
    if (handlers.size === 0) {
      return 0;
    }
    const limit = Math.max(1, Math.min(200, processOptions.limit ?? DEFAULT_BATCH_SIZE));
    const dueEvents = await claimDue(limit);
    let processed = 0;

    for (const event of dueEvents) {
      const eventHandlers = handlers.get(event.tipo) ?? [];
      try {
        for (const handler of eventHandlers) {
          await handler(event);
        }
        await markProcessed(event);
      } catch (error) {
        await markFailed(event, error);
        options.logger?.error(
          { err: error, outbox_event_id: event.id, tipo: event.tipo },
          'Outbox handler failed; event scheduled for retry',
        );
      }
      processed += 1;
    }
    return processed;
  }

  function tick(): Promise<void> {
    if (stopped || inFlight) {
      return inFlight ?? Promise.resolve();
    }
    inFlight = (async () => {
      try {
        await processOnce({ limit: DEFAULT_BATCH_SIZE });
      } catch (error) {
        options.logger?.error({ err: error }, 'Outbox dispatcher tick failed');
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  function start(startOptions: OutboxStartOptions = {}): void {
    if (!stopped || interval) {
      return;
    }
    if (handlers.size === 0) {
      options.logger?.warn?.('Outbox dispatcher not started: no handlers registered');
      return;
    }
    stopped = false;
    const intervalMs = Math.max(
      50,
      startOptions.intervalMs ?? options.defaultIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    );
    interval = setInterval(() => {
      void tick();
    }, intervalMs);
    interval.unref?.();
    void tick();
  }

  async function stop(): Promise<void> {
    stopped = true;
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
    if (inFlight) {
      await inFlight;
    }
  }

  return {
    enqueue,
    registerHandler,
    hasHandlers: () => handlers.size > 0,
    processOnce,
    start,
    stop,
  };
}
