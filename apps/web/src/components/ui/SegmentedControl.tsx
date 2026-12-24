import type { ReactNode } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  compactLabel?: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}

/**
 * Connected segmented control replacing button walls.
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = '',
}: SegmentedControlProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex items-center rounded-full bg-[var(--qf-surface-recessed)] p-1 border border-[var(--qf-border)] ${className}`}
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={opt.disabled}
            onClick={() => {
              if (!opt.disabled) {
                onChange(opt.value);
              }
            }}
            className={`qf-transition-transform inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-2 min-h-[38px] text-[length:var(--qf-text-body-sm)] font-semibold sm:gap-2 sm:px-3.5 ${
              opt.disabled
                ? 'cursor-not-allowed opacity-45 text-[var(--qf-ink-muted)]'
                : selected
                  ? 'cursor-pointer bg-[var(--qf-primary)] text-[var(--qf-on-primary)]'
                  : 'cursor-pointer text-[var(--qf-ink-muted)] hover:text-[var(--qf-ink)]'
            }`}
          >
            {opt.icon ? (
              <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                {opt.icon}
              </span>
            ) : null}
            {opt.compactLabel ? (
              <>
                <span className="sm:hidden" aria-hidden="true">
                  {opt.compactLabel}
                </span>
                <span className="sr-only sm:not-sr-only">{opt.label}</span>
              </>
            ) : (
              <span>{opt.label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
