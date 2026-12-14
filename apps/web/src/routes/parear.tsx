import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { MonitorSmartphone, RefreshCw } from 'lucide-react';
import type { DispositivoPareadoDto } from '@qflow/contracts';
import {
  AuthPageLayout,
  ConnectionBanner,
  PillButton,
} from '../components/ui/index.js';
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
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const setPairedDevice = useAuthStore((s) => s.setPairedDevice);
  const clearPairedDevice = useAuthStore((s) => s.clearPairedDevice);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const resetConnection = useConnectionStore((s) => s.reset);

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
        setErrorMessage(err.message);
        setPhase('error');
      } else {
        setNetworkOffline(true);
        setConnectionStatus('reconnecting');
        setErrorMessage('Não foi possível iniciar o pareamento agora.');
        setPhase('error');
      }
    }
  }, [setConnectionStatus, syncFromServerNow]);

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
          setErrorMessage(err.message);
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
  ]);

  return (
    <AuthPageLayout
      headerLinkTo="/login"
      headerLinkLabel="Entrar com conta"
      maxWidthClass="max-w-2xl"
    >
      <div className="flex items-start justify-between gap-4">
        <h1 className="text-[clamp(1.75rem,3vw,2.25rem)] font-bold leading-tight tracking-[-0.025em] text-[var(--qf-ink)]">
          Parear dispositivo
        </h1>
        <MonitorSmartphone
          size={26}
          strokeWidth={2}
          className="mt-1 shrink-0 text-[var(--qf-ink-muted)]"
          aria-hidden="true"
        />
      </div>

      <p className="mt-2 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        Informe este código no painel da Unidade para vincular o equipamento automaticamente.
      </p>

      {isRevokedNotice ? (
        <div
          role="alert"
          className="mt-5 rounded-xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
        >
          O vínculo anterior deste dispositivo foi revogado pelo administrador.
        </div>
      ) : null}

      {networkOffline ? (
        <ConnectionBanner statusOverride="reconnecting" className="mt-5" />
      ) : null}

      <div className="mt-7 rounded-2xl bg-[var(--qf-surface-recessed)] px-6 py-10 text-center">
        {phase === 'loading' ? (
          <p className="text-[length:var(--qf-text-body-base)] font-medium text-[var(--qf-ink-muted)]">
            Gerando código de pareamento...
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
              Aguardando confirmação · expira em{' '}
              <span className="font-bold text-[var(--qf-ink)]">
                {formatRemainingSeconds(remainingSeconds)}
              </span>
            </p>
          </>
        ) : null}

        {phase === 'expired' ? (
          <div className="space-y-4">
            <p className="text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
              Este código expirou.
            </p>
            <PillButton
              onClick={() => void startPairing()}
              icon={<RefreshCw size={18} strokeWidth={2.25} />}
            >
              Gerar novo código
            </PillButton>
          </div>
        ) : null}

        {phase === 'error' ? (
          <div className="space-y-4">
            <p
              role="alert"
              className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
            >
              {errorMessage ?? 'Erro ao parear dispositivo.'}
            </p>
            <PillButton
              onClick={() => void startPairing()}
              icon={<RefreshCw size={18} strokeWidth={2.25} />}
            >
              Tentar novamente
            </PillButton>
          </div>
        ) : null}
      </div>

      <div className="mt-7 border-t border-[var(--qf-border)] pt-5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
        Após a confirmação administrativa, esta tela redireciona sozinha para Totem, TV de Salão, Painel da Mesa ou NOC Gerencial.
      </div>
    </AuthPageLayout>
  );
}
