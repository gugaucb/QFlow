import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Moon, Sun } from 'lucide-react';
import {
  ConnectionBanner,
  PillButton,
  QFlowLogo,
  SurfaceFrame,
  TextScaleToggle,
} from '../components/ui/index.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { useUiStore } from '../stores/ui-store.js';
import { canToggleTheme, type SurfaceId } from '../styles/polarity.js';

export interface SurfaceShellProps {
  surface: SurfaceId;
  title: string;
  description: string;
}

/**
 * Base operational surface shell enforcing polarity lock, calm network banner,
 * optional theme toggle (strictly for TV / Admin), and `Fonte Extra Grande`
 * strictly on assistive views (Totem / Celular / Painel da Mesa).
 */
export function SurfaceShell({ surface, title, description }: SurfaceShellProps) {
  const navigate = useNavigate();
  const status = useConnectionStore((s) => s.status);
  const tvTheme = useUiStore((s) => s.tvThemePreference);
  const adminTheme = useUiStore((s) => s.adminThemePreference);
  const setTvTheme = useUiStore((s) => s.setTvThemePreference);
  const setAdminTheme = useUiStore((s) => s.setAdminThemePreference);

  useEffect(() => {
    if (status === 'revoked') {
      navigate('/parear?revoked=1', { replace: true });
    }
  }, [status, navigate]);

  const themeToggleVisible = canToggleTheme(surface);
  const currentTheme = surface === 'tv' ? tvTheme : adminTheme;

  const handleToggleTheme = () => {
    const next = currentTheme === 'dark' ? 'light' : 'dark';
    if (surface === 'tv') {
      setTvTheme(next);
    } else if (surface === 'admin') {
      setAdminTheme(next);
    }
  };

  return (
    <SurfaceFrame surface={surface} root className="flex flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-6 py-4">
          <QFlowLogo size="md" />
          <div className="flex items-center gap-3">
            <TextScaleToggle surface={surface} />
            {themeToggleVisible ? (
              <PillButton
                variant="secondary"
                onClick={handleToggleTheme}
                icon={
                  currentTheme === 'dark' ? (
                    <Sun size={18} strokeWidth={2.25} />
                  ) : (
                    <Moon size={18} strokeWidth={2.25} />
                  )
                }
              >
                {currentTheme === 'dark' ? 'Modo claro' : 'Modo escuro'}
              </PillButton>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl space-y-5 px-6 py-8">
        <ConnectionBanner />
        <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-8">
          <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
            {title}
          </h1>
          <p className="mt-2 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
            {description}
          </p>
        </section>
      </main>
    </SurfaceFrame>
  );
}
