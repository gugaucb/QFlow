import type { FilaDto, TotemStreamSnapshot } from '@qflow/contracts';
import {
  avaliarHorarioFuncionamento,
  formatProximoRetorno,
  type ExpedienteStatus,
  type ProximoPeriodoFuncionamento,
} from '@qflow/domain';
export { getSwatchInkOnWhite } from '../../styles/swatches.js';

export const LANDSCAPE_TWO_COL_MIN_WIDTH = 900;
export const TOTEM_RETURN_SECONDS_PAPERLESS = 12;
export const TOTEM_RETURN_SECONDS_PRINT = 7;
export const TOTEM_EXTEND_SECONDS = 15;
export const TOTEM_IDLE_RESET_SECONDS = 30;

export interface TotemGridLayout {
  columns: 1 | 2;
  scrollable: boolean;
}

export type TotemOperationalBlockReason =
  | 'expediente_encerrado'
  | 'expediente_drenando'
  | 'recepcao_fechada'
  | 'fora_horario_funcionamento';

export interface TotemOperationalBlock {
  reason: TotemOperationalBlockReason;
  title: string;
  message: string;
  proximoPeriodo?: ProximoPeriodoFuncionamento | null;
}

function filaRank(fila: FilaDto): number {
  const prefix = fila.prefixo.toUpperCase();
  if (prefix === 'E') return 0;
  if (prefix === 'P') return 1;
  if (fila.obrigatoria) return 2;
  return 3;
}

/**
 * Keeps active queues sorted with mandatory legal priority queues `E` and `P`
 * pinned at the top, followed by any other mandatory queues and optional queues.
 */
export function sortFilasForTotem(filas: readonly FilaDto[]): FilaDto[] {
  return filas
    .filter((f) => f.ativo)
    .map((fila, index) => ({ fila, index }))
    .sort((a, b) => {
      const rankDiff = filaRank(a.fila) - filaRank(b.fila);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      if (rankDiff === 0 && filaRank(a.fila) === 3) {
        const weightDiff = b.fila.peso - a.fila.peso;
        if (weightDiff !== 0) {
          return weightDiff;
        }
      }
      return a.index - b.index;
    })
    .map((entry) => entry.fila);
}

/**
 * Resolves Totem adaptive grid layout:
 * - <= 4 active queues: 1 column (scrollable only on narrow screens with XL scale)
 * - 5..8 active queues: 2 columns in landscape (>= 900px and not XL), else 1 col scrollable
 * - > 8 active queues: 2 columns in landscape (when not XL) or 1 col, always scrollable
 */
export function resolveTotemGridLayout(params: {
  queueCount: number;
  isXl: boolean;
  viewportWidth: number;
}): TotemGridLayout {
  const { queueCount, isXl, viewportWidth } = params;
  const isLandscapeWide = viewportWidth >= LANDSCAPE_TWO_COL_MIN_WIDTH;

  if (queueCount <= 4) {
    return {
      columns: 1,
      scrollable: queueCount >= 4 && (isXl || !isLandscapeWide),
    };
  }

  if (queueCount <= 8) {
    if (!isXl && isLandscapeWide) {
      return { columns: 2, scrollable: false };
    }
    return { columns: 1, scrollable: true };
  }

  return {
    columns: !isXl && isLandscapeWide ? 2 : 1,
    scrollable: true,
  };
}

/**
 * Evaluates operational availability from `expediente_status`, `recepcao_aberta`,
 * and structured `horarios_funcionamento` (unless `abertura_emergencial` is active).
 */
export function getTotemOperationalBlock(
  unidade: TotemStreamSnapshot['unidade'],
  expedienteStatus: ExpedienteStatus,
  nowMs: number = Date.now(),
): TotemOperationalBlock | null {
  if (expedienteStatus === 'encerrado') {
    return {
      reason: 'expediente_encerrado',
      title: 'Expediente encerrado',
      message: 'A emissão de senhas foi encerrada por hoje.',
    };
  }

  if (expedienteStatus === 'drenando') {
    return {
      reason: 'expediente_drenando',
      title: 'Emissão de senhas encerrada',
      message: 'Estamos finalizando os atendimentos em andamento.',
    };
  }

  if (!unidade.recepcao_aberta) {
    return {
      reason: 'recepcao_fechada',
      title: 'Recepção fechada no momento',
      message: 'A emissão de senhas está temporariamente pausada.',
    };
  }

  if (unidade.horarios_funcionamento && !unidade.abertura_emergencial) {
    const avaliacao = avaliarHorarioFuncionamento(
      unidade.horarios_funcionamento,
      unidade.timezone ?? 'America/Sao_Paulo',
      nowMs,
    );
    if (!avaliacao.dentroHorario) {
      return {
        reason: 'fora_horario_funcionamento',
        title: 'Fora do horário de atendimento',
        message: formatProximoRetorno(avaliacao.proximoPeriodo),
        proximoPeriodo: avaliacao.proximoPeriodo,
      };
    }
  }

  return null;
}
