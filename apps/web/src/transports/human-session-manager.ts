import { useAuthStore } from '../stores/auth-store.js';
import { refreshSessaoHumana, type AuthApiOptions } from './auth-api.js';
import { ApiTransportError } from './transport-error.js';

const HUMAN_AUTH_CHANNEL_NAME = 'qflow-human-auth-v1';
const HUMAN_REFRESH_LOCK_NAME = 'qflow-human-refresh-lock';

type HumanAuthBroadcastMessage =
  | {
      type: 'session_updated';
      accessToken: string;
      usuario: ReturnType<typeof useAuthStore.getState>['usuario'];
      organizacao?: ReturnType<typeof useAuthStore.getState>['organizacao'];
      unidades: ReturnType<typeof useAuthStore.getState>['unidades'];
    }
  | {
      type: 'session_cleared';
    };

let channel: BroadcastChannel | null = null;
let initialized = false;
let applyingRemote = false;
let inFlightRefresh: Promise<string | null> | null = null;
let lastBroadcastToken: string | null = null;

function ensureSyncInitialized(): void {
  if (initialized) {
    return;
  }
  initialized = true;
  lastBroadcastToken = useAuthStore.getState().accessToken;

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(HUMAN_AUTH_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<HumanAuthBroadcastMessage>) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object') {
          return;
        }
        applyingRemote = true;
        try {
          if (msg.type === 'session_updated') {
            lastBroadcastToken = msg.accessToken;
            if (msg.usuario) {
              useAuthStore.getState().setHumanSession({
                accessToken: msg.accessToken,
                usuario: msg.usuario,
                organizacao: msg.organizacao ?? null,
                unidades: msg.unidades,
              });
            } else {
              useAuthStore.getState().setAccessToken(msg.accessToken);
            }
          } else if (msg.type === 'session_cleared') {
            lastBroadcastToken = null;
            useAuthStore.getState().clearHumanSession();
          }
        } finally {
          applyingRemote = false;
        }
      };
    } catch {
      channel = null;
    }
  }

  useAuthStore.subscribe((state) => {
    if (applyingRemote || !channel) {
      return;
    }
    if (state.accessToken === lastBroadcastToken) {
      return;
    }
    lastBroadcastToken = state.accessToken;
    try {
      if (state.accessToken) {
        const msg: HumanAuthBroadcastMessage = {
          type: 'session_updated',
          accessToken: state.accessToken,
          usuario: state.usuario,
          organizacao: state.organizacao,
          unidades: state.unidades,
        };
        channel.postMessage(msg);
      } else {
        const msg: HumanAuthBroadcastMessage = { type: 'session_cleared' };
        channel.postMessage(msg);
      }
    } catch {
      // Ignore closed-channel errors
    }
  });
}

async function runWithCrossTabLock<T>(fn: () => Promise<T>): Promise<T> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  ) {
    return navigator.locks.request(HUMAN_REFRESH_LOCK_NAME, fn);
  }
  return fn();
}

/**
 * Ensures a fresh human JWT access token, coalescing concurrent refresh calls
 * within the same tab and across tabs via BroadcastChannel + Web Locks so
 * refresh token rotation does not revoke sibling tabs or trigger reuse detection.
 */
export async function ensureFreshHumanAccessToken(
  failedToken?: string | null,
  options: AuthApiOptions = {},
): Promise<string | null> {
  ensureSyncInitialized();

  const currentBefore = useAuthStore.getState().accessToken;
  if (failedToken && currentBefore && currentBefore !== failedToken) {
    return currentBefore;
  }

  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  inFlightRefresh = runWithCrossTabLock(async () => {
    const currentInsideLock = useAuthStore.getState().accessToken;
    if (failedToken && currentInsideLock && currentInsideLock !== failedToken) {
      return currentInsideLock;
    }

    try {
      const refreshed = await refreshSessaoHumana(options);
      useAuthStore.getState().setAccessToken(refreshed.access_token);
      return refreshed.access_token;
    } catch (err) {
      if (
        err instanceof ApiTransportError &&
        (err.status === 401 || err.status === 403)
      ) {
        useAuthStore.getState().clearHumanSession();
      }
      return null;
    }
  }).finally(() => {
    inFlightRefresh = null;
  });

  return inFlightRefresh;
}

/**
 * Initializes cross-tab human session synchronization without triggering any network request.
 */
export function initHumanSessionSync(): void {
  ensureSyncInitialized();
}

export function resetHumanSessionManagerForTests(): void {
  inFlightRefresh = null;
  lastBroadcastToken = useAuthStore.getState().accessToken;
}
