import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Info, Volume2, VolumeX } from 'lucide-react';
import { CURATED_SWATCHES } from '@qflow/domain';
import type { QueueTransport, TransportConnectionStatus } from '@qflow/contracts';
import {
  ConnectionBanner,
  PillButton,
  QFlowLogo,
  SurfaceFrame,
  TactileButton,
  TextScaleToggle,
} from '../../components/ui/index.js';
import {
  buildTurnSpeechText,
  createPtBrSpeechSpeaker,
  playTurnAlertChime,
  triggerTurnVibration,
  unlockAlertAudioContext,
  type PtBrSpeechSpeaker,
} from '../../lib/speech-ptbr.js';
import {
  createScreenWakeLockController,
  type ScreenWakeLockController,
} from '../../lib/wake-lock.js';
import { useConnectionStore } from '../../stores/connection-store.js';
import { getSwatchInkOnWhite } from '../totem/totem-layout.js';
import {
  CelularStatusScreen,
  type CelularTerminalStatusKind,
} from './CelularStatusScreen.js';
import { CelularTurnAlert } from './CelularTurnAlert.js';
import {
  applyTicketProjection,
  applyTokenExpired,
  createInitialCelularTrackingState,
  formatPositionHeadline,
  formatStageSubtitle,
  type CelularSpecialNotice,
} from './celular-state.js';

export interface CelularViewProps {
  transport: QueueTransport;
  token: string;
  isRoot?: boolean;
  unidadeNome?: string;
  unidadeSlug?: string;
  initialExpiredMotivo?: 'expirado' | 'expediente_encerrado' | null;
  speechSpeaker?: PtBrSpeechSpeaker;
  wakeLock?: ScreenWakeLockController;
  onUnlockAudio?: () => boolean;
  onPlayChime?: () => boolean;
  onVibrate?: () => boolean;
}

function renderSpecialNoticeCopy(notice: CelularSpecialNotice): string {
  switch (notice.kind) {
    case 'devolucao_pausa':
      return 'A mesa entrou em pausa e seu atendimento retornou para a fila de espera mantendo sua prioridade.';
    case 'reencaminhado':
      return notice.novoDestino
        ? `Seu atendimento foi direcionado para ${notice.novoDestino}.`
        : 'Seu atendimento foi direcionado para outro destino.';
    case 'nova_etapa':
      return notice.destinoAtual
        ? `Você avançou para ${notice.etapaAtual} em ${notice.destinoAtual}.`
        : `Você avançou para ${notice.etapaAtual}.`;
    case 'reinserido':
      return 'Sua senha foi reinserida na fila de espera.';
  }
}

export function CelularView({
  transport,
  token,
  isRoot = true,
  unidadeNome,
  unidadeSlug,
  initialExpiredMotivo = null,
  speechSpeaker: providedSpeaker,
  wakeLock: providedWakeLock,
  onUnlockAudio,
  onPlayChime,
  onVibrate,
}: CelularViewProps) {
  const [tracking, setTracking] = useState(() => {
    const base = createInitialCelularTrackingState();
    return initialExpiredMotivo ? applyTokenExpired(base, initialExpiredMotivo) : base;
  });
  const [streamStatus, setStreamStatus] =
    useState<TransportConnectionStatus>('connected');
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [resyncGeneration, setResyncGeneration] = useState(0);

  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const ownedSpeaker = useMemo(
    () => providedSpeaker ?? createPtBrSpeechSpeaker(),
    [providedSpeaker],
  );
  const ownedWakeLock = useMemo(
    () => providedWakeLock ?? createScreenWakeLockController(),
    [providedWakeLock],
  );

  const lastHandledAlertCountRef = useRef(0);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  useEffect(() => {
    if (initialExpiredMotivo) {
      setTracking((prev) => applyTokenExpired(prev, initialExpiredMotivo));
    }
  }, [initialExpiredMotivo]);

  // Reset tracking state when token changes
  const prevTokenRef = useRef(token);
  useEffect(() => {
    if (prevTokenRef.current !== token) {
      prevTokenRef.current = token;
      lastHandledAlertCountRef.current = 0;
      setTracking(createInitialCelularTrackingState());
    }
  }, [token]);

  // Cleanup owned speaker & wake lock on unmount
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

  // Re-acquire Wake Lock and trigger SSE resync when returning to foreground
  useEffect(() => {
    const detach = ownedWakeLock.attachVisibilityListener(() => {
      setWakeLockActive(ownedWakeLock.isDesired());
      setResyncGeneration((g) => g + 1);
    });
    return detach;
  }, [ownedWakeLock]);

  // Subscribe to /publico/stream/ticket/:token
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

  // Trigger chime + vibration + pt-BR voice on call and every rechamada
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
    if (mutedRef.current) {
      return;
    }

    (onPlayChime ?? playTurnAlertChime)();
    (onVibrate ?? triggerTurnVibration)();
    const text = buildTurnSpeechText({
      codigo: projection.codigo,
      mesaAtual: projection.mesa_atual,
      destinoAtual: projection.destino_atual,
      etapaAtual: projection.etapa_atual,
    });
    void ownedSpeaker.speak(text);
  }, [tracking, ownedSpeaker, onPlayChime, onVibrate]);

  const handleActivateVoiceAndWakeLock = useCallback(async () => {
    (onUnlockAudio ?? unlockAlertAudioContext)();
    ownedSpeaker.warmup();
    setAudioUnlocked(true);
    setMuted(false);
    const locked = await ownedWakeLock.acquire();
    setWakeLockActive(locked || ownedWakeLock.isDesired());
  }, [onUnlockAudio, ownedSpeaker, ownedWakeLock]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const nextMuted = !prev;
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

  const swatch = projection
    ? (CURATED_SWATCHES[projection.fila_cor_swatch] ?? CURATED_SWATCHES.emerald)
    : CURATED_SWATCHES.emerald;
  const barFillColor = projection
    ? getSwatchInkOnWhite(projection.fila_cor_swatch)
    : CURATED_SWATCHES.emerald.light_bg;

  return (
    <SurfaceFrame surface="celular" root={isRoot} className="flex min-h-screen flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <QFlowLogo size="sm" />
          {unidadeNome ? (
            <span className="truncate text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
              {unidadeNome}
            </span>
          ) : null}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-between gap-6 px-4 py-6 sm:px-6 sm:py-8">
        <div className="space-y-4">
          <ConnectionBanner statusOverride={streamStatus} />

          {terminalKind ? (
            <CelularStatusScreen
              kind={terminalKind}
              projection={projection}
              tokenExpiredMotivo={tokenExpiredMotivo}
              {...(unidadeSlug ? { unidadeSlug } : {})}
            />
          ) : !projection ? (
            <section className="rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-6 sm:p-8">
              <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
                Meu acompanhamento
              </h1>
              <p className="mt-2 max-w-[60ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
                Carregando sua posição na fila em tempo real...
              </p>
            </section>
          ) : projection.estado === 'em_atendimento' ? (
            <CelularTurnAlert
              projection={projection}
              audioUnlocked={audioUnlocked}
              muted={muted}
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
                  Meu acompanhamento
                </h1>

                <div className="mt-5">
                  <div
                    data-testid="celular-ticket-code"
                    className="qf-mono text-[clamp(3.5rem,13vw,5rem)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)]"
                  >
                    {projection.codigo}
                  </div>
                  <p className="mt-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink-muted)]">
                    {formatStageSubtitle(projection.etapa_atual, projection.destino_atual)}
                  </p>
                </div>

                <div className="mt-6 border-t border-[var(--qf-border)] pt-5">
                  <p className="qf-tabular-nums text-[length:var(--qf-text-body-lg)] font-semibold leading-snug text-[var(--qf-ink)]">
                    {formatPositionHeadline(projection.pessoas_a_frente)}
                  </p>

                  <div
                    role="progressbar"
                    aria-label="Progresso até o atendimento"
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
                      <span>
                        A posição pode variar se chegar atendimento prioritário por lei.
                      </span>
                    </div>
                  ) : null}

                  {specialNotice ? (
                    <div
                      role="status"
                      className="mt-4 rounded-xl bg-[var(--qf-surface-low)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink)]"
                    >
                      {renderSpecialNoticeCopy(specialNotice)}
                    </div>
                  ) : null}
                </div>

                <div className="mt-6 border-t border-[var(--qf-border)] pt-5">
                  {!audioUnlocked ? (
                    <div className="space-y-2.5">
                      <TactileButton
                        variant="next"
                        className="w-full"
                        icon={<Volume2 size={28} strokeWidth={2.25} />}
                        onClick={() => void handleActivateVoiceAndWakeLock()}
                      >
                        Ativar aviso de voz e som
                      </TactileButton>
                      <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                        Avise por voz em português e mantenha a tela acesa até chegar a sua vez.
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
                          {muted ? 'Aviso sonoro silenciado' : 'Aviso de voz e som ativo'}
                        </p>
                        <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                          {wakeLockActive
                            ? 'Tela mantida acesa enquanto aguarda.'
                            : 'Mantenha esta aba aberta para ouvir o chamado.'}
                        </p>
                      </div>
                      <PillButton
                        variant="secondary"
                        icon={
                          muted ? (
                            <Volume2 size={18} strokeWidth={2.25} />
                          ) : (
                            <VolumeX size={18} strokeWidth={2.25} />
                          )
                        }
                        onClick={handleToggleMute}
                      >
                        {muted ? 'Reativar som' : 'Silenciar som'}
                      </PillButton>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--qf-border)] pt-4">
          <TextScaleToggle surface="celular" />
          <span className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            Acompanhamento sem cadastro
          </span>
        </footer>
      </main>
    </SurfaceFrame>
  );
}
