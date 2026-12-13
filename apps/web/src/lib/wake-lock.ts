export interface WakeLockSentinelLike {
  readonly released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
  removeEventListener?: (type: 'release', listener: () => void) => void;
}

export interface NavigatorWakeLockLike {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

export interface DocumentVisibilityLike {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener: (type: 'visibilitychange', listener: () => void) => void;
  removeEventListener: (type: 'visibilitychange', listener: () => void) => void;
}

export interface ScreenWakeLockController {
  isSupported: () => boolean;
  isLocked: () => boolean;
  isDesired: () => boolean;
  acquire: () => Promise<boolean>;
  release: () => Promise<void>;
  attachVisibilityListener: (onVisible?: () => void) => () => void;
}

/**
 * Manages the Screen Wake Lock API so a waiting patient's phone screen stays
 * awake after explicit activation, re-acquiring automatically when returning
 * to foreground (`visibilitychange`).
 */
export function createScreenWakeLockController(options?: {
  navigatorObj?: NavigatorWakeLockLike;
  documentObj?: DocumentVisibilityLike;
}): ScreenWakeLockController {
  const getNav = (): NavigatorWakeLockLike | undefined =>
    options?.navigatorObj ??
    (typeof navigator !== 'undefined'
      ? (navigator as unknown as NavigatorWakeLockLike)
      : undefined);

  const getDoc = (): DocumentVisibilityLike | undefined =>
    options?.documentObj ??
    (typeof document !== 'undefined'
      ? (document as unknown as DocumentVisibilityLike)
      : undefined);

  let sentinel: WakeLockSentinelLike | null = null;
  let desired = false;
  let inFlightAcquire: Promise<boolean> | null = null;

  const isSupported = (): boolean => {
    const nav = getNav();
    return Boolean(nav?.wakeLock && typeof nav.wakeLock.request === 'function');
  };

  const isLocked = (): boolean => sentinel !== null && !sentinel.released;

  const isDesired = (): boolean => desired;

  const handleSentinelRelease = () => {
    if (sentinel?.released) {
      sentinel = null;
    }
  };

  const acquire = async (): Promise<boolean> => {
    desired = true;
    if (isLocked()) {
      return true;
    }
    const nav = getNav();
    if (!nav?.wakeLock || typeof nav.wakeLock.request !== 'function') {
      return false;
    }
    if (inFlightAcquire) {
      return inFlightAcquire;
    }

    inFlightAcquire = (async () => {
      try {
        const nextSentinel = await nav.wakeLock!.request('screen');
        if (!desired) {
          await nextSentinel.release().catch(() => {});
          return false;
        }
        sentinel = nextSentinel;
        sentinel.addEventListener?.('release', handleSentinelRelease);
        return true;
      } catch {
        return false;
      } finally {
        inFlightAcquire = null;
      }
    })();

    return inFlightAcquire;
  };

  const release = async (): Promise<void> => {
    desired = false;
    const current = sentinel;
    sentinel = null;
    if (!current) {
      return;
    }
    current.removeEventListener?.('release', handleSentinelRelease);
    if (!current.released) {
      await current.release().catch(() => {});
    }
  };

  const attachVisibilityListener = (onVisible?: () => void): (() => void) => {
    const doc = getDoc();
    if (!doc) {
      return () => {};
    }

    const onVisibilityChange = () => {
      if (doc.visibilityState !== 'visible') {
        return;
      }
      if (desired && !isLocked()) {
        void acquire();
      }
      onVisible?.();
    };

    doc.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      doc.removeEventListener('visibilitychange', onVisibilityChange);
    };
  };

  return {
    isSupported,
    isLocked,
    isDesired,
    acquire,
    release,
    attachVisibilityListener,
  };
}
