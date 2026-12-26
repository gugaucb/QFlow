import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { LanguageSelector } from '../../i18n/LanguageSelector.js';
import { QFlowLogo } from './QFlowLogo.js';
import { SurfaceFrame } from './SurfaceFrame.js';

export interface AuthPageLayoutProps {
  headerLinkTo: string;
  headerLinkLabel: string;
  maxWidthClass?: string;
  children: ReactNode;
}

/**
 * Shared Editorial Light WCAG AAA shell for entry routes (`/login`, `/parear`, `/convites/:token`).
 */
export function AuthPageLayout({
  headerLinkTo,
  headerLinkLabel,
  maxWidthClass = 'max-w-md',
  children,
}: AuthPageLayoutProps) {
  return (
    <SurfaceFrame surface="auth" root className="flex flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <QFlowLogo size="md" />
          <div className="flex items-center gap-4">
            <LanguageSelector />
            <Link
              to={headerLinkTo}
              className="inline-flex items-center gap-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] underline underline-offset-4 whitespace-nowrap"
            >
              <span>{headerLinkLabel}</span>
              <ArrowRight size={16} strokeWidth={2.25} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <main
        className={`mx-auto flex w-full ${maxWidthClass} flex-1 flex-col justify-center px-6 py-10`}
      >
        <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-8 sm:p-10">
          {children}
        </section>
      </main>
    </SurfaceFrame>
  );
}
