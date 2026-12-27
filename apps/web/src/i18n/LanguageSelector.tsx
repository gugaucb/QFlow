import { Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { QFLOW_LOCALES, QFLOW_LOCALE_LABELS, type QFlowLocale } from '@qflow/domain';
import { useQFlowLocale } from './useQFlowLocale.js';

export interface LanguageSelectorProps {
  readonly className?: string;
  readonly persist?: boolean;
  readonly onChange?: (locale: QFlowLocale) => void;
}

/**
 * Reusable accessible WCAG AAA language selector for auth, mobile, and management surfaces.
 * Never render this on the public Lobby Display (TV de Salão).
 */
export function LanguageSelector({
  className = '',
  persist = true,
  onChange,
}: LanguageSelectorProps) {
  const { t } = useTranslation('common');
  const { locale, setLocale } = useQFlowLocale();

  function handleSelect(rawValue: string) {
    const next = rawValue as QFlowLocale;
    void setLocale(next, persist);
    onChange?.(next);
  }

  return (
    <label
      className={`inline-flex items-center gap-1.5 rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] ${className}`}
    >
      <Globe
        size={15}
        strokeWidth={2.1}
        className="shrink-0 text-[var(--qf-ink-muted)]"
        aria-hidden="true"
      />
      <select
        data-testid="language-selector"
        aria-label={t('language.selectAriaLabel')}
        value={locale}
        onChange={(e) => handleSelect(e.target.value)}
        className="cursor-pointer bg-transparent pr-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] focus:outline-none"
      >
        {QFLOW_LOCALES.map((loc) => (
          <option key={loc} value={loc} className="bg-[var(--qf-surface)] text-[var(--qf-ink)]">
            {QFLOW_LOCALE_LABELS[loc]}
          </option>
        ))}
      </select>
    </label>
  );
}
