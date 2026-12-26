import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MesaQueueList } from './MesaQueueList.js';
import type { ProximoFilaViewItem } from './mesa-state.js';

export interface MesaCompactQueueDrawerProps {
  readonly destinoNome: string;
  readonly totalWaitingCount: number;
  readonly proximos: readonly ProximoFilaViewItem[];
  readonly nowMs: number;
  readonly unidadeTimezone?: string | null;
}

export function MesaCompactQueueDrawer({
  destinoNome,
  totalWaitingCount,
  proximos,
  nowMs,
  unidadeTimezone,
}: MesaCompactQueueDrawerProps) {
  const { t } = useTranslation('mesa');
  const [expanded, setExpanded] = useState(false);

  return (
    <section className="rounded-[20px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)]">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex min-h-[52px] w-full items-center justify-between gap-2 rounded-[18px] px-4 py-3 text-left cursor-pointer hover:bg-[var(--qf-surface-hover)]"
      >
        <div className="min-w-0">
          <span className="block truncate text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
            {t('drawer.title', { destinoNome })}
          </span>
          <span className="block text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
            {t('sidebar.waitingCount', { count: totalWaitingCount })}
          </span>
        </div>
        {expanded ? (
          <ChevronUp size={20} strokeWidth={2.25} className="shrink-0 text-[var(--qf-ink)]" aria-hidden="true" />
        ) : (
          <ChevronDown size={20} strokeWidth={2.25} className="shrink-0 text-[var(--qf-ink)]" aria-hidden="true" />
        )}
      </button>

      {expanded ? (
        <div className="border-t border-[var(--qf-border)] px-4 py-2">
          <MesaQueueList
            items={proximos}
            nowMs={nowMs}
            unidadeTimezone={unidadeTimezone ?? null}
            emptyMessage={t('drawer.empty')}
            testId="compact-drawer-list"
            compact
          />
        </div>
      ) : null}
    </section>
  );
}
