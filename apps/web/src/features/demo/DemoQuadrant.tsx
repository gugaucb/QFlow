import type { ReactNode } from 'react';
import { Maximize2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export interface DemoQuadrantProps {
  readonly testId: string;
  readonly title: string;
  readonly darkHeader?: boolean;
  readonly headerControls?: ReactNode;
  readonly onExpand: () => void;
  readonly children: ReactNode;
}

/**
 * Single quadrant frame inside the 2x2 Split-Screen grid.
 * Uses CSS `@container` and independent vertical scrolling so each view adapts
 * smoothly to half-screen dimensions without leaking horizontal scroll.
 */
export function DemoQuadrant({
  testId,
  title,
  darkHeader = false,
  headerControls,
  onExpand,
  children,
}: DemoQuadrantProps) {
  const { t } = useTranslation('demo');

  return (
    <section
      data-testid={testId}
      aria-label={title}
      className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border ${
        darkHeader
          ? 'border-[#27272a] bg-[#09090b]'
          : 'border-[var(--qf-border)] bg-[var(--qf-bg)]'
      }`}
    >
      <div
        className={`flex min-h-[44px] shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 ${
          darkHeader
            ? 'border-[#27272a] bg-[#18181b] text-[#f5f6f8]'
            : 'border-[var(--qf-border)] bg-[var(--qf-surface)] text-[var(--qf-ink)]'
        }`}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="whitespace-nowrap text-[length:var(--qf-text-body-sm)] font-bold">
            {title}
          </h2>
          {headerControls}
        </div>

        <button
          type="button"
          aria-label={t('quadrants.expandAriaLabel', { title })}
          onClick={onExpand}
          className={`qf-transition-colors inline-flex min-h-[32px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[length:var(--qf-text-body-sm)] font-semibold ${
            darkHeader
              ? 'border-[#3f3f46] bg-[#27272a] text-[#f5f6f8] hover:bg-[#3f3f46]'
              : 'border-[var(--qf-border-strong)] bg-[var(--qf-surface-low)] text-[var(--qf-ink)] hover:bg-[var(--qf-surface-hover)]'
          }`}
        >
          <Maximize2 size={14} strokeWidth={2.25} aria-hidden="true" />
          <span>{t('quadrants.expand')}</span>
        </button>
      </div>

      <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
        {children}
      </div>
    </section>
  );
}
