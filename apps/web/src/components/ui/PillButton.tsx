import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type PillButtonVariant = 'primary' | 'secondary' | 'danger';

export const SECONDARY_PILL_LINK_CLASS =
  'qf-transition-colors inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-4 py-2 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] hover:bg-[var(--qf-surface-hover)]';

export interface PillButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PillButtonVariant;
  icon?: ReactNode;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<PillButtonVariant, string> = {
  primary:
    'bg-[var(--qf-primary)] text-[var(--qf-on-primary)] border border-[var(--qf-primary)]',
  secondary:
    'bg-[var(--qf-surface)] text-[var(--qf-ink)] border border-[var(--qf-border-strong)] hover:bg-[var(--qf-surface-hover)]',
  danger:
    'bg-[var(--qf-error)] text-[var(--qf-on-error)] border border-[var(--qf-error)]',
};

/**
 * Editorial pill CTA (`min-h: 42px`, `rounded-full`, WCAG AAA contrast).
 */
export function PillButton({
  variant = 'primary',
  icon,
  children,
  className = '',
  type = 'button',
  ...rest
}: PillButtonProps) {
  return (
    <button
      type={type}
      className={`qf-transition-transform inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 min-h-[var(--qf-target-pill-cta)] text-[length:var(--qf-text-body-base)] font-semibold cursor-pointer active:translate-y-[1px] disabled:opacity-50 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${className}`}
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
