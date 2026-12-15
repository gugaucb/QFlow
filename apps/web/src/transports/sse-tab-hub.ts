import type {
  ApiErrorCode,
  SseStreamName,
  TransportConnectionStatus,
} from '@qflow/contracts';

export const MAX_HTTP1_SSE_SLOTS = 4;
export const SSE_TAB_HUB_CHANNEL = 'qflow:sse-tab-hub';
export const DEFAULT_ELECTION_WAIT_MS = 50;
export const DEFAULT_LEASE_INTERVAL_MS = 5_000;
export const DEFAULT_LEASE_TIMEOUT_MS = 15_000;

export interface SseHubChannel {
  postMessage(data: unknown): void;
  addEventListener?(type: 'message', listener: (ev: MessageEvent) => void): void;
  removeEventListener?(type: 'message', listener: (ev: MessageEvent) => void): void;
  onmessage?: ((ev: MessageEvent) => void) | null;
  close(): void;
}

export interface SseAuthError {
  status: number;
  code: ApiErrorCode;
  message: string;
}

export interface SseTabSubscriberCallbacks {
  onSnapshot: (snapshot: unknown) => void;
  onEvent: (event: unknown) => void;
  onStatusChange?: (status: TransportConnectionStatus) => void;
  onAuthError?: (error: SseAuthError) => void;
  onDeviceRevoked?: (dispositivoId?: string) => void;
}

export interface SseUpstreamHandle {
  close: () => void;
}

export interface SseUpstreamCallbacks {
  onSnapshot: (snapshot: unknown) => void;
  onEvent: (event: unknown) => void;
  onStatusChange: (status: TransportConnectionStatus) => void;
  onAuthError: (error: SseAuthError) => void;
  onDeviceRevoked: (dispositivoId?: string) => void;
}

export interface SseHubSubscribeOptions {
  streamKey: string;
  streamName: SseStreamName;
  callbacks: SseTabSubscriberCallbacks;
  openUpstream: (callbacks: SseUpstreamCallbacks) => SseUpstreamHandle;
  reduceSnapshot?: (snapshot: unknown, event: unknown) => unknown;
}

export interface SseTabHubOptions {
  tabId?: string;
  channelName?: string;
  channelFactory?: (name: string) => SseHubChannel;
  isHttp1?: boolean;
  maxConcurrentSse?: number;
  electionWaitMs?: number;
  leaseIntervalMs?: number;
  leaseTimeoutMs?: number;
  isVisible?: () => boolean;
  nowFn?: () => number;
}

interface SlotEntry {
  streamKey: string;
  leaderId: string;
  streamName: SseStreamName;
  visible: boolean;
  lastVisibleAt: number;
}

type HubMessage =
  | {
      type: 'join';
      streamKey: string;
      tabId: string;
      streamName: SseStreamName;
      visible: boolean;
      lastVisibleAt: number;
    }
  | {
      type: 'welcome';
      streamKey: string;
      leaderId: string;
      targetTabId: string;
      snapshot: unknown;
      hasSnapshot: boolean;
      status: TransportConnectionStatus;
      streamName: SseStreamName;
      visible: boolean;
      lastVisibleAt: number;
    }
  | {
      type: 'leader_claim';
      streamKey: string;
      leaderId: string;
      streamName: SseStreamName;
      visible: boolean;
      lastVisibleAt: number;
    }
  | {
      type: 'leader_lease';
      streamKey: string;
      leaderId: string;
      visible: boolean;
      lastVisibleAt: number;
    }
  | {
      type: 'leader_released';
      streamKey: string;
      leaderId: string;
    }
  | {
      type: 'snapshot';
      streamKey: string;
      leaderId: string;
      snapshot: unknown;
    }
  | {
      type: 'event';
      streamKey: string;
      leaderId: string;
      event: unknown;
    }
  | {
      type: 'status';
      streamKey: string;
      leaderId: string;
      status: TransportConnectionStatus;
    }
  | {
      type: 'auth_error';
      streamKey: string;
      leaderId: string;
      error: SseAuthError;
    }
  | {
      type: 'device_revoked';
      streamKey: string;
      leaderId: string;
      dispositivoId?: string;
    }
  | {
      type: 'slot_announce';
      streamKey: string;
      leaderId: string;
      streamName: SseStreamName;
      visible: boolean;
      lastVisibleAt: number;
    }
  | {
      type: 'slot_released';
      streamKey: string;
      leaderId: string;
      reservedLeaderId?: string;
    }
  | {
      type: 'slot_evict';
      streamKey: string;
      targetLeaderId: string;
      reservedLeaderId: string;
    };

interface LocalStreamEntry {
  streamKey: string;
  streamName: SseStreamName;
  subscribers: Set<SseTabSubscriberCallbacks>;
  openUpstream: (callbacks: SseUpstreamCallbacks) => SseUpstreamHandle;
  reduceSnapshot: ((snapshot: unknown, event: unknown) => unknown) | undefined;
  role: 'electing' | 'leader' | 'follower';
  leaderId: string | null;
  lastSnapshot: unknown;
  hasSnapshot: boolean;
  lastStatus: TransportConnectionStatus;
  upstream: SseUpstreamHandle | null;
  standby: boolean;
  electionTimer: ReturnType<typeof setTimeout> | null;
  leaseSendTimer: ReturnType<typeof setInterval> | null;
  leaseWatchTimer: ReturnType<typeof setTimeout> | null;
  evictWaitTimer: ReturnType<typeof setTimeout> | null;
}

function generateTabId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Detects whether the current page was loaded over HTTP/1.x (where browsers
 * enforce a 6-connection per-origin TCP pool) vs HTTP/2 or HTTP/3.
 */
export function detectIsHttp1Protocol(): boolean {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return true;
  }
  try {
    const entries = performance.getEntriesByType('navigation') as Array<{
      nextHopProtocol?: string;
    }>;
    const proto = entries[0]?.nextHopProtocol?.toLowerCase() ?? '';
    if (proto.startsWith('h2') || proto.startsWith('h3')) {
      return false;
    }
  } catch {
    // Fallback conservatively to HTTP/1.1 budget.
  }
  return true;
}

function compareSlotPriority(a: SlotEntry, b: SlotEntry): number {
  if (a.visible !== b.visible) {
    return a.visible ? 1 : -1;
  }
  const aIsTv = a.streamName === 'tv';
  const bIsTv = b.streamName === 'tv';
  if (aIsTv !== bIsTv) {
    return aIsTv ? 1 : -1;
  }
  return a.lastVisibleAt - b.lastVisibleAt;
}

/**
 * Coordinates cross-tab SSE leader election over `BroadcastChannel` and caps
 * concurrent upstream SSE sockets on HTTP/1.1 origins so REST mutations and
 * page refreshes never starve on the browser's 6-connection pool.
 */
export class SseTabHub {
  readonly tabId: string;
  private readonly isHttp1: boolean;
  private readonly maxConcurrentSse: number;
  private readonly electionWaitMs: number;
  private readonly leaseIntervalMs: number;
  private readonly leaseTimeoutMs: number;
  private readonly isVisibleFn: () => boolean;
  private readonly nowFn: () => number;
  private readonly channel: SseHubChannel | null;
  private readonly messageListener: (ev: MessageEvent) => void;
  private readonly visibilityListener: (() => void) | null = null;

  private readonly entries = new Map<string, LocalStreamEntry>();
  private readonly activeSlots = new Map<string, SlotEntry>();
  private lastVisibleAt: number;
  private disposed = false;

  constructor(options: SseTabHubOptions = {}) {
    this.tabId = options.tabId ?? generateTabId();
    this.isHttp1 = options.isHttp1 ?? detectIsHttp1Protocol();
    this.maxConcurrentSse =
      options.maxConcurrentSse ?? (this.isHttp1 ? MAX_HTTP1_SSE_SLOTS : Infinity);
    this.electionWaitMs = options.electionWaitMs ?? DEFAULT_ELECTION_WAIT_MS;
    this.leaseIntervalMs = options.leaseIntervalMs ?? DEFAULT_LEASE_INTERVAL_MS;
    this.leaseTimeoutMs = options.leaseTimeoutMs ?? DEFAULT_LEASE_TIMEOUT_MS;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.isVisibleFn =
      options.isVisible ??
      (() =>
        typeof document === 'undefined' || document.visibilityState !== 'hidden');
    this.lastVisibleAt = this.nowFn();

    const channelName = options.channelName ?? SSE_TAB_HUB_CHANNEL;
    if (options.channelFactory) {
      this.channel = options.channelFactory(channelName);
    } else if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(channelName);
    } else {
      this.channel = null;
    }

    this.messageListener = (ev: MessageEvent) => {
      this.handleMessage(ev.data as HubMessage);
    };

    if (this.channel) {
      if (typeof this.channel.addEventListener === 'function') {
        this.channel.addEventListener('message', this.messageListener);
      } else {
        this.channel.onmessage = this.messageListener;
      }
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this.visibilityListener = () => {
        this.notifyVisibilityChange(document.visibilityState !== 'hidden');
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
  }

  /**
   * Notifies the hub that this tab's visibility changed, promoting any standby
   * leader streams when the tab returns to the foreground.
   */
  notifyVisibilityChange(visible: boolean): void {
    if (this.disposed) {
      return;
    }
    if (visible) {
      this.lastVisibleAt = this.nowFn();
    }
    for (const entry of this.entries.values()) {
      if (entry.role === 'leader') {
        const slot = this.activeSlots.get(entry.streamKey);
        if (slot && slot.leaderId === this.tabId) {
          slot.visible = visible;
          slot.lastVisibleAt = this.lastVisibleAt;
          this.post({
            type: 'slot_announce',
            streamKey: entry.streamKey,
            leaderId: this.tabId,
            streamName: entry.streamName,
            visible,
            lastVisibleAt: this.lastVisibleAt,
          });
        }
        if (visible && entry.standby) {
          this.tryOpenLeaderUpstream(entry);
        }
      }
    }
  }

  /**
   * Subscribes to a deduplicated stream key. Returns an unsubscribe handle.
   */
  subscribe(options: SseHubSubscribeOptions): () => void {
    if (this.disposed) {
      return () => {};
    }

    let entry = this.entries.get(options.streamKey);
    if (!entry) {
      entry = {
        streamKey: options.streamKey,
        streamName: options.streamName,
        subscribers: new Set([options.callbacks]),
        openUpstream: options.openUpstream,
        reduceSnapshot: options.reduceSnapshot,
        role: 'electing',
        leaderId: null,
        lastSnapshot: null,
        hasSnapshot: false,
        lastStatus: 'reconnecting',
        upstream: null,
        standby: false,
        electionTimer: null,
        leaseSendTimer: null,
        leaseWatchTimer: null,
        evictWaitTimer: null,
      };
      this.entries.set(options.streamKey, entry);
      this.startElection(entry);
    } else {
      entry.subscribers.add(options.callbacks);
      entry.openUpstream = options.openUpstream;
      if (options.reduceSnapshot) {
        entry.reduceSnapshot = options.reduceSnapshot;
      }
      if (entry.hasSnapshot) {
        options.callbacks.onSnapshot(entry.lastSnapshot);
      }
      options.callbacks.onStatusChange?.(entry.lastStatus);
    }

    let unsubscribed = false;
    return () => {
      if (unsubscribed) {
        return;
      }
      unsubscribed = true;
      const current = this.entries.get(options.streamKey);
      if (!current) {
        return;
      }
      current.subscribers.delete(options.callbacks);
      if (current.subscribers.size === 0) {
        this.teardownEntry(current, true);
      }
    };
  }

  /**
   * Synchronously aborts all leader upstream SSE sockets on `beforeunload` /
   * `pagehide` and releases leadership so surviving tabs can take over immediately.
   */
  releaseAllForUnload(): void {
    for (const entry of [...this.entries.values()]) {
      this.teardownEntry(entry, false);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.releaseAllForUnload();
    if (
      this.visibilityListener &&
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
    }
    if (this.channel) {
      if (typeof this.channel.removeEventListener === 'function') {
        this.channel.removeEventListener('message', this.messageListener);
      } else {
        this.channel.onmessage = null;
      }
      this.channel.close();
    }
  }

  private post(message: HubMessage): void {
    if (this.disposed || !this.channel) {
      return;
    }
    try {
      this.channel.postMessage(message);
    } catch {
      // Ignore closed BroadcastChannel errors during unload.
    }
  }

  private clearEntryTimers(entry: LocalStreamEntry): void {
    if (entry.electionTimer !== null) {
      clearTimeout(entry.electionTimer);
      entry.electionTimer = null;
    }
    if (entry.leaseSendTimer !== null) {
      clearInterval(entry.leaseSendTimer);
      entry.leaseSendTimer = null;
    }
    if (entry.leaseWatchTimer !== null) {
      clearTimeout(entry.leaseWatchTimer);
      entry.leaseWatchTimer = null;
    }
    if (entry.evictWaitTimer !== null) {
      clearTimeout(entry.evictWaitTimer);
      entry.evictWaitTimer = null;
    }
  }

  private resetFollowerWatchdog(entry: LocalStreamEntry): void {
    if (entry.leaseWatchTimer !== null) {
      clearTimeout(entry.leaseWatchTimer);
    }
    entry.leaseWatchTimer = setTimeout(() => {
      entry.leaseWatchTimer = null;
      if (this.disposed || entry.role !== 'follower' || entry.subscribers.size === 0) {
        return;
      }
      this.startElection(entry);
    }, this.leaseTimeoutMs);
  }

  private startElection(entry: LocalStreamEntry): void {
    this.clearEntryTimers(entry);
    if (entry.upstream) {
      entry.upstream.close();
      entry.upstream = null;
    }
    entry.standby = false;
    entry.role = 'electing';
    entry.leaderId = null;

    if (!this.channel) {
      this.becomeLeader(entry);
      return;
    }

    const visible = this.isVisibleFn();
    if (visible) {
      this.lastVisibleAt = this.nowFn();
    }

    this.post({
      type: 'join',
      streamKey: entry.streamKey,
      tabId: this.tabId,
      streamName: entry.streamName,
      visible,
      lastVisibleAt: this.lastVisibleAt,
    });

    entry.electionTimer = setTimeout(() => {
      entry.electionTimer = null;
      if (this.disposed || entry.role !== 'electing' || entry.subscribers.size === 0) {
        return;
      }
      this.becomeLeader(entry);
    }, this.electionWaitMs);
  }

  private becomeLeader(entry: LocalStreamEntry): void {
    this.clearEntryTimers(entry);
    entry.role = 'leader';
    entry.leaderId = this.tabId;

    const visible = this.isVisibleFn();
    if (visible) {
      this.lastVisibleAt = this.nowFn();
    }

    this.post({
      type: 'leader_claim',
      streamKey: entry.streamKey,
      leaderId: this.tabId,
      streamName: entry.streamName,
      visible,
      lastVisibleAt: this.lastVisibleAt,
    });

    entry.leaseSendTimer = setInterval(() => {
      if (this.disposed || entry.role !== 'leader') {
        return;
      }
      const isVis = this.isVisibleFn();
      if (isVis) {
        this.lastVisibleAt = this.nowFn();
      }
      this.post({
        type: 'leader_lease',
        streamKey: entry.streamKey,
        leaderId: this.tabId,
        visible: isVis,
        lastVisibleAt: this.lastVisibleAt,
      });
    }, this.leaseIntervalMs);

    this.tryOpenLeaderUpstream(entry);
  }

  private tryOpenLeaderUpstream(entry: LocalStreamEntry): void {
    if (this.disposed || entry.role !== 'leader' || entry.upstream) {
      return;
    }

    const visible = this.isVisibleFn();
    if (visible) {
      this.lastVisibleAt = this.nowFn();
    }
    const candidateSlot: SlotEntry = {
      streamKey: entry.streamKey,
      leaderId: this.tabId,
      streamName: entry.streamName,
      visible,
      lastVisibleAt: this.lastVisibleAt,
    };

    if (
      this.isHttp1 &&
      !this.activeSlots.has(entry.streamKey) &&
      this.activeSlots.size >= this.maxConcurrentSse
    ) {
      const lowest = this.findLowestPrioritySlot();
      if (lowest && compareSlotPriority(candidateSlot, lowest) > 0) {
        entry.standby = true;
        this.activeSlots.delete(lowest.streamKey);
        this.post({
          type: 'slot_evict',
          streamKey: lowest.streamKey,
          targetLeaderId: lowest.leaderId,
          reservedLeaderId: this.tabId,
        });
        if (entry.evictWaitTimer === null) {
          entry.evictWaitTimer = setTimeout(() => {
            entry.evictWaitTimer = null;
            if (!this.disposed && entry.role === 'leader' && !entry.upstream) {
              this.tryOpenLeaderUpstream(entry);
            }
          }, 50);
        }
        return;
      }

      entry.standby = true;
      return;
    }

    this.acquireSlotAndOpenUpstream(entry, candidateSlot);
  }

  private findLowestPrioritySlot(): SlotEntry | null {
    let lowest: SlotEntry | null = null;
    for (const slot of this.activeSlots.values()) {
      if (!lowest || compareSlotPriority(slot, lowest) < 0) {
        lowest = slot;
      }
    }
    return lowest;
  }

  private acquireSlotAndOpenUpstream(
    entry: LocalStreamEntry,
    slot: SlotEntry,
  ): void {
    if (this.disposed || entry.role !== 'leader' || entry.upstream) {
      return;
    }
    if (
      this.isHttp1 &&
      !this.activeSlots.has(entry.streamKey) &&
      this.activeSlots.size >= this.maxConcurrentSse
    ) {
      entry.standby = true;
      return;
    }
    if (entry.evictWaitTimer !== null) {
      clearTimeout(entry.evictWaitTimer);
      entry.evictWaitTimer = null;
    }
    entry.standby = false;
    this.activeSlots.set(entry.streamKey, slot);
    this.post({
      type: 'slot_announce',
      streamKey: entry.streamKey,
      leaderId: this.tabId,
      streamName: entry.streamName,
      visible: slot.visible,
      lastVisibleAt: slot.lastVisibleAt,
    });

    entry.upstream = entry.openUpstream({
      onSnapshot: (snapshot) => {
        if (entry.role !== 'leader') return;
        entry.lastSnapshot = snapshot;
        entry.hasSnapshot = true;
        for (const sub of [...entry.subscribers]) {
          sub.onSnapshot(snapshot);
        }
        this.post({
          type: 'snapshot',
          streamKey: entry.streamKey,
          leaderId: this.tabId,
          snapshot,
        });
      },
      onEvent: (event) => {
        if (entry.role !== 'leader') return;
        if (entry.hasSnapshot && entry.reduceSnapshot) {
          entry.lastSnapshot = entry.reduceSnapshot(entry.lastSnapshot, event);
        }
        for (const sub of [...entry.subscribers]) {
          sub.onEvent(event);
        }
        this.post({
          type: 'event',
          streamKey: entry.streamKey,
          leaderId: this.tabId,
          event,
        });
      },
      onStatusChange: (status) => {
        if (entry.role !== 'leader') return;
        entry.lastStatus = status;
        for (const sub of [...entry.subscribers]) {
          sub.onStatusChange?.(status);
        }
        this.post({
          type: 'status',
          streamKey: entry.streamKey,
          leaderId: this.tabId,
          status,
        });
      },
      onAuthError: (error) => {
        if (entry.role !== 'leader') return;
        for (const sub of [...entry.subscribers]) {
          sub.onAuthError?.(error);
        }
        this.post({
          type: 'auth_error',
          streamKey: entry.streamKey,
          leaderId: this.tabId,
          error,
        });
      },
      onDeviceRevoked: (dispositivoId) => {
        if (entry.role !== 'leader') return;
        for (const sub of [...entry.subscribers]) {
          sub.onDeviceRevoked?.(dispositivoId);
        }
        this.post({
          type: 'device_revoked',
          streamKey: entry.streamKey,
          leaderId: this.tabId,
          ...(dispositivoId !== undefined ? { dispositivoId } : {}),
        });
      },
    });
  }

  private yieldToLeader(
    entry: LocalStreamEntry,
    leaderId: string,
    snapshotInfo?: { snapshot: unknown; hasSnapshot: boolean; status: TransportConnectionStatus },
  ): void {
    const wasLeader = entry.role === 'leader';
    this.clearEntryTimers(entry);
    if (entry.upstream) {
      entry.upstream.close();
      entry.upstream = null;
    }
    entry.standby = false;
    if (wasLeader) {
      const slot = this.activeSlots.get(entry.streamKey);
      if (slot && slot.leaderId === this.tabId) {
        this.activeSlots.delete(entry.streamKey);
        this.post({
          type: 'slot_released',
          streamKey: entry.streamKey,
          leaderId: this.tabId,
        });
      }
    }
    entry.role = 'follower';
    entry.leaderId = leaderId;
    this.resetFollowerWatchdog(entry);

    if (snapshotInfo) {
      entry.lastStatus = snapshotInfo.status;
      for (const sub of [...entry.subscribers]) {
        sub.onStatusChange?.(snapshotInfo.status);
      }
      if (snapshotInfo.hasSnapshot && !entry.hasSnapshot) {
        entry.lastSnapshot = snapshotInfo.snapshot;
        entry.hasSnapshot = true;
        for (const sub of [...entry.subscribers]) {
          sub.onSnapshot(snapshotInfo.snapshot);
        }
      }
    }
  }

  private teardownEntry(entry: LocalStreamEntry, removeFromMap: boolean): void {
    const wasLeader = entry.role === 'leader';
    this.clearEntryTimers(entry);
    if (entry.upstream) {
      entry.upstream.close();
      entry.upstream = null;
    }
    entry.standby = false;

    if (wasLeader) {
      entry.role = 'follower';
      entry.leaderId = null;
      const slot = this.activeSlots.get(entry.streamKey);
      if (slot && slot.leaderId === this.tabId) {
        this.activeSlots.delete(entry.streamKey);
        this.post({
          type: 'slot_released',
          streamKey: entry.streamKey,
          leaderId: this.tabId,
        });
      }
      this.post({
        type: 'leader_released',
        streamKey: entry.streamKey,
        leaderId: this.tabId,
      });
    }

    if (removeFromMap) {
      this.entries.delete(entry.streamKey);
    }
  }

  private tryPromoteStandbyLeaders(): void {
    if (this.disposed) {
      return;
    }
    const standbyLeaders = [...this.entries.values()].filter(
      (e) => e.role === 'leader' && e.standby && !e.upstream,
    );
    standbyLeaders.sort((a, b) => {
      const visA = this.isVisibleFn();
      const slotA: SlotEntry = {
        streamKey: a.streamKey,
        leaderId: this.tabId,
        streamName: a.streamName,
        visible: visA,
        lastVisibleAt: this.lastVisibleAt,
      };
      const slotB: SlotEntry = {
        streamKey: b.streamKey,
        leaderId: this.tabId,
        streamName: b.streamName,
        visible: visA,
        lastVisibleAt: this.lastVisibleAt,
      };
      return compareSlotPriority(slotB, slotA);
    });

    for (const entry of standbyLeaders) {
      if (this.isHttp1 && this.activeSlots.size >= this.maxConcurrentSse) {
        break;
      }
      this.tryOpenLeaderUpstream(entry);
    }
  }

  private handleMessage(msg: HubMessage | null | undefined): void {
    if (this.disposed || !msg || typeof msg !== 'object') {
      return;
    }

    if (msg.type === 'slot_announce') {
      this.activeSlots.set(msg.streamKey, {
        streamKey: msg.streamKey,
        leaderId: msg.leaderId,
        streamName: msg.streamName,
        visible: msg.visible,
        lastVisibleAt: msg.lastVisibleAt,
      });
      return;
    }

    if (msg.type === 'slot_released') {
      const existing = this.activeSlots.get(msg.streamKey);
      if (existing && existing.leaderId === msg.leaderId) {
        this.activeSlots.delete(msg.streamKey);
      }
      if (!msg.reservedLeaderId || msg.reservedLeaderId === this.tabId) {
        this.tryPromoteStandbyLeaders();
      }
      return;
    }

    if (msg.type === 'slot_evict') {
      const entry = this.entries.get(msg.streamKey);
      if (entry && entry.role === 'leader' && msg.targetLeaderId === this.tabId) {
        if (entry.upstream) {
          entry.upstream.close();
          entry.upstream = null;
        }
        entry.standby = true;
        this.activeSlots.delete(entry.streamKey);
        this.post({
          type: 'slot_released',
          streamKey: entry.streamKey,
          leaderId: this.tabId,
          reservedLeaderId: msg.reservedLeaderId,
        });
      }
      return;
    }

    const entry = this.entries.get(msg.streamKey);
    if (!entry) {
      return;
    }

    switch (msg.type) {
      case 'join': {
        if (entry.role === 'leader') {
          const visible = this.isVisibleFn();
          this.post({
            type: 'welcome',
            streamKey: entry.streamKey,
            leaderId: this.tabId,
            targetTabId: msg.tabId,
            snapshot: entry.lastSnapshot,
            hasSnapshot: entry.hasSnapshot,
            status: entry.lastStatus,
            streamName: entry.streamName,
            visible,
            lastVisibleAt: this.lastVisibleAt,
          });
        }
        break;
      }

      case 'welcome': {
        if (msg.targetTabId === this.tabId || entry.role === 'electing') {
          this.yieldToLeader(entry, msg.leaderId, {
            snapshot: msg.snapshot,
            hasSnapshot: msg.hasSnapshot,
            status: msg.status,
          });
        }
        break;
      }

      case 'leader_claim': {
        if (entry.role === 'leader') {
          if (msg.leaderId < this.tabId) {
            this.yieldToLeader(entry, msg.leaderId);
          } else {
            this.post({
              type: 'welcome',
              streamKey: entry.streamKey,
              leaderId: this.tabId,
              targetTabId: msg.leaderId,
              snapshot: entry.lastSnapshot,
              hasSnapshot: entry.hasSnapshot,
              status: entry.lastStatus,
              streamName: entry.streamName,
              visible: this.isVisibleFn(),
              lastVisibleAt: this.lastVisibleAt,
            });
          }
        } else if (entry.role === 'electing' || entry.leaderId === msg.leaderId) {
          this.yieldToLeader(entry, msg.leaderId);
        }
        break;
      }

      case 'leader_lease': {
        if (entry.role === 'follower' && entry.leaderId === msg.leaderId) {
          this.resetFollowerWatchdog(entry);
        }
        break;
      }

      case 'leader_released': {
        if (entry.role === 'follower' && entry.leaderId === msg.leaderId) {
          this.startElection(entry);
        }
        break;
      }

      case 'snapshot': {
        if (entry.role === 'follower' && entry.leaderId === msg.leaderId) {
          this.resetFollowerWatchdog(entry);
          entry.lastSnapshot = msg.snapshot;
          entry.hasSnapshot = true;
          for (const sub of [...entry.subscribers]) {
            sub.onSnapshot(msg.snapshot);
          }
        }
        break;
      }

      case 'event': {
        if (entry.role === 'follower' && entry.leaderId === msg.leaderId) {
          this.resetFollowerWatchdog(entry);
          if (entry.hasSnapshot && entry.reduceSnapshot) {
            entry.lastSnapshot = entry.reduceSnapshot(entry.lastSnapshot, msg.event);
          }
          for (const sub of [...entry.subscribers]) {
            sub.onEvent(msg.event);
          }
        }
        break;
      }

      case 'status': {
        if (entry.role === 'follower' && entry.leaderId === msg.leaderId) {
          entry.lastStatus = msg.status;
          for (const sub of [...entry.subscribers]) {
            sub.onStatusChange?.(msg.status);
          }
        }
        break;
      }

      case 'auth_error': {
        if (entry.role === 'follower' && entry.leaderId === msg.leaderId) {
          for (const sub of [...entry.subscribers]) {
            sub.onAuthError?.(msg.error);
          }
        }
        break;
      }

      case 'device_revoked': {
        if (entry.role === 'follower' && entry.leaderId === msg.leaderId) {
          for (const sub of [...entry.subscribers]) {
            sub.onDeviceRevoked?.(msg.dispositivoId);
          }
        }
        break;
      }
    }
  }
}

let sharedBrowserHub: SseTabHub | null = null;

/**
 * Returns the process-wide `SseTabHub` singleton for browser runtime tabs.
 */
export function getSharedBrowserSseTabHub(): SseTabHub {
  if (!sharedBrowserHub) {
    sharedBrowserHub = new SseTabHub();
  }
  return sharedBrowserHub;
}
