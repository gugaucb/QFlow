import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import type { UnidadeDto } from '@qflow/contracts';
import { OrgView } from '../features/org/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { createOrgApi } from '../transports/org-api.js';
import {
  HumanRouteFallbackShell,
  useHumanRouteGuard,
} from './use-human-route-guard.js';

const ALLOWED_ROLES = ['org_admin'] as const;

/**
 * Multi-unit Organization management route (`/org`) for `org_admin`.
 */
export function OrgRoute() {
  const navigate = useNavigate();
  const { usuario, isAllowed, resolvingSession, handleLogout } =
    useHumanRouteGuard(ALLOWED_ROLES);

  const selectedUnidadeId = useAuthStore((s) => s.selectedUnidadeId);
  const setSelectedUnidadeId = useAuthStore((s) => s.setSelectedUnidadeId);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const orgApi = useMemo(
    () =>
      createOrgApi({
        getAccessToken: () => useAuthStore.getState().accessToken,
        onClockSync: syncFromServerNow,
      }),
    [syncFromServerNow],
  );

  const handleSelectUnidadeForAdmin = useCallback(
    (unidadeId: string) => {
      setSelectedUnidadeId(unidadeId);
      navigate('/admin');
    },
    [setSelectedUnidadeId, navigate],
  );

  const handleUnidadeCreated = useCallback((created: UnidadeDto) => {
    useAuthStore.setState((state) => ({
      unidades: [...state.unidades, created],
      selectedUnidadeId: state.selectedUnidadeId ?? created.id,
    }));
  }, []);

  if (resolvingSession || !usuario || !isAllowed) {
    return (
      <HumanRouteFallbackShell
        title="Organização"
        message="Carregando visão consolidada das Unidades..."
      />
    );
  }

  return (
    <OrgView
      orgApi={orgApi}
      selectedUnidadeId={selectedUnidadeId}
      onSelectUnidadeForAdmin={handleSelectUnidadeForAdmin}
      onUnidadeCreated={handleUnidadeCreated}
      onLogout={handleLogout}
      isRoot
    />
  );
}
