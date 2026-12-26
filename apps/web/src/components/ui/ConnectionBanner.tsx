import { AlertTriangle, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TransportConnectionStatus } from '@qflow/contracts';
import { useConnectionStore } from '../../stores/connection-store.js';

export interface ConnectionBannerProps {
  statusOverride?: TransportConnectionStatus;
  className?: string;
}

/**
 * Calm network/revocation banner. Silent when `connected`, zero pulsing dots,
 * and shows a calm localized offline message on `reconnecting` or `offline`.
 */
export function ConnectionBanner({
  statusOverride,
  className = '',
}: ConnectionBannerProps) {
  const { t } = useTranslation('common');
  const storeStatus = useConnectionStore((s) => s.status);
  const status = statusOverride ?? storeStatus;

  if (status === 'connected') {
    return null;
  }

  if (status === 'revoked') {
    return (
      <div
        role="alert"
        className={`flex items-center gap-3 rounded-xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)] ${className}`}
      >
        <AlertTriangle size={20} strokeWidth={2.25} aria-hidden="true" />
        <span>{t('connection.revoked')}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-3 rounded-xl border-2 border-[var(--qf-action-skip-lip)] bg-[var(--qf-surface)] px-4 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)] ${className}`}
    >
      <WifiOff size={20} strokeWidth={2.25} aria-hidden="true" />
      <span>{t('connection.reconnecting')}</span>
    </div>
  );
}
