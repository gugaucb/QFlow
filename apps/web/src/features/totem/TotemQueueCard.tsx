import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { CURATED_SWATCHES } from '@qflow/domain';
import type { FilaDto } from '@qflow/contracts';
import { TotemQueueIcon } from './TotemQueueIcon.js';
import { getSwatchInkOnWhite } from './totem-layout.js';

export interface TotemQueueCardProps {
  fila: FilaDto;
  disabled: boolean;
  isEmittingThis: boolean;
  onSelect: (fila: FilaDto) => void;
}

/**
 * Tactile WCAG AAA Totem queue card (`min-h >= 84px`, `rounded-2xl`,
 * `#cbd5e1` border with 4px tactile bottom lip, 8px left AAA swatch stripe,
 * 32px Lucide icon, Sentence-case label, JetBrains Mono prefix, and zero
 * waiting-person counts).
 */
export function TotemQueueCard({
  fila,
  disabled,
  isEmittingThis,
  onSelect,
}: TotemQueueCardProps) {
  const { t } = useTranslation('totem');
  const swatch = CURATED_SWATCHES[fila.cor_swatch] ?? CURATED_SWATCHES.emerald;
  const inkOnWhite = getSwatchInkOnWhite(fila.cor_swatch);

  return (
    <button
      type="button"
      data-testid={`totem-queue-card-${fila.prefixo}`}
      data-queue-prefix={fila.prefixo}
      disabled={disabled}
      onClick={() => onSelect(fila)}
      className="qf-transition-transform group relative flex w-full min-h-[var(--qf-target-assistive-card)] items-stretch overflow-hidden rounded-2xl border-2 border-[var(--qf-border-assistive)] border-b-4 border-b-[var(--qf-border-assistive-lip)] bg-[var(--qf-surface)] text-left cursor-pointer hover:bg-[var(--qf-surface-hover)] active:translate-y-[2px] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <span
        className="w-2 shrink-0 self-stretch"
        style={{ backgroundColor: swatch.light_bg }}
        aria-hidden="true"
      />

      <div className="flex flex-1 items-center justify-between gap-4 px-5 py-4">
        <div className="flex min-w-0 items-center gap-4">
          <TotemQueueIcon name={fila.icone} color={inkOnWhite} />
          <div className="min-w-0">
            <span className="block text-[length:var(--qf-text-body-lg)] font-bold leading-snug tracking-[-0.01em] text-[var(--qf-ink)]">
              {fila.nome}
            </span>
            {fila.descricao_curta ? (
              <span className="mt-0.5 block text-[length:var(--qf-text-body-base)] leading-snug text-[var(--qf-ink-muted)]">
                {fila.descricao_curta}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {isEmittingThis ? (
            <span className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink-muted)]">
              {t('home.emitting')}
            </span>
          ) : (
            <ChevronRight
              size={24}
              strokeWidth={2}
              className="text-[var(--qf-ink-muted)]"
              aria-hidden="true"
            />
          )}
          <span
            className="qf-mono text-[length:var(--qf-text-page-title)] font-bold leading-none"
            style={{ color: inkOnWhite }}
          >
            {fila.prefixo}
          </span>
        </div>
      </div>
    </button>
  );
}
