import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SurfaceFrame } from '../components/ui/index.js';
import { TvView } from '../features/tv/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ApiRealtimeTransport } from '../transports/api-realtime-transport.js';
import {
  buscarMe,
  refreshSessaoHumana,
  renovarSessaoDispositivo,
} from '../transports/auth-api.js';

/**
 * Isolated public TV de Salão route (`/tv`).
 * Connects strictly to `/stream/tv` and never exposes links or access to `/noc`.
 */
export function TvRoute() {
  const navigate = useNavigate();
  const dispositivo = useAuthStore((s) => s.dispositivo);
  const accessToken = useAuthStore((s) => s.accessToken);
  const selectedUnidadeId = useAuthStore((s) => s.selectedUnidadeId);
  const unidades = useAuthStore((s) => s.unidades);
  const setPairedDevice = useAuthStore((s) => s.setPairedDevice);
  const clearPairedDevice = useAuthStore((s) => s.clearPairedDevice);
  const setHumanSession = useAuthStore((s) => s.setHumanSession);

  const connectionStatus = useConnectionStore((s) => s.status);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const markRevoked = useConnectionStore((s) => s.markRevoked);

  const [resolvingSession, setResolvingSession] = useState(false);

  const unidadeId =
    dispositivo?.unidade_id ?? selectedUnidadeId ?? unidades[0]?.id ?? null;

  useEffect(() => {
    if (connectionStatus === 'revoked') {
      clearPairedDevice();
      navigate('/parear?revoked=1', { replace: true });
    }
  }, [connectionStatus, clearPairedDevice, navigate]);

  useEffect(() => {
    if (unidadeId) {
      return;
    }

    let cancelled = false;
    setResolvingSession(true);

    void (async () => {
      try {
        const deviceRes = await renovarSessaoDispositivo({
          onClockSync: syncFromServerNow,
        });
        if (!cancelled) {
          setPairedDevice(deviceRes.dispositivo);
          setResolvingSession(false);
        }
        return;
      } catch {
        // Fallback to human admin session
      }

      try {
        const refreshed = await refreshSessaoHumana({
          onClockSync: syncFromServerNow,
        });
        const me = await buscarMe(refreshed.access_token, {
          onClockSync: syncFromServerNow,
        });
        if (!cancelled) {
          setHumanSession({
            accessToken: refreshed.access_token,
            usuario: me.usuario,
            unidades: me.unidades,
          });
          setResolvingSession(false);
        }
      } catch {
        if (!cancelled) {
          setResolvingSession(false);
          navigate('/parear', { replace: true });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    unidadeId,
    navigate,
    setPairedDevice,
    setHumanSession,
    syncFromServerNow,
  ]);

  const transport = useMemo(
    () =>
      new ApiRealtimeTransport({
        getAccessToken: () => useAuthStore.getState().accessToken,
        onStatusChange: (status) => setConnectionStatus(status),
        onClockSync: (_offset, serverNow) => syncFromServerNow(serverNow),
        onDeviceRevoked: (dispositivoId) => markRevoked(dispositivoId),
      }),
    [setConnectionStatus, syncFromServerNow, markRevoked],
  );

  useEffect(() => {
    if (dispositivo && !accessToken) {
      transport.startDeviceHeartbeat();
    }
    return () => {
      transport.dispose();
    };
  }, [transport, dispositivo, accessToken]);

  const handleDeviceRevoked = useCallback(() => {
    clearPairedDevice();
    navigate('/parear?revoked=1', { replace: true });
  }, [clearPairedDevice, navigate]);

  if (!unidadeId || resolvingSession) {
    return (
      <SurfaceFrame
        surface="tv"
        root
        className="flex items-center justify-center p-6"
      >
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold">
          TV de salão
        </h1>
      </SurfaceFrame>
    );
  }

  return (
    <TvView
      transport={transport}
      unidadeId={unidadeId}
      dispositivoId={dispositivo?.id}
      isRoot
      onDeviceRevoked={handleDeviceRevoked}
    />
  );
}
