import { Clock } from 'lucide-react';
import { CURATED_SWATCHES } from '@qflow/domain';
import { getSwatchInkOnWhite } from '../../styles/swatches.js';
import { formatElapsedDuration, type ProximoFilaViewItem } from './mesa-state.js';

export interface MesaQueueListProps {
  readonly items: readonly ProximoFilaViewItem[];
  readonly nowMs: number;
  readonly emptyMessage: string;
  readonly testId?: string;
  readonly compact?: boolean;
}

export function MesaQueueList({
  items,
  nowMs,
  emptyMessage,
  testId,
  compact = false,
}: MesaQueueListProps) {
  return (
    <div data-testid={testId} className="divide-y divide-[var(--qf-border)]">
      {items.length === 0 ? (
        <p className="py-5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
          {emptyMessage}
        </p>
      ) : (
        items.map((item, idx) => {
          const swatchKey = item.fila?.cor_swatch ?? 'emerald';
          const swatch = CURATED_SWATCHES[swatchKey] ?? CURATED_SWATCHES.emerald;
          const inkColor = getSwatchInkOnWhite(swatchKey);
          return (
            <div
              key={item.passagem_id}
              className={`flex items-center justify-between gap-2.5 ${
                compact ? 'py-2.5' : 'py-3 first:pt-1 last:pb-1'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`${compact ? 'h-7' : 'h-8'} w-1.5 shrink-0 rounded-full`}
                  style={{ backgroundColor: swatch.light_bg }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`qf-mono font-bold text-[var(--qf-ink)] ${
                        compact
                          ? 'text-[length:var(--qf-text-body-base)]'
                          : 'text-[length:var(--qf-text-body-lg)]'
                      }`}
                    >
                      {item.codigo}
                    </span>
                    <span className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
                      #{idx + 1}
                    </span>
                  </div>
                  <p
                    className="truncate text-[length:var(--qf-text-body-sm)] font-semibold"
                    style={{ color: inkColor }}
                  >
                    {item.fila?.nome ?? 'Fila'}
                  </p>
                </div>
              </div>

              <div className="shrink-0 text-right">
                <span className="inline-flex items-center gap-1 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
                  <Clock size={14} strokeWidth={2} aria-hidden="true" />
                  {formatElapsedDuration(item.entrada_em, nowMs)}
                </span>
                {item.estourou_sla ? (
                  <p className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-action-skip-text)]">
                    Prioridade SLA
                  </p>
                ) : null}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
