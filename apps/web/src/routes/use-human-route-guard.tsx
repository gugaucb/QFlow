import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { UsuarioPapel } from '@qflow/domain';
import { QFlowLogo, SurfaceFrame } from '../components/ui/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { buscarMe, logoutHumano } from '../transports/auth-api.js';
import {
  ensureFreshHumanAccessToken,
  initHumanSessionSync,
} from '../transports/human-session-manager.js';
import { resolveHumanLandingRoute } from './canonical-paths.js';

export function useHumanLogout(): () => void {
  const navigate = useNavigate();
  const clearHumanSession = useAuthStore((s) => s.clearHumanSession);

  return useCallback(() => {
    void logoutHumano().catch(() => {});
    clearHumanSession();
    navigate('/login', { replace: true });
  }, [clearHumanSession, navigate]);
}

export function useHumanRouteGuard(allowedRoles: readonly UsuarioPapel[]) {
  const navigate = useNavigate();
  const usuario = useAuthStore((s) => s.usuario);
  const organizacao = useAuthStore((s) => s.organizacao);
  const unidades = useAuthStore((s) => s.unidades);
  const setHumanSession = useAuthStore((s) => s.setHumanSession);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const [resolvingSession, setResolvingSession] = useState(false);

  const isAllowed = Boolean(usuario && allowedRoles.includes(usuario.papel));

  useEffect(() => {
    initHumanSessionSync();
  }, []);

  useEffect(() => {
    if (usuario && !isAllowed) {
      navigate(
        resolveHumanLandingRoute({
          papel: usuario.papel,
          organizacao,
          unidades,
        }),
        { replace: true },
      );
    }
  }, [usuario, organizacao, unidades, isAllowed, navigate]);

  useEffect(() => {
    if (usuario) {
      return;
    }
    let cancelled = false;
    setResolvingSession(true);

    void (async () => {
      try {
        const freshToken = await ensureFreshHumanAccessToken(null, {
          onClockSync: syncFromServerNow,
        });
        if (!freshToken) {
          if (!cancelled) {
            setResolvingSession(false);
            navigate('/login', { replace: true });
          }
          return;
        }
        const me = await buscarMe(freshToken, {
          onClockSync: syncFromServerNow,
        });
        if (!cancelled) {
          setHumanSession({
            accessToken: freshToken,
            usuario: me.usuario,
            organizacao: me.organizacao ?? null,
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

  const handleLogout = useHumanLogout();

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
