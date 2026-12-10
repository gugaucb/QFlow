import type { SwrrEscopoTipo } from './constants.js';
import { DomainError } from './errors.js';
import type {
  Destino,
  Etapa,
  Fila,
  Mesa,
  Passagem,
  PosicaoSenhaProjecao,
  ProximaPassagemSelecao,
  Senha,
  UnidadeOperacionalState,
} from './types.js';

export interface ProximoFilaProjecaoItem {
  passagem_id: string;
  senha_id: string;
  codigo: string;
  fila_id: string;
  motivo: 'sla_urgency' | 'swrr';
  estourou_sla: boolean;
}

export function resolverSlaMinutosVigente(
  etapa: Etapa,
  fila: Fila,
  destino: Destino,
): number | null {
  return etapa.ordem === 1 ? fila.sla_minutos : destino.sla_minutos;
}

export function obterEscopoSwrr(
  state: Pick<UnidadeOperacionalState, 'unidade_id'>,
  mesa: Pick<Mesa, 'destino_id'>,
  etapa: Pick<Etapa, 'ordem'>,
): { escopo_tipo: SwrrEscopoTipo; escopo_id: string } {
  if (etapa.ordem === 1) {
    return { escopo_tipo: 'unidade', escopo_id: state.unidade_id };
  }
  return { escopo_tipo: 'destino', escopo_id: mesa.destino_id };
}

export function listarPassagensElegiveisParaMesa(
  state: UnidadeOperacionalState,
  mesa: Mesa,
): Passagem[] {
  const etapa = state.etapas.find((e) => e.id === mesa.etapa_id);
  if (!etapa) {
    throw new DomainError('NOT_FOUND', `Etapa nao encontrada para a Mesa ${mesa.id}.`);
  }

  const filaSet = new Set(mesa.fila_ids);
  return state.passagens.filter((p) => {
    if (p.estado !== 'esperando') return false;
    if (p.etapa_id !== mesa.etapa_id || p.destino_id !== mesa.destino_id) return false;
    if (etapa.ordem === 1 && !filaSet.has(p.fila_id)) return false;
    return true;
  });
}

function compareFifo(a: Passagem, b: Passagem, senhasById: ReadonlyMap<string, Senha>): number {
  const entradaA = Date.parse(a.entrada_em);
  const entradaB = Date.parse(b.entrada_em);
  if (entradaA !== entradaB) {
    return entradaA - entradaB;
  }
  const senhaA = senhasById.get(a.senha_id);
  const senhaB = senhasById.get(b.senha_id);
  const seqA = senhaA?.numero_sequencial ?? 0;
  const seqB = senhaB?.numero_sequencial ?? 0;
  if (seqA !== seqB) {
    return seqA - seqB;
  }
  return a.senha_id.localeCompare(b.senha_id);
}

export interface SelecionarProximaPassagemParams {
  candidatos: readonly Passagem[];
  senhasById: ReadonlyMap<string, Senha>;
  filasById: ReadonlyMap<string, Fila>;
  etapa: Etapa;
  destino: Destino;
  saldosAtuais: Readonly<Record<string, number>>;
  server_now: string;
}

/**
 * Selects the next waiting Passagem using:
 * 1. Legal SLA urgency bucket (if any eligible candidate breached SLA), leaving SWRR balances untouched;
 * 2. Debt-free SWRR over only participating queues (queues with >= 1 eligible waiting Passagem).
 */
export function selecionarProximaPassagem(
  params: SelecionarProximaPassagemParams,
): ProximaPassagemSelecao | null {
  const { candidatos, senhasById, filasById, etapa, destino, saldosAtuais, server_now } = params;
  if (candidatos.length === 0) {
    return null;
  }

  const nowMs = Date.parse(server_now);
  if (Number.isNaN(nowMs)) {
    throw new DomainError('VALIDATION_ERROR', 'Timestamp server_now invalido.', { server_now });
  }

  // 1. Balde de urgencia SLA com precedencia legal
  interface BreachedEntry {
    passagem: Passagem;
    peso: number;
    excessoMs: number;
    slaMinutos: number;
  }

  const breached: BreachedEntry[] = [];
  for (const passagem of candidatos) {
    const fila = filasById.get(passagem.fila_id);
    const senha = senhasById.get(passagem.senha_id);
    if (!fila || !senha) continue;

    const slaMinutos = resolverSlaMinutosVigente(etapa, fila, destino);
    if (slaMinutos === null) continue;

    const esperaMs = nowMs - Date.parse(passagem.entrada_em);
    const slaMs = slaMinutos * 60_000;
    if (esperaMs >= slaMs) {
      breached.push({
        passagem,
        peso: senha.peso_herdado,
        excessoMs: esperaMs - slaMs,
        slaMinutos,
      });
    }
  }

  if (breached.length > 0) {
    breached.sort((a, b) => {
      if (b.peso !== a.peso) return b.peso - a.peso;
      if (b.excessoMs !== a.excessoMs) return b.excessoMs - a.excessoMs;
      return compareFifo(a.passagem, b.passagem, senhasById);
    });

    const winner = breached[0]!;
    return {
      passagem: winner.passagem,
      motivo: 'sla_urgency',
      sla_minutos_aplicado: winner.slaMinutos,
      estourou_sla: true,
      novos_saldos: { ...saldosAtuais },
    };
  }

  // 2. SWRR compartilhado sem divida (apenas filas participantes com esperando)
  const grupos = new Map<string, Passagem[]>();
  for (const passagem of candidatos) {
    const list = grupos.get(passagem.fila_id);
    if (list) {
      list.push(passagem);
    } else {
      grupos.set(passagem.fila_id, [passagem]);
    }
  }

  interface QueueCandidate {
    filaId: string;
    head: Passagem;
    peso: number;
    candidatoSaldo: number;
  }

  const participating: QueueCandidate[] = [];
  let totalWeight = 0;

  for (const [filaId, list] of grupos.entries()) {
    list.sort((a, b) => compareFifo(a, b, senhasById));
    const head = list[0]!;
    const senha = senhasById.get(head.senha_id);
    const fila = filasById.get(filaId);
    const peso = senha?.peso_herdado ?? fila?.peso ?? 1;
    totalWeight += peso;
    participating.push({
      filaId,
      head,
      peso,
      candidatoSaldo: (saldosAtuais[filaId] ?? 0) + peso,
    });
  }

  participating.sort((a, b) => {
    if (b.candidatoSaldo !== a.candidatoSaldo) {
      return b.candidatoSaldo - a.candidatoSaldo;
    }
    if (b.peso !== a.peso) {
      return b.peso - a.peso;
    }
    return compareFifo(a.head, b.head, senhasById);
  });

  const winner = participating[0]!;
  const novosSaldos: Record<string, number> = { ...saldosAtuais };
  for (const entry of participating) {
    novosSaldos[entry.filaId] =
      entry.filaId === winner.filaId
        ? entry.candidatoSaldo - totalWeight
        : entry.candidatoSaldo;
  }

  const winnerFila = filasById.get(winner.filaId);
  const slaAplicado = winnerFila ? resolverSlaMinutosVigente(etapa, winnerFila, destino) : null;

  return {
    passagem: winner.head,
    motivo: 'swrr',
    sla_minutos_aplicado: slaAplicado,
    estourou_sla: false,
    novos_saldos: novosSaldos,
  };
}

function simularPassagensAteLimite(params: {
  candidatos: Passagem[];
  senhasById: ReadonlyMap<string, Senha>;
  filasById: ReadonlyMap<string, Fila>;
  etapa: Etapa;
  destino: Destino;
  saldosIniciais: Readonly<Record<string, number>>;
  serverNowIso: string;
  pararEmPassagemId?: string;
  limit?: number;
}): ProximoFilaProjecaoItem[] {
  let candidatos = [...params.candidatos];
  let saldos: Record<string, number> = { ...params.saldosIniciais };
  const resultado: ProximoFilaProjecaoItem[] = [];
  const maxItems = params.limit ?? Number.POSITIVE_INFINITY;

  while (candidatos.length > 0 && resultado.length < maxItems) {
    const selecao = selecionarProximaPassagem({
      candidatos,
      senhasById: params.senhasById,
      filasById: params.filasById,
      etapa: params.etapa,
      destino: params.destino,
      saldosAtuais: saldos,
      server_now: params.serverNowIso,
    });
    if (!selecao) break;
    if (params.pararEmPassagemId && selecao.passagem.id === params.pararEmPassagemId) {
      break;
    }

    const senha = params.senhasById.get(selecao.passagem.senha_id);
    resultado.push({
      passagem_id: selecao.passagem.id,
      senha_id: selecao.passagem.senha_id,
      codigo: senha?.codigo ?? '',
      fila_id: selecao.passagem.fila_id,
      motivo: selecao.motivo,
      estourou_sla: selecao.estourou_sla,
    });
    saldos = selecao.novos_saldos;
    candidatos = candidatos.filter((c) => c.id !== selecao.passagem.id);
  }

  return resultado;
}

export function projetarProximosNaFila(
  state: UnidadeOperacionalState,
  mesaId: string,
  serverNowIso: string,
  limit = 8,
): ProximoFilaProjecaoItem[] {
  const mesa = state.mesas.find((m) => m.id === mesaId);
  if (!mesa) {
    return [];
  }
  const etapa = state.etapas.find((e) => e.id === mesa.etapa_id);
  const destino = state.destinos.find((d) => d.id === mesa.destino_id);
  if (!etapa || !destino) {
    return [];
  }

  const escopo = obterEscopoSwrr(state, mesa, etapa);
  const scopeState = state.swrr_scopes.find(
    (s) => s.escopo_tipo === escopo.escopo_tipo && s.escopo_id === escopo.escopo_id,
  );

  return simularPassagensAteLimite({
    candidatos: listarPassagensElegiveisParaMesa(state, mesa),
    senhasById: new Map(state.senhas.map((s) => [s.id, s])),
    filasById: new Map(state.filas.map((f) => [f.id, f])),
    etapa,
    destino,
    saldosIniciais: scopeState?.saldos ?? {},
    serverNowIso,
    limit,
  });
}

export function calcularPosicaoSenha(
  state: UnidadeOperacionalState,
  senhaId: string,
  serverNowIso: string,
): PosicaoSenhaProjecao | null {
  const senha = state.senhas.find((s) => s.id === senhaId);
  if (!senha) {
    return null;
  }

  const passagemAtiva = state.passagens.find(
    (p) => p.senha_id === senhaId && (p.estado === 'esperando' || p.estado === 'em_atendimento'),
  );
  if (!passagemAtiva) {
    return null;
  }

  if (passagemAtiva.estado === 'em_atendimento') {
    return {
      passagem_id: passagemAtiva.id,
      estado: 'em_atendimento',
      pessoas_a_frente: 0,
      tem_prioridade_maior: false,
    };
  }

  const etapa = state.etapas.find((e) => e.id === passagemAtiva.etapa_id);
  const destino = state.destinos.find((d) => d.id === passagemAtiva.destino_id);
  if (!etapa || !destino) {
    return null;
  }

  let candidatos = state.passagens.filter(
    (p) => p.estado === 'esperando' && p.destino_id === passagemAtiva.destino_id,
  );

  if (etapa.ordem === 1) {
    const mesasCobrindoFila = state.mesas.filter(
      (m) =>
        m.ativo &&
        m.status !== 'fechada' &&
        m.destino_id === passagemAtiva.destino_id &&
        m.fila_ids.includes(passagemAtiva.fila_id),
    );
    if (mesasCobrindoFila.length > 0) {
      const filasElegiveis = new Set<string>();
      for (const m of mesasCobrindoFila) {
        for (const fid of m.fila_ids) {
          filasElegiveis.add(fid);
        }
      }
      candidatos = candidatos.filter((c) => filasElegiveis.has(c.fila_id));
    }
  }

  const escopoTipo: SwrrEscopoTipo = etapa.ordem === 1 ? 'unidade' : 'destino';
  const escopoId = etapa.ordem === 1 ? state.unidade_id : destino.id;
  const scopeState = state.swrr_scopes.find(
    (s) => s.escopo_tipo === escopoTipo && s.escopo_id === escopoId,
  );

  const aFrente = simularPassagensAteLimite({
    candidatos,
    senhasById: new Map(state.senhas.map((s) => [s.id, s])),
    filasById: new Map(state.filas.map((f) => [f.id, f])),
    etapa,
    destino,
    saldosIniciais: scopeState?.saldos ?? {},
    serverNowIso,
    pararEmPassagemId: passagemAtiva.id,
  });

  const temPrioridadeMaior = state.filas.some(
    (f) => f.ativo && f.peso > senha.peso_herdado,
  );

  return {
    passagem_id: passagemAtiva.id,
    estado: 'esperando',
    pessoas_a_frente: aFrente.length,
    tem_prioridade_maior: temPrioridadeMaior,
  };
}
