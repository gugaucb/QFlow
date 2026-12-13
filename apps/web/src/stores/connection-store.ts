import { create } from 'zustand';
import type { TransportConnectionStatus } from '@qflow/contracts';

export interface ConnectionStoreState {
  status: TransportConnectionStatus;
  serverOffsetMs: number;
  lastSyncedAt: string | null;
  revokedDeviceId: string | null;
  setStatus: (status: TransportConnectionStatus) => void;
  setServerOffsetMs: (offsetMs: number, serverNow: string) => void;
  syncFromServerNow: (serverNow: string) => void;
  markRevoked: (dispositivoId?: string | null) => void;
  reset: () => void;
}

export const useConnectionStore = create<ConnectionStoreState>((set) => ({
  status: 'connected',
  serverOffsetMs: 0,
  lastSyncedAt: null,
  revokedDeviceId: null,
  setStatus: (status) => set({ status }),
  setServerOffsetMs: (offsetMs, serverNow) =>
    set({ serverOffsetMs: offsetMs, lastSyncedAt: serverNow }),
  syncFromServerNow: (serverNow) => {
    const serverMs = Date.parse(serverNow);
    if (!Number.isNaN(serverMs)) {
      set({ serverOffsetMs: serverMs - Date.now(), lastSyncedAt: serverNow });
    }
  },
  markRevoked: (dispositivoId) =>
    set({
      status: 'revoked',
      revokedDeviceId: dispositivoId ?? null,
    }),
  reset: () =>
    set({
      status: 'connected',
      serverOffsetMs: 0,
      lastSyncedAt: null,
      revokedDeviceId: null,
    }),
}));
