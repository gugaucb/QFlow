import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { UsuarioPapel } from '@qflow/domain';
import { QFlowLogo, SurfaceFrame } from '../components/ui/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { buscarMe, logoutHumano, refreshSessaoHumana } from '../transports/auth-api.js';

function resolveFallbackRouteByRole(papel: UsuarioPapel): string {
  switch (papel) {
    case 'super_admin':
      return '/platform';
    case 'org_admin':
      return '/org';
    case 'unit_admin':
      return '/admin';
    case 'attendant':
      return '/mesa';
  }
}

export function useHumanRouteGuard(allowedRoles: readonly UsuarioPapel[]) {
  const navigate = useNavigate();
  const usuario = useAuthStore((s) => s.usuario);
  const setHumanSession = useAuthStore((s) => s.setHumanSession);
  const clearHumanSession = useAuthStore((s) => s.clearHumanSession);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const [resolvingSession, setResolvingSession] = useState(false);

  const isAllowed = Boolean(usuario && allowedRoles.includes(usuario.papel));

  useEffect(() => {
    if (usuario && !isAllowed) {
      navigate(resolveFallbackRouteByRole(usuario.papel), { replace: true });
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

  const handleLogout = useCallback(() => {
    void logoutHumano().catch(() => {});
    clearHumanSession();
    navigate('/login', { replace: true });
  }, [clearHumanSession, navigate]);

  return {
    usuario,
    isAllowed,
    resolvingSession,
    handleLogout,
  };
}

export interface HumanRouteFallbackShellProps {
  title: string;
  message: string;
  action?: ReactNode;
}

export function HumanRouteFallbackShell({
  title,
  message,
  action,
}: HumanRouteFallbackShellProps) {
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
            {title}
          </h1>
          <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
            {message}
          </p>
          {action}
        </section>
      </main>
    </SurfaceFrame>
  );
}
