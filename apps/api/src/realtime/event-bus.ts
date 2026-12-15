import type { FastifyBaseLogger } from 'fastify';
import { qflowNotifyPayloadSchema, type QflowNotifyPayload } from '@qflow/contracts';
import type { DatabaseRuntime } from '../db/client.js';
import type { QFlowMetrics } from '../observability/metrics.js';
import {
  DEVICE_ONLINE_THRESHOLD_MS,
  type DeviceHeartbeatTracker,
} from '../services/device-heartbeat.js';
import {
  PASSAGEM_CREATED_EVENT_TYPES,
  PASSAGEM_TRANSITION_EVENT_TYPES,
  emitQflowNotify,
} from '../services/unidade-state.js';

export type UnitEventListener = (event: QflowNotifyPayload) => void;
export type TicketDebounceListener = (latestSeq: number) => void;

const DEFAULT_TICKET_DEBOUNCE_MS = 300;
const DEFAULT_OFFLINE_CHECK_INTERVAL_MS = 10_000;
const DEVICE_STATUS_REFRESH_INTERVAL_MS = 25_000;

const SENHA_PROJECTION_EVENT_TYPES = new Set([
  ...PASSAGEM_CREATED_EVENT_TYPES,
  ...PASSAGEM_TRANSITION_EVENT_TYPES,
  'expediente_status_changed',
  'passagem_created',
  'passagem_updated',
]);

interface DeviceMonitorRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  ultimo_heartbeat_em: Date | string | null;
}

export interface QFlowEventBusOptions {
  readonly dbRuntime: DatabaseRuntime;
  readonly deviceHeartbeatTracker: DeviceHeartbeatTracker;
  readonly metrics: QFlowMetrics;
  readonly logger: FastifyBaseLogger;
  readonly ticketDebounceMs?: number;
  readonly offlineThresholdMs?: number;
}

/**
 * In-process EventBus driven by PostgreSQL `LISTEN qflow_events`:
 * - Routes unit notifications to active SSE streams
 * - Coalesces /stream/ticket/:token updates with a 300ms per-Unidade debounce
 * - Detects paired devices silent > 45s and emits `device_status_changed`
 * - Tracks open SSE stream handles for graceful server shutdown
 */
export class QFlowEventBus {
  private readonly dbRuntime: DatabaseRuntime;
  private readonly tracker: DeviceHeartbeatTracker;
  private readonly metrics: QFlowMetrics;
  private readonly logger: FastifyBaseLogger;
  private readonly ticketDebounceMs: number;
  private readonly offlineThresholdMs: number;

  private readonly unitListeners = new Map<string, Set<UnitEventListener>>();
  private readonly ticketListeners = new Map<string, Set<TicketDebounceListener>>();
  private readonly ticketPendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly ticketPendingSeq = new Map<string, number>();
  private readonly knownDeviceOnline = new Map<string, boolean>();
  private readonly lastDeviceStatusBroadcastMs = new Map<string, number>();
  private readonly openStreamClosers = new Set<() => void>();

  private unsubscribeListen: (() => void) | null = null;
  private offlineTimer: ReturnType<typeof setInterval> | null = null;
  private offlineCheckRunning = false;
  private closed = false;

  constructor(options: QFlowEventBusOptions) {
    this.dbRuntime = options.dbRuntime;
    this.tracker = options.deviceHeartbeatTracker;
    this.metrics = options.metrics;
    this.logger = options.logger;
    this.ticketDebounceMs = options.ticketDebounceMs ?? DEFAULT_TICKET_DEBOUNCE_MS;
    this.offlineThresholdMs =
      options.offlineThresholdMs ?? DEVICE_ONLINE_THRESHOLD_MS;

    this.unsubscribeListen = this.dbRuntime.onListenNotification((raw) => {
      this.handleRawNotification(raw);
    });
  }

  private handleRawNotification(raw: string): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      this.logger.warn({ raw }, 'Ignored malformed JSON on qflow_events');
      return;
    }

    const parsed = qflowNotifyPayloadSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.logger.warn({ issues: parsed.error.issues }, 'Ignored invalid qflow_events payload');
      return;
    }

    const payload = parsed.data;
    const criadoMs = Date.parse(payload.criado_em);
    if (!Number.isNaN(criadoMs)) {
      const lagSeconds = Math.max(0, (Date.now() - criadoMs) / 1000);
      this.metrics.listenNotifyLagSeconds.observe(lagSeconds);
    }

    const unitSet = this.unitListeners.get(payload.unidade_id);
    if (unitSet) {
      for (const listener of unitSet) {
        try {
          listener(payload);
        } catch (error) {
          this.logger.error({ err: error }, 'SSE unit listener error');
        }
      }
    }

    if (
      SENHA_PROJECTION_EVENT_TYPES.has(payload.tipo) &&
      this.ticketListeners.has(payload.unidade_id)
    ) {
      this.scheduleTicketDebounce(payload.unidade_id, payload.seq);
    }
  }

  private scheduleTicketDebounce(unidadeId: string, seq: number): void {
    const prevSeq = this.ticketPendingSeq.get(unidadeId) ?? 0;
    if (seq > prevSeq) {
      this.ticketPendingSeq.set(unidadeId, seq);
    }

    if (this.ticketPendingTimers.has(unidadeId)) {
      return;
    }

    const timer = setTimeout(() => {
      this.ticketPendingTimers.delete(unidadeId);
      const latestSeq = this.ticketPendingSeq.get(unidadeId) ?? seq;
      this.ticketPendingSeq.delete(unidadeId);

      const listeners = this.ticketListeners.get(unidadeId);
      if (!listeners) {
        return;
      }
      for (const listener of listeners) {
        try {
          listener(latestSeq);
        } catch (error) {
          this.logger.error({ err: error }, 'SSE ticket listener error');
        }
      }
    }, this.ticketDebounceMs);

    timer.unref();
    this.ticketPendingTimers.set(unidadeId, timer);
  }

  subscribeUnit(unidadeId: string, listener: UnitEventListener): () => void {
    let set = this.unitListeners.get(unidadeId);
    if (!set) {
      set = new Set();
      this.unitListeners.set(unidadeId, set);
    }
    set.add(listener);

    return () => {
      const existing = this.unitListeners.get(unidadeId);
      if (!existing) return;
      existing.delete(listener);
      if (existing.size === 0) {
        this.unitListeners.delete(unidadeId);
      }
    };
  }

  subscribeTicketUnit(
    unidadeId: string,
    listener: TicketDebounceListener,
  ): () => void {
    let set = this.ticketListeners.get(unidadeId);
    if (!set) {
      set = new Set();
      this.ticketListeners.set(unidadeId, set);
    }
    set.add(listener);

    return () => {
      const existing = this.ticketListeners.get(unidadeId);
      if (!existing) return;
      existing.delete(listener);
      if (existing.size === 0) {
        this.ticketListeners.delete(unidadeId);
        const timer = this.ticketPendingTimers.get(unidadeId);
        if (timer) {
          clearTimeout(timer);
          this.ticketPendingTimers.delete(unidadeId);
        }
        this.ticketPendingSeq.delete(unidadeId);
      }
    };
  }

  registerStreamClose(closeFn: () => void): () => void {
    this.openStreamClosers.add(closeFn);
    return () => {
      this.openStreamClosers.delete(closeFn);
    };
  }

  isDeviceOnline(
    dispositivoId: string,
    ultimoHeartbeatEm: Date | string | null,
    nowMs: number = Date.now(),
  ): boolean {
    if (this.tracker.isOnline(dispositivoId, nowMs, this.offlineThresholdMs)) {
      return true;
    }
    if (ultimoHeartbeatEm === null) {
      return false;
    }
    const hbMs =
      ultimoHeartbeatEm instanceof Date
        ? ultimoHeartbeatEm.getTime()
        : Date.parse(ultimoHeartbeatEm);
    if (Number.isNaN(hbMs)) {
      return false;
    }
    return nowMs - hbMs <= this.offlineThresholdMs;
  }

  async notifyDeviceHeartbeatSeen(params: {
    readonly organizacaoId: string;
    readonly unidadeId: string;
    readonly dispositivoId: string;
  }): Promise<void> {
    const nowMs = Date.now();
    const prev = this.knownDeviceOnline.get(params.dispositivoId);
    const lastBroadcastMs =
      this.lastDeviceStatusBroadcastMs.get(params.dispositivoId) ?? 0;
    this.knownDeviceOnline.set(params.dispositivoId, true);
    if (
      prev !== true ||
      nowMs - lastBroadcastMs >= DEVICE_STATUS_REFRESH_INTERVAL_MS
    ) {
      this.lastDeviceStatusBroadcastMs.set(params.dispositivoId, nowMs);
      await this.dbRuntime.withTenantTransaction(params.organizacaoId, async (tx) => {
        await emitQflowNotify(tx, {
          organizacao_id: params.organizacaoId,
          unidade_id: params.unidadeId,
          tipo: 'device_status_changed',
          dispositivo_id: params.dispositivoId,
        });
      });
    }
  }

  removeDeviceTracking(dispositivoId: string): void {
    this.knownDeviceOnline.delete(dispositivoId);
    this.lastDeviceStatusBroadcastMs.delete(dispositivoId);
  }

  /**
   * Scans active paired devices, updates the offline Prometheus gauge, and emits
   * `device_status_changed` whenever a device transitions offline (> 45s) or online.
   */
  async checkOfflineDevicesOnce(
    nowMs: number = Date.now(),
  ): Promise<{ readonly offlineCount: number; readonly transitions: number }> {
    const devices = await this.dbRuntime.withPlatformAdminTransaction(async (tx) => {
      return tx<DeviceMonitorRow[]>`
        SELECT id, organizacao_id, unidade_id, ultimo_heartbeat_em
        FROM dispositivos_pareados
        WHERE revogado_em IS NULL
      `;
    });

    let offlineCount = 0;
    const transitions: DeviceMonitorRow[] = [];

    for (const d of devices) {
      const online = this.isDeviceOnline(d.id, d.ultimo_heartbeat_em, nowMs);
      if (!online) {
        offlineCount += 1;
      }

      const prev = this.knownDeviceOnline.get(d.id);
      if (prev === undefined) {
        this.knownDeviceOnline.set(d.id, online);
        if (!online && d.ultimo_heartbeat_em !== null) {
          transitions.push(d);
        }
      } else if (prev !== online) {
        this.knownDeviceOnline.set(d.id, online);
        transitions.push(d);
      }
    }

    this.metrics.dispositivosOfflineTotal.set(offlineCount);

    for (const d of transitions) {
      try {
        await this.dbRuntime.withTenantTransaction(d.organizacao_id, async (tx) => {
          await emitQflowNotify(tx, {
            organizacao_id: d.organizacao_id,
            unidade_id: d.unidade_id,
            tipo: 'device_status_changed',
            dispositivo_id: d.id,
          });
        });
      } catch (error) {
        this.logger.error(
          { err: error, dispositivo_id: d.id },
          'Failed to emit device_status_changed notification',
        );
      }
    }

    return { offlineCount, transitions: transitions.length };
  }

  startOfflineDeviceMonitor(
    intervalMs: number = DEFAULT_OFFLINE_CHECK_INTERVAL_MS,
  ): void {
    if (this.offlineTimer || this.closed) {
      return;
    }
    this.offlineTimer = setInterval(() => {
      if (this.closed || this.offlineCheckRunning) {
        return;
      }
      this.offlineCheckRunning = true;
      void this.checkOfflineDevicesOnce()
        .catch((error) => {
          this.logger.error({ err: error }, 'Offline device check failed');
        })
        .finally(() => {
          this.offlineCheckRunning = false;
        });
    }, intervalMs);
    this.offlineTimer.unref();
  }

  closeAllStreams(): void {
    for (const closeFn of Array.from(this.openStreamClosers)) {
      try {
        closeFn();
      } catch {
        // Ignore stream close errors during shutdown.
      }
    }
    this.openStreamClosers.clear();
  }

  close(): void {
    this.closed = true;
    if (this.offlineTimer) {
      clearInterval(this.offlineTimer);
      this.offlineTimer = null;
    }
    if (this.unsubscribeListen) {
      this.unsubscribeListen();
      this.unsubscribeListen = null;
    }
    for (const timer of this.ticketPendingTimers.values()) {
      clearTimeout(timer);
    }
    this.ticketPendingTimers.clear();
    this.ticketPendingSeq.clear();
    this.closeAllStreams();
    this.unitListeners.clear();
    this.ticketListeners.clear();
    this.lastDeviceStatusBroadcastMs.clear();
  }
}
