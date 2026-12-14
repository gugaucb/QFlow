import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { UnidadeDto } from '@qflow/contracts';
import { QFlowLogo, SurfaceFrame } from '../components/ui/index.js';
import { OrgView } from '../features/org/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { buscarMe, logoutHumano, refreshSessaoHumana } from '../transports/auth-api.js';
import { createOrgApi } from '../transports/org-api.js';

/**
 * Multi-unit Organization management route (`/org`) for `org_admin`.
 */
export function OrgRoute() {
  const navigate = useNavigate();
  const usuario = useAuthStore((s) => s.usuario);
  const selectedUnidadeId = useAuthStore((s) => s.selectedUnidadeId);
  const setHumanSession = useAuthStore((s) => s.setHumanSession);
  const setSelectedUnidadeId = useAuthStore((s) => s.setSelectedUnidadeId);
  const clearHumanSession = useAuthStore((s) => s.clearHumanSession);

  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const [resolvingSession, setResolvingSession] = useState(false);

  const isAllowed = usuario?.papel === 'org_admin';

  useEffect(() => {
    if (usuario && !isAllowed) {
      const target =
        usuario.papel === 'super_admin'
          ? '/platform'
          : usuario.papel === 'unit_admin'
            ? '/admin'
            : '/mesa';
      navigate(target, { replace: true });
    }
  }, [usuario, isAllowed, navigate]);

  useEffect(() => {
    if (usuario) {
      return;
    }
    let cancelled = false;
    setResolvingSession(true);

    void (async () => {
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
  }, [usuario, navigate, setHumanSession, syncFromServerNow]);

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

  const handleLogout = useCallback(() => {
    void logoutHumano().catch(() => {});
    clearHumanSession();
    navigate('/login', { replace: true });
  }, [clearHumanSession, navigate]);

  if (resolvingSession || !usuario || !isAllowed) {
    return (
      <SurfaceFrame surface="admin" root className="flex flex-col">
        <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
          <div className="mx-auto flex w-full max-w-7xl items-center justify-between px-6 py-4">
            <QFlowLogo size="md" />
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl px-6 py-8">
          <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-8">
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
              Organização
            </h1>
            <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              Carregando visão consolidada das Unidades...
            </p>
          </section>
        </main>
      </SurfaceFrame>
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
