import type {
  ApiErrorCode,
  ApiErrorEnvelope,
  ApiSuccessEnvelope,
  AtendenteDto,
  EmitirSenhaInput,
  EmitirSenhaResponse,
  EntrarPinInput,
  IdempotentMutationOptions,
  MesaDto,
  NocStreamEvent,
  NocStreamSnapshot,
  PassagemDto,
  PreviewSenhaResponse,
  QueueTransport,
  SseStreamName,
  StationStreamEvent,
  StationStreamSnapshot,
  StreamEventMap,
  StreamHandlers,
  StreamParamsMap,
  StreamSnapshotMap,
  StreamSubscription,
  TicketStreamEvent,
  TicketStreamSnapshot,
  TotemStreamEvent,
  TotemStreamSnapshot,
  TransportConnectionStatus,
  TvStreamEvent,
  TvStreamSnapshot,
  UnidadeDto,
} from '@qflow/contracts';
import type {
  ExpedienteEncerramentoModo,
  ExpedienteStatus,
  ForcarPausaDesfecho,
} from '@qflow/domain';
import { promoteTvHistoryItem } from '../lib/tv-announcement-queue.js';
import { ServerClockOffset } from './clock-offset.js';
import {
  getSharedBrowserSseTabHub,
  type SseAuthError,
  type SseTabHub,
  type SseUpstreamCallbacks,
  type SseUpstreamHandle,
} from './sse-tab-hub.js';
import {
  ApiTransportError,
  buildApiTransportError,
} from './transport-error.js';

export { ApiTransportError };

export const DEVICE_HEARTBEAT_INTERVAL_MS = 20_000;
export const SSE_SILENCE_TIMEOUT_MS = 30_000;
export const SSE_BACKOFF_INITIAL_MS = 1_000;
export const SSE_BACKOFF_MAX_MS = 30_000;
const HEARTBEAT_DEDUP_STORAGE_KEY = 'qflow:last-device-heartbeat-ms';

export interface ApiRealtimeTransportOptions {
  baseUrl?: string;
  getAccessToken?: () => string | null;
  getDeviceSecret?: () => string | null;
  fetchImpl?: typeof fetch;
  nowFn?: () => number;
  generateIdempotencyKey?: () => string;
  backoffInitialMs?: number;
  backoffMaxMs?: number;
  silenceTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  maxTransientRetries?: number;
  tabHub?: SseTabHub | false;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  listenPageLifecycle?: boolean;
  onStatusChange?: (status: TransportConnectionStatus) => void;
  onClockSync?: (offsetMs: number, serverNow: string) => void;
  onDeviceRevoked?: (dispositivoId?: string) => void;
  onUnauthorized?: (failedToken: string | null) => Promise<string | null>;
  onAuthError?: (error: {
    status: number;
    code: ApiErrorCode;
    message: string;
  }) => void;
}

function defaultIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `qf-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function buildStreamPath<K extends SseStreamName>(
  stream: K,
  params: StreamParamsMap[K],
): string {
  switch (stream) {
    case 'totem': {
      const p = params as StreamParamsMap['totem'];
      return `/api/v1/unidades/${encodeURIComponent(p.unidade_id)}/stream/totem`;
    }
    case 'tv': {
      const p = params as StreamParamsMap['tv'];
      return `/api/v1/unidades/${encodeURIComponent(p.unidade_id)}/stream/tv`;
    }
    case 'station': {
      const p = params as StreamParamsMap['station'];
      return `/api/v1/unidades/${encodeURIComponent(p.unidade_id)}/stream/station`;
    }
    case 'noc': {
      const p = params as StreamParamsMap['noc'];
      return `/api/v1/unidades/${encodeURIComponent(p.unidade_id)}/stream/noc`;
    }
    case 'ticket': {
      const p = params as StreamParamsMap['ticket'];
      return `/api/v1/publico/stream/ticket/${encodeURIComponent(p.token)}`;
    }
  }
}

interface ParsedSseEvent {
  event: string;
  data: string;
}

/**
 * Incremental SSE line parser supporting `event:`, `data:`, and `: heartbeat`
 * comments across chunk boundaries.
 */
class SseFrameParser {
  private buffer = '';
  private currentEvent = 'message';
  private dataLines: string[] = [];

  feed(
    chunk: string,
    callbacks: {
      onActivity: () => void;
      onFrame: (frame: ParsedSseEvent) => void;
    },
  ): void {
    this.buffer += chunk.replace(/\r\n/g, '\n');

    let newlineIdx = this.buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = this.buffer.slice(0, newlineIdx);
      this.buffer = this.buffer.slice(newlineIdx + 1);

      if (line === '') {
        if (this.dataLines.length > 0) {
          callbacks.onFrame({
            event: this.currentEvent,
            data: this.dataLines.join('\n'),
          });
        }
        this.currentEvent = 'message';
        this.dataLines = [];
      } else if (line.startsWith(':')) {
        callbacks.onActivity();
      } else {
        callbacks.onActivity();
        const colonIdx = line.indexOf(':');
        const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
        let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
        if (value.startsWith(' ')) {
          value = value.slice(1);
        }
        if (field === 'event') {
          this.currentEvent = value || 'message';
        } else if (field === 'data') {
          this.dataLines.push(value);
        }
      }

      newlineIdx = this.buffer.indexOf('\n');
    }
  }
}

function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function upsertById<T extends { id: string }>(
  items: readonly T[],
  item: T,
): T[] {
  const index = items.findIndex((entry) => entry.id === item.id);
  if (index === -1) {
    return [...items, item];
  }
  const next = [...items];
  next[index] = item;
  return next;
}

function reduceStreamSnapshot<K extends SseStreamName>(
  stream: K,
  snapshot: StreamSnapshotMap[K],
  event: StreamEventMap[K],
): StreamSnapshotMap[K] {
  if (stream === 'tv') {
    const snap = snapshot as TvStreamSnapshot;
    const ev = event as TvStreamEvent;
    const nextSeq = Math.max(snap.last_seq, ev.seq);
    switch (ev.type) {
      case 'call_announced':
      case 'call_recalled':
        return {
          ...snap,
          ultimas_chamadas: promoteTvHistoryItem(snap.ultimas_chamadas, ev.data),
          last_seq: nextSeq,
          server_now: ev.server_now,
        } as StreamSnapshotMap[K];
      case 'unit_config_updated':
        return {
          ...snap,
          midia_tv: ev.data.midia_tv,
          video_propaganda_url: ev.data.video_propaganda_url,
          voz_sintetizada: ev.data.voz_sintetizada,
          modo_privacidade_lgpd: ev.data.modo_privacidade_lgpd,
          recepcao_aberta: ev.data.recepcao_aberta,
          ...(ev.data.escopo_ativo !== undefined
            ? { escopo_ativo: ev.data.escopo_ativo }
            : {}),
          last_seq: nextSeq,
          server_now: ev.server_now,
        } as StreamSnapshotMap[K];
      case 'passagem_updated':
        return {
          ...snap,
          last_seq: nextSeq,
          server_now: ev.server_now,
        } as StreamSnapshotMap[K];
      default:
        return snapshot;
    }
  }

  if (stream === 'totem') {
    const snap = snapshot as TotemStreamSnapshot;
    const ev = event as TotemStreamEvent;
    const nextSeq = Math.max(snap.last_seq, ev.seq);
    switch (ev.type) {
      case 'filas_updated':
        return {
          ...snap,
          filas_ativas: ev.data.filas_ativas,
          last_seq: nextSeq,
          server_now: ev.server_now,
        } as StreamSnapshotMap[K];
      case 'unit_config_updated':
        return {
          ...snap,
          unidade: {
            ...snap.unidade,
            recepcao_aberta: ev.data.recepcao_aberta,
            ...(ev.data.horario_funcionamento !== undefined
              ? { horario_funcionamento: ev.data.horario_funcionamento }
              : {}),
            ...(ev.data.timezone !== undefined ? { timezone: ev.data.timezone } : {}),
            ...(ev.data.horarios_funcionamento !== undefined
              ? { horarios_funcionamento: ev.data.horarios_funcionamento }
              : {}),
            ...(ev.data.abertura_emergencial !== undefined
              ? { abertura_emergencial: ev.data.abertura_emergencial }
              : {}),
            fonte_extra_grande_padrao: ev.data.fonte_extra_grande_padrao,
            impressao_termica: ev.data.impressao_termica,
            dicionario_rotulos: ev.data.dicionario_rotulos,
          },
          last_seq: nextSeq,
          server_now: ev.server_now,
        } as StreamSnapshotMap[K];
      case 'expediente_status_changed':
        return {
          ...snap,
          expediente_status: ev.data.status,
          unidade: {
            ...snap.unidade,
            recepcao_aberta: ev.data.recepcao_aberta,
            ...(ev.data.abertura_emergencial !== undefined
              ? { abertura_emergencial: ev.data.abertura_emergencial }
              : {}),
          },
          last_seq: nextSeq,
          server_now: ev.server_now,
        } as StreamSnapshotMap[K];
      default:
        return snapshot;
    }
  }

  if (stream === 'station') {
    const snap = snapshot as StationStreamSnapshot;
    const ev = event as StationStreamEvent;
    const nextSeq = Math.max(snap.last_seq, ev.seq);
    const base = {
      last_seq: nextSeq,
      server_now: ev.server_now,
    } as const;

    switch (ev.type) {
      case 'passagem_created': {
        const passagem = ev.data.passagem;
        const isActive =
          passagem.estado === 'esperando' || passagem.estado === 'em_atendimento';
        return {
          ...snap,
          ...base,
          passagens_ativas: isActive
            ? upsertById(snap.passagens_ativas, passagem)
            : snap.passagens_ativas.filter((item) => item.id !== passagem.id),
        } as StreamSnapshotMap[K];
      }
      case 'passagem_updated': {
        const passagem = ev.data.passagem;
        const isActive =
          passagem.estado === 'esperando' || passagem.estado === 'em_atendimento';
        const nextAtivas = isActive
          ? upsertById(snap.passagens_ativas, passagem)
          : snap.passagens_ativas.filter((item) => item.id !== passagem.id);
        const nextPuladas =
          passagem.estado === 'pulada'
            ? upsertById(snap.passagens_puladas, passagem)
            : snap.passagens_puladas.filter((item) => item.id !== passagem.id);
        return {
          ...snap,
          ...base,
          passagens_ativas: nextAtivas,
          passagens_puladas: nextPuladas,
        } as StreamSnapshotMap[K];
      }
      case 'mesa_updated':
        return {
          ...snap,
          ...base,
          mesas: upsertById(snap.mesas, ev.data.mesa),
        } as StreamSnapshotMap[K];
      case 'fila_updated':
        return {
          ...snap,
          ...base,
          filas: upsertById(snap.filas, ev.data.fila),
        } as StreamSnapshotMap[K];
      case 'etapa_destino_updated':
        return {
          ...snap,
          ...base,
          etapas: ev.data.etapas,
          destinos: ev.data.destinos,
        } as StreamSnapshotMap[K];
      case 'unit_config_updated':
      case 'expediente_status_changed':
      case 'device_revoked':
        return {
          ...snap,
          ...base,
        } as StreamSnapshotMap[K];
      default:
        return snapshot;
    }
  }

  if (stream === 'noc') {
    const snap = snapshot as NocStreamSnapshot;
    const ev = event as NocStreamEvent;
    const nextSeq = Math.max(snap.last_seq, ev.seq);
    const base = {
      last_seq: nextSeq,
      server_now: ev.server_now,
    } as const;

    switch (ev.type) {
      case 'passagem_created':
      case 'passagem_updated': {
        const passagem = ev.data.passagem;
        const isActive =
          passagem.estado === 'esperando' || passagem.estado === 'em_atendimento';
        const passagensAtivas = isActive
          ? upsertById(snap.passagens_ativas, passagem)
          : snap.passagens_ativas.filter((item) => item.id !== passagem.id);
        const hasFullExpediente = Array.isArray(snap.passagens_expediente);
        const passagensExpediente = hasFullExpediente
          ? upsertById(snap.passagens_expediente!, passagem)
          : snap.passagens_expediente;
        return {
          ...snap,
          ...base,
          passagens_ativas: passagensAtivas,
          ...(passagensExpediente !== undefined
            ? { passagens_expediente: passagensExpediente }
            : {}),
        } as StreamSnapshotMap[K];
      }
      case 'mesa_updated':
        return {
          ...snap,
          ...base,
          mesas: upsertById(snap.mesas, ev.data.mesa),
        } as StreamSnapshotMap[K];
      case 'fila_updated':
        return {
          ...snap,
          ...base,
          filas: upsertById(snap.filas, ev.data.fila),
        } as StreamSnapshotMap[K];
      case 'kpis_updated':
        return {
          ...snap,
          ...base,
          kpis_expediente: ev.data.kpis_expediente,
          series_horarias: ev.data.series_horarias,
        } as StreamSnapshotMap[K];
      case 'device_status_changed': {
        const statusItem = ev.data;
        const existingIndex = snap.dispositivos_status.findIndex(
          (item) => item.dispositivo_id === statusItem.dispositivo_id,
        );
        const dispositivosStatus = [...snap.dispositivos_status];
        if (existingIndex === -1) {
          dispositivosStatus.push(statusItem);
        } else {
          dispositivosStatus[existingIndex] = statusItem;
        }
        return {
          ...snap,
          ...base,
          dispositivos_status: dispositivosStatus,
        } as StreamSnapshotMap[K];
      }
      case 'pin_lockout_changed':
        return {
          ...snap,
          ...base,
          mesas: snap.mesas.map((mesa) =>
            mesa.id === ev.data.mesa_id
              ? { ...mesa, pin_bloqueada_ate: ev.data.pin_bloqueada_ate }
              : mesa,
          ),
        } as StreamSnapshotMap[K];
      case 'expediente_status_changed':
        return {
          ...snap,
          ...base,
          expediente_status: ev.data.status,
        } as StreamSnapshotMap[K];
      case 'device_revoked':
        return {
          ...snap,
          ...base,
        } as StreamSnapshotMap[K];
      default:
        return snapshot;
    }
  }

  if (stream === 'ticket') {
    const snap = snapshot as TicketStreamSnapshot;
    const ev = event as TicketStreamEvent;
    const nextSeq = Math.max(snap.last_seq, ev.seq);
    switch (ev.type) {
      case 'ticket_updated':
        return {
          ...ev.data,
          last_seq: nextSeq,
          server_now: ev.server_now,
        } as StreamSnapshotMap[K];
      case 'token_expired':
        return {
          ...snap,
          last_seq: nextSeq,
          server_now: ev.server_now,
        } as StreamSnapshotMap[K];
      default:
        return snapshot;
    }
  }

  return snapshot;
}

/**
 * Production REST + SSE transport implementing `QueueTransport`.
 * Manages automatic per-intent `Idempotency-Key`, SSE `Snapshot-on-Reconnect`
 * (`seq <= snapshot.last_seq` deduplication), 20s device heartbeats,
 * immediate `device_revoked` handling, and `server_now` clock offset sync.
 */
export class ApiRealtimeTransport implements QueueTransport {
  private readonly baseUrl: string;
  private readonly getAccessToken: () => string | null;
  private readonly getDeviceSecret: () => string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly nowFn: () => number;
  private readonly generateIdempotencyKey: () => string;
  private readonly backoffInitialMs: number;
  private readonly backoffMaxMs: number;
  private readonly silenceTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly maxTransientRetries: number;
  private readonly tabHub: SseTabHub | null;
  private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  private readonly onStatusChange?: (status: TransportConnectionStatus) => void;
  private readonly onClockSync?: (offsetMs: number, serverNow: string) => void;
  private readonly onDeviceRevoked?: (dispositivoId?: string) => void;
  private readonly onUnauthorized?: (failedToken: string | null) => Promise<string | null>;
  private readonly onAuthError?: (error: {
    status: number;
    code: ApiErrorCode;
    message: string;
  }) => void;

  private readonly clock: ServerClockOffset;
  private readonly activeClosers = new Set<() => void>();
  private readonly activeUnloadHandlers = new Set<() => void>();
  private readonly activeResumeHandlers = new Set<() => void>();
  private readonly statusListeners = new Set<(status: TransportConnectionStatus) => void>();
  private readonly unloadListener: (() => void) | null = null;
  private readonly pageshowListener: ((ev: PageTransitionEvent) => void) | null = null;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private currentStatus: TransportConnectionStatus = 'connected';
  private revoked = false;
  private disposed = false;
  private pageUnloading = false;

  constructor(options: ApiRealtimeTransportOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    this.getAccessToken = options.getAccessToken ?? (() => null);
    this.getDeviceSecret = options.getDeviceSecret ?? (() => null);
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.clock = new ServerClockOffset(this.nowFn);
    this.generateIdempotencyKey = options.generateIdempotencyKey ?? defaultIdempotencyKey;
    this.backoffInitialMs = options.backoffInitialMs ?? SSE_BACKOFF_INITIAL_MS;
    this.backoffMaxMs = options.backoffMaxMs ?? SSE_BACKOFF_MAX_MS;
    this.silenceTimeoutMs = options.silenceTimeoutMs ?? SSE_SILENCE_TIMEOUT_MS;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEVICE_HEARTBEAT_INTERVAL_MS;
    this.maxTransientRetries = options.maxTransientRetries ?? 1;
    const isTestEnv =
      typeof import.meta !== 'undefined' &&
      (import.meta as { env?: { MODE?: string } }).env?.MODE === 'test';
    if (options.tabHub === false) {
      this.tabHub = null;
    } else if (options.tabHub) {
      this.tabHub = options.tabHub;
    } else if (!options.fetchImpl && !isTestEnv && typeof BroadcastChannel !== 'undefined') {
      this.tabHub = getSharedBrowserSseTabHub();
    } else {
      this.tabHub = null;
    }
    if (options.storage !== undefined) {
      this.storage = options.storage;
    } else if (!options.fetchImpl && typeof globalThis.localStorage !== 'undefined') {
      this.storage = globalThis.localStorage;
    } else {
      this.storage = null;
    }
    if (options.onStatusChange) {
      this.onStatusChange = options.onStatusChange;
    }
    if (options.onClockSync) {
      this.onClockSync = options.onClockSync;
    }
    if (options.onDeviceRevoked) {
      this.onDeviceRevoked = options.onDeviceRevoked;
    }
    if (options.onUnauthorized) {
      this.onUnauthorized = options.onUnauthorized;
    }
    if (options.onAuthError) {
      this.onAuthError = options.onAuthError;
    }

    if (
      options.listenPageLifecycle !== false &&
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function'
    ) {
      this.unloadListener = () => {
        this.pageUnloading = true;
        this.stopDeviceHeartbeat();
        for (const fn of [...this.activeUnloadHandlers]) {
          fn();
        }
        this.tabHub?.releaseAllForUnload();
      };
      this.pageshowListener = (ev: PageTransitionEvent) => {
        if (ev.persisted && !this.disposed && !this.revoked) {
          this.pageUnloading = false;
          for (const fn of [...this.activeResumeHandlers]) {
            fn();
          }
        }
      };
      window.addEventListener('beforeunload', this.unloadListener);
      window.addEventListener('pagehide', this.unloadListener);
      window.addEventListener('pageshow', this.pageshowListener);
    }
  }

  getClockOffsetMs(): number {
    return this.clock.getOffsetMs();
  }

  getServerNowMs(): number {
    return this.clock.nowMs();
  }

  elapsedSecondsSince(isoTimestamp: string): number {
    return this.clock.elapsedSecondsSince(isoTimestamp);
  }

  getConnectionStatus(): TransportConnectionStatus {
    return this.currentStatus;
  }

  private syncClock(serverNow?: string): void {
    if (!serverNow) {
      return;
    }
    const offset = this.clock.sync(serverNow);
    this.onClockSync?.(offset, serverNow);
  }

  private emitStatus(status: TransportConnectionStatus): void {
    this.currentStatus = status;
    this.onStatusChange?.(status);
    for (const listener of this.statusListeners) {
      listener(status);
    }
  }

  private triggerRevocation(dispositivoId?: string): void {
    if (this.revoked) {
      return;
    }
    this.revoked = true;
    this.stopDeviceHeartbeat();
    for (const closeFn of [...this.activeClosers]) {
      closeFn();
    }
    this.emitStatus('revoked');
    this.onDeviceRevoked?.(dispositivoId);
  }

  private buildHeaders(extra?: Record<string, string>): Headers {
    const headers = new Headers(extra);
    const token = this.getAccessToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const deviceSecret = this.getDeviceSecret();
    if (deviceSecret) {
      headers.set('X-Device-Secret', deviceSecret);
    }
    return headers;
  }

  private async requestJson<T>(params: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    body?: unknown;
    idempotent?: boolean;
    idempotencyKey?: string;
  }): Promise<T> {
    const idempotencyKey = params.idempotent
      ? (params.idempotencyKey ?? this.generateIdempotencyKey())
      : null;
    const maxAttempts = params.idempotent ? 1 + this.maxTransientRetries : 1;

    let lastError: unknown;
    let retriedAuth = false;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const sentToken = this.getAccessToken();
      const headers = this.buildHeaders();
      if (params.body !== undefined) {
        headers.set('Content-Type', 'application/json');
      }
      if (idempotencyKey) {
        headers.set('Idempotency-Key', idempotencyKey);
      }

      try {
        const response = await this.fetchImpl(`${this.baseUrl}${params.path}`, {
          method: params.method,
          headers,
          credentials: 'include',
          ...(params.body !== undefined ? { body: JSON.stringify(params.body) } : {}),
        });

        const parsed = (await response.json()) as
          | ApiSuccessEnvelope<T>
          | ApiErrorEnvelope;

        if ('server_now' in parsed && typeof parsed.server_now === 'string') {
          this.syncClock(parsed.server_now);
        }

        if (!response.ok) {
          const errEnvelope = parsed as ApiErrorEnvelope;
          const errCode = errEnvelope.error?.code ?? 'INTERNAL_ERROR';
          if (errCode === 'DEVICE_REVOKED') {
            this.triggerRevocation();
          }
          if (
            response.status === 401 &&
            sentToken &&
            errCode === 'UNAUTHORIZED' &&
            !retriedAuth &&
            this.onUnauthorized
          ) {
            retriedAuth = true;
            const freshToken = await this.onUnauthorized(sentToken);
            if (freshToken) {
              attempt -= 1;
              continue;
            }
          }
          if (
            errCode === 'IDEMPOTENCY_IN_PROGRESS' &&
            attempt + 1 < maxAttempts
          ) {
            continue;
          }
          throw buildApiTransportError(
            response.status,
            errEnvelope,
            'Erro na comunicação com o servidor',
          );
        }

        return (parsed as ApiSuccessEnvelope<T>).data;
      } catch (err) {
        lastError = err;
        if (err instanceof ApiTransportError) {
          throw err;
        }
        if (attempt + 1 >= maxAttempts) {
          throw err;
        }
      }
    }

    throw lastError;
  }

  startDeviceHeartbeat(versaoApp?: string): () => void {
    this.stopDeviceHeartbeat();
    if (this.disposed || this.revoked || this.pageUnloading) {
      return () => {};
    }

    const sendHeartbeat = async () => {
      if (this.disposed || this.revoked || this.pageUnloading) {
        return;
      }
      if (this.storage) {
        const nowMs = this.nowFn();
        try {
          const lastRaw = this.storage.getItem(HEARTBEAT_DEDUP_STORAGE_KEY);
          const lastMs = lastRaw ? Number(lastRaw) : NaN;
          // A stored timestamp in the future means the wall clock moved backwards
          // (NTP correction, manual change). Treat it as stale instead of silently
          // suppressing heartbeats until the clock catches up.
          const withinDedupWindow =
            Number.isFinite(lastMs) &&
            lastMs <= nowMs &&
            nowMs - lastMs < this.heartbeatIntervalMs * 0.75;
          if (withinDedupWindow) {
            return;
          }
          this.storage.setItem(HEARTBEAT_DEDUP_STORAGE_KEY, String(nowMs));
        } catch {
          // Ignore storage quota/security errors.
        }
      }
      try {
        await this.requestJson<{ ok: true; ultimo_heartbeat_em: string }>({
          method: 'POST',
          path: '/api/v1/dispositivos/heartbeat',
          body: versaoApp ? { versao_app: versaoApp } : {},
        });
      } catch {
        // Transient heartbeat failure is tracked server-side (> 45s offline);
        // DEVICE_REVOKED is handled inside requestJson.
      }
    };

    // The heartbeat cadence is anchored on the persisted timestamp instead of being
    // restarted on every mount: unit-scoped surfaces remount their transport on
    // route/scope resolutions, and a plain `setInterval` reset on each mount would
    // postpone the heartbeat forever (device seen as offline while it is in use).
    const scheduleNextHeartbeat = () => {
      if (this.disposed || this.revoked || this.pageUnloading) {
        return;
      }
      const nowMs = this.nowFn();
      let anchorMs = nowMs;
      if (this.storage) {
        try {
          const rawAnchor = this.storage.getItem(HEARTBEAT_DEDUP_STORAGE_KEY);
          const storedMs = rawAnchor ? Number(rawAnchor) : NaN;
          const anchorIsCurrent =
            Number.isFinite(storedMs) &&
            storedMs <= nowMs &&
            nowMs - storedMs < this.heartbeatIntervalMs;
          if (anchorIsCurrent) {
            anchorMs = storedMs;
          } else {
            // Claim the slot so a subsequent remount keeps this same cadence.
            this.storage.setItem(HEARTBEAT_DEDUP_STORAGE_KEY, String(nowMs));
          }
        } catch {
          // Ignore storage quota/security errors.
        }
      }
      const delayMs = Math.max(0, anchorMs + this.heartbeatIntervalMs - nowMs);
      this.heartbeatTimer = setTimeout(() => {
        this.heartbeatTimer = null;
        void sendHeartbeat().finally(() => {
          scheduleNextHeartbeat();
        });
      }, delayMs);
    };

    scheduleNextHeartbeat();

    return () => this.stopDeviceHeartbeat();
  }

  stopDeviceHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private openDirectSseStream<K extends SseStreamName>(
    stream: K,
    path: string,
    callbacks: SseUpstreamCallbacks,
  ): SseUpstreamHandle {
    let closed = false;
    let attempt = 0;
    let lastSeq = 0;
    let activeAbort: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let silenceTimer: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (silenceTimer !== null) {
        clearTimeout(silenceTimer);
        silenceTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (closed || this.disposed || this.revoked || this.pageUnloading) {
        return;
      }
      clearTimers();
      callbacks.onStatusChange(isNavigatorOffline() ? 'offline' : 'reconnecting');

      const delay = Math.min(
        this.backoffInitialMs * 2 ** attempt,
        this.backoffMaxMs,
      );
      attempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void openStream();
      }, delay);
    };

    const resetSilenceWatchdog = () => {
      if (silenceTimer !== null) {
        clearTimeout(silenceTimer);
      }
      if (closed || this.disposed || this.revoked || this.pageUnloading) {
        return;
      }
      silenceTimer = setTimeout(() => {
        silenceTimer = null;
        if (!closed && !this.disposed && !this.revoked && !this.pageUnloading) {
          activeAbort?.abort();
          scheduleReconnect();
        }
      }, this.silenceTimeoutMs);
    };

    const handleFrame = (frame: ParsedSseEvent) => {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(frame.data) as Record<string, unknown>;
      } catch {
        return;
      }

      if (typeof payload.server_now === 'string') {
        this.syncClock(payload.server_now);
      }

      if (frame.event === 'snapshot') {
        const snapshot = payload as unknown as StreamSnapshotMap[K];
        lastSeq = snapshot.last_seq;
        attempt = 0;
        callbacks.onStatusChange('connected');
        callbacks.onSnapshot(snapshot);
        return;
      }

      const eventPayload = payload as unknown as StreamEventMap[K] & {
        type?: string;
        seq?: number;
        data?: { dispositivo_id?: string };
      };

      if (eventPayload.type === 'device_revoked') {
        const dispositivoId = eventPayload.data?.dispositivo_id;
        callbacks.onEvent(eventPayload);
        callbacks.onDeviceRevoked(dispositivoId);
        return;
      }

      if (typeof eventPayload.seq === 'number' && eventPayload.seq <= lastSeq) {
        return;
      }

      if (typeof eventPayload.seq === 'number') {
        lastSeq = eventPayload.seq;
      }
      callbacks.onEvent(eventPayload);
    };

    const openStream = async () => {
      if (closed || this.disposed || this.revoked || this.pageUnloading) {
        return;
      }

      const abortController = new AbortController();
      activeAbort = abortController;
      const sentToken = this.getAccessToken();

      try {
        const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method: 'GET',
          headers: this.buildHeaders({ Accept: 'text/event-stream' }),
          credentials: stream === 'ticket' ? 'omit' : 'include',
          signal: abortController.signal,
        });

        if (closed || this.disposed || this.revoked || this.pageUnloading) {
          return;
        }

        if (!response.ok) {
          let errCode: ApiErrorCode = 'INTERNAL_ERROR';
          let errMessage = 'Erro na comunicação com o servidor';
          let errServerNow: string | undefined;
          try {
            const errBody = (await response.json()) as ApiErrorEnvelope;
            errCode = errBody.error?.code ?? errCode;
            errMessage = errBody.error?.message ?? errMessage;
            if (typeof errBody.server_now === 'string') {
              errServerNow = errBody.server_now;
              this.syncClock(errServerNow);
            }
          } catch {
            // ignore non-JSON error body
          }
          if (errCode === 'DEVICE_REVOKED') {
            callbacks.onDeviceRevoked();
            return;
          }
          if (
            stream === 'ticket' &&
            (errCode === 'TOKEN_EXPIRED' || response.status === 410)
          ) {
            const expiredEvent: StreamEventMap['ticket'] = {
              type: 'token_expired',
              seq: lastSeq + 1,
              server_now: errServerNow ?? new Date().toISOString(),
              data: { motivo: 'expirado' },
            };
            callbacks.onEvent(expiredEvent);
            return;
          }
          if (response.status === 401) {
            if (sentToken && this.onUnauthorized) {
              const freshToken = await this.onUnauthorized(sentToken);
              if (closed || this.disposed || this.revoked || this.pageUnloading) {
                return;
              }
              if (freshToken) {
                attempt = 0;
                void openStream();
                return;
              }
            }
            if (this.onAuthError) {
              callbacks.onStatusChange('offline');
              callbacks.onAuthError({
                status: 401,
                code: errCode,
                message: errMessage,
              });
              return;
            }
          }
          if (response.status === 403) {
            callbacks.onStatusChange('offline');
            callbacks.onAuthError({
              status: 403,
              code: errCode,
              message: errMessage,
            });
            return;
          }
          scheduleReconnect();
          return;
        }

        if (!response.body) {
          scheduleReconnect();
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseFrameParser();
        resetSilenceWatchdog();

        while (!closed && !this.disposed && !this.revoked && !this.pageUnloading) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (value && value.byteLength > 0) {
            const text = decoder.decode(value, { stream: true });
            parser.feed(text, {
              onActivity: resetSilenceWatchdog,
              onFrame: handleFrame,
            });
          }
        }

        const trailing = decoder.decode();
        if (trailing) {
          parser.feed(trailing, {
            onActivity: resetSilenceWatchdog,
            onFrame: handleFrame,
          });
        }

        if (!closed && !this.disposed && !this.revoked && !this.pageUnloading) {
          scheduleReconnect();
        }
      } catch {
        if (
          !closed &&
          !this.disposed &&
          !this.revoked &&
          !this.pageUnloading &&
          !abortController.signal.aborted
        ) {
          scheduleReconnect();
        }
      }
    };

    const handleUnloadAbort = () => {
      clearTimers();
      activeAbort?.abort();
      activeAbort = null;
    };

    const handleResume = () => {
      if (!closed && !this.disposed && !this.revoked && !this.pageUnloading) {
        attempt = 0;
        void openStream();
      }
    };

    this.activeUnloadHandlers.add(handleUnloadAbort);
    this.activeResumeHandlers.add(handleResume);
    void openStream();

    return {
      close: () => {
        if (closed) {
          return;
        }
        closed = true;
        clearTimers();
        activeAbort?.abort();
        activeAbort = null;
        this.activeUnloadHandlers.delete(handleUnloadAbort);
        this.activeResumeHandlers.delete(handleResume);
      },
    };
  }

  connect<K extends SseStreamName>(
    stream: K,
    params: StreamParamsMap[K],
    handlers: StreamHandlers<K>,
  ): StreamSubscription {
    const path = buildStreamPath(stream, params);
    let closed = false;

    const statusListener = (status: TransportConnectionStatus) => {
      handlers.onStatusChange?.(status);
    };
    this.statusListeners.add(statusListener);

    const handleAuthError = (error: SseAuthError) => {
      this.onAuthError?.(error);
    };

    const handleDeviceRevoked = (dispositivoId?: string) => {
      this.triggerRevocation(dispositivoId);
    };

    const handleSnapshot = (snapshot: unknown) => {
      if (closed || this.disposed || this.revoked) return;
      const typed = snapshot as StreamSnapshotMap[K];
      if (typeof typed.server_now === 'string') {
        this.syncClock(typed.server_now);
      }
      handlers.onSnapshot(typed);
    };

    const handleEvent = (event: unknown) => {
      if (closed || this.disposed || this.revoked) return;
      const typed = event as StreamEventMap[K] & { server_now?: string };
      if (typeof typed.server_now === 'string') {
        this.syncClock(typed.server_now);
      }
      handlers.onEvent(typed);
    };

    let innerClose: () => void;
    if (this.tabHub) {
      const origin =
        this.baseUrl ||
        (typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : 'same-origin');
      const authScope =
        stream === 'ticket'
          ? 'public'
          : this.getAccessToken()
            ? 'human'
            : 'device';
      const streamKey = `${origin}|${path}|${authScope}`;

      innerClose = this.tabHub.subscribe({
        streamKey,
        streamName: stream,
        callbacks: {
          onSnapshot: handleSnapshot,
          onEvent: handleEvent,
          onStatusChange: (status) => {
            this.emitStatus(status);
          },
          onAuthError: handleAuthError,
          onDeviceRevoked: handleDeviceRevoked,
        },
        openUpstream: (upstreamCallbacks) =>
          this.openDirectSseStream(stream, path, upstreamCallbacks),
        reduceSnapshot: (snap, ev) =>
          reduceStreamSnapshot(
            stream,
            snap as StreamSnapshotMap[K],
            ev as StreamEventMap[K],
          ),
      });
    } else {
      const upstream = this.openDirectSseStream(stream, path, {
        onSnapshot: handleSnapshot,
        onEvent: handleEvent,
        onStatusChange: (status) => {
          this.emitStatus(status);
        },
        onAuthError: handleAuthError,
        onDeviceRevoked: handleDeviceRevoked,
      });
      innerClose = upstream.close;
    }

    const close = () => {
      if (closed) {
        return;
      }
      closed = true;
      innerClose();
      this.activeClosers.delete(close);
      this.statusListeners.delete(statusListener);
    };

    this.activeClosers.add(close);

    return { close };
  }

  dispose(): void {
    this.disposed = true;
    this.stopDeviceHeartbeat();
    if (
      this.unloadListener &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('beforeunload', this.unloadListener);
      window.removeEventListener('pagehide', this.unloadListener);
    }
    if (
      this.pageshowListener &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('pageshow', this.pageshowListener);
    }
    for (const closeFn of [...this.activeClosers]) {
      closeFn();
    }
    this.activeUnloadHandlers.clear();
    this.activeResumeHandlers.clear();
    this.statusListeners.clear();
  }

  // --- QueueTransport REST Methods ---

  emitirSenha(
    unidadeId: string,
    input: EmitirSenhaInput,
    options?: IdempotentMutationOptions,
  ): Promise<EmitirSenhaResponse> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/senhas`,
      body: input,
      idempotent: true,
      ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    });
  }

  entrarPinMesa(
    unidadeId: string,
    mesaId: string,
    input: EntrarPinInput,
  ): Promise<{ mesa: MesaDto; atendente: AtendenteDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/entrar-pin`,
      body: input,
    });
  }

  entrarMesa(
    unidadeId: string,
    mesaId: string,
    input?: { confirmar_assumir?: boolean },
  ): Promise<{ mesa: MesaDto; atendente: AtendenteDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/entrar`,
      body: input ?? {},
    });
  }

  sairMesa(unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/sair`,
      body: {},
    });
  }

  chamarProximo(
    unidadeId: string,
    mesaId: string,
  ): Promise<{
    passagem: PassagemDto;
    passagem_concluida_implicitamente: PassagemDto | null;
    motivo: 'sla_urgency' | 'swrr';
  }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/chamar-proximo`,
      body: {},
      idempotent: true,
    });
  }

  previewSenha(
    unidadeId: string,
    mesaId: string,
    codigo: string,
  ): Promise<PreviewSenhaResponse> {
    return this.requestJson({
      method: 'GET',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/senhas/${encodeURIComponent(codigo)}/preview`,
    });
  }

  chamarEspecifica(
    unidadeId: string,
    mesaId: string,
    passagemId: string,
  ): Promise<{
    passagem: PassagemDto;
    passagem_concluida_implicitamente: PassagemDto | null;
  }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/chamar-especifica`,
      body: { passagem_id: passagemId },
      idempotent: true,
    });
  }

  chamarNovamente(
    unidadeId: string,
    mesaId: string,
  ): Promise<{ passagem: PassagemDto; lembrar_pular: boolean }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/rechamada`,
      body: {},
    });
  }

  pularPassagem(
    unidadeId: string,
    mesaId: string,
    motivo?: string,
  ): Promise<{ passagem: PassagemDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/pular`,
      body: motivo !== undefined ? { motivo } : {},
      idempotent: true,
    });
  }

  concluirPassagem(unidadeId: string, mesaId: string): Promise<{ passagem: PassagemDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/concluir`,
      body: {},
      idempotent: true,
    });
  }

  encaminharPassagem(
    unidadeId: string,
    mesaId: string,
    destinoId: string,
  ): Promise<{ passagem_concluida: PassagemDto; nova_passagem: PassagemDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/encaminhar`,
      body: { destino_id: destinoId },
      idempotent: true,
    });
  }

  reencaminharPassagem(
    unidadeId: string,
    passagemId: string,
    novoDestinoId: string,
  ): Promise<{ passagem: PassagemDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/passagens/${encodeURIComponent(passagemId)}/reencaminhar`,
      body: { novo_destino_id: novoDestinoId },
      idempotent: true,
    });
  }

  pausarMesa(unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/pausa`,
      body: {},
    });
  }

  retomarMesa(unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/retomar`,
      body: {},
    });
  }

  toggleRecepcao(
    unidadeId: string,
    recepcaoAberta: boolean,
    options?: { aberturaEmergencial?: boolean },
  ): Promise<{ unidade: UnidadeDto; expediente_status?: ExpedienteStatus }> {
    return this.requestJson({
      method: 'PATCH',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/recepcao`,
      body: {
        recepcao_aberta: recepcaoAberta,
        ...(options?.aberturaEmergencial !== undefined
          ? { abertura_emergencial: options.aberturaEmergencial }
          : {}),
      },
    });
  }

  encerrarExpediente(
    unidadeId: string,
    modo: ExpedienteEncerramentoModo,
  ): Promise<{ recepcao_aberta: boolean }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/expediente/encerrar`,
      body: { modo },
      idempotent: true,
    });
  }

  forcarPausaMesa(
    unidadeId: string,
    mesaId: string,
    desfecho?: ForcarPausaDesfecho,
    destinoId?: string,
  ): Promise<{ mesa: MesaDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/forcar-pausa`,
      body: {
        ...(desfecho !== undefined ? { desfecho } : {}),
        ...(destinoId !== undefined ? { destino_id: destinoId } : {}),
      },
      idempotent: true,
    });
  }

  trocarAtendenteMesa(
    unidadeId: string,
    mesaId: string,
    novoAtendenteId: string,
  ): Promise<{ mesa: MesaDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/trocar-atendente`,
      body: { novo_atendente_id: novoAtendenteId },
    });
  }

  destravarPinMesa(unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/mesas/${encodeURIComponent(mesaId)}/destravar-pin`,
      body: {},
    });
  }

  reinserirPassagem(
    unidadeId: string,
    passagemId: string,
  ): Promise<{ passagem: PassagemDto }> {
    return this.requestJson({
      method: 'POST',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/passagens/${encodeURIComponent(passagemId)}/reinserir`,
      body: {},
      idempotent: true,
    });
  }
}
