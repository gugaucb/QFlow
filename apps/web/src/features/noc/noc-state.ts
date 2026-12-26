import {
  CURATED_SWATCHES,
  calcularTaxaConclusao,
  calcularTmaSegundos,
  resolverSlaMinutosVigente,
  type CorSwatchKey,
  type ExpedienteStatus,
  type Passagem,
  type QFlowLocale,
} from '@qflow/domain';
import type {
  AlertaOperacionalDto,
  DestinoDto,
  DispositivoStatusDto,
  EtapaDto,
  FilaDto,
  KpiExpedienteDto,
  MesaDto,
  NocStreamEvent,
  NocStreamSnapshot,
  PassagemDto,
  SerieHorariaDto,
  StreamOrganizacaoMeta,
  StreamUnidadeMeta,
} from '@qflow/contracts';
import { getActiveQFlowLocale, i18n } from '../../i18n/index.js';

export type NocTranslateFn = (key: string, options?: Record<string, unknown>) => string;

function getDefaultNocT(): NocTranslateFn {
  return (key, options) => String(i18n.t(`noc:${key}` as never, options as never));
}

export const NOC_CHAMANDO_WINDOW_MS = 5_000;
export const NOC_DEVICE_OFFLINE_THRESHOLD_MS = 45_000;

export type NocEtapaScope = 'all' | string;

export type NocMesaVisualState =
  | 'aberta_livre'
  | 'ocupada'
  | 'chamando'
  | 'pausa'
  | 'fechada';

export interface NocViewState {
  organizacao: StreamOrganizacaoMeta | null;
  unidade: StreamUnidadeMeta | null;
  mesas: MesaDto[];
  filas: FilaDto[];
  etapas: EtapaDto[];
  destinos: DestinoDto[];
  passagensById: Record<string, PassagemDto>;
  hasFullExpedientePassagens: boolean;
  expedienteStatus: ExpedienteStatus;
  rawKpisExpediente: KpiExpedienteDto;
  rawSeriesHorarias: SerieHorariaDto[];
  dispositivosStatus: DispositivoStatusDto[];
  alertasAtivos: AlertaOperacionalDto[];
  callingMesaUntilMs: Record<string, number>;
  recentFlowUntilMs: Record<string, number>;
  lastSeq: number;
  serverNow: string;
}

export interface NocScopedKpis {
  filaAgora: number;
  acimaSla: number;
  emAtendimento: number;
  mesasAbertas: number;
  mesasPausa: number;
  mesasFechadas: number;
  concluidas: number;
  puladas: number;
  tmaSegundos: number | null;
  taxaConclusao: number | null;
  metaTmaMinutos: number | null;
  tmaAcimaMeta: boolean;
}

export interface NocIncidentAlert {
  id: string;
  tipo: 'dispositivo_offline' | 'mesa_pin_travada';
  titulo: string;
  detalhe: string;
  recurso_id: string;
}

export interface NocHourlyPoint {
  hora: string;
  entradas: number;
  concluidas: number;
}

export interface NocFilaDistributionSlice {
  filaId: string;
  nome: string;
  prefixo: string;
  corSwatch: CorSwatchKey;
  corDark: string;
  quantidade: number;
  percentual: number;
}

export interface NocMesaTmaItem {
  mesaId: string;
  mesaNome: string;
  etapaId: string;
  tmaSegundos: number;
  tmaMinutos: number;
  concluidas: number;
  metaTmaMinutos: number | null;
  acimaMeta: boolean;
}

export interface NocTmaByMesaResult {
  items: NocMesaTmaItem[];
  mediaEtapaSegundos: number | null;
  metaTmaMinutos: number | null;
}

export type NocFlowNodeKind = 'entrada' | 'fila' | 'destino' | 'mesa' | 'desfecho';

export interface NocFlowNodeDetail {
  label: string;
  value: string;
  isMono?: boolean;
}

export interface NocFlowNode {
  id: string;
  entityId: string;
  kind: NocFlowNodeKind;
  columnIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  subtitle: string;
  countLabel: string;
  waitingCount?: number;
  accentColor: string;
  slaAlert: boolean;
  tmaAlert: boolean;
  mesaVisualState?: NocMesaVisualState;
  activeSenhaCodigo?: string | null;
  details: readonly NocFlowNodeDetail[];
}

export interface NocFlowEdge {
  id: string;
  fromId: string;
  toId: string;
  path: string;
  strokeColor: string;
  active: boolean;
}

export interface NocFlowColumnHeader {
  index: number;
  label: string;
  x: number;
  width: number;
}

export interface NocFlowGraph {
  columnCount: 4 | 5;
  width: number;
  height: number;
  columns: NocFlowColumnHeader[];
  nodes: NocFlowNode[];
  edges: NocFlowEdge[];
}

const EMPTY_KPIS: KpiExpedienteDto = {
  fila_agora: 0,
  acima_sla: 0,
  em_atendimento: 0,
  mesas_abertas: 0,
  mesas_pausa: 0,
  mesas_fechadas: 0,
  tma_segundos: null,
  taxa_conclusao: null,
};

export function createInitialNocState(
  initialExpedienteStatus: ExpedienteStatus = 'aberto',
): NocViewState {
  return {
    organizacao: null,
    unidade: null,
    mesas: [],
    filas: [],
    etapas: [],
    destinos: [],
    passagensById: {},
    hasFullExpedientePassagens: false,
    expedienteStatus: initialExpedienteStatus,
    rawKpisExpediente: EMPTY_KPIS,
    rawSeriesHorarias: [],
    dispositivosStatus: [],
    alertasAtivos: [],
    callingMesaUntilMs: {},
    recentFlowUntilMs: {},
    lastSeq: 0,
    serverNow: new Date().toISOString(),
  };
}

function toDomainPassagens(passagens: readonly PassagemDto[]): Passagem[] {
  return passagens.map((p) => ({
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
  }));
}

function upsertById<T extends { id: string }>(
  list: readonly T[],
  item: T,
): T[] {
  const idx = list.findIndex((entry) => entry.id === item.id);
  if (idx === -1) {
    return [...list, item];
  }
  const next = [...list];
  next[idx] = item;
  return next;
}

export function applyNocSnapshot(
  _prev: NocViewState,
  snapshot: NocStreamSnapshot,
): NocViewState {
  const sourcePassagens =
    snapshot.passagens_expediente ?? snapshot.passagens_ativas;
  const passagensById: Record<string, PassagemDto> = {};
  const callingMesaUntilMs: Record<string, number> = {};
  const serverNowMs = Date.parse(snapshot.server_now);

  for (const p of sourcePassagens) {
    passagensById[p.id] = p;
    if (p.estado === 'em_atendimento' && p.mesa_id) {
      const callIso = p.ultima_chamada_em ?? p.chamada_em;
      if (callIso && !Number.isNaN(serverNowMs)) {
        const callMs = Date.parse(callIso);
        if (!Number.isNaN(callMs)) {
          const remaining = NOC_CHAMANDO_WINDOW_MS - (serverNowMs - callMs);
          if (remaining > 0) {
            callingMesaUntilMs[p.mesa_id] = serverNowMs + remaining;
          }
        }
      }
    }
  }

  return {
    organizacao: snapshot.organizacao ?? null,
    unidade: snapshot.unidade ?? null,
    mesas: [...snapshot.mesas],
    filas: [...snapshot.filas],
    etapas: [...snapshot.etapas],
    destinos: [...snapshot.destinos],
    passagensById,
    hasFullExpedientePassagens: Array.isArray(snapshot.passagens_expediente),
    expedienteStatus: snapshot.expediente_status ?? 'aberto',
    rawKpisExpediente: snapshot.kpis_expediente,
    rawSeriesHorarias: [...snapshot.series_horarias],
    dispositivosStatus: [...snapshot.dispositivos_status],
    alertasAtivos: [...snapshot.alertas_ativos],
    callingMesaUntilMs,
    recentFlowUntilMs: {},
    lastSeq: snapshot.last_seq,
    serverNow: snapshot.server_now,
  };
}

export function applyNocEvent(
  state: NocViewState,
  event: NocStreamEvent,
): NocViewState {
  const nowMs = Date.parse(event.server_now);
  const safeNowMs = Number.isNaN(nowMs) ? Date.now() : nowMs;
  const base: NocViewState = {
    ...state,
    lastSeq: Math.max(state.lastSeq, event.seq),
    serverNow: event.server_now,
  };

  switch (event.type) {
    case 'passagem_created': {
      const p = event.data.passagem;
      return {
        ...base,
        passagensById: { ...state.passagensById, [p.id]: p },
        recentFlowUntilMs: {
          ...state.recentFlowUntilMs,
          [`entrada->fila:${p.fila_id}`]: safeNowMs + NOC_CHAMANDO_WINDOW_MS,
        },
      };
    }

    case 'passagem_updated': {
      const p = event.data.passagem;
      const prev = state.passagensById[p.id];
      const nextCalling = { ...state.callingMesaUntilMs };
      const nextFlow = { ...state.recentFlowUntilMs };

      if (p.estado === 'em_atendimento' && p.mesa_id) {
        const callChanged =
          !prev ||
          prev.estado !== 'em_atendimento' ||
          prev.total_chamadas !== p.total_chamadas ||
          prev.ultima_chamada_em !== p.ultima_chamada_em;
        if (callChanged) {
          nextCalling[p.mesa_id] = safeNowMs + NOC_CHAMANDO_WINDOW_MS;
          nextFlow[`fila:${p.fila_id}->mesa:${p.mesa_id}`] =
            safeNowMs + NOC_CHAMANDO_WINDOW_MS;
          nextFlow[`destino:${p.destino_id}->mesa:${p.mesa_id}`] =
            safeNowMs + NOC_CHAMANDO_WINDOW_MS;
        }
      } else if (p.mesa_id && (p.estado === 'concluida' || p.estado === 'pulada')) {
        delete nextCalling[p.mesa_id];
        nextFlow[`mesa:${p.mesa_id}->desfecho:${p.estado === 'concluida' ? 'concluidas' : 'puladas'}`] =
          safeNowMs + NOC_CHAMANDO_WINDOW_MS;
      }

      return {
        ...base,
        passagensById: { ...state.passagensById, [p.id]: p },
        callingMesaUntilMs: nextCalling,
        recentFlowUntilMs: nextFlow,
      };
    }

    case 'mesa_updated':
      return {
        ...base,
        mesas: upsertById(state.mesas, event.data.mesa),
      };

    case 'fila_updated':
      return {
        ...base,
        filas: upsertById(state.filas, event.data.fila),
      };

    case 'kpis_updated':
      return {
        ...base,
        rawKpisExpediente: event.data.kpis_expediente,
        rawSeriesHorarias: [...event.data.series_horarias],
      };

    case 'device_status_changed': {
      const nextItem = event.data;
      const idx = state.dispositivosStatus.findIndex(
        (d) => d.dispositivo_id === nextItem.dispositivo_id,
      );
      const nextDevices =
        idx === -1
          ? [...state.dispositivosStatus, nextItem]
          : state.dispositivosStatus.map((d, i) => (i === idx ? nextItem : d));
      const filteredAlerts = state.alertasAtivos.filter(
        (a) =>
          !(
            a.tipo === 'dispositivo_offline' &&
            a.recurso_id === nextItem.dispositivo_id
          ),
      );
      return {
        ...base,
        dispositivosStatus: nextDevices,
        alertasAtivos: filteredAlerts,
      };
    }

    case 'pin_lockout_changed': {
      const { mesa_id, pin_bloqueada_ate } = event.data;
      const nextMesas = state.mesas.map((m) =>
        m.id === mesa_id ? { ...m, pin_bloqueada_ate } : m,
      );
      const filteredAlerts = state.alertasAtivos.filter(
        (a) => !(a.tipo === 'mesa_pin_travada' && a.recurso_id === mesa_id),
      );
      return {
        ...base,
        mesas: nextMesas,
        alertasAtivos: filteredAlerts,
      };
    }

    case 'expediente_status_changed':
      return {
        ...base,
        expedienteStatus: event.data.status,
      };

    case 'device_revoked':
      return base;
  }
}

export function selectNocMesaVisualState(
  mesa: MesaDto,
  activePassagem: PassagemDto | undefined,
  callingUntilMs: number | undefined,
  nowMs: number,
): NocMesaVisualState {
  if (mesa.status === 'fechada') {
    return 'fechada';
  }
  if (mesa.status === 'pausa') {
    return 'pausa';
  }
  if (activePassagem) {
    if (callingUntilMs !== undefined && callingUntilMs > nowMs) {
      return 'chamando';
    }
    return 'ocupada';
  }
  return 'aberta_livre';
}

export function selectNocHeaderIncidents(
  state: NocViewState,
  nowMs: number,
  t: NocTranslateFn = getDefaultNocT(),
): NocIncidentAlert[] {
  const byKey = new Map<string, NocIncidentAlert>();

  for (const d of state.dispositivosStatus) {
    const hbMs = d.ultimo_heartbeat_em ? Date.parse(d.ultimo_heartbeat_em) : NaN;
    const staleHeartbeat =
      !Number.isNaN(hbMs) && nowMs - hbMs > NOC_DEVICE_OFFLINE_THRESHOLD_MS;
    if (!d.online || staleHeartbeat) {
      byKey.set(`dispositivo_offline:${d.dispositivo_id}`, {
        id: `dispositivo_offline:${d.dispositivo_id}`,
        tipo: 'dispositivo_offline',
        titulo: t('incidents.deviceOfflineTitle', { name: d.apelido }),
        detalhe: t('incidents.deviceOfflineDetail', { type: d.tipo }),
        recurso_id: d.dispositivo_id,
      });
    }
  }

  for (const m of state.mesas) {
    if (!m.ativo || !m.pin_bloqueada_ate) {
      continue;
    }
    const lockUntilMs = Date.parse(m.pin_bloqueada_ate);
    if (!Number.isNaN(lockUntilMs) && lockUntilMs > nowMs) {
      byKey.set(`mesa_pin_travada:${m.id}`, {
        id: `mesa_pin_travada:${m.id}`,
        tipo: 'mesa_pin_travada',
        titulo: t('incidents.pinLockedTitle', { name: m.nome }),
        detalhe: t('incidents.pinLockedDetail'),
        recurso_id: m.id,
      });
    }
  }

  // Fallback for alerts emitted directly on snapshot when dispositivos_status/mesas match
  for (const alert of state.alertasAtivos) {
    if (
      alert.tipo === 'dispositivo_offline' ||
      alert.tipo === 'mesa_pin_travada'
    ) {
      const key = `${alert.tipo}:${alert.recurso_id}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          id: alert.id,
          tipo: alert.tipo,
          titulo: alert.titulo,
          detalhe: alert.detalhe,
          recurso_id: alert.recurso_id,
        });
      }
    }
  }

  return Array.from(byKey.values());
}

function isPassagemSlaExceeded(
  passagem: PassagemDto,
  etapasById: Map<string, EtapaDto>,
  filasById: Map<string, FilaDto>,
  destinosById: Map<string, DestinoDto>,
  nowMs: number,
): boolean {
  if (passagem.estado !== 'esperando') {
    return false;
  }
  const etapa = etapasById.get(passagem.etapa_id);
  const fila = filasById.get(passagem.fila_id);
  const destino = destinosById.get(passagem.destino_id);
  if (!etapa || !fila || !destino) {
    return false;
  }
  const slaMinutos = resolverSlaMinutosVigente(etapa, fila, destino);
  if (slaMinutos === null) {
    return false;
  }
  const entradaMs = Date.parse(passagem.entrada_em);
  if (Number.isNaN(entradaMs)) {
    return false;
  }
  return nowMs - entradaMs >= slaMinutos * 60_000;
}

function getScopedPassagens(
  state: NocViewState,
  selectedEtapaId: NocEtapaScope,
): PassagemDto[] {
  const all = Object.values(state.passagensById);
  if (selectedEtapaId === 'all') {
    return all;
  }
  return all.filter((p) => p.etapa_id === selectedEtapaId);
}

function resolveScopeMetaTma(
  state: NocViewState,
  selectedEtapaId: NocEtapaScope,
): number | null {
  if (selectedEtapaId !== 'all') {
    return state.etapas.find((e) => e.id === selectedEtapaId)?.meta_tma_minutos ?? null;
  }
  const activeEtapas = state.etapas.filter((e) => e.ativo);
  if (activeEtapas.length === 1) {
    return activeEtapas[0]!.meta_tma_minutos;
  }
  return null;
}

export function selectNocScopedKpis(
  state: NocViewState,
  selectedEtapaId: NocEtapaScope,
  nowMs: number,
): NocScopedKpis {
  const etapasById = new Map(state.etapas.map((e) => [e.id, e]));
  const filasById = new Map(state.filas.map((f) => [f.id, f]));
  const destinosById = new Map(state.destinos.map((d) => [d.id, d]));

  const scopedPassagens = getScopedPassagens(state, selectedEtapaId);
  const scopedMesas = state.mesas.filter(
    (m) =>
      m.ativo && (selectedEtapaId === 'all' || m.etapa_id === selectedEtapaId),
  );

  let filaAgora = 0;
  let acimaSla = 0;
  let emAtendimento = 0;
  let concluidas = 0;
  let puladas = 0;

  for (const p of scopedPassagens) {
    if (p.estado === 'esperando') {
      filaAgora += 1;
      if (isPassagemSlaExceeded(p, etapasById, filasById, destinosById, nowMs)) {
        acimaSla += 1;
      }
    } else if (p.estado === 'em_atendimento') {
      emAtendimento += 1;
    } else if (p.estado === 'concluida') {
      concluidas += 1;
    } else if (p.estado === 'pulada') {
      puladas += 1;
    }
  }

  let mesasAbertas = 0;
  let mesasPausa = 0;
  let mesasFechadas = 0;
  for (const m of scopedMesas) {
    if (m.status === 'aberta') mesasAbertas += 1;
    else if (m.status === 'pausa') mesasPausa += 1;
    else mesasFechadas += 1;
  }

  const domainPassagens = toDomainPassagens(scopedPassagens);
  const computedTma = calcularTmaSegundos(domainPassagens);
  const computedRate = calcularTaxaConclusao(domainPassagens);

  const useRawFallback =
    selectedEtapaId === 'all' && !state.hasFullExpedientePassagens;
  const tmaSegundos = useRawFallback
    ? (computedTma ?? state.rawKpisExpediente.tma_segundos)
    : computedTma;
  const taxaConclusao = useRawFallback
    ? (computedRate ?? state.rawKpisExpediente.taxa_conclusao)
    : computedRate;

  const metaTmaMinutos = resolveScopeMetaTma(state, selectedEtapaId);
  const tmaAcimaMeta =
    metaTmaMinutos !== null &&
    tmaSegundos !== null &&
    tmaSegundos > metaTmaMinutos * 60;

  return {
    filaAgora,
    acimaSla,
    emAtendimento,
    mesasAbertas,
    mesasPausa,
    mesasFechadas,
    concluidas,
    puladas,
    tmaSegundos,
    taxaConclusao,
    metaTmaMinutos,
    tmaAcimaMeta,
  };
}

function formatHourBucket(iso: string, timeZone = 'UTC'): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    });
    const hour = formatter.format(new Date(iso)).padStart(2, '0');
    return `${hour}:00`;
  } catch {
    return `${iso.slice(11, 13)}:00`;
  }
}

export function selectNocHourlySeries(
  state: NocViewState,
  selectedEtapaId: NocEtapaScope,
  timeZone = 'UTC',
): NocHourlyPoint[] {
  if (selectedEtapaId === 'all' && !state.hasFullExpedientePassagens) {
    return [...state.rawSeriesHorarias].sort((a, b) =>
      a.hora.localeCompare(b.hora),
    );
  }

  const scopedPassagens = getScopedPassagens(state, selectedEtapaId);
  const buckets = new Map<string, { entradas: number; concluidas: number }>();

  for (const p of scopedPassagens) {
    if (selectedEtapaId !== 'all' || p.ordem === 1) {
      const entradaHora = formatHourBucket(p.entrada_em, timeZone);
      const entry = buckets.get(entradaHora) ?? { entradas: 0, concluidas: 0 };
      entry.entradas += 1;
      buckets.set(entradaHora, entry);
    }

    if (p.estado === 'concluida' && p.finalizada_em) {
      const doneHora = formatHourBucket(p.finalizada_em, timeZone);
      const entry = buckets.get(doneHora) ?? { entradas: 0, concluidas: 0 };
      entry.concluidas += 1;
      buckets.set(doneHora, entry);
    }
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([hora, counts]) => ({
      hora,
      entradas: counts.entradas,
      concluidas: counts.concluidas,
    }));
}

export function selectNocFilaDistribution(
  state: NocViewState,
  selectedEtapaId: NocEtapaScope,
): NocFilaDistributionSlice[] {
  const scopedPassagens = getScopedPassagens(state, selectedEtapaId);
  const countsByFila = new Map<string, number>();

  for (const p of scopedPassagens) {
    if (p.estado === 'expirada') {
      continue;
    }
    if (selectedEtapaId === 'all' && p.ordem > 1) {
      // Count each Senha once across the unit in 'all' view
      continue;
    }
    countsByFila.set(p.fila_id, (countsByFila.get(p.fila_id) ?? 0) + 1);
  }

  const total = Array.from(countsByFila.values()).reduce(
    (acc, val) => acc + val,
    0,
  );
  if (total === 0) {
    return [];
  }

  const slices: NocFilaDistributionSlice[] = [];
  for (const fila of state.filas) {
    const qty = countsByFila.get(fila.id) ?? 0;
    if (qty <= 0) {
      continue;
    }
    const swatch = CURATED_SWATCHES[fila.cor_swatch] ?? CURATED_SWATCHES.emerald;
    slices.push({
      filaId: fila.id,
      nome: fila.nome,
      prefixo: fila.prefixo,
      corSwatch: fila.cor_swatch,
      corDark: swatch.dark_accent,
      quantidade: qty,
      percentual: Math.round((qty / total) * 100),
    });
  }

  return slices.sort((a, b) => b.quantidade - a.quantidade);
}

/**
 * Computes TMA by Mesa strictly against `etapas.meta_tma_minutos` (never `sla_minutos`).
 */
export function selectNocTmaByMesa(
  state: NocViewState,
  selectedEtapaId: NocEtapaScope,
): NocTmaByMesaResult {
  const etapasById = new Map(state.etapas.map((e) => [e.id, e]));
  const scopedPassagens = getScopedPassagens(state, selectedEtapaId);
  const scopedMesas = state.mesas.filter(
    (m) =>
      m.ativo && (selectedEtapaId === 'all' || m.etapa_id === selectedEtapaId),
  );

  const items: NocMesaTmaItem[] = [];
  for (const mesa of scopedMesas) {
    const mesaPassagens = scopedPassagens.filter(
      (p) => p.mesa_id === mesa.id && p.estado === 'concluida',
    );
    const tmaSegundos = calcularTmaSegundos(toDomainPassagens(mesaPassagens));
    if (tmaSegundos === null) {
      continue;
    }
    const etapaMeta = etapasById.get(mesa.etapa_id)?.meta_tma_minutos ?? null;
    items.push({
      mesaId: mesa.id,
      mesaNome: mesa.nome,
      etapaId: mesa.etapa_id,
      tmaSegundos,
      tmaMinutos: Number((tmaSegundos / 60).toFixed(2)),
      concluidas: mesaPassagens.length,
      metaTmaMinutos: etapaMeta,
      acimaMeta: etapaMeta !== null && tmaSegundos > etapaMeta * 60,
    });
  }

  const mediaEtapaSegundos = calcularTmaSegundos(
    toDomainPassagens(scopedPassagens),
  );
  const metaTmaMinutos = resolveScopeMetaTma(state, selectedEtapaId);

  return {
    items,
    mediaEtapaSegundos,
    metaTmaMinutos,
  };
}

function computeMesaTmaAndAlert(
  mesa: MesaDto,
  etapa: EtapaDto | undefined,
  mesaPassagens: readonly PassagemDto[],
  activePassagem: PassagemDto | undefined,
  nowMs: number,
): { tmaSegundos: number | null; tmaAlert: boolean } {
  const completed = mesaPassagens.filter((p) => p.estado === 'concluida');
  const tmaSegundos = calcularTmaSegundos(toDomainPassagens(completed));
  const metaMin = etapa?.meta_tma_minutos ?? null;

  let activeElapsedSec: number | null = null;
  if (activePassagem?.chamada_em) {
    const startMs = Date.parse(activePassagem.chamada_em);
    if (!Number.isNaN(startMs) && nowMs >= startMs) {
      activeElapsedSec = Math.floor((nowMs - startMs) / 1000);
    }
  }

  const tmaAlert =
    metaMin !== null &&
    ((tmaSegundos !== null && tmaSegundos > metaMin * 60) ||
      (activeElapsedSec !== null && activeElapsedSec > metaMin * 60));

  return { tmaSegundos, tmaAlert };
}

function buildCubicBezierPath(from: NocFlowNode, to: NocFlowNode): string {
  // When connecting nodes stacked in the same column (e.g. Etapa 2+ Destino -> Mesa),
  // arc smoothly through the left inter-column gutter rather than backward through cards.
  if (from.columnIndex === to.columnIndex) {
    const x1 = from.x;
    const y1 = from.y + from.height / 2;
    const x2 = to.x;
    const y2 = to.y + to.height / 2;
    return `M ${x1} ${y1} C ${x1 - 24} ${y1}, ${x2 - 24} ${y2}, ${x2} ${y2}`;
  }
  const x1 = from.x + from.width;
  const y1 = from.y + from.height / 2;
  const x2 = to.x;
  const y2 = to.y + to.height / 2;
  const dx = Math.max(24, (x2 - x1) * 0.5);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function mesaStateLabel(
  visualState: NocMesaVisualState,
  t: NocTranslateFn,
): string {
  return t(`flow.mesaState.${visualState}`);
}

function mesaStateStroke(
  visualState: NocMesaVisualState,
  tmaAlert: boolean,
): string {
  if (tmaAlert) {
    return '#f59e0b';
  }
  switch (visualState) {
    case 'chamando':
      return '#34d399';
    case 'ocupada':
      return '#93c5fd';
    case 'aberta_livre':
      return '#52525b';
    case 'pausa':
      return '#a1a7b3';
    case 'fechada':
      return '#3f3f46';
  }
}

function buildDestinoFlowNode(params: {
  destino: DestinoDto;
  columnIndex: number;
  x: number;
  width: number;
  allPassagens: readonly PassagemDto[];
  etapasById: Map<string, EtapaDto>;
  filasById: Map<string, FilaDto>;
  destinosById: Map<string, DestinoDto>;
  nowMs: number;
  t: NocTranslateFn;
}): NocFlowNode {
  const {
    destino,
    columnIndex,
    x,
    width,
    allPassagens,
    etapasById,
    filasById,
    destinosById,
    nowMs,
    t,
  } = params;
  const waiting = allPassagens.filter(
    (p) => p.destino_id === destino.id && p.estado === 'esperando',
  );
  const blown = waiting.filter((p) =>
    isPassagemSlaExceeded(p, etapasById, filasById, destinosById, nowMs),
  );
  const slaAlert = destino.sla_minutos !== null && blown.length > 0;
  return {
    id: `destino:${destino.id}`,
    entityId: destino.id,
    kind: 'destino',
    columnIndex,
    x,
    y: 0,
    width,
    height: 70,
    title: destino.nome,
    subtitle: slaAlert
      ? t('flow.nodes.slaExceeded', { count: blown.length })
      : destino.sla_minutos !== null
        ? t('flow.nodes.slaMinutes', { minutes: destino.sla_minutos })
        : t('flow.nodes.noSla'),
    countLabel: t('flow.nodes.waitingShort', { count: waiting.length }),
    waitingCount: waiting.length,
    accentColor: slaAlert ? '#f59e0b' : '#2dd4bf',
    slaAlert,
    tmaAlert: false,
    details: [
      { label: t('flow.details.destination'), value: destino.nome },
      { label: t('flow.details.waiting'), value: String(waiting.length) },
      {
        label: t('flow.details.configuredSla'),
        value:
          destino.sla_minutos !== null
            ? t('charts.tma.minutesShort', { value: destino.sla_minutos })
            : t('flow.nodes.noSla'),
      },
      { label: t('flow.details.overSla'), value: String(blown.length) },
    ],
  };
}

function buildMesaFlowNode(params: {
  mesa: MesaDto;
  columnIndex: number;
  x: number;
  width: number;
  allPassagens: readonly PassagemDto[];
  activeByMesa: Map<string, PassagemDto>;
  etapasById: Map<string, EtapaDto>;
  callingMesaUntilMs: Record<string, number>;
  nowMs: number;
  t: NocTranslateFn;
}): NocFlowNode {
  const {
    mesa,
    columnIndex,
    x,
    width,
    allPassagens,
    activeByMesa,
    etapasById,
    callingMesaUntilMs,
    nowMs,
    t,
  } = params;
  const activeP = activeByMesa.get(mesa.id);
  const visualState = selectNocMesaVisualState(
    mesa,
    activeP,
    callingMesaUntilMs[mesa.id],
    nowMs,
  );
  const mesaEtapa = etapasById.get(mesa.etapa_id);
  const mesaPassagens = allPassagens.filter((p) => p.mesa_id === mesa.id);
  const { tmaSegundos, tmaAlert } = computeMesaTmaAndAlert(
    mesa,
    mesaEtapa,
    mesaPassagens,
    activeP,
    nowMs,
  );

  return {
    id: `mesa:${mesa.id}`,
    entityId: mesa.id,
    kind: 'mesa',
    columnIndex,
    x,
    y: 0,
    width,
    height: 70,
    title: mesa.nome,
    subtitle: tmaAlert
      ? t('flow.nodes.tmaAboveTarget')
      : mesaStateLabel(visualState, t),
    countLabel: activeP
      ? activeP.codigo
      : (mesa.atendente_atual_nome ?? t('flow.nodes.available')),
    accentColor: mesaStateStroke(visualState, tmaAlert),
    slaAlert: false,
    tmaAlert,
    mesaVisualState: visualState,
    activeSenhaCodigo: activeP?.codigo ?? null,
    details: [
      { label: t('flow.details.counter'), value: mesa.nome },
      { label: t('flow.details.state'), value: mesaStateLabel(visualState, t) },
      {
        label: t('flow.details.attendant'),
        value: mesa.atendente_atual_nome ?? t('flow.details.noAttendant'),
      },
      {
        label: t('flow.details.activeTicket'),
        value: activeP ? activeP.codigo : t('flow.details.none'),
        isMono: true,
      },
      { label: t('flow.details.counterTma'), value: formatNocDuration(tmaSegundos, t) },
      {
        label: t('flow.details.stageTmaTarget'),
        value:
          mesaEtapa?.meta_tma_minutos !== null &&
          mesaEtapa?.meta_tma_minutos !== undefined
            ? t('charts.tma.minutesShort', { value: mesaEtapa.meta_tma_minutos })
            : t('flow.details.noTarget'),
      },
    ],
  };
}

export function buildNocFlowGraph(
  state: NocViewState,
  selectedEtapaId: NocEtapaScope,
  nowMs: number,
  t: NocTranslateFn = getDefaultNocT(),
): NocFlowGraph {
  const activeEtapas = [...state.etapas]
    .filter((e) => e.ativo)
    .sort((a, b) => a.ordem - b.ordem);
  const etapasById = new Map(state.etapas.map((e) => [e.id, e]));
  const filasById = new Map(state.filas.map((f) => [f.id, f]));
  const destinosById = new Map(state.destinos.map((d) => [d.id, d]));
  const mesasById = new Map(state.mesas.map((m) => [m.id, m]));
  const allPassagens = Object.values(state.passagensById);

  const isMultiAll = activeEtapas.length > 1 && selectedEtapaId === 'all';
  const columnCount: 4 | 5 = isMultiAll ? 5 : 4;

  const targetEtapa =
    selectedEtapaId !== 'all'
      ? (activeEtapas.find((e) => e.id === selectedEtapaId) ?? activeEtapas[0])
      : activeEtapas[0];
  const isEtapa2PlusOnly =
    !isMultiAll && targetEtapa !== undefined && targetEtapa.ordem >= 2;

  const width = isMultiAll ? 1120 : 920;
  const colWidth = 196;
  const colGap = (width - 32 - columnCount * colWidth) / (columnCount - 1);

  const colX = (idx: number) => Math.round(16 + idx * (colWidth + colGap));

  const headerLabels: string[] = isMultiAll
    ? [
        t('flow.columns.entry'),
        t('flow.columns.queues'),
        t('flow.columns.countersStage1'),
        t('flow.columns.stage2Plus'),
        t('flow.columns.outcome'),
      ]
    : isEtapa2PlusOnly
      ? [
          t('flow.columns.forwarded'),
          t('flow.columns.destinations'),
          t('flow.columns.counters'),
          t('flow.columns.outcome'),
        ]
      : [
          t('flow.columns.entry'),
          t('flow.columns.queues'),
          t('flow.columns.counters'),
          t('flow.columns.outcome'),
        ];

  const columns: NocFlowColumnHeader[] = headerLabels.map((label, index) => ({
    index,
    label,
    x: colX(index),
    width: colWidth,
  }));

  const nodesByCol: NocFlowNode[][] = Array.from(
    { length: columnCount },
    () => [],
  );

  const scopedPassagens = getScopedPassagens(state, selectedEtapaId);
  const activeByMesa = new Map<string, PassagemDto>();
  for (const p of allPassagens) {
    if (p.estado === 'em_atendimento' && p.mesa_id) {
      activeByMesa.set(p.mesa_id, p);
    }
  }

  // Column 0: Entrada / Encaminhadas
  const totalWaiting = scopedPassagens.filter((p) => p.estado === 'esperando').length;
  const totalActive = scopedPassagens.filter(
    (p) => p.estado === 'em_atendimento',
  ).length;
  const totalEntered = scopedPassagens.filter(
    (p) => selectedEtapaId !== 'all' || p.ordem === 1,
  ).length;

  nodesByCol[0]!.push({
    id: 'entrada',
    entityId: 'entrada',
    kind: 'entrada',
    columnIndex: 0,
    x: colX(0),
    y: 0,
    width: colWidth,
    height: 74,
    title: isEtapa2PlusOnly
      ? t('flow.nodes.forwardedTitle')
      : t('flow.nodes.entryTitle'),
    subtitle: t('flow.nodes.inServiceDay', { count: totalEntered }),
    countLabel: t('flow.nodes.waitingTotal', { count: totalWaiting }),
    waitingCount: totalWaiting,
    accentColor: '#93c5fd',
    slaAlert: false,
    tmaAlert: false,
    details: [
      { label: t('flow.details.visitsInScope'), value: String(totalEntered) },
      { label: t('flow.details.waitingNow'), value: String(totalWaiting) },
      { label: t('flow.details.inServiceNow'), value: String(totalActive) },
    ],
  });

  // Column 1: Filas (Etapa 1 / Single / Multi) OR Destinos (when Etapa 2+ filtered)
  const etapa1 = activeEtapas[0];
  if (isEtapa2PlusOnly && targetEtapa) {
    const etapaDestinos = state.destinos.filter(
      (d) => d.ativo && d.etapa_id === targetEtapa.id,
    );
    for (const dest of etapaDestinos) {
      nodesByCol[1]!.push(
        buildDestinoFlowNode({
          destino: dest,
          columnIndex: 1,
          x: colX(1),
          width: colWidth,
          allPassagens,
          etapasById,
          filasById,
          destinosById,
          nowMs,
          t,
        }),
      );
    }
  } else {
    const activeFilas = [...state.filas]
      .filter((f) => f.ativo)
      .sort((a, b) => b.peso - a.peso || a.prefixo.localeCompare(b.prefixo));

    for (const fila of activeFilas) {
      const waiting = allPassagens.filter(
        (p) =>
          p.fila_id === fila.id &&
          p.estado === 'esperando' &&
          (etapa1 ? p.etapa_id === etapa1.id : true),
      );
      const blown = waiting.filter((p) =>
        isPassagemSlaExceeded(p, etapasById, filasById, destinosById, nowMs),
      );
      const slaAlert = fila.sla_minutos !== null && blown.length > 0;
      const swatch =
        CURATED_SWATCHES[fila.cor_swatch] ?? CURATED_SWATCHES.emerald;

      nodesByCol[1]!.push({
        id: `fila:${fila.id}`,
        entityId: fila.id,
        kind: 'fila',
        columnIndex: 1,
        x: colX(1),
        y: 0,
        width: colWidth,
        height: 70,
        title: `${fila.prefixo} · ${fila.nome}`,
        subtitle: slaAlert
          ? t('flow.nodes.slaExceeded', { count: blown.length })
          : fila.sla_minutos !== null
            ? t('flow.nodes.slaMinutes', { minutes: fila.sla_minutos })
            : t('flow.nodes.noSla'),
        countLabel: t('flow.nodes.waitingShort', { count: waiting.length }),
        waitingCount: waiting.length,
        accentColor: slaAlert ? '#f59e0b' : swatch.dark_accent,
        slaAlert,
        tmaAlert: false,
        details: [
          { label: t('flow.details.queue'), value: `${fila.prefixo} - ${fila.nome}` },
          { label: t('flow.details.waiting'), value: String(waiting.length) },
          {
            label: t('flow.details.configuredSla'),
            value:
              fila.sla_minutos !== null
                ? t('charts.tma.minutesShort', { value: fila.sla_minutos })
                : t('flow.nodes.noSla'),
          },
          { label: t('flow.details.overSla'), value: String(blown.length) },
        ],
      });
    }
  }

  // Column 2: Mesas (either Etapa 1 in Multi-Etapa, or Mesas of targetEtapa in 4-col mode)
  const col2Etapa = isMultiAll ? etapa1 : targetEtapa;
  const col2Mesas = state.mesas.filter(
    (m) => m.ativo && (!col2Etapa || m.etapa_id === col2Etapa.id),
  );
  for (const mesa of col2Mesas) {
    nodesByCol[2]!.push(
      buildMesaFlowNode({
        mesa,
        columnIndex: 2,
        x: colX(2),
        width: colWidth,
        allPassagens,
        activeByMesa,
        etapasById,
        callingMesaUntilMs: state.callingMesaUntilMs,
        nowMs,
        t,
      }),
    );
  }

  // Column 3 in 5-column Multi-Etapa: Etapa 2+ Destinos & Mesas
  if (isMultiAll) {
    const etapa2PlusIds = new Set(
      activeEtapas.filter((e) => e.ordem >= 2).map((e) => e.id),
    );
    const dest2Plus = state.destinos.filter(
      (d) => d.ativo && etapa2PlusIds.has(d.etapa_id),
    );
    for (const dest of dest2Plus) {
      nodesByCol[3]!.push(
        buildDestinoFlowNode({
          destino: dest,
          columnIndex: 3,
          x: colX(3),
          width: colWidth,
          allPassagens,
          etapasById,
          filasById,
          destinosById,
          nowMs,
          t,
        }),
      );
    }

    const mesas2Plus = state.mesas.filter(
      (m) => m.ativo && etapa2PlusIds.has(m.etapa_id),
    );
    for (const mesa of mesas2Plus) {
      nodesByCol[3]!.push(
        buildMesaFlowNode({
          mesa,
          columnIndex: 3,
          x: colX(3),
          width: colWidth,
          allPassagens,
          activeByMesa,
          etapasById,
          callingMesaUntilMs: state.callingMesaUntilMs,
          nowMs,
          t,
        }),
      );
    }
  }

  // Last column: Desfecho (Concluídas / Puladas)
  const lastCol = columnCount - 1;
  const concluidasCount = scopedPassagens.filter(
    (p) => p.estado === 'concluida',
  ).length;
  const puladasCount = scopedPassagens.filter(
    (p) => p.estado === 'pulada',
  ).length;

  nodesByCol[lastCol]!.push(
    {
      id: 'desfecho:concluidas',
      entityId: 'concluidas',
      kind: 'desfecho',
      columnIndex: lastCol,
      x: colX(lastCol),
      y: 0,
      width: colWidth,
      height: 70,
      title: t('flow.nodes.completedTitle'),
      subtitle: t('flow.nodes.completedSubtitle'),
      countLabel: t('flow.nodes.visits', { count: concluidasCount }),
      accentColor: '#34d399',
      slaAlert: false,
      tmaAlert: false,
      details: [
        { label: t('flow.details.outcome'), value: t('flow.nodes.completedTitle') },
        { label: t('flow.details.totalInScope'), value: String(concluidasCount) },
      ],
    },
    {
      id: 'desfecho:puladas',
      entityId: 'puladas',
      kind: 'desfecho',
      columnIndex: lastCol,
      x: colX(lastCol),
      y: 0,
      width: colWidth,
      height: 70,
      title: t('flow.nodes.skippedTitle'),
      subtitle: t('flow.nodes.skippedSubtitle'),
      countLabel: t('flow.nodes.visits', { count: puladasCount }),
      accentColor: '#a1a7b3',
      slaAlert: false,
      tmaAlert: false,
      details: [
        { label: t('flow.details.outcome'), value: t('flow.nodes.skippedTitle') },
        { label: t('flow.details.totalInScope'), value: String(puladasCount) },
      ],
    },
  );

  // Vertically center each column cleanly
  const topPadding = 44;
  const rowGap = 14;
  const colHeights = nodesByCol.map((colNodes) =>
    colNodes.length === 0
      ? 0
      : colNodes.reduce((sum, n) => sum + n.height, 0) +
        (colNodes.length - 1) * rowGap,
  );
  const maxContentHeight = Math.max(240, ...colHeights);
  const totalHeight = topPadding + maxContentHeight + 24;

  for (let c = 0; c < nodesByCol.length; c++) {
    const colNodes = nodesByCol[c]!;
    const h = colHeights[c]!;
    let currentY = topPadding + Math.floor((maxContentHeight - h) / 2);
    for (const node of colNodes) {
      node.y = currentY;
      currentY += node.height + rowGap;
    }
  }

  const nodes = nodesByCol.flat();
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const edges: NocFlowEdge[] = [];

  const pushEdge = (
    fromId: string,
    toId: string,
    active: boolean,
    strokeColor: string,
  ) => {
    const from = nodeById.get(fromId);
    const to = nodeById.get(toId);
    if (!from || !to) return;
    const edgeId = `${fromId}->${toId}`;
    const recentBoost = (state.recentFlowUntilMs[edgeId] ?? 0) > nowMs;
    edges.push({
      id: edgeId,
      fromId,
      toId,
      path: buildCubicBezierPath(from, to),
      strokeColor,
      active: active || recentBoost,
    });
  };

  const pushDesfechoEdges = (
    mesaNode: NocFlowNode,
    hasActiveFlow: boolean,
    hasSkipped: boolean,
  ) => {
    pushEdge(mesaNode.id, 'desfecho:concluidas', hasActiveFlow, '#34d399');
    if (hasSkipped) {
      pushEdge(mesaNode.id, 'desfecho:puladas', false, '#52525b');
    }
  };

  // Connect Col 0 -> Col 1
  for (const col1Node of nodesByCol[1]!) {
    const hasWaiting = (col1Node.waitingCount ?? 0) > 0;
    pushEdge('entrada', col1Node.id, hasWaiting, col1Node.accentColor);
  }

  // Connect Col 1 -> Col 2 (Mesas)
  for (const col1Node of nodesByCol[1]!) {
    for (const mesaNode of nodesByCol[2]!) {
      const mesaObj = mesasById.get(mesaNode.entityId);
      if (!mesaObj) continue;
      if (col1Node.kind === 'fila' && !mesaObj.fila_ids.includes(col1Node.entityId)) {
        continue;
      }
      if (col1Node.kind === 'destino' && mesaObj.destino_id !== col1Node.entityId) {
        continue;
      }
      const isActive =
        mesaNode.mesaVisualState === 'ocupada' ||
        mesaNode.mesaVisualState === 'chamando';
      pushEdge(
        col1Node.id,
        mesaNode.id,
        isActive,
        isActive ? mesaNode.accentColor : '#3f3f46',
      );
    }
  }

  // Connect Col 2 -> Col 3 (and Col 3 -> Col 4 in 5-col mode)
  if (isMultiAll) {
    const col3Destinos = nodesByCol[3]!.filter((n) => n.kind === 'destino');
    const col3Mesas = nodesByCol[3]!.filter((n) => n.kind === 'mesa');
    const hasEtapa1DirectOutcomes =
      state.filas.some((f) => f.ativo && !f.encaminha_por_padrao) ||
      allPassagens.some(
        (p) =>
          etapa1 &&
          p.etapa_id === etapa1.id &&
          (p.estado === 'concluida' || p.estado === 'pulada'),
      );

    for (const mesa1Node of nodesByCol[2]!) {
      for (const dest2Node of col3Destinos) {
        const hasWaiting = (dest2Node.waitingCount ?? 0) > 0;
        pushEdge(
          mesa1Node.id,
          dest2Node.id,
          hasWaiting,
          hasWaiting ? dest2Node.accentColor : '#3f3f46',
        );
      }
      if (col3Destinos.length === 0 || hasEtapa1DirectOutcomes) {
        const isActive =
          mesa1Node.mesaVisualState === 'ocupada' ||
          mesa1Node.mesaVisualState === 'chamando';
        pushDesfechoEdges(mesa1Node, isActive, puladasCount > 0);
      }
    }

    for (const dest2Node of col3Destinos) {
      const matchingMesas = col3Mesas.filter(
        (mn) => mesasById.get(mn.entityId)?.destino_id === dest2Node.entityId,
      );
      for (const mesa2Node of matchingMesas) {
        const isActive =
          mesa2Node.mesaVisualState === 'ocupada' ||
          mesa2Node.mesaVisualState === 'chamando';
        pushEdge(
          dest2Node.id,
          mesa2Node.id,
          isActive,
          isActive ? mesa2Node.accentColor : '#3f3f46',
        );
      }
    }

    for (const mesa2Node of col3Mesas) {
      const hasFlow =
        mesa2Node.mesaVisualState === 'ocupada' ||
        mesa2Node.mesaVisualState === 'chamando' ||
        concluidasCount > 0;
      pushDesfechoEdges(mesa2Node, hasFlow, puladasCount > 0);
    }
  } else {
    for (const mesaNode of nodesByCol[2]!) {
      const hasFlow =
        mesaNode.mesaVisualState === 'ocupada' ||
        mesaNode.mesaVisualState === 'chamando';
      pushDesfechoEdges(mesaNode, hasFlow, puladasCount > 0);
    }
  }

  return {
    columnCount,
    width,
    height: totalHeight,
    columns,
    nodes,
    edges,
  };
}

export function formatNocDuration(
  seconds: number | null,
  t: NocTranslateFn = getDefaultNocT(),
): string {
  if (seconds === null || Number.isNaN(seconds)) {
    return '--';
  }
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) {
    return t('duration.seconds', { s: secs });
  }
  if (secs === 0) {
    return t('duration.minutes', { m: mins });
  }
  return t('duration.minutesSeconds', {
    m: mins,
    s: String(secs).padStart(2, '0'),
  });
}

export function formatNocPercent(
  ratio: number | null,
  locale: QFlowLocale = getActiveQFlowLocale(),
): string {
  if (ratio === null || Number.isNaN(ratio)) {
    return '--';
  }
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(ratio);
}

export function formatDurationPtBr(seconds: number | null): string {
  if (seconds === null || Number.isNaN(seconds)) {
    return '--';
  }
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) {
    return `${secs}s`;
  }
  if (secs === 0) {
    return `${mins}m`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function formatPercentPtBr(ratio: number | null): string {
  if (ratio === null || Number.isNaN(ratio)) {
    return '--';
  }
  return `${Math.round(ratio * 100)}%`;
}
