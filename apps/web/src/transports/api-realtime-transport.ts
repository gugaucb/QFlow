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
  PassagemDto,
  PreviewSenhaResponse,
  QueueTransport,
  SseStreamName,
  StreamEventMap,
  StreamHandlers,
  StreamParamsMap,
  StreamSnapshotMap,
  StreamSubscription,
  TransportConnectionStatus,
  UnidadeDto,
} from '@qflow/contracts';
import type { ExpedienteEncerramentoModo, ForcarPausaDesfecho } from '@qflow/domain';
import { ServerClockOffset } from './clock-offset.js';
import {
  ApiTransportError,
  buildApiTransportError,
} from './transport-error.js';

export { ApiTransportError };

export const DEVICE_HEARTBEAT_INTERVAL_MS = 20_000;
export const SSE_SILENCE_TIMEOUT_MS = 30_000;
export const SSE_BACKOFF_INITIAL_MS = 1_000;
export const SSE_BACKOFF_MAX_MS = 30_000;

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
  onStatusChange?: (status: TransportConnectionStatus) => void;
  onClockSync?: (offsetMs: number, serverNow: string) => void;
  onDeviceRevoked?: (dispositivoId?: string) => void;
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
  private readonly generateIdempotencyKey: () => string;
  private readonly backoffInitialMs: number;
  private readonly backoffMaxMs: number;
  private readonly silenceTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly maxTransientRetries: number;
  private readonly onStatusChange?: (status: TransportConnectionStatus) => void;
  private readonly onClockSync?: (offsetMs: number, serverNow: string) => void;
  private readonly onDeviceRevoked?: (dispositivoId?: string) => void;

  private readonly clock: ServerClockOffset;
  private readonly activeClosers = new Set<() => void>();
  private readonly statusListeners = new Set<(status: TransportConnectionStatus) => void>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private currentStatus: TransportConnectionStatus = 'connected';
  private revoked = false;
  private disposed = false;

  constructor(options: ApiRealtimeTransportOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    this.getAccessToken = options.getAccessToken ?? (() => null);
    this.getDeviceSecret = options.getDeviceSecret ?? (() => null);
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.clock = new ServerClockOffset(options.nowFn);
    this.generateIdempotencyKey = options.generateIdempotencyKey ?? defaultIdempotencyKey;
    this.backoffInitialMs = options.backoffInitialMs ?? SSE_BACKOFF_INITIAL_MS;
    this.backoffMaxMs = options.backoffMaxMs ?? SSE_BACKOFF_MAX_MS;
    this.silenceTimeoutMs = options.silenceTimeoutMs ?? SSE_SILENCE_TIMEOUT_MS;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEVICE_HEARTBEAT_INTERVAL_MS;
    this.maxTransientRetries = options.maxTransientRetries ?? 1;
    if (options.onStatusChange) {
      this.onStatusChange = options.onStatusChange;
    }
    if (options.onClockSync) {
      this.onClockSync = options.onClockSync;
    }
    if (options.onDeviceRevoked) {
      this.onDeviceRevoked = options.onDeviceRevoked;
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
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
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
    if (this.disposed || this.revoked) {
      return () => {};
    }

    const sendHeartbeat = async () => {
      if (this.disposed || this.revoked) {
        return;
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

    this.heartbeatTimer = setInterval(() => {
      void sendHeartbeat();
    }, this.heartbeatIntervalMs);

    return () => this.stopDeviceHeartbeat();
  }

  stopDeviceHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  connect<K extends SseStreamName>(
    stream: K,
    params: StreamParamsMap[K],
    handlers: StreamHandlers<K>,
  ): StreamSubscription {
    const path = buildStreamPath(stream, params);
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

    const statusListener = (status: TransportConnectionStatus) => {
      handlers.onStatusChange?.(status);
    };
    this.statusListeners.add(statusListener);

    const notifyStatus = (status: TransportConnectionStatus) => {
      this.emitStatus(status);
    };

    const scheduleReconnect = () => {
      if (closed || this.disposed || this.revoked) {
        return;
      }
      clearTimers();
      notifyStatus(isNavigatorOffline() ? 'offline' : 'reconnecting');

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
      if (closed || this.disposed || this.revoked) {
        return;
      }
      silenceTimer = setTimeout(() => {
        silenceTimer = null;
        if (!closed && !this.disposed && !this.revoked) {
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
        notifyStatus('connected');
        handlers.onSnapshot(snapshot);
        return;
      }

      const eventPayload = payload as unknown as StreamEventMap[K] & {
        type?: string;
        seq?: number;
        data?: { dispositivo_id?: string };
      };

      if (eventPayload.type === 'device_revoked') {
        const dispositivoId = eventPayload.data?.dispositivo_id;
        handlers.onEvent(eventPayload);
        this.triggerRevocation(dispositivoId);
        return;
      }

      if (typeof eventPayload.seq === 'number' && eventPayload.seq <= lastSeq) {
        return;
      }

      if (typeof eventPayload.seq === 'number') {
        lastSeq = eventPayload.seq;
      }
      handlers.onEvent(eventPayload);
    };

    const openStream = async () => {
      if (closed || this.disposed || this.revoked) {
        return;
      }

      const abortController = new AbortController();
      activeAbort = abortController;

      try {
        const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method: 'GET',
          headers: this.buildHeaders({ Accept: 'text/event-stream' }),
          credentials: stream === 'ticket' ? 'omit' : 'include',
          signal: abortController.signal,
        });

        if (closed || this.disposed || this.revoked) {
          return;
        }

        if (!response.ok) {
          let errCode: ApiErrorCode = 'INTERNAL_ERROR';
          let errServerNow: string | undefined;
          try {
            const errBody = (await response.json()) as ApiErrorEnvelope;
            errCode = errBody.error?.code ?? errCode;
            if (typeof errBody.server_now === 'string') {
              errServerNow = errBody.server_now;
              this.syncClock(errServerNow);
            }
          } catch {
            // ignore non-JSON error body
          }
          if (errCode === 'DEVICE_REVOKED') {
            this.triggerRevocation();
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
            (handlers as StreamHandlers<'ticket'>).onEvent(expiredEvent);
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

        while (!closed && !this.disposed && !this.revoked) {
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

        if (!closed && !this.disposed && !this.revoked) {
          scheduleReconnect();
        }
      } catch {
        if (!closed && !this.disposed && !this.revoked && !abortController.signal.aborted) {
          scheduleReconnect();
        }
      }
    };

    const close = () => {
      if (closed) {
        return;
      }
      closed = true;
      clearTimers();
      activeAbort?.abort();
      activeAbort = null;
      this.activeClosers.delete(close);
      this.statusListeners.delete(statusListener);
    };

    this.activeClosers.add(close);
    void openStream();

    return { close };
  }

  dispose(): void {
    this.disposed = true;
    this.stopDeviceHeartbeat();
    for (const closeFn of [...this.activeClosers]) {
      closeFn();
    }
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
  ): Promise<{ unidade: UnidadeDto }> {
    return this.requestJson({
      method: 'PATCH',
      path: `/api/v1/unidades/${encodeURIComponent(unidadeId)}/recepcao`,
      body: { recepcao_aberta: recepcaoAberta },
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
