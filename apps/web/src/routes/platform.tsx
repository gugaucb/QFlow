import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QFlowLogo, SurfaceFrame } from '../components/ui/index.js';
import { PlatformView } from '../features/platform/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { buscarMe, logoutHumano, refreshSessaoHumana } from '../transports/auth-api.js';
import { createPlatformApi } from '../transports/platform-api.js';

/**
 * Super-admin platform provisioning route (`/platform`).
 */
export function PlatformRoute() {
  const navigate = useNavigate();
  const usuario = useAuthStore((s) => s.usuario);
  const setHumanSession = useAuthStore((s) => s.setHumanSession);
  const clearHumanSession = useAuthStore((s) => s.clearHumanSession);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const [resolvingSession, setResolvingSession] = useState(false);

  const isAllowed = usuario?.papel === 'super_admin';

  useEffect(() => {
    if (usuario && !isAllowed) {
      const target =
        usuario.papel === 'org_admin'
          ? '/org'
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

  const platformApi = useMemo(
    () =>
      createPlatformApi({
        getAccessToken: () => useAuthStore.getState().accessToken,
        onClockSync: syncFromServerNow,
      }),
    [syncFromServerNow],
  );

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
              Plataforma QFlow
            </h1>
            <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              Carregando provisionamento da plataforma...
            </p>
          </section>
        </main>
      </SurfaceFrame>
    );
  }

  return <PlatformView platformApi={platformApi} onLogout={handleLogout} isRoot />;
}
