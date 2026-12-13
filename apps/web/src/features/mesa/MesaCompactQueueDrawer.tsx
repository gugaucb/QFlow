import { useState } from 'react';
import { ChevronDown, ChevronUp, Clock } from 'lucide-react';
import { CURATED_SWATCHES } from '@qflow/domain';
import { getSwatchInkOnWhite } from '../../styles/swatches.js';
import { formatElapsedDuration, type ProximoFilaViewItem } from './mesa-state.js';

export interface MesaCompactQueueDrawerProps {
  readonly destinoNome: string;
  readonly proximos: readonly ProximoFilaViewItem[];
  readonly nowMs: number;
}

export function MesaCompactQueueDrawer({
  destinoNome,
  proximos,
  nowMs,
}: MesaCompactQueueDrawerProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <section className="rounded-[20px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)]">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex min-h-[52px] w-full items-center justify-between gap-2 px-4 py-3 text-left cursor-pointer hover:bg-[var(--qf-surface-hover)] rounded-[18px]"
      >
        <div className="min-w-0">
          <span className="block truncate text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
            Fila do destino · {destinoNome}
          </span>
          <span className="block text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
            {proximos.length} aguardando
          </span>
        </div>
        {expanded ? (
          <ChevronUp size={20} strokeWidth={2.25} className="shrink-0 text-[var(--qf-ink)]" aria-hidden="true" />
        ) : (
          <ChevronDown size={20} strokeWidth={2.25} className="shrink-0 text-[var(--qf-ink)]" aria-hidden="true" />
        )}
      </button>

      {expanded ? (
        <div
          data-testid="compact-drawer-list"
          className="border-t border-[var(--qf-border)] px-4 py-2 divide-y divide-[var(--qf-border)]"
        >
          {proximos.length === 0 ? (
            <p className="py-4 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              Nenhuma pessoa aguardando neste destino.
            </p>
          ) : (
            proximos.map((item, idx) => {
              const swatchKey = item.fila?.cor_swatch ?? 'emerald';
              const swatch = CURATED_SWATCHES[swatchKey] ?? CURATED_SWATCHES.emerald;
              const inkColor = getSwatchInkOnWhite(swatchKey);
              return (
                <div
                  key={item.passagem_id}
                  className="flex items-center justify-between gap-2 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-7 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: swatch.light_bg }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-1.5">
                        <span className="qf-mono text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                          {item.codigo}
                        </span>
                        <span className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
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
                  <span className="inline-flex shrink-0 items-center gap-1 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
                    <Clock size={14} strokeWidth={2} aria-hidden="true" />
                    {formatElapsedDuration(item.entrada_em, nowMs)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </section>
  );
}
