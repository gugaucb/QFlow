export const HEARTBEAT_PERSIST_THROTTLE_MS = 60_000;
export const DEVICE_ONLINE_THRESHOLD_MS = 45_000;

export interface TrackedHeartbeat {
  lastSeenMs: number;
  lastPersistedMs: number;
  lastPersistedIso: string;
}

/**
 * Tracks in-memory device heartbeats so frequent 20s device pings throttle
 * PostgreSQL writes to at most once every 60 seconds per device, while still
 * reporting accurate live liveness within the 45s threshold.
 */
export class DeviceHeartbeatTracker {
  private readonly entries = new Map<string, TrackedHeartbeat>();

  shouldPersist(dispositivoId: string, nowMs: number = Date.now()): boolean {
    const entry = this.entries.get(dispositivoId);
    if (!entry) {
      return true;
    }
    return nowMs - entry.lastPersistedMs >= HEARTBEAT_PERSIST_THROTTLE_MS;
  }

  recordSeen(
    dispositivoId: string,
    nowMs: number = Date.now(),
    persistedIso?: string,
  ): TrackedHeartbeat {
    const existing = this.entries.get(dispositivoId);
    if (persistedIso !== undefined) {
      const updated: TrackedHeartbeat = {
        lastSeenMs: nowMs,
        lastPersistedMs: nowMs,
        lastPersistedIso: persistedIso,
      };
      this.entries.set(dispositivoId, updated);
      return updated;
    }

    if (existing) {
      existing.lastSeenMs = nowMs;
      return existing;
    }

    const fallbackIso = new Date(nowMs).toISOString();
    const created: TrackedHeartbeat = {
      lastSeenMs: nowMs,
      lastPersistedMs: nowMs,
      lastPersistedIso: fallbackIso,
    };
    this.entries.set(dispositivoId, created);
    return created;
  }

  getOnlineDeviceIds(
    nowMs: number = Date.now(),
    thresholdMs: number = DEVICE_ONLINE_THRESHOLD_MS,
  ): string[] {
    const online: string[] = [];
    for (const [id, entry] of this.entries) {
      if (nowMs - entry.lastSeenMs <= thresholdMs) {
        online.push(id);
      }
    }
    return online;
  }

  isOnline(
    dispositivoId: string,
    nowMs: number = Date.now(),
    thresholdMs: number = DEVICE_ONLINE_THRESHOLD_MS,
  ): boolean {
    const entry = this.entries.get(dispositivoId);
    if (!entry) {
      return false;
    }
    return nowMs - entry.lastSeenMs <= thresholdMs;
  }

  getLastSeenIso(dispositivoId: string): string | null {
    const entry = this.entries.get(dispositivoId);
    if (!entry) {
      return null;
    }
    return new Date(entry.lastSeenMs).toISOString();
  }

  remove(dispositivoId: string): void {
    this.entries.delete(dispositivoId);
  }
}
