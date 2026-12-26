import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { CURATED_SWATCHES } from '@qflow/domain';
import type {
  QueueTransport,
  TicketPublicProjection,
  TransportConnectionStatus,
} from '@qflow/contracts';
import { ConnectionBanner } from '../../components/ui/index.js';
import {
  buildTurnSpeechText,
  createSpeechSpeaker,
  playTurnAlertChime,
  triggerTurnVibration,
  unlockAlertAudioContext,
  type SpeechSpeaker,
} from '../../lib/speech.js';
import {
  createScreenWakeLockController,
  type ScreenWakeLockController,
} from '../../lib/wake-lock.js';
import { useConnectionStore } from '../../stores/connection-store.js';
import { getSwatchInkOnWhite } from '../../styles/swatches.js';
import { CelularAudioControls } from './CelularAudioControls.js';
import { CelularShell } from './CelularShell.js';
import {
  CelularStatusScreen,
  type CelularTerminalStatusKind,
} from './CelularStatusScreen.js';
import { CelularTurnAlert } from './CelularTurnAlert.js';
import {
  applyTicketProjection,
  applyTokenExpired,
  createInitialCelularTrackingState,
  type CelularSpecialNotice,
} from './celular-state.js';
import { useCelularLocale } from './useCelularLocale.js';

export interface CelularViewProps {
  transport: QueueTransport;
  token: string;
  isRoot?: boolean;
  organizacaoNome?: string;
  organizacaoSlug?: string;
  unidadeNome?: string;
  unidadeSlug?: string;
  unidadeLocale?: string | null;
  urlLangHint?: string | null;
  initialExpiredMotivo?: 'expirado' | 'expediente_encerrado' | null;
  speechSpeaker?: SpeechSpeaker;
  wakeLock?: ScreenWakeLockController;
  onUnlockAudio?: () => boolean;
  onPlayChime?: () => boolean;
  onVibrate?: () => boolean;
}

export function CelularView({
  transport,
  token,
  isRoot = true,
  organizacaoNome,
  organizacaoSlug,
  unidadeNome,
  unidadeSlug,
  unidadeLocale = null,
  urlLangHint,
  initialExpiredMotivo = null,
  speechSpeaker: providedSpeaker,
  wakeLock: providedWakeLock,
  onUnlockAudio,
  onPlayChime,
  onVibrate,
}: CelularViewProps) {
  const { t } = useTranslation('celular');
  const { locale } = useCelularLocale({
    ...(urlLangHint !== undefined ? { urlLangHint } : {}),
    unidadeLocale,
    documentTitle: t('pageTitle'),
  });

  const [tracking, setTracking] = useState(() => {
    const base = createInitialCelularTrackingState();
    return initialExpiredMotivo ? applyTokenExpired(base, initialExpiredMotivo) : base;
  });
  const [streamStatus, setStreamStatus] =
    useState<TransportConnectionStatus>('connected');
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [voiceUnavailable, setVoiceUnavailable] = useState(false);
  const [resyncGeneration, setResyncGeneration] = useState(0);

  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const activeLocaleRef = useRef(locale);
  activeLocaleRef.current = locale;

  const ownedSpeaker = useMemo(
    () =>
      providedSpeaker ??
      createSpeechSpeaker({
        locale: activeLocaleRef.current,
        onVoiceAvailabilityChange: (available) => {
          setVoiceUnavailable(!available);
        },
        onError: (err) => {
          if (
            err.code === 'language-unavailable' ||
            err.code === 'voice-unavailable' ||
            err.code === 'unsupported'
          ) {
            setVoiceUnavailable(true);
          }
        },
      }),
    [providedSpeaker],
  );
  const ownedWakeLock = useMemo(
    () => providedWakeLock ?? createScreenWakeLockController(),
    [providedWakeLock],
  );

  const lastHandledAlertCountRef = useRef(0);
  const audioUnlockedRef = useRef(audioUnlocked);
  audioUnlockedRef.current = audioUnlocked;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  useEffect(() => {
    if (providedSpeaker) {
      return;
    }
    ownedSpeaker.setLocale?.(locale);
    if (audioUnlockedRef.current && ownedSpeaker.hasCompatibleVoice) {
      setVoiceUnavailable(!ownedSpeaker.hasCompatibleVoice(locale));
    }
  }, [providedSpeaker, ownedSpeaker, locale]);

  const dispatchTurnFeedback = useCallback(
    (projection: TicketPublicProjection, allowAudioSpeech: boolean) => {
      if (mutedRef.current) {
        return;
      }
      (onVibrate ?? triggerTurnVibration)();
      if (!allowAudioSpeech) {
        return;
      }
      (onPlayChime ?? playTurnAlertChime)();
      const currentLocale = activeLocaleRef.current;
      ownedSpeaker.setLocale?.(currentLocale);
      const text = buildTurnSpeechText(
        {
          codigo: projection.codigo,
          mesaAtual: projection.mesa_atual,
          destinoAtual: projection.destino_atual,
          etapaAtual: projection.etapa_atual,
        },
        currentLocale,
      );
      void ownedSpeaker.speak(text).then((outcome) => {
        if (
          outcome === 'language-unavailable' ||
          outcome === 'voice-unavailable' ||
          outcome === 'unsupported'
        ) {
          setVoiceUnavailable(true);
        } else if (outcome === 'completed') {
          setVoiceUnavailable(false);
        }
      });
    },
    [onPlayChime, onVibrate, ownedSpeaker],
  );

  useEffect(() => {
    if (initialExpiredMotivo) {
      setTracking((prev) => applyTokenExpired(prev, initialExpiredMotivo));
    }
  }, [initialExpiredMotivo]);

  const prevTokenRef = useRef(token);
  useEffect(() => {
    if (prevTokenRef.current !== token) {
      prevTokenRef.current = token;
      lastHandledAlertCountRef.current = 0;
      setTracking(createInitialCelularTrackingState());
    }
  }, [token]);

  useEffect(() => {
    return () => {
      if (!providedSpeaker) {
        ownedSpeaker.dispose();
      }
      if (!providedWakeLock) {
        void ownedWakeLock.release();
      }
    };
  }, [ownedSpeaker, ownedWakeLock, providedSpeaker, providedWakeLock]);

  useEffect(() => {
    const detach = ownedWakeLock.attachVisibilityListener(() => {
      setWakeLockActive(ownedWakeLock.isDesired());
      setResyncGeneration((g) => g + 1);
    });
    return detach;
  }, [ownedWakeLock]);

  useEffect(() => {
    if (tracking.tokenExpiredMotivo) {
      return;
    }

    const sub = transport.connect(
      'ticket',
      { token },
      {
        onSnapshot: (snap) => {
          syncFromServerNow(snap.server_now);
          setTracking((prev) => applyTicketProjection(prev, snap));
        },
        onEvent: (event) => {
          syncFromServerNow(event.server_now);
          if (event.type === 'ticket_updated') {
            setTracking((prev) => applyTicketProjection(prev, event.data));
          } else if (event.type === 'token_expired') {
            setTracking((prev) => applyTokenExpired(prev, event.data.motivo));
          }
        },
        onStatusChange: (status) => {
          setStreamStatus(status);
          setConnectionStatus(status);
        },
      },
    );

    return () => {
      sub.close();
    };
  }, [
    transport,
    token,
    resyncGeneration,
    tracking.tokenExpiredMotivo,
    setConnectionStatus,
    syncFromServerNow,
  ]);

  useEffect(() => {
    const { projection, alertTriggerCount } = tracking;
    if (
      !projection ||
      projection.estado !== 'em_atendimento' ||
      alertTriggerCount <= lastHandledAlertCountRef.current
    ) {
      return;
    }

    lastHandledAlertCountRef.current = alertTriggerCount;
    dispatchTurnFeedback(projection, audioUnlockedRef.current);
  }, [tracking, dispatchTurnFeedback]);

  const handleActivateVoiceAndWakeLock = useCallback(async () => {
    (onUnlockAudio ?? unlockAlertAudioContext)();
    ownedSpeaker.warmup();
    audioUnlockedRef.current = true;
    mutedRef.current = false;
    setAudioUnlocked(true);
    setMuted(false);

    if (tracking.projection?.estado === 'em_atendimento') {
      dispatchTurnFeedback(tracking.projection, true);
    }

    const locked = await ownedWakeLock.acquire();
    setWakeLockActive(locked || ownedWakeLock.isDesired());
  }, [
    onUnlockAudio,
    ownedSpeaker,
    ownedWakeLock,
    tracking.projection,
    dispatchTurnFeedback,
  ]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const nextMuted = !prev;
      mutedRef.current = nextMuted;
      if (nextMuted) {
        ownedSpeaker.stop();
      }
      return nextMuted;
    });
  }, [ownedSpeaker]);

  const { projection, highWaterMark, specialNotice, tokenExpiredMotivo } = tracking;

  const terminalKind: CelularTerminalStatusKind | null = tokenExpiredMotivo
    ? 'token_expired'
    : projection &&
        (projection.estado === 'pulada' ||
          projection.estado === 'concluida' ||
          projection.estado === 'expirada')
      ? projection.estado
      : !projection && (streamStatus === 'offline' || streamStatus === 'reconnecting')
        ? 'offline_initial'
        : null;

  const isTurnAlertActive = !terminalKind && projection?.estado === 'em_atendimento';

  const swatch = projection
    ? (CURATED_SWATCHES[projection.fila_cor_swatch] ?? CURATED_SWATCHES.emerald)
    : CURATED_SWATCHES.emerald;
  const barFillColor = projection
    ? getSwatchInkOnWhite(projection.fila_cor_swatch)
    : CURATED_SWATCHES.emerald.light_bg;

  const displayOrgNome = projection?.organizacao_nome ?? organizacaoNome;
  const displayUnitNome = projection?.unidade_nome ?? unidadeNome;
  const resolvedOrgSlug = projection?.organizacao_slug ?? organizacaoSlug;
  const resolvedUnitSlug = projection?.unidade_slug ?? unidadeSlug;

  const renderNoticeCopy = (notice: CelularSpecialNotice): string => {
    switch (notice.kind) {
      case 'devolucao_pausa':
        return t('notices.devolucaoPausa');
      case 'reencaminhado':
        return notice.novoDestino
          ? t('notices.reencaminhado', { destination: notice.novoDestino })
          : t('notices.reencaminhadoGeneric');
      case 'nova_etapa':
        return notice.destinoAtual
          ? t('notices.novaEtapa', {
              stage: notice.etapaAtual,
              destination: notice.destinoAtual,
            })
          : t('notices.novaEtapaGeneric', { stage: notice.etapaAtual });
      case 'reinserido':
        return t('notices.reinserido');
    }
  };

  const renderStageSubtitle = (etapaAtual: string, destinoAtual: string): string => {
    const etapa = etapaAtual.trim();
    const destino = destinoAtual.trim();
    if (etapa && destino && etapa.toLowerCase() !== destino.toLowerCase()) {
      return t('waiting.stageWithDestination', { stage: etapa, destination: destino });
    }
    if (destino) {
      return t('waiting.stageOnly', { target: destino });
    }
    if (etapa) {
      return t('waiting.stageOnly', { target: etapa });
    }
    return t('waiting.stageFallback');
  };

  return (
    <CelularShell
      isRoot={isRoot}
      {...(displayOrgNome ? { organizacaoNome: displayOrgNome } : {})}
      {...(displayUnitNome ? { unidadeNome: displayUnitNome } : {})}
      turnAlertMode={isTurnAlertActive}
    >
      <ConnectionBanner statusOverride={streamStatus} />

      {terminalKind ? (
        <CelularStatusScreen
          kind={terminalKind}
          projection={projection}
          tokenExpiredMotivo={tokenExpiredMotivo}
          {...(resolvedOrgSlug ? { organizacaoSlug: resolvedOrgSlug } : {})}
          {...(displayOrgNome ? { organizacaoNome: displayOrgNome } : {})}
          {...(resolvedUnitSlug ? { unidadeSlug: resolvedUnitSlug } : {})}
          {...(displayUnitNome ? { unidadeNome: displayUnitNome } : {})}
        />
      ) : !projection ? (
        <section className="rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-6 sm:p-8">
          <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
            {t('waiting.title')}
          </h1>
          <p className="mt-2 max-w-[60ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
            {t('waiting.loading')}
          </p>
        </section>
      ) : isTurnAlertActive ? (
        <CelularTurnAlert
          projection={projection}
          audioUnlocked={audioUnlocked}
          muted={muted}
          voiceUnavailable={voiceUnavailable}
          onActivateAudio={() => void handleActivateVoiceAndWakeLock()}
          onToggleMute={handleToggleMute}
        />
      ) : (
        <section
          data-testid="celular-waiting-card"
          aria-live="polite"
          className="qf-transition-enter overflow-hidden rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)]"
        >
          <div
            className="h-2 w-full"
            style={{ backgroundColor: swatch.light_bg }}
            aria-hidden="true"
          />

          <div className="p-6 sm:p-8">
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold leading-tight tracking-[-0.02em] text-[var(--qf-ink)]">
              {t('waiting.title')}
            </h1>

            <div className="mt-5">
              <div
                data-testid="celular-senha-code"
                className="qf-mono text-[clamp(3.5rem,13vw,5rem)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)]"
              >
                {projection.codigo}
              </div>
              <p className="mt-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink-muted)]">
                {renderStageSubtitle(projection.etapa_atual, projection.destino_atual)}
              </p>
            </div>

            <div className="mt-6 border-t border-[var(--qf-border)] pt-5">
              <p className="qf-tabular-nums text-[length:var(--qf-text-body-lg)] font-semibold leading-snug text-[var(--qf-ink)]">
                {t('waiting.position', {
                  count: Math.max(0, projection.pessoas_a_frente),
                })}
              </p>

              <div
                role="progressbar"
                aria-label={t('waiting.progressAriaLabel')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={highWaterMark}
                className="mt-3 h-4 w-full overflow-hidden rounded-full bg-[var(--qf-surface-recessed)]"
              >
                <div
                  className="qf-transition-width h-full rounded-full"
                  style={{
                    width: `${highWaterMark}%`,
                    backgroundColor: barFillColor,
                  }}
                />
              </div>

              {projection.tem_prioridade_maior ? (
                <div className="mt-4 flex items-start gap-2.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                  <Info
                    size={18}
                    strokeWidth={2}
                    className="mt-0.5 shrink-0 text-[var(--qf-ink-muted)]"
                    aria-hidden="true"
                  />
                  <span>{t('waiting.priorityNotice')}</span>
                </div>
              ) : null}

              {specialNotice ? (
                <div
                  role="status"
                  className="mt-4 rounded-xl bg-[var(--qf-surface-low)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink)]"
                >
                  {renderNoticeCopy(specialNotice)}
                </div>
              ) : null}
            </div>

            <div className="mt-6 border-t border-[var(--qf-border)] pt-5">
              <CelularAudioControls
                variant="waiting"
                audioUnlocked={audioUnlocked}
                muted={muted}
                wakeLockActive={wakeLockActive}
                voiceUnavailable={voiceUnavailable}
                onActivateAudio={() => void handleActivateVoiceAndWakeLock()}
                onToggleMute={handleToggleMute}
              />
            </div>
          </div>
        </section>
      )}
    </CelularShell>
  );
}
