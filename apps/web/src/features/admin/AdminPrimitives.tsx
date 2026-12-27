import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export interface EditorialSwitchProps {
  id?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

export function EditorialSwitch({
  id,
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: EditorialSwitchProps) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <label
          htmlFor={id}
          className="block text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
        >
          {label}
        </label>
        {description ? (
          <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            {description}
          </p>
        ) : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`qf-transition-colors relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border p-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          checked
            ? 'border-[var(--qf-action-next)] bg-[var(--qf-action-next)]'
            : 'border-[var(--qf-border-strong)] bg-[var(--qf-surface-recessed)]'
        }`}
      >
        <span
          className={`qf-transition-transform inline-block h-6 w-6 rounded-full bg-[#ffffff] ${
            checked ? 'translate-x-6' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

export interface ModalDialogProps {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  maxWidthClass?: string;
  variant?: 'modal' | 'drawer';
}

export function ModalDialog({
  title,
  description,
  onClose,
  children,
  maxWidthClass = 'max-w-lg',
  variant = 'modal',
}: ModalDialogProps) {
  const { t } = useTranslation('admin');
  return (
    <div
      className={`fixed inset-0 z-50 flex bg-[#111318]/60 ${
        variant === 'drawer'
          ? 'items-stretch justify-end'
          : 'items-center justify-center p-4'
      }`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`qf-transition-enter w-full bg-[var(--qf-surface)] text-[var(--qf-ink)] ${
          variant === 'drawer'
            ? 'max-w-xl overflow-y-auto border-l border-[var(--qf-border)] p-6'
            : `${maxWidthClass} max-h-[90vh] overflow-y-auto rounded-[24px] border border-[var(--qf-border)] p-6`
        }`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--qf-border)] pb-4">
          <div className="min-w-0">
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              {title}
            </h2>
            {description ? (
              <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            className="qf-transition-colors inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)]"
          >
            <X size={18} strokeWidth={2.25} aria-hidden="true" />
          </button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}
