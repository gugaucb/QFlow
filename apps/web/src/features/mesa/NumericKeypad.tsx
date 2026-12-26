import { Delete } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export interface NumericKeypadProps {
  readonly disabled?: boolean;
  readonly disableClear?: boolean;
  readonly buttonMinHeightClass?: string;
  readonly onDigit: (digit: string) => void;
  readonly onClear: () => void;
  readonly onBackspace: () => void;
}

export function NumericKeypad({
  disabled = false,
  disableClear = false,
  buttonMinHeightClass = 'min-h-[48px]',
  onDigit,
  onClear,
  onBackspace,
}: NumericKeypadProps) {
  const { t } = useTranslation('mesa');

  return (
    <div className="grid grid-cols-3 gap-2">
      {KEYPAD_DIGITS.map((digit) => (
        <button
          key={digit}
          type="button"
          disabled={disabled}
          onClick={() => onDigit(digit)}
          className={`qf-transition-transform qf-mono flex ${buttonMinHeightClass} items-center justify-center rounded-xl border-2 border-[var(--qf-border-assistive)] border-b-4 bg-[var(--qf-surface)] text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)] active:translate-y-[1px] disabled:opacity-50`}
        >
          {digit}
        </button>
      ))}
      <button
        type="button"
        disabled={disabled || disableClear}
        onClick={onClear}
        className={`qf-transition-transform flex ${buttonMinHeightClass} items-center justify-center rounded-xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface-low)] px-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)] cursor-pointer hover:bg-[var(--qf-surface-hover)] disabled:opacity-50`}
      >
        <span className="truncate">{t('keypad.clear')}</span>
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onDigit('0')}
        className={`qf-transition-transform qf-mono flex ${buttonMinHeightClass} items-center justify-center rounded-xl border-2 border-[var(--qf-border-assistive)] border-b-4 bg-[var(--qf-surface)] text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)] active:translate-y-[1px] disabled:opacity-50`}
      >
        0
      </button>
      <button
        type="button"
        disabled={disabled || disableClear}
        onClick={onBackspace}
        aria-label={t('keypad.backspaceAria')}
        className={`qf-transition-transform flex ${buttonMinHeightClass} items-center justify-center rounded-xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface-low)] text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)] disabled:opacity-50`}
      >
        <Delete size={20} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}
