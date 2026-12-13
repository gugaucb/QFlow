import { CODIGO_SEGURO_ALFABETO } from '@qflow/domain';
import type { TicketPublicProjection } from '@qflow/contracts';

export type CelularSpecialNotice =
  | { kind: 'nova_etapa'; etapaAtual: string; destinoAtual: string }
  | { kind: 'devolucao_pausa' }
  | { kind: 'reencaminhado'; destinoAnterior: string; novoDestino: string }
  | { kind: 'reinserido' };

export interface CelularTrackingState {
  projection: TicketPublicProjection | null;
  passagemIndex: number;
  baselineAhead: number;
  highWaterMark: number;
  specialNotice: CelularSpecialNotice | null;
  lastAlertSignature: string | null;
  alertTriggerCount: number;
  tokenExpiredMotivo: 'expirado' | 'expediente_encerrado' | null;
}

export function createInitialCelularTrackingState(): CelularTrackingState {
  return {
    projection: null,
    passagemIndex: 0,
    baselineAhead: 0,
    highWaterMark: 0,
    specialNotice: null,
    lastAlertSignature: null,
    alertTriggerCount: 0,
    tokenExpiredMotivo: null,
  };
}

/**
 * Computes waiting progress (`12%..90%`) from `pessoas_a_frente` relative to
 * the Passagem's initial `baselineAhead`. Only used as input to the monotonic
 * high-water mark so visual progress never regresses within a Passagem.
 */
export function computeWaitingProgress(
  pessoasAFrente: number,
  baselineAhead: number,
): number {
  if (pessoasAFrente <= 0 || baselineAhead <= 0) {
    return 90;
  }
  const ratio = (baselineAhead - pessoasAFrente) / baselineAhead;
  const clampedRatio = Math.max(0, Math.min(1, ratio));
  return Math.min(90, Math.max(12, Math.round(12 + clampedRatio * 78)));
}

function isNewPassagem(
  prev: TicketPublicProjection,
  next: TicketPublicProjection,
): boolean {
  if (prev.etapa_atual !== next.etapa_atual) {
    return true;
  }
  if (
    prev.estado === 'em_atendimento' &&
    next.estado === 'esperando' &&
    (next.destino_atual !== prev.destino_atual || next.total_chamadas === 0)
  ) {
    return true;
  }
  if (
    (prev.estado === 'concluida' || prev.estado === 'expirada') &&
    (next.estado === 'esperando' || next.estado === 'em_atendimento')
  ) {
    return true;
  }
  return false;
}

export function applyTicketProjection(
  state: CelularTrackingState,
  next: TicketPublicProjection,
): CelularTrackingState {
  const prev = state.projection;

  if (!prev) {
    const baselineAhead = Math.max(1, next.pessoas_a_frente);
    const highWaterMark =
      next.estado === 'em_atendimento' || next.estado === 'concluida'
        ? 100
        : computeWaitingProgress(next.pessoas_a_frente, baselineAhead);

    const specialNotice: CelularSpecialNotice | null =
      next.estado === 'esperando' && next.total_chamadas > 0 && next.chamada_em === null
        ? { kind: 'devolucao_pausa' }
        : null;

    const alertSignature =
      next.estado === 'em_atendimento'
        ? `1::${next.chamada_em ?? ''}::${next.total_chamadas}`
        : null;

    return {
      projection: next,
      passagemIndex: 1,
      baselineAhead,
      highWaterMark,
      specialNotice,
      lastAlertSignature: alertSignature,
      alertTriggerCount: alertSignature ? 1 : 0,
      tokenExpiredMotivo: null,
    };
  }

  const novaPassagem = isNewPassagem(prev, next);
  const passagemIndex = novaPassagem ? state.passagemIndex + 1 : state.passagemIndex;
  const baselineAhead = novaPassagem
    ? Math.max(1, next.pessoas_a_frente)
    : Math.max(state.baselineAhead, next.pessoas_a_frente, 1);

  let highWaterMark = state.highWaterMark;
  if (next.estado === 'em_atendimento' || next.estado === 'concluida') {
    highWaterMark = 100;
  } else if (next.estado === 'esperando') {
    const candidate = computeWaitingProgress(next.pessoas_a_frente, baselineAhead);
    highWaterMark = novaPassagem ? candidate : Math.max(state.highWaterMark, candidate);
  }

  let specialNotice = state.specialNotice;
  if (novaPassagem) {
    specialNotice = {
      kind: 'nova_etapa',
      etapaAtual: next.etapa_atual,
      destinoAtual: next.destino_atual,
    };
  } else if (
    prev.estado === 'em_atendimento' &&
    next.estado === 'esperando' &&
    next.destino_atual === prev.destino_atual
  ) {
    specialNotice = { kind: 'devolucao_pausa' };
  } else if (
    prev.estado === 'esperando' &&
    next.estado === 'esperando' &&
    next.destino_atual !== prev.destino_atual
  ) {
    specialNotice = {
      kind: 'reencaminhado',
      destinoAnterior: prev.destino_atual,
      novoDestino: next.destino_atual,
    };
  } else if (prev.estado === 'pulada' && next.estado === 'esperando') {
    specialNotice = { kind: 'reinserido' };
  } else if (next.estado !== 'esperando') {
    specialNotice = null;
  }

  let lastAlertSignature = state.lastAlertSignature;
  let alertTriggerCount = state.alertTriggerCount;
  if (next.estado === 'em_atendimento') {
    const nextSig = `${passagemIndex}::${next.chamada_em ?? ''}::${next.total_chamadas}`;
    if (nextSig !== state.lastAlertSignature) {
      lastAlertSignature = nextSig;
      alertTriggerCount += 1;
    }
  } else {
    lastAlertSignature = null;
  }

  return {
    projection: next,
    passagemIndex,
    baselineAhead,
    highWaterMark,
    specialNotice,
    lastAlertSignature,
    alertTriggerCount,
    tokenExpiredMotivo: null,
  };
}

export function applyTokenExpired(
  state: CelularTrackingState,
  motivo: 'expirado' | 'expediente_encerrado',
): CelularTrackingState {
  return {
    ...state,
    tokenExpiredMotivo: motivo,
  };
}

export function formatPositionHeadline(pessoasAFrente: number): string {
  if (pessoasAFrente <= 0) {
    return 'Você é a próxima pessoa';
  }
  if (pessoasAFrente === 1) {
    return 'Falta 1 pessoa antes da sua vez';
  }
  return `Faltam ${pessoasAFrente} pessoas antes da sua vez`;
}

export function formatStageSubtitle(etapaAtual: string, destinoAtual: string): string {
  const etapa = etapaAtual.trim();
  const destino = destinoAtual.trim();
  if (etapa && destino && etapa.toLowerCase() !== destino.toLowerCase()) {
    return `${etapa} · Aguardando ${destino}`;
  }
  if (destino) {
    return `Aguardando ${destino}`;
  }
  if (etapa) {
    return `Aguardando ${etapa}`;
  }
  return 'Aguardando atendimento';
}

export function normalizeCodigoSenhaInput(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '');
  const match = cleaned.match(/^([A-Z]{1,2})-?(\d{1,5})$/);
  if (!match) {
    return cleaned;
  }
  const prefix = match[1]!;
  const digits = match[2]!.padStart(3, '0');
  return `${prefix}-${digits}`;
}

export function validateCodigoVerificador(raw: string): {
  valid: boolean;
  normalized: string;
  error: string | null;
} {
  const normalized = raw.trim().toUpperCase();
  if (normalized.length !== 4) {
    return {
      valid: false,
      normalized,
      error: 'Informe os 4 caracteres do código verificador.',
    };
  }
  for (const ch of normalized) {
    if (!CODIGO_SEGURO_ALFABETO.includes(ch)) {
      return {
        valid: false,
        normalized,
        error: 'Código verificador inválido (caracteres 0, O, 1, I e L não são usados).',
      };
    }
  }
  return { valid: true, normalized, error: null };
}
