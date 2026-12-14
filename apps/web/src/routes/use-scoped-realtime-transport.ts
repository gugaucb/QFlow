import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SurfaceSessionMode } from '../components/ui/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ApiRealtimeTransport } from '../transports/api-realtime-transport.js';
import { ensureFreshHumanAccessToken } from '../transports/human-session-manager.js';
import type { UnitScopeOutletContext } from './UnitScopeLayout.js';

export function resolveScopeSessionMode(
  scope: UnitScopeOutletContext,
  defaultDeviceApelido: string,
): SurfaceSessionMode {
  return scope.actorMode === 'device'
    ? {
        kind: 'device',
        apelido: scope.dispositivo?.apelido ?? defaultDeviceApelido,
      }
    : {
        kind: 'human',
        nome: scope.usuario?.nome ?? null,
      };
}

export interface ScopedRealtimeTransportResult {
  readonly transport: ApiRealtimeTransport;
  readonly isDeviceMode: boolean;
  readonly authError: string | null;
  readonly handleDeviceRevoked: () => void;
}

/**
 * Shared `ApiRealtimeTransport` lifecycle for canonical unit-scoped routes
 * (`/o/:orgSlug/u/:unitSlug/{tv,totem,mesa,noc}`). Enforces actor-mode
 * credential precedence (omitting `Authorization` in device mode, attaching
 * `Bearer` refresh in human mode) and paired-device heartbeat + revocation.
 */
export function useScopedRealtimeTransport(
  scope: UnitScopeOutletContext,
): ScopedRealtimeTransportResult {
  const navigate = useNavigate();
  const clearPairedDevice = useAuthStore((s) => s.clearPairedDevice);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const markRevoked = useConnectionStore((s) => s.markRevoked);

  const [authError, setAuthError] = useState<string | null>(null);

  const isDeviceMode = scope.actorMode === 'device';
  const holdOnDeviceAuthErrorRef = useRef(scope.holdOnDeviceAuthError);
  holdOnDeviceAuthErrorRef.current = scope.holdOnDeviceAuthError;

  useEffect(() => {
    setAuthError(null);
  }, [scope.unidade.id, scope.actorMode]);

  const transport = useMemo(
    () =>
      new ApiRealtimeTransport({
        getAccessToken: () =>
          isDeviceMode ? null : useAuthStore.getState().accessToken,
        ...(isDeviceMode
          ? {}
          : {
              onUnauthorized: (failedToken: string | null) =>
                ensureFreshHumanAccessToken(failedToken, {
                  onClockSync: syncFromServerNow,
                }),
            }),
        onAuthError: (err) => {
          if (isDeviceMode && err.status === 401 && err.code === 'UNAUTHORIZED') {
            holdOnDeviceAuthErrorRef.current?.();
            clearPairedDevice();
          }
          setAuthError(err.message);
        },
        onStatusChange: (status) => setConnectionStatus(status),
        onClockSync: (_offset, serverNow) => syncFromServerNow(serverNow),
        onDeviceRevoked: (dispositivoId) => {
          if (isDeviceMode) {
            markRevoked(dispositivoId);
          }
        },
      }),
    [
      isDeviceMode,
      clearPairedDevice,
      setConnectionStatus,
      syncFromServerNow,
      markRevoked,
    ],
  );

  useEffect(() => {
    return () => {
      transport.dispose();
    };
  }, [transport]);

  useEffect(() => {
    if (isDeviceMode) {
      transport.startDeviceHeartbeat();
    } else {
      transport.stopDeviceHeartbeat();
    }
    return () => {
      transport.stopDeviceHeartbeat();
    };
  }, [transport, isDeviceMode]);

  const handleDeviceRevoked = useCallback(() => {
    if (!isDeviceMode) {
      return;
    }
    clearPairedDevice();
    navigate('/parear?revoked=1', { replace: true });
  }, [isDeviceMode, clearPairedDevice, navigate]);

  return {
    transport,
    isDeviceMode,
    authError,
    handleDeviceRevoked,
  };
}
