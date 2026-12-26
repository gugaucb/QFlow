import { useCallback, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { UnidadeDto } from '@qflow/contracts';
import { AdminView } from '../features/admin/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { createAdminUnitApi } from '../transports/admin-api.js';
import { ApiRealtimeTransport } from '../transports/api-realtime-transport.js';
import { ensureFreshHumanAccessToken } from '../transports/human-session-manager.js';
import { LegacyUnitSurfaceRedirect } from './LegacyUnitSurfaceRedirect.js';
import { UnitUnavailableScreen } from './ScopeFallbackScreens.js';
import { useUnitScope } from './UnitScopeLayout.js';
import { buildCanonicalUnitPath, isValidCanonicalSlug } from './canonical-paths.js';
import { useHumanLogout } from './use-human-route-guard.js';

/**
 * Canonical isolated Admin route (`/o/:orgSlug/u/:unitSlug/admin`).
 * Accessible strictly to authenticated `org_admin` / `unit_admin` users.
 */
export function CanonicalAdminRoute() {
  const navigate = useNavigate();
  const location = useLocation();
  const scope = useUnitScope();

  const unidades = useAuthStore((s) => s.unidades);
  const setSelectedUnidadeId = useAuthStore((s) => s.setSelectedUnidadeId);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const handleLogout = useHumanLogout();

  const handleUnauthorized = useCallback(
    (failedToken: string | null) =>
      ensureFreshHumanAccessToken(failedToken, { onClockSync: syncFromServerNow }),
    [syncFromServerNow],
  );

  const transport = useMemo(
    () =>
      new ApiRealtimeTransport({
        getAccessToken: () => useAuthStore.getState().accessToken,
        onUnauthorized: handleUnauthorized,
        onAuthError: (err) => {
          if (err.status === 401) {
            const nextTarget = encodeURIComponent(
              `${location.pathname}${location.search}`,
            );
            navigate(`/login?next=${nextTarget}`, { replace: true });
          }
        },
        onStatusChange: (status) => setConnectionStatus(status),
        onClockSync: (_offset, serverNow) => syncFromServerNow(serverNow),
      }),
    [
      handleUnauthorized,
      location.pathname,
      location.search,
      navigate,
      setConnectionStatus,
      syncFromServerNow,
    ],
  );

  const adminApi = useMemo(
    () =>
      createAdminUnitApi({
        getAccessToken: () => useAuthStore.getState().accessToken,
        onUnauthorized: handleUnauthorized,
        onClockSync: syncFromServerNow,
      }),
    [handleUnauthorized, syncFromServerNow],
  );

  useEffect(() => {
    return () => {
      transport.dispose();
    };
  }, [transport]);

  const handleSelectUnidade = useCallback(
    (nextUnidadeId: string) => {
      const target = unidades.find((u) => u.id === nextUnidadeId);
      if (!target || !isValidCanonicalSlug(target.slug)) {
        return;
      }
      setSelectedUnidadeId(target.id);
      navigate(
        buildCanonicalUnitPath(scope.organizacao.slug, target.slug, 'admin'),
      );
    },
    [unidades, setSelectedUnidadeId, navigate, scope.organizacao.slug],
  );

  const handleUnidadeUpdated = useCallback((updated: UnidadeDto) => {
    useAuthStore.setState((state) => ({
      unidades: state.unidades.map((u) => (u.id === updated.id ? updated : u)),
    }));
  }, []);

  if (scope.actorMode !== 'human' || !scope.usuario || !scope.unidadeDto) {
    return <UnitUnavailableScreen />;
  }

  return (
    <AdminView
      key={scope.unidade.id}
      transport={transport}
      adminApi={adminApi}
      unidade={scope.unidadeDto}
      usuarioLocale={scope.usuario.locale ?? null}
      organizacaoNome={scope.organizacao.nome}
      organizacaoSlug={scope.organizacao.slug}
      unidades={unidades}
      onSelectUnidade={handleSelectUnidade}
      onUnidadeUpdated={handleUnidadeUpdated}
      isOrgAdmin={scope.usuario.papel === 'org_admin'}
      onLogout={handleLogout}
      isRoot
    />
  );
}

/**
 * Legacy `/admin` smart canonical redirector.
 */
export function AdminRoute() {
  return (
    <LegacyUnitSurfaceRedirect
      surface="admin"
      unauthenticatedRedirect="/login"
    />
  );
}
