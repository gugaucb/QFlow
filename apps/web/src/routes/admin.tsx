import { useCallback, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { UnidadeDto } from '@qflow/contracts';
import { AdminView } from '../features/admin/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { createAdminUnitApi } from '../transports/admin-api.js';
import { ApiRealtimeTransport } from '../transports/api-realtime-transport.js';
import {
  HumanRouteFallbackShell,
  useHumanRouteGuard,
} from './use-human-route-guard.js';

const ALLOWED_ROLES = ['org_admin', 'unit_admin'] as const;

/**
 * Protected Dashboard Admin Bento route (`/admin`) for `org_admin` and `unit_admin`.
 */
export function AdminRoute() {
  const { usuario, isAllowed, resolvingSession, handleLogout } =
    useHumanRouteGuard(ALLOWED_ROLES);

  const unidades = useAuthStore((s) => s.unidades);
  const selectedUnidadeId = useAuthStore((s) => s.selectedUnidadeId);
  const setSelectedUnidadeId = useAuthStore((s) => s.setSelectedUnidadeId);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const transport = useMemo(
    () =>
      new ApiRealtimeTransport({
        getAccessToken: () => useAuthStore.getState().accessToken,
        onStatusChange: (status) => setConnectionStatus(status),
        onClockSync: (_offset, serverNow) => syncFromServerNow(serverNow),
      }),
    [setConnectionStatus, syncFromServerNow],
  );

  const adminApi = useMemo(
    () =>
      createAdminUnitApi({
        getAccessToken: () => useAuthStore.getState().accessToken,
        onClockSync: syncFromServerNow,
      }),
    [syncFromServerNow],
  );

  useEffect(() => {
    return () => {
      transport.dispose();
    };
  }, [transport]);

  const currentUnidade = useMemo(
    () =>
      unidades.find((u) => u.id === selectedUnidadeId) ?? unidades[0] ?? null,
    [unidades, selectedUnidadeId],
  );

  const handleUnidadeUpdated = useCallback((updated: UnidadeDto) => {
    useAuthStore.setState((state) => ({
      unidades: state.unidades.map((u) => (u.id === updated.id ? updated : u)),
    }));
  }, []);

  if (resolvingSession || !usuario || !isAllowed || !currentUnidade) {
    const noUnits = !resolvingSession && Boolean(usuario) && !currentUnidade;
    return (
      <HumanRouteFallbackShell
        title="Painel administrativo"
        message={
          noUnits
            ? 'Nenhuma Unidade vinculada a este usuário.'
            : 'Carregando operação da Unidade...'
        }
        action={
          noUnits && usuario?.papel === 'org_admin' ? (
            <Link
              to="/org"
              className="mt-4 inline-flex min-h-[42px] items-center rounded-full bg-[var(--qf-primary)] px-5 py-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-on-primary)]"
            >
              Criar primeira unidade
            </Link>
          ) : null
        }
      />
    );
  }

  return (
    <AdminView
      transport={transport}
      adminApi={adminApi}
      unidade={currentUnidade}
      unidades={unidades}
      onSelectUnidade={setSelectedUnidadeId}
      onUnidadeUpdated={handleUnidadeUpdated}
      isOrgAdmin={usuario.papel === 'org_admin'}
      onLogout={handleLogout}
      isRoot
    />
  );
}
