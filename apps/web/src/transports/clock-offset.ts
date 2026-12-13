/**
 * Maintains the monotonic clock offset (`server_now - client_now`) so visual
 * timers and elapsed wait/service durations stay accurate even when kiosk or
 * workstation clocks drift from the PostgreSQL server clock.
 */
export class ServerClockOffset {
  private offsetMs = 0;
  private readonly nowFn: () => number;

  constructor(nowFn: () => number = () => Date.now()) {
    this.nowFn = nowFn;
  }

  sync(serverNowIso: string): number {
    const serverMs = Date.parse(serverNowIso);
    if (!Number.isNaN(serverMs)) {
      this.offsetMs = serverMs - this.nowFn();
    }
    return this.offsetMs;
  }

  getOffsetMs(): number {
    return this.offsetMs;
  }

  nowMs(): number {
    return this.nowFn() + this.offsetMs;
  }

  nowIso(): string {
    return new Date(this.nowMs()).toISOString();
  }

  elapsedSecondsSince(isoTimestamp: string): number {
    const startMs = Date.parse(isoTimestamp);
    if (Number.isNaN(startMs)) {
      return 0;
    }
    const diffMs = this.nowMs() - startMs;
    if (diffMs <= 0) {
      return 0;
    }
    return Math.floor(diffMs / 1000);
  }
}
