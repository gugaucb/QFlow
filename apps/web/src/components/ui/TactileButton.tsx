import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type TactileButtonVariant =
  | 'next'
  | 'recall'
  | 'skip'
  | 'specific'
  | 'forward';

export interface TactileButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant: TactileButtonVariant;
  icon?: ReactNode;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<TactileButtonVariant, string> = {
  next: 'bg-[var(--qf-action-next)] text-[var(--qf-on-action-next)] border-b-4 border-[var(--qf-action-next-lip)]',
  recall:
    'bg-[var(--qf-action-recall)] text-[var(--qf-on-action-recall)] border-b-4 border-[var(--qf-action-recall-lip)]',
  skip: 'bg-[var(--qf-action-skip)] text-[var(--qf-action-skip-ink)] border-b-4 border-[var(--qf-action-skip-lip)]',
  specific:
    'bg-[var(--qf-action-specific)] text-[var(--qf-on-action-specific)] border-b-4 border-[var(--qf-action-specific-lip)]',
  forward:
    'bg-[var(--qf-action-forward)] text-[var(--qf-on-action-forward)] border-b-4 border-[var(--qf-action-forward-lip)]',
};

/**
 * Tactile WCAG AAA assistive action button (`min-h >= 76px`, `rounded-2xl`,
 * 4px tactile bottom lip, `32px` Lucide icon slot, Sentence case).
 */
export function TactileButton({
  variant,
  icon,
  children,
  className = '',
  type = 'button',
  ...rest
}: TactileButtonProps) {
  return (
    <button
      type={type}
      className={`qf-transition-transform inline-flex items-center justify-center gap-3 rounded-2xl px-6 py-[var(--qf-padding-tactile-y)] min-h-[var(--qf-target-tactile-btn)] text-[length:var(--qf-text-body-lg)] font-semibold leading-snug tracking-[-0.01em] cursor-pointer active:translate-y-[2px] disabled:opacity-50 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {icon ? (
        <span className="inline-flex shrink-0 items-center justify-center" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span>{children}</span>
    </button>
  );
}
