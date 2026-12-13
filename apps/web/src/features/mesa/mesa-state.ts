import type {
  DestinoDto,
  EtapaDto,
  FilaDto,
  MesaDto,
  PassagemDto,
  StationStreamEvent,
  StationStreamSnapshot,
  SwrrScopeDto,
} from '@qflow/contracts';
import {
  projetarProximosNaFila,
  type ExpedienteStatus,
  type Passagem,
  type ProximoFilaProjecaoItem,
  type Senha,
  type UnidadeOperacionalState,
} from '@qflow/domain';

export interface MesaStreamState {
  readonly mesas: readonly MesaDto[];
  readonly filas: readonly FilaDto[];
  readonly etapas: readonly EtapaDto[];
  readonly destinos: readonly DestinoDto[];
  readonly passagensAtivas: readonly PassagemDto[];
  readonly passagensPuladas: readonly PassagemDto[];
  readonly encaminhadosRecentes: readonly PassagemDto[];
  readonly swrrScopes: readonly SwrrScopeDto[];
  readonly recepcaoAberta: boolean;
  readonly modoMultiEtapa: boolean;
  readonly dicionarioRotulos: Readonly<Record<string, string>>;
  readonly expedienteStatus: ExpedienteStatus;
  readonly lastSeq: number;
  readonly serverNow: string;
}

export interface ProximoFilaViewItem extends ProximoFilaProjecaoItem {
  readonly fila: FilaDto | null;
  readonly entrada_em: string;
}

export interface AvailableDestinoOption {
  readonly destino: DestinoDto;
  readonly etapa: EtapaDto;
  readonly waitingCount: number;
}

export type MesaPrimaryActionMode =
  | 'call_next'
  | 'forward'
  | 'conclude_only'
  | 'conclude_and_call_next';

export type MesaSecondaryLinkMode =
  | 'conclude_only'
  | 'forward_optional'
  | null;

export interface MesaViewModel {
  readonly mesa: MesaDto;
  readonly etapa: EtapaDto | null;
  readonly destino: DestinoDto | null;
  readonly activePassagem: PassagemDto | null;
  readonly activeFila: FilaDto | null;
  readonly isMultiEtapa: boolean;
  readonly isEtapa2Plus: boolean;
  readonly hasLaterEtapas: boolean;
  readonly proximos: readonly ProximoFilaViewItem[];
  readonly hasWaitingInScope: boolean;
  readonly puladasEscopo: readonly PassagemDto[];
  readonly encaminhados: readonly PassagemDto[];
  readonly availableDestinos: readonly AvailableDestinoOption[];
  readonly primaryActionMode: MesaPrimaryActionMode;
  readonly secondaryLinkMode: MesaSecondaryLinkMode;
}

function upsertById<T extends { id: string }>(
  list: readonly T[],
  item: T,
): T[] {
  const exists = list.some((entry) => entry.id === item.id);
  if (!exists) {
    return [...list, item];
  }
  return list.map((entry) => (entry.id === item.id ? item : entry));
}

function removeById<T extends { id: string }>(
  list: readonly T[],
  id: string,
): T[] {
  return list.filter((entry) => entry.id !== id);
}

export function applyStationSnapshot(
  snapshot: StationStreamSnapshot,
  prev?: MesaStreamState | null,
): MesaStreamState {
  const inferredMultiEtapa = snapshot.etapas.filter((e) => e.ativo).length > 1;
  return {
    mesas: snapshot.mesas,
    filas: snapshot.filas,
    etapas: snapshot.etapas,
    destinos: snapshot.destinos,
    passagensAtivas: snapshot.passagens_ativas,
    passagensPuladas: snapshot.passagens_puladas,
    encaminhadosRecentes: snapshot.encaminhados_recentes,
    swrrScopes: snapshot.swrr_scopes,
    recepcaoAberta: prev?.recepcaoAberta ?? true,
    modoMultiEtapa: prev?.modoMultiEtapa ?? inferredMultiEtapa,
    dicionarioRotulos: prev?.dicionarioRotulos ?? {},
    expedienteStatus: prev?.expedienteStatus ?? 'aberto',
    lastSeq: snapshot.last_seq,
    serverNow: snapshot.server_now,
  };
}

function syncPassagemAcrossLists(
  state: MesaStreamState,
  passagem: PassagemDto,
): Pick<
  MesaStreamState,
  'passagensAtivas' | 'passagensPuladas' | 'encaminhadosRecentes'
> {
  const isAtiva =
    passagem.estado === 'esperando' || passagem.estado === 'em_atendimento';
  const isPulada = passagem.estado === 'pulada';
  const isEncaminhadaEsperando =
    passagem.estado === 'esperando' && passagem.ordem > 1;

  return {
    passagensAtivas: isAtiva
      ? upsertById(state.passagensAtivas, passagem)
      : removeById(state.passagensAtivas, passagem.id),
    passagensPuladas: isPulada
      ? upsertById(state.passagensPuladas, passagem)
      : removeById(state.passagensPuladas, passagem.id),
    encaminhadosRecentes: isEncaminhadaEsperando
      ? upsertById(state.encaminhadosRecentes, passagem)
      : removeById(state.encaminhadosRecentes, passagem.id),
  };
}

export function applyStationEvent(
  state: MesaStreamState,
  event: StationStreamEvent,
): MesaStreamState {
  const nextBase = {
    ...state,
    lastSeq: Math.max(state.lastSeq, event.seq),
    serverNow: event.server_now,
  };

  switch (event.type) {
    case 'passagem_created':
    case 'passagem_updated': {
      return {
        ...nextBase,
        ...syncPassagemAcrossLists(state, event.data.passagem),
      };
    }
    case 'mesa_updated': {
      return {
        ...nextBase,
        mesas: upsertById(state.mesas, event.data.mesa),
      };
    }
    case 'fila_updated': {
      return {
        ...nextBase,
        filas: upsertById(state.filas, event.data.fila),
      };
    }
    case 'etapa_destino_updated': {
      const inferredMulti = event.data.etapas.filter((e) => e.ativo).length > 1;
      return {
        ...nextBase,
        etapas: event.data.etapas,
        destinos: event.data.destinos,
        modoMultiEtapa: state.modoMultiEtapa || inferredMulti,
      };
    }
    case 'unit_config_updated': {
      return {
        ...nextBase,
        recepcaoAberta: event.data.recepcao_aberta,
        modoMultiEtapa: event.data.modo_multi_etapa,
        dicionarioRotulos: event.data.dicionario_rotulos,
      };
    }
    case 'expediente_status_changed': {
      return {
        ...nextBase,
        expedienteStatus: event.data.status,
        recepcaoAberta: event.data.recepcao_aberta,
      };
    }
    case 'device_revoked':
      return nextBase;
  }
}

function extractNumeroSequencial(codigo: string): number {
  const match = /(\d+)$/.exec(codigo);
  if (!match || !match[1]) {
    return 0;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function buildDomainProjectionState(
  state: MesaStreamState,
  mesa: MesaDto,
): UnidadeOperacionalState {
  const senhasMap = new Map<string, Senha>();
  const passagens: Passagem[] = state.passagensAtivas.map((p) => {
    if (!senhasMap.has(p.senha_id)) {
      senhasMap.set(p.senha_id, {
        id: p.senha_id,
        unidade_id: p.unidade_id,
        expediente_id: p.expediente_id,
        fila_id: p.fila_id,
        codigo: p.codigo,
        numero_sequencial: extractNumeroSequencial(p.codigo),
        peso_herdado: p.peso_herdado,
        emitida_em: p.entrada_em,
      });
    }
    return {
      id: p.id,
      unidade_id: p.unidade_id,
      expediente_id: p.expediente_id,
      senha_id: p.senha_id,
      fila_id: p.fila_id,
      etapa_id: p.etapa_id,
      destino_id: p.destino_id,
      ordem: p.ordem,
      estado: p.estado,
      mesa_id: p.mesa_id,
      atendente_id: p.atendente_id,
      sla_minutos_aplicado: p.sla_minutos_aplicado,
      estourou_sla: p.estourou_sla,
      entrada_em: p.entrada_em,
      chamada_em: p.chamada_em,
      finalizada_em: p.finalizada_em,
      total_chamadas: p.total_chamadas,
      ultima_chamada_em: p.ultima_chamada_em,
    };
  });

  return {
    unidade_id: mesa.unidade_id,
    recepcao_aberta: state.recepcaoAberta,
    modo_multi_etapa: state.modoMultiEtapa,
    expediente: {
      id: passagens[0]?.expediente_id ?? mesa.unidade_id,
      unidade_id: mesa.unidade_id,
      data_operacional: state.serverNow.slice(0, 10),
      status: state.expedienteStatus,
      aberto_em: state.serverNow,
      encerrado_em: null,
      encerrado_por: null,
    },
    etapas: [...state.etapas],
    destinos: [...state.destinos],
    filas: [...state.filas],
    mesas: state.mesas.map((m) => ({
      id: m.id,
      unidade_id: m.unidade_id,
      etapa_id: m.etapa_id,
      destino_id: m.destino_id,
      nome: m.nome,
      status: m.status,
      atendente_atual_id: m.atendente_atual_id,
      fila_ids: [...m.fila_ids],
      ativo: m.ativo,
    })),
    senhas: [...senhasMap.values()],
    passagens,
    swrr_scopes: state.swrrScopes.map((s) => ({
      escopo_tipo: s.escopo_tipo,
      escopo_id: s.escopo_id,
      saldos: { ...s.saldos_json },
    })),
    contadores_por_fila: {},
  };
}

export function projectProximosNaFila(
  state: MesaStreamState,
  mesaId: string,
  serverNowIso: string,
  limit = 8,
): ProximoFilaViewItem[] {
  const mesa = state.mesas.find((m) => m.id === mesaId);
  if (!mesa) {
    return [];
  }
  const domainState = buildDomainProjectionState(state, mesa);
  const projected = projetarProximosNaFila(domainState, mesaId, serverNowIso, limit);
  const filasById = new Map(state.filas.map((f) => [f.id, f]));
  const passagensById = new Map(state.passagensAtivas.map((p) => [p.id, p]));

  return projected.map((item) => ({
    ...item,
    fila: filasById.get(item.fila_id) ?? null,
    entrada_em: passagensById.get(item.passagem_id)?.entrada_em ?? serverNowIso,
  }));
}

export function selectMesaViewModel(
  state: MesaStreamState,
  mesaId: string,
  serverNowIso: string,
): MesaViewModel | null {
  const mesa = state.mesas.find((m) => m.id === mesaId);
  if (!mesa) {
    return null;
  }

  const etapa = state.etapas.find((e) => e.id === mesa.etapa_id) ?? null;
  const destino = state.destinos.find((d) => d.id === mesa.destino_id) ?? null;
  const activePassagem =
    state.passagensAtivas.find(
      (p) => p.mesa_id === mesaId && p.estado === 'em_atendimento',
    ) ?? null;
  const activeFila = activePassagem
    ? state.filas.find((f) => f.id === activePassagem.fila_id) ?? null
    : null;

  const activeEtapas = [...state.etapas]
    .filter((e) => e.ativo)
    .sort((a, b) => a.ordem - b.ordem);
  const isMultiEtapa = state.modoMultiEtapa || activeEtapas.length > 1;
  const isEtapa2Plus = Boolean(isMultiEtapa && etapa && etapa.ordem >= 2);
  const hasLaterEtapas = Boolean(
    isMultiEtapa && etapa && activeEtapas.some((e) => e.ordem > etapa.ordem),
  );

  const proximos = projectProximosNaFila(state, mesaId, serverNowIso, 8);
  const hasWaitingInScope = proximos.length > 0;

  const puladasEscopo = [...state.passagensPuladas]
    .filter(
      (p) =>
        p.etapa_id === mesa.etapa_id && p.destino_id === mesa.destino_id,
    )
    .sort((a, b) =>
      (b.finalizada_em ?? b.entrada_em).localeCompare(
        a.finalizada_em ?? a.entrada_em,
      ),
    );

  const encaminhados = [...state.encaminhadosRecentes]
    .filter((p) => p.estado === 'esperando' && p.ordem > 1)
    .sort((a, b) => b.entrada_em.localeCompare(a.entrada_em));

  const etapasById = new Map(state.etapas.map((e) => [e.id, e]));
  const availableDestinos: AvailableDestinoOption[] = state.destinos
    .filter((d) => {
      if (!d.ativo || d.id === mesa.destino_id) {
        return false;
      }
      const destEtapa = etapasById.get(d.etapa_id);
      return Boolean(destEtapa && destEtapa.ativo);
    })
    .map((d) => {
      const destEtapa = etapasById.get(d.etapa_id)!;
      const waitingCount = state.passagensAtivas.filter(
        (p) => p.estado === 'esperando' && p.destino_id === d.id,
      ).length;
      return { destino: d, etapa: destEtapa, waitingCount };
    })
    .sort((a, b) => {
      if (a.etapa.ordem !== b.etapa.ordem) {
        return a.etapa.ordem - b.etapa.ordem;
      }
      return a.destino.nome.localeCompare(b.destino.nome);
    });

  let primaryActionMode: MesaPrimaryActionMode = 'call_next';
  let secondaryLinkMode: MesaSecondaryLinkMode = null;

  if (isEtapa2Plus) {
    if (!activePassagem) {
      primaryActionMode = 'call_next';
    } else if (hasLaterEtapas && activeFila?.encaminha_por_padrao) {
      primaryActionMode = 'forward';
      secondaryLinkMode = 'conclude_only';
    } else {
      primaryActionMode = hasWaitingInScope
        ? 'conclude_and_call_next'
        : 'conclude_only';
      secondaryLinkMode =
        availableDestinos.length > 0 ? 'forward_optional' : null;
    }
  } else if (!isMultiEtapa) {
    primaryActionMode = 'call_next';
    secondaryLinkMode = activePassagem ? 'conclude_only' : null;
  } else {
    // Multi-Etapa Etapa 1
    if (!activePassagem) {
      primaryActionMode = 'call_next';
    } else if (activeFila?.encaminha_por_padrao) {
      primaryActionMode = 'forward';
      secondaryLinkMode = 'conclude_only';
    } else {
      primaryActionMode = hasWaitingInScope ? 'call_next' : 'conclude_only';
      secondaryLinkMode =
        availableDestinos.length > 0 ? 'forward_optional' : 'conclude_only';
    }
  }

  return {
    mesa,
    etapa,
    destino,
    activePassagem,
    activeFila,
    isMultiEtapa,
    isEtapa2Plus,
    hasLaterEtapas,
    proximos,
    hasWaitingInScope,
    puladasEscopo,
    encaminhados,
    availableDestinos,
    primaryActionMode,
    secondaryLinkMode,
  };
}

export function formatElapsedDuration(
  startIso: string | null | undefined,
  nowMs: number,
): string {
  if (!startIso) {
    return '00:00';
  }
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs)) {
    return '00:00';
  }
  const elapsedSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const hours = Math.floor(elapsedSec / 3600);
  const mins = Math.floor((elapsedSec % 3600) / 60);
  const secs = elapsedSec % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface RemoteAdminNotice {
  readonly kind: 'forced_pause' | 'attendant_swapped';
  readonly message: string;
}

export function detectRemoteAdminNotice(params: {
  prevState: MesaStreamState;
  nextState: MesaStreamState;
  mesaId: string;
  event: StationStreamEvent;
  localActionInFlight: boolean;
}): RemoteAdminNotice | null {
  const { prevState, nextState, mesaId, event, localActionInFlight } = params;
  if (localActionInFlight) {
    return null;
  }

  const prevMesa = prevState.mesas.find((m) => m.id === mesaId);
  const nextMesa = nextState.mesas.find((m) => m.id === mesaId);
  if (!prevMesa || !nextMesa) {
    return null;
  }

  const prevActive = prevState.passagensAtivas.find(
    (p) => p.mesa_id === mesaId && p.estado === 'em_atendimento',
  );

  if (
    event.type === 'mesa_updated' &&
    event.data.mesa.id === mesaId &&
    prevMesa.status !== 'pausa' &&
    nextMesa.status === 'pausa'
  ) {
    if (!prevActive) {
      return {
        kind: 'forced_pause',
        message: 'Pausa aplicada pela gestão da Unidade.',
      };
    }

    const updatedPrev = nextState.passagensAtivas.find(
      (p) => p.id === prevActive.id,
    );
    if (updatedPrev?.estado === 'esperando' && updatedPrev.mesa_id === null) {
      return {
        kind: 'forced_pause',
        message: `Pausa aplicada pela gestão: a senha ${prevActive.codigo} foi devolvida ao topo da fila.`,
      };
    }

    const forwardedChild = nextState.encaminhadosRecentes.find(
      (p) => p.senha_id === prevActive.senha_id && p.ordem > prevActive.ordem,
    );
    if (forwardedChild) {
      const dest = nextState.destinos.find(
        (d) => d.id === forwardedChild.destino_id,
      );
      return {
        kind: 'forced_pause',
        message: `Pausa aplicada pela gestão: a senha ${prevActive.codigo} foi concluída e encaminhada para ${dest?.nome ?? 'outro destino'}.`,
      };
    }

    return {
      kind: 'forced_pause',
      message: `Pausa aplicada pela gestão: o atendimento da senha ${prevActive.codigo} foi concluído.`,
    };
  }

  if (
    event.type === 'mesa_updated' &&
    event.data.mesa.id === mesaId &&
    prevMesa.atendente_atual_id &&
    nextMesa.atendente_atual_id &&
    prevMesa.atendente_atual_id !== nextMesa.atendente_atual_id
  ) {
    const novoNome = nextMesa.atendente_atual_nome ?? 'outro atendente';
    return {
      kind: 'attendant_swapped',
      message: prevActive
        ? `Atendente alterado pela gestão para ${novoNome}. O atendimento da senha ${prevActive.codigo} continua ativo.`
        : `Atendente alterado pela gestão para ${novoNome}.`,
    };
  }

  return null;
}
