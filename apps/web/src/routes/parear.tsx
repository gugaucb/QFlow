import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MonitorSmartphone, RefreshCw } from 'lucide-react';
import type { DispositivoPareadoDto } from '@qflow/contracts';
import {
  AuthPageLayout,
  ConnectionBanner,
  PillButton,
} from '../components/ui/index.js';
import { setQFlowLocale, translateApiError, useQFlowLocale } from '../i18n/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ApiTransportError } from '../transports/api-realtime-transport.js';
import {
  consultarStatusPareamento,
  iniciarPareamento,
} from '../transports/auth-api.js';
import { buildDeviceCanonicalPath } from './canonical-paths.js';

const PAIRING_POLL_INTERVAL_MS = 3_000;

export function resolvePairedDeviceRoute(
  dispositivo: DispositivoPareadoDto,
): string {
  const canonicalPath = buildDeviceCanonicalPath(dispositivo);
  if (canonicalPath) {
    return canonicalPath;
  }
  switch (dispositivo.tipo) {
    case 'totem':
      return '/totem';
    case 'tv':
      return '/tv';
    case 'station':
      return '/mesa';
    case 'noc':
      return '/noc';
  }
}

function formatRemainingSeconds(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ParearRoute() {
  const { t } = useTranslation(['auth', 'common', 'errors']);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const setPairedDevice = useAuthStore((s) => s.setPairedDevice);
  const clearPairedDevice = useAuthStore((s) => s.clearPairedDevice);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const resetConnection = useConnectionStore((s) => s.reset);

  useQFlowLocale({
    urlLangParam: searchParams.get('lang'),
    documentTitle: t('auth:pair.pageTitle'),
  });

  const isRevokedNotice =
    searchParams.get('revoked') === '1' ||
    Boolean((location.state as { revoked?: boolean } | null)?.revoked);

  const [codigo, setCodigo] = useState<string | null>(null);
  const [expiraEm, setExpiraEm] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [phase, setPhase] = useState<'loading' | 'pending' | 'expired' | 'error'>(
    'loading',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [networkOffline, setNetworkOffline] = useState(false);
  const pairingRequestIdRef = useRef(0);

  const startPairing = useCallback(async () => {
    const reqId = ++pairingRequestIdRef.current;
    setPhase('loading');
    setErrorMessage(null);
    setNetworkOffline(false);
    try {
      const res = await iniciarPareamento({ onClockSync: syncFromServerNow });
      if (reqId !== pairingRequestIdRef.current) {
        return;
      }
      setCodigo(res.codigo);
      setExpiraEm(res.expira_em);
      const diffSec = Math.max(
        0,
        Math.floor((Date.parse(res.expira_em) - Date.now()) / 1000),
      );
      setRemainingSeconds(diffSec);
      setPhase('pending');
      setConnectionStatus('connected');
    } catch (err) {
      if (reqId !== pairingRequestIdRef.current) {
        return;
      }
      if (err instanceof ApiTransportError) {
        setErrorMessage(translateApiError(t, err));
        setPhase('error');
      } else {
        setNetworkOffline(true);
        setConnectionStatus('reconnecting');
        setErrorMessage(t('auth:pair.startError'));
        setPhase('error');
      }
    }
  }, [setConnectionStatus, syncFromServerNow, t]);

  useEffect(() => {
    if (isRevokedNotice) {
      clearPairedDevice();
    }
    void startPairing();
    return () => {
      pairingRequestIdRef.current += 1;
    };
  }, [isRevokedNotice, clearPairedDevice, startPairing]);

  useEffect(() => {
    if (phase !== 'pending' || !expiraEm) {
      return;
    }
    const timer = setInterval(() => {
      const diff = Math.max(
        0,
        Math.floor((Date.parse(expiraEm) - Date.now()) / 1000),
      );
      setRemainingSeconds(diff);
      if (diff <= 0) {
        setPhase('expired');
      }
    }, 1_000);
    return () => clearInterval(timer);
  }, [phase, expiraEm]);

  useEffect(() => {
    if (phase !== 'pending' || !codigo) {
      return;
    }

    let cancelled = false;

    const poll = async () => {
      try {
        const res = await consultarStatusPareamento(codigo, {
          onClockSync: syncFromServerNow,
        });
        if (cancelled) {
          return;
        }
        setNetworkOffline(false);
        setConnectionStatus('connected');

        if (res.status === 'expirado') {
          setPhase('expired');
          return;
        }
        if (res.status === 'pareado' && res.dispositivo) {
          resetConnection();
          setPairedDevice(res.dispositivo);
          if (res.dispositivo.locale) {
            await setQFlowLocale(res.dispositivo.locale, { persist: false });
          }
          navigate(resolvePairedDeviceRoute(res.dispositivo), {
            replace: true,
          });
        }
      } catch (err) {
        if (cancelled) {
          return;
        }
        if (err instanceof ApiTransportError) {
          if (err.code === 'TOKEN_EXPIRED') {
            setPhase('expired');
            return;
          }
          setErrorMessage(translateApiError(t, err));
          setPhase('error');
        } else {
          setNetworkOffline(true);
          setConnectionStatus('reconnecting');
        }
      }
    };

    const interval = setInterval(() => {
      void poll();
    }, PAIRING_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    phase,
    codigo,
    navigate,
    resetConnection,
    setConnectionStatus,
    setPairedDevice,
    syncFromServerNow,
    t,
  ]);

  return (
    <AuthPageLayout
      headerLinkTo="/login"
      headerLinkLabel={t('auth:pair.headerLink')}
      maxWidthClass="max-w-2xl"
    >
      <div className="flex items-start justify-between gap-4">
        <h1 className="text-[clamp(1.75rem,3vw,2.25rem)] font-bold leading-tight tracking-[-0.025em] text-[var(--qf-ink)]">
          {t('auth:pair.title')}
        </h1>
        <MonitorSmartphone
          size={26}
          strokeWidth={2}
          className="mt-1 shrink-0 text-[var(--qf-ink-muted)]"
          aria-hidden="true"
        />
      </div>

      <p className="mt-2 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        {t('auth:pair.subtitle')}
      </p>

      {isRevokedNotice ? (
        <div
          role="alert"
          className="mt-5 rounded-xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
        >
          {t('auth:pair.revokedNotice')}
        </div>
      ) : null}

      {networkOffline ? (
        <ConnectionBanner statusOverride="reconnecting" className="mt-5" />
      ) : null}

      <div className="mt-7 rounded-2xl bg-[var(--qf-surface-recessed)] px-6 py-10 text-center">
        {phase === 'loading' ? (
          <p className="text-[length:var(--qf-text-body-base)] font-medium text-[var(--qf-ink-muted)]">
            {t('auth:pair.loading')}
          </p>
        ) : null}

        {phase === 'pending' && codigo ? (
          <>
            <div
              data-testid="pairing-code"
              className="qf-mono text-[clamp(2.5rem,7vw,4.25rem)] font-bold leading-none tracking-[0.22em] text-[var(--qf-ink)] select-all"
            >
              {codigo}
            </div>
            <p className="mt-5 text-[length:var(--qf-text-body-base)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
              {t('auth:pair.waitingPrefix')}{' '}
              <span className="font-bold text-[var(--qf-ink)]">
                {formatRemainingSeconds(remainingSeconds)}
              </span>
            </p>
          </>
        ) : null}

        {phase === 'expired' ? (
          <div className="space-y-4">
            <p className="text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
              {t('auth:pair.expiredTitle')}
            </p>
            <PillButton
              onClick={() => void startPairing()}
              icon={<RefreshCw size={18} strokeWidth={2.25} />}
            >
              {t('auth:pair.regenerateButton')}
            </PillButton>
          </div>
        ) : null}

        {phase === 'error' ? (
          <div className="space-y-4">
            <p
              role="alert"
              className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
            >
              {errorMessage ?? t('auth:pair.genericError')}
            </p>
            <PillButton
              onClick={() => void startPairing()}
              icon={<RefreshCw size={18} strokeWidth={2.25} />}
            >
              {t('auth:pair.retryButton')}
            </PillButton>
          </div>
        ) : null}
      </div>

      <div className="mt-7 border-t border-[var(--qf-border)] pt-5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
        {t('auth:pair.footerHint')}
      </div>
    </AuthPageLayout>
  );
}
