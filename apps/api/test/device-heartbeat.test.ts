import { describe, expect, it } from 'vitest';
import {
  DeviceHeartbeatTracker,
  HEARTBEAT_PERSIST_THROTTLE_MS,
} from '../src/services/device-heartbeat.js';

describe('DeviceHeartbeatTracker', () => {
  it('returns live lastSeenIso even when DB persistence is throttled', () => {
    const tracker = new DeviceHeartbeatTracker();
    const t0 = Date.parse('2026-12-13T10:00:00.000Z');
    const t1 = t0 + 20_000;
    const t2 = t0 + 40_000;

    expect(tracker.shouldPersist('dev-1', t0)).toBe(true);
    tracker.recordSeen('dev-1', t0, '2026-12-13T10:00:00.000Z');

    // Within 60s throttle window, DB persist is skipped, but live seen timestamp advances
    expect(tracker.shouldPersist('dev-1', t1)).toBe(false);
    tracker.recordSeen('dev-1', t1);
    expect(tracker.getLastSeenIso('dev-1')).toBe('2026-12-13T10:00:20.000Z');

    expect(tracker.shouldPersist('dev-1', t2)).toBe(false);
    tracker.recordSeen('dev-1', t2);
    expect(tracker.getLastSeenIso('dev-1')).toBe('2026-12-13T10:00:40.000Z');

    expect(tracker.shouldPersist('dev-1', t0 + HEARTBEAT_PERSIST_THROTTLE_MS)).toBe(true);
    expect(tracker.getLastSeenIso('missing')).toBeNull();
  });
});
