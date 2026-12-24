import type { FastifyBaseLogger } from 'fastify';
import type postgres from 'postgres';
import type { ExpedienteDto } from '@qflow/contracts';
import type { ExpedienteStatus } from '@qflow/domain';
import type { DatabaseRuntime } from '../db/client.js';
import {
  mapExpedienteRow,
  toOperationalDateString,
  type ExpedienteDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import { ApiHttpError, toIsoString } from '../http/error-envelope.js';
import { emitQflowNotify } from './unidade-state.js';

export const EXPEDIENTE_ROLLOVER_INTERVAL_MS = 60_000;

export interface OperationalDateSnapshot {
  readonly dataOperacional: string;
  readonly serverNow: string;
}

/**
 * Computes `((NOW() AT TIME ZONE timezone) - hora_virada_expediente::interval)::date`
 * inside PostgreSQL for the given Unidade.
 */
export async function computeUnitOperationalDate(
  tx: postgres.Sql,
  unidadeId: string,
): Promise<OperationalDateSnapshot> {
  const rows = await tx<{ data_operacional: Date | string; server_now: Date | string }[]>`
    SELECT
      ((NOW() AT TIME ZONE timezone) - hora_virada_expediente::interval)::date AS data_operacional,
      NOW() AS server_now
    FROM unidades
    WHERE id = ${unidadeId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Unidade não encontrada');
  }
  return {
    dataOperacional: toOperationalDateString(row.data_operacional),
    serverNow: toIsoString(row.server_now),
  };
}

interface StalePassagemRow {
  id: string;
  senha_id: string;
  estado: 'esperando' | 'em_atendimento';
  mesa_id: string | null;
  atendente_id: string | null;
}

/**
 * Silently closes any open/draining Expedientes from prior operational dates:
 * - `esperando` -> `expirada`
 * - `em_atendimento` -> `concluida`
 * - records `encerramento_automatico` in `eventos_senha`
 * - nullifies `senhas.token_publico`
 * - emits `expediente_status_changed` via LISTEN/NOTIFY
 */
export async function autoCloseStaleExpedientes(
  tx: postgres.Sql,
  organizacaoId: string,
  unidadeId: string,
  todayOperationalDate: string,
): Promise<number> {
  const staleRows = await tx<ExpedienteDbRow[]>`
    SELECT *
    FROM expedientes
    WHERE unidade_id = ${unidadeId}
      AND data_operacional < ${todayOperationalDate}::date
      AND status IN ('aberto', 'drenando')
    ORDER BY data_operacional ASC
    FOR UPDATE
  `;

  if (staleRows.length === 0) {
    return 0;
  }

  for (const exp of staleRows) {
    const openPassagens = await tx<StalePassagemRow[]>`
      SELECT id, senha_id, estado, mesa_id, atendente_id
      FROM passagens
      WHERE expediente_id = ${exp.id}
        AND estado IN ('esperando', 'em_atendimento')
      ORDER BY entrada_em ASC
      FOR UPDATE
    `;

    for (const p of openPassagens) {
      const nextEstado = p.estado === 'esperando' ? 'expirada' : 'concluida';
      await tx`
        UPDATE passagens
        SET estado = ${nextEstado}, finalizada_em = NOW()
        WHERE id = ${p.id}
      `;

      const evRows = await tx<{ seq: number | string; criado_em: Date | string }[]>`
        INSERT INTO eventos_senha (
          id, organizacao_id, unidade_id, expediente_id, senha_id,
          passagem_id, tipo, mesa_id, atendente_id, payload
        )
        VALUES (
          ${generateUuidV7()},
          ${organizacaoId},
          ${unidadeId},
          ${exp.id},
          ${p.senha_id},
          ${p.id},
          'encerramento_automatico',
          ${p.mesa_id},
          ${p.atendente_id},
          ${JSON.stringify({
            encerrado_por: 'auto_virada',
            estado_anterior: p.estado,
          })}::jsonb
        )
        RETURNING seq, criado_em
      `;
      const evRow = evRows[0]!;
      await emitQflowNotify(tx, {
        seq: Number(evRow.seq),
        organizacao_id: organizacaoId,
        unidade_id: unidadeId,
        tipo: 'encerramento_automatico',
        senha_id: p.senha_id,
        passagem_id: p.id,
        mesa_id: p.mesa_id,
        criado_em: toIsoString(evRow.criado_em),
      });
    }

    await tx`
      UPDATE senhas
      SET
        token_publico = NULL,
        token_expira_em = COALESCE(LEAST(token_expira_em, NOW()), NOW())
      WHERE expediente_id = ${exp.id}
        AND (token_publico IS NOT NULL OR token_expira_em > NOW())
    `;

    await tx`
      UPDATE expedientes
      SET
        status = 'encerrado',
        encerrado_em = NOW(),
        encerrado_por = 'auto_virada'
      WHERE id = ${exp.id}
    `;

    await tx`
      UPDATE unidades
      SET abertura_emergencial = false
      WHERE id = ${unidadeId}
        AND abertura_emergencial = true
    `;

    await emitQflowNotify(tx, {
      organizacao_id: organizacaoId,
      unidade_id: unidadeId,
      tipo: 'expediente_status_changed',
    });
  }

  return staleRows.length;
}

/**
 * Lazily and atomically ensures the current operational date's Expediente exists,
 * auto-closing any stale Expedientes from prior operational days first.
 */
export async function ensureActiveExpediente(
  tx: postgres.Sql,
  organizacaoId: string,
  unidadeId: string,
): Promise<{
  readonly expediente: ExpedienteDto;
  readonly serverNow: string;
  readonly autoClosedCount: number;
}> {
  const { dataOperacional, serverNow } = await computeUnitOperationalDate(tx, unidadeId);
  const autoClosedCount = await autoCloseStaleExpedientes(
    tx,
    organizacaoId,
    unidadeId,
    dataOperacional,
  );

  const newId = generateUuidV7();
  await tx`
    INSERT INTO expedientes (
      id, organizacao_id, unidade_id, data_operacional, status
    )
    VALUES (
      ${newId},
      ${organizacaoId},
      ${unidadeId},
      ${dataOperacional}::date,
      'aberto'
    )
    ON CONFLICT (unidade_id, data_operacional) DO NOTHING
  `;

  const rows = await tx<ExpedienteDbRow[]>`
    SELECT *
    FROM expedientes
    WHERE unidade_id = ${unidadeId}
      AND data_operacional = ${dataOperacional}::date
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      'Falha ao resolver Expediente operacional da Unidade',
    );
  }

  return {
    expediente: mapExpedienteRow(row),
    serverNow,
    autoClosedCount,
  };
}

/**
 * Resolves the effective Expediente status when today's row may not exist yet:
 * on first access (`expediente === null`) with `recepcao_aberta === false`, the
 * day has not started (`'encerrado'`).
 */
export function resolveEffectiveExpedienteStatus(
  expediente: Pick<ExpedienteDto, 'status'> | null,
  recepcaoAberta: boolean,
): ExpedienteStatus {
  if (expediente) {
    return expediente.status;
  }
  return recepcaoAberta ? 'aberto' : 'encerrado';
}

/**
 * Reads today's Expediente without creating or modifying database rows.
 */
export async function getCurrentExpedienteReadOnly(
  tx: postgres.Sql,
  unidadeId: string,
): Promise<{
  readonly expediente: ExpedienteDto | null;
  readonly dataOperacional: string;
  readonly serverNow: string;
}> {
  const { dataOperacional, serverNow } = await computeUnitOperationalDate(tx, unidadeId);
  const rows = await tx<ExpedienteDbRow[]>`
    SELECT *
    FROM expedientes
    WHERE unidade_id = ${unidadeId}
      AND data_operacional = ${dataOperacional}::date
    LIMIT 1
  `;
  return {
    expediente: rows[0] ? mapExpedienteRow(rows[0]) : null,
    dataOperacional,
    serverNow,
  };
}

export interface RolloverRunResult {
  readonly units_processed: number;
  readonly expedientes_closed: number;
}

/**
 * Scans all units with open/draining Expedientes behind their local operational
 * date and closes them silently with `auto_virada`.
 */
export async function runExpedienteRolloverOnce(
  dbRuntime: DatabaseRuntime,
): Promise<RolloverRunResult> {
  const staleUnits = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
    return tx<{
      organizacao_id: string;
      unidade_id: string;
      today_operational_date: Date | string;
    }[]>`
      SELECT DISTINCT
        e.organizacao_id,
        e.unidade_id,
        ((NOW() AT TIME ZONE u.timezone) - u.hora_virada_expediente::interval)::date AS today_operational_date
      FROM expedientes e
      INNER JOIN unidades u ON u.id = e.unidade_id
      WHERE e.status IN ('aberto', 'drenando')
        AND e.data_operacional < ((NOW() AT TIME ZONE u.timezone) - u.hora_virada_expediente::interval)::date
    `;
  });

  let expedientesClosed = 0;
  for (const unit of staleUnits) {
    const todayDate = toOperationalDateString(unit.today_operational_date);
    const closed = await dbRuntime.withTenantTransaction(
      unit.organizacao_id,
      async (tx) =>
        autoCloseStaleExpedientes(tx, unit.organizacao_id, unit.unidade_id, todayDate),
    );
    expedientesClosed += closed;
  }

  return {
    units_processed: staleUnits.length,
    expedientes_closed: expedientesClosed,
  };
}

export interface ExpedienteRolloverJobHandle {
  runOnce(): Promise<RolloverRunResult>;
  stop(): void;
}

export function startExpedienteRolloverJob(
  dbRuntime: DatabaseRuntime,
  logger: FastifyBaseLogger,
  intervalMs: number = EXPEDIENTE_ROLLOVER_INTERVAL_MS,
): ExpedienteRolloverJobHandle {
  let running = false;
  let stopped = false;

  const runOnce = async (): Promise<RolloverRunResult> => {
    running = true;
    try {
      const result = await runExpedienteRolloverOnce(dbRuntime);
      if (result.expedientes_closed > 0) {
        logger.info({ rollover: result }, 'Auto-closed stale Expedientes');
      }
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
      logger.error({ err: error }, 'Failed to execute Expediente rollover job');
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
