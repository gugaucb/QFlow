import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { UnidadeDto } from '@qflow/contracts';
import { QFlowLogo, SurfaceFrame } from '../components/ui/index.js';
import { AdminView } from '../features/admin/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { createAdminUnitApi } from '../transports/admin-api.js';
import { ApiRealtimeTransport } from '../transports/api-realtime-transport.js';
import { buscarMe, logoutHumano, refreshSessaoHumana } from '../transports/auth-api.js';

/**
 * Protected Dashboard Admin Bento route (`/admin`) for `org_admin` and `unit_admin`.
 */
export function AdminRoute() {
  const navigate = useNavigate();
  const usuario = useAuthStore((s) => s.usuario);
  const unidades = useAuthStore((s) => s.unidades);
  const selectedUnidadeId = useAuthStore((s) => s.selectedUnidadeId);
  const setHumanSession = useAuthStore((s) => s.setHumanSession);
  const setSelectedUnidadeId = useAuthStore((s) => s.setSelectedUnidadeId);
  const clearHumanSession = useAuthStore((s) => s.clearHumanSession);

  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const [resolvingSession, setResolvingSession] = useState(false);

  const isAllowed = usuario?.papel === 'org_admin' || usuario?.papel === 'unit_admin';

  useEffect(() => {
    if (usuario && !isAllowed) {
      const target =
        usuario.papel === 'super_admin'
          ? '/platform'
          : usuario.papel === 'attendant'
            ? '/mesa'
            : '/login';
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

  const handleLogout = useCallback(() => {
    void logoutHumano().catch(() => {});
    clearHumanSession();
    navigate('/login', { replace: true });
  }, [clearHumanSession, navigate]);

  if (resolvingSession || !usuario || !isAllowed || !currentUnidade) {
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
              Painel administrativo
            </h1>
            <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {!resolvingSession && usuario && !currentUnidade
                ? 'Nenhuma Unidade vinculada a esta conta.'
                : 'Carregando operação da Unidade...'}
            </p>
            {!resolvingSession && usuario?.papel === 'org_admin' && !currentUnidade ? (
              <Link
                to="/org"
                className="mt-4 inline-flex min-h-[42px] items-center rounded-full bg-[var(--qf-primary)] px-5 py-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-on-primary)]"
              >
                Criar primeira unidade
              </Link>
            ) : null}
          </section>
        </main>
      </SurfaceFrame>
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
