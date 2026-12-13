import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SurfaceFrame } from '../components/ui/index.js';
import { NocView } from '../features/noc/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ApiRealtimeTransport } from '../transports/api-realtime-transport.js';
import {
  buscarMe,
  refreshSessaoHumana,
  renovarSessaoDispositivo,
} from '../transports/auth-api.js';

/**
 * Isolated NOC Gerencial route (`/noc`).
 * Accessible strictly to `org_admin` / `unit_admin` or paired read-only `noc` devices.
 */
export function NocRoute() {
  const navigate = useNavigate();
  const dispositivo = useAuthStore((s) => s.dispositivo);
  const usuario = useAuthStore((s) => s.usuario);
  const accessToken = useAuthStore((s) => s.accessToken);
  const selectedUnidadeId = useAuthStore((s) => s.selectedUnidadeId);
  const unidades = useAuthStore((s) => s.unidades);
  const setSelectedUnidadeId = useAuthStore((s) => s.setSelectedUnidadeId);
  const setPairedDevice = useAuthStore((s) => s.setPairedDevice);
  const clearPairedDevice = useAuthStore((s) => s.clearPairedDevice);
  const setHumanSession = useAuthStore((s) => s.setHumanSession);

  const connectionStatus = useConnectionStore((s) => s.status);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const markRevoked = useConnectionStore((s) => s.markRevoked);

  const [resolvingSession, setResolvingSession] = useState(false);

  const isAllowedHuman =
    usuario?.papel === 'org_admin' || usuario?.papel === 'unit_admin';
  const isAllowedDevice = dispositivo?.tipo === 'noc';

  const unidadeId = isAllowedDevice
    ? dispositivo.unidade_id
    : isAllowedHuman
      ? (selectedUnidadeId ?? unidades[0]?.id ?? null)
      : null;

  useEffect(() => {
    if (connectionStatus === 'revoked') {
      clearPairedDevice();
      navigate('/parear?revoked=1', { replace: true });
    }
  }, [connectionStatus, clearPairedDevice, navigate]);

  // Enforce strict role / paired device type isolation
  useEffect(() => {
    if (dispositivo && dispositivo.tipo !== 'noc') {
      const target =
        dispositivo.tipo === 'totem'
          ? '/totem'
          : dispositivo.tipo === 'tv'
            ? '/tv'
            : '/mesa';
      navigate(target, { replace: true });
      return;
    }

    if (usuario && !isAllowedHuman) {
      const target =
        usuario.papel === 'attendant'
          ? '/mesa'
          : usuario.papel === 'super_admin'
            ? '/platform'
            : '/login';
      navigate(target, { replace: true });
    }
  }, [dispositivo, usuario, isAllowedHuman, navigate]);

  // Attempt session recovery when store is empty on direct navigation
  useEffect(() => {
    if (dispositivo || usuario) {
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
          navigate('/login', { replace: true });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    dispositivo,
    usuario,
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
    if (isAllowedDevice && !accessToken) {
      transport.startDeviceHeartbeat();
    }
    return () => {
      transport.dispose();
    };
  }, [transport, isAllowedDevice, accessToken]);

  const handleDeviceRevoked = useCallback(() => {
    clearPairedDevice();
    navigate('/parear?revoked=1', { replace: true });
  }, [clearPairedDevice, navigate]);

  if (!unidadeId || resolvingSession || (!isAllowedDevice && !isAllowedHuman)) {
    return (
      <SurfaceFrame
        surface="noc"
        root
        className="flex items-center justify-center p-6"
      >
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold">
          NOC gerencial
        </h1>
      </SurfaceFrame>
    );
  }

  return (
    <NocView
      transport={transport}
      unidadeId={unidadeId}
      unidades={isAllowedDevice ? undefined : unidades}
      onSelectUnidade={isAllowedDevice ? undefined : setSelectedUnidadeId}
      isReadOnlyDevice={isAllowedDevice}
      isRoot
      onDeviceRevoked={handleDeviceRevoked}
    />
  );
}
