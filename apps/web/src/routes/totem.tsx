import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SurfaceFrame } from '../components/ui/index.js';
import { TotemView } from '../features/totem/TotemView.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ApiRealtimeTransport } from '../transports/api-realtime-transport.js';
import { renovarSessaoDispositivo } from '../transports/auth-api.js';

export function TotemRoute() {
  const navigate = useNavigate();
  const dispositivo = useAuthStore((s) => s.dispositivo);
  const selectedUnidadeId = useAuthStore((s) => s.selectedUnidadeId);
  const accessToken = useAuthStore((s) => s.accessToken);
  const setPairedDevice = useAuthStore((s) => s.setPairedDevice);
  const clearPairedDevice = useAuthStore((s) => s.clearPairedDevice);

  const connectionStatus = useConnectionStore((s) => s.status);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const markRevoked = useConnectionStore((s) => s.markRevoked);

  const [resolvingSession, setResolvingSession] = useState(false);

  const unidadeId = dispositivo?.unidade_id ?? selectedUnidadeId;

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

    void renovarSessaoDispositivo({ onClockSync: syncFromServerNow })
      .then((res) => {
        if (!cancelled) {
          setPairedDevice(res.dispositivo);
          setResolvingSession(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvingSession(false);
          navigate('/parear', { replace: true });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [unidadeId, navigate, setPairedDevice, syncFromServerNow]);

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
        surface="totem"
        root
        className="flex items-center justify-center p-6"
      >
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold">
          Totem de autoatendimento
        </h1>
      </SurfaceFrame>
    );
  }

  return (
    <TotemView
      transport={transport}
      unidadeId={unidadeId}
      isRoot
      onDeviceRevoked={handleDeviceRevoked}
    />
  );
}
