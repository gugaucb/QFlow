import { Check } from 'lucide-react';
import {
  COR_SWATCH_KEYS,
  CURATED_SWATCHES,
  type CorSwatchKey,
} from '@qflow/domain';

const SWATCH_LABELS: Record<CorSwatchKey, string> = {
  crimson: 'Carmesim',
  cobalt: 'Cobalto',
  emerald: 'Esmeralda',
  teal: 'Turquesa',
  amber: 'Âmbar',
  violet: 'Violeta',
  rose: 'Rosa escuro',
  slate: 'Ardósia',
};

export interface SwatchSelectorProps {
  value: CorSwatchKey;
  onChange: (key: CorSwatchKey) => void;
  ariaLabel?: string;
}

/**
 * Curated 8-swatch WCAG AAA queue color selector.
 * Free `<input type="color">` pickers are prohibited by ADR 0003.
 */
export function SwatchSelector({
  value,
  onChange,
  ariaLabel = 'Cor da fila (paleta WCAG AAA)',
}: SwatchSelectorProps) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="grid grid-cols-4 gap-2 sm:grid-cols-8"
    >
      {COR_SWATCH_KEYS.map((key) => {
        const swatch = CURATED_SWATCHES[key];
        const selected = key === value;
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={SWATCH_LABELS[key]}
            onClick={() => onChange(key)}
            style={{
              backgroundColor: swatch.light_bg,
              color: swatch.light_ink,
            }}
            className={`qf-transition-transform flex h-11 w-full items-center justify-center rounded-xl border-2 cursor-pointer ${
              selected
                ? 'border-[var(--qf-focus)] scale-[1.03]'
                : 'border-transparent'
            }`}
          >
            {selected ? <Check size={18} strokeWidth={2.5} aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}
