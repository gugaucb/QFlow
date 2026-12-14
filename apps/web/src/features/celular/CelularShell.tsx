import type { ReactNode } from 'react';
import { QFlowLogo, SurfaceFrame, TextScaleToggle } from '../../components/ui/index.js';

export interface CelularShellProps {
  isRoot?: boolean;
  headerRight?: string | undefined;
  headerRightMuted?: boolean;
  turnAlertMode?: boolean;
  children: ReactNode;
}

/**
 * Shared Light Assistive layout shell for `/s/:token` and `/u/:slug`.
 * When `turnAlertMode` is active, turns the full viewport `#ecfdf5` with a
 * static `#065f46` border as required for `"Chegou a sua vez"`.
 */
export function CelularShell({
  isRoot = true,
  headerRight,
  headerRightMuted = false,
  turnAlertMode = false,
  children,
}: CelularShellProps) {
  return (
    <SurfaceFrame
      surface="celular"
      root={isRoot}
      className={`flex flex-col ${isRoot ? 'min-h-screen' : 'min-h-full'} ${
        turnAlertMode
          ? 'border-4 border-[var(--qf-alert-turn-border)] bg-[var(--qf-alert-turn-bg)]'
          : ''
      }`}
    >
      <header
        className={`w-full border-b ${
          turnAlertMode
            ? 'border-[var(--qf-alert-turn-border)]/25 bg-[var(--qf-alert-turn-bg)]'
            : 'border-[var(--qf-border)] bg-[var(--qf-surface)]'
        }`}
      >
        <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <QFlowLogo size="sm" />
          {headerRight ? (
            <span
              className={`truncate text-[length:var(--qf-text-body-sm)] font-semibold ${
                headerRightMuted ? 'text-[var(--qf-ink-muted)]' : 'text-[var(--qf-ink)]'
              }`}
            >
              {headerRight}
            </span>
          ) : null}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-between gap-6 px-4 py-6 sm:px-6 sm:py-8">
        <div className="space-y-4">{children}</div>

        <footer
          className={`flex flex-wrap items-center justify-between gap-3 border-t pt-4 ${
            turnAlertMode
              ? 'border-[var(--qf-alert-turn-border)]/25'
              : 'border-[var(--qf-border)]'
          }`}
        >
          <TextScaleToggle surface="celular" />
          <span
            className={`text-[length:var(--qf-text-body-sm)] ${
              turnAlertMode ? 'text-[var(--qf-alert-turn-ink)]' : 'text-[var(--qf-ink-muted)]'
            }`}
          >
            Acompanhamento sem cadastro
          </span>
        </footer>
      </main>
    </SurfaceFrame>
  );
}
