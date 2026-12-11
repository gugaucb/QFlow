import type { FastifyBaseLogger } from 'fastify';
import type { DatabaseRuntime } from '../db/client.js';
import { toIsoString } from '../http/error-envelope.js';

export const PURGE_EPHEMERALS_INTERVAL_MS = 15 * 60 * 1000;

export interface PurgeEphemeralsResult {
  readonly codigos_pareamento_purged: number;
  readonly convites_purged: number;
  readonly chaves_idempotencia_purged: number;
  readonly sessoes_purged: number;
  readonly tokens_publicos_nullified: number;
  readonly executed_at: string;
}

/**
 * Purges expired ephemeral records (`codigos_pareamento`, `convites_organizacao`,
 * `chaves_idempotencia`, `sessoes` expired/revoked > 7 days) and nullifies expired
 * `senhas.token_publico` while preserving historical `senhas` rows.
 */
export async function runPurgeEphemeralsOnce(
  dbRuntime: DatabaseRuntime,
): Promise<PurgeEphemeralsResult> {
  return dbRuntime.withPlatformAdminTransaction(async (tx) => {
    const codigos = await tx<{ id: string }[]>`
      DELETE FROM codigos_pareamento
      WHERE expira_em < NOW()
      RETURNING id
    `;

    const convites = await tx<{ id: string }[]>`
      DELETE FROM convites_organizacao
      WHERE expira_em < NOW()
      RETURNING id
    `;

    const chaves = await tx<{ id: string }[]>`
      DELETE FROM chaves_idempotencia
      WHERE expira_em < NOW()
      RETURNING id
    `;

    const sessoes = await tx<{ id: string }[]>`
      DELETE FROM sessoes
      WHERE expira_em < NOW() - interval '7 days'
         OR (revogada_em IS NOT NULL AND revogada_em < NOW() - interval '7 days')
      RETURNING id
    `;

    const tokens = await tx<{ id: string }[]>`
      UPDATE senhas
      SET token_publico = NULL
      WHERE token_publico IS NOT NULL
        AND token_expira_em IS NOT NULL
        AND token_expira_em < NOW()
      RETURNING id
    `;

    const nowRows = await tx<{ server_now: Date | string }[]>`
      SELECT NOW() AS server_now
    `;

    return {
      codigos_pareamento_purged: codigos.length,
      convites_purged: convites.length,
      chaves_idempotencia_purged: chaves.length,
      sessoes_purged: sessoes.length,
      tokens_publicos_nullified: tokens.length,
      executed_at:
        nowRows[0]?.server_now !== undefined
          ? toIsoString(nowRows[0].server_now)
          : new Date().toISOString(),
    };
  });
}

export interface PurgeEphemeralsJobHandle {
  runOnce(): Promise<PurgeEphemeralsResult>;
  stop(): void;
}

/**
 * Starts the non-overlapping in-process periodic ephemeral purge job (default 15 min).
 */
export function startPurgeEphemeralsJob(
  dbRuntime: DatabaseRuntime,
  logger: FastifyBaseLogger,
  intervalMs: number = PURGE_EPHEMERALS_INTERVAL_MS,
): PurgeEphemeralsJobHandle {
  let running = false;
  let stopped = false;

  const runOnce = async (): Promise<PurgeEphemeralsResult> => {
    running = true;
    try {
      const result = await runPurgeEphemeralsOnce(dbRuntime);
      logger.info({ purge: result }, 'Purged expired ephemeral records');
      return result;
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    if (stopped || running) {
      return;
    }
    void runOnce().catch((error) => {
      logger.error({ err: error }, 'Failed to purge expired ephemeral records');
    });
  }, intervalMs);

  timer.unref();

  return {
    runOnce,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
