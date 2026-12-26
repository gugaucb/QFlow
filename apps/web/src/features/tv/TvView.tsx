import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Filter, ShieldCheck, Volume2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { resolveQFlowLocale, type QFlowLocale } from '@qflow/domain';
import type {
  QueueTransport,
  TvChamadaItem,
  TvStreamEvent,
  TvStreamSnapshot,
} from '@qflow/contracts';
import {
  ConnectionBanner,
  PillButton,
  QFlowLogo,
  SurfaceFrame,
} from '../../components/ui/index.js';
import {
  isBrowserDetectionEnabled,
  resolveLocalePrecedence,
  setQFlowLocale,
  syncDocumentMeta,
} from '../../i18n/index.js';
import {
  createSpeechSpeaker,
  type SpeechSpeaker,
} from '../../lib/speech.js';
import {
  TV_MIN_ANNOUNCEMENT_MS,
  TV_STAGE_EXPANSION_MS,
  buildTvSpeechText,
  createTvAnnouncementQueue,
  promoteTvHistoryItem,
} from '../../lib/tv-announcement-queue.js';
import {
  TV_DUCK_DOWN_MS,
  TV_DUCK_UP_MS,
  TV_DUCK_VOLUME,
  TV_FULL_VOLUME,
  createTvMediaDuckingController,
  type TvMediaDuckingController,
} from '../../lib/tv-media-ducking.js';
import { useConnectionStore } from '../../stores/connection-store.js';
import { useUiStore } from '../../stores/ui-store.js';
import { ServerClockOffset } from '../../transports/clock-offset.js';
import { TvAnnouncementStage } from './TvAnnouncementStage.js';
import { TvControlBar } from './TvControlBar.js';
import {
  applyTvSnapshot,
  applyTvUnitConfig,
  createInitialTvState,
  formatTvScopeLabel,
  formatTvServerTime,
  resolveEffectiveStageMode,
  type TvStageMode,
} from './tv-state.js';

export const TV_CONTROL_BAR_HIDE_MS = 5_000;

export interface TvViewProps {
  transport: QueueTransport;
  unidadeId: string;
  dispositivoId?: string | undefined;
  organizacaoNome?: string | undefined;
  unidadeNome?: string | undefined;
  deviceLocale?: QFlowLocale | null | undefined;
  unitLocale?: QFlowLocale | null | undefined;
  unitTimezone?: string | null | undefined;
  isRoot?: boolean;
  initialMuted?: boolean;
  onDeviceRevoked?: () => void;
  speechSpeaker?: SpeechSpeaker;
  duckingController?: TvMediaDuckingController;
  minAnnouncementMs?: number;
  expansionMs?: number;
  controlBarHideMs?: number;
  nowFn?: () => number;
}

/**
 * Isolated public TV de Salão waiting-room display (`Visão 3`).
 * Resolves locale exclusively from `dispositivos.locale ?? unidades.locale ?? 'en'`
 * (never renders a public language selector), enforces strict privacy redaction across
 * DOM and multi-locale speech, manages FIFO announcement pacing with audio ducking,
 * and contains zero links or buttons to `/noc`.
 */
export function TvView({
  transport,
  unidadeId,
  dispositivoId,
  organizacaoNome,
  unidadeNome,
  deviceLocale,
  unitLocale,
  unitTimezone,
  isRoot = true,
  initialMuted = false,
  onDeviceRevoked,
  speechSpeaker: providedSpeaker,
  duckingController: providedDucking,
  minAnnouncementMs = TV_MIN_ANNOUNCEMENT_MS,
  expansionMs = TV_STAGE_EXPANSION_MS,
  controlBarHideMs = TV_CONTROL_BAR_HIDE_MS,
  nowFn,
}: TvViewProps) {
  const { t, i18n } = useTranslation('tv');
  const tvTheme = useUiStore((s) => s.tvThemePreference);
  const setTvTheme = useUiStore((s) => s.setTvThemePreference);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const markRevoked = useConnectionStore((s) => s.markRevoked);

  const [state, setState] = useState(createInitialTvState);
  const [muted, setMuted] = useState(initialMuted);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [voiceUnavailable, setVoiceUnavailable] = useState(false);

  const clock = useMemo(() => new ServerClockOffset(nowFn), [nowFn]);
  const [clockNowMs, setClockNowMs] = useState(() => clock.nowMs());

  const baseFallbackLocaleRef = useRef<QFlowLocale>(
    resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language),
  );
  const snapshotUnitLocale = state.config.locale ?? state.unidade?.locale ?? null;
  const hasExplicitLocale =
    deviceLocale != null ||
    unitLocale != null ||
    snapshotUnitLocale != null;
  const shouldSyncLocale = hasExplicitLocale || isBrowserDetectionEnabled();

  const activeLocale: QFlowLocale = shouldSyncLocale
    ? resolveLocalePrecedence({
        surface: 'tv',
        dispositivoLocale: deviceLocale ?? null,
        unidadeLocale: snapshotUnitLocale ?? unitLocale ?? null,
      })
    : baseFallbackLocaleRef.current;

  const activeTimezone =
    state.config.timezone ?? state.unidade?.timezone ?? unitTimezone ?? null;

  const activeLocaleRef = useRef<QFlowLocale>(activeLocale);
  activeLocaleRef.current = activeLocale;
  const lastSyncedLocaleRef = useRef<QFlowLocale | null>(null);

  useEffect(() => {
    if (!shouldSyncLocale) {
      return;
    }
    const currentResolved = resolveQFlowLocale(
      i18n.resolvedLanguage ?? i18n.language,
    );
    if (
      lastSyncedLocaleRef.current === activeLocale &&
      currentResolved === activeLocale
    ) {
      return;
    }
    lastSyncedLocaleRef.current = activeLocale;
    void setQFlowLocale(activeLocale, {
      persist: false,
      namespaces: ['tv'],
    });
  }, [shouldSyncLocale, activeLocale, i18n]);

  useEffect(() => {
    if (!isRoot) {
      return;
    }
    syncDocumentMeta({
      ...(shouldSyncLocale ? { locale: activeLocale } : {}),
      title: t('pageTitle'),
    });
  }, [isRoot, shouldSyncLocale, activeLocale, t]);

  const ownedSpeaker = useMemo(
    () =>
      providedSpeaker ??
      createSpeechSpeaker({
        locale: activeLocaleRef.current,
        onVoiceAvailabilityChange: (available) => {
          setVoiceUnavailable(!available);
        },
      }),
    [providedSpeaker],
  );
  const ownedDucking = useMemo(
    () => providedDucking ?? createTvMediaDuckingController(),
    [providedDucking],
  );

  // Sync speaker locale and diagnose compatible voice availability without forcing wrong-language speech
  useEffect(() => {
    ownedSpeaker.setLocale?.(activeLocale);
    if (!state.config.voz_sintetizada) {
      setVoiceUnavailable(false);
      return;
    }
    if (typeof ownedSpeaker.hasCompatibleVoice === 'function') {
      ownedSpeaker.warmup(activeLocale);
      setVoiceUnavailable(!ownedSpeaker.hasCompatibleVoice(activeLocale));
    }
  }, [ownedSpeaker, activeLocale, state.config.voz_sintetizada]);

  const configRef = useRef(state.config);
  configRef.current = state.config;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const lastSeqRef = useRef(0);
  const hideBarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDeviceRevokedRef = useRef(onDeviceRevoked);
  onDeviceRevokedRef.current = onDeviceRevoked;

  const resetControlBarTimer = useCallback(() => {
    setControlsVisible(true);
    if (hideBarTimerRef.current !== null) {
      clearTimeout(hideBarTimerRef.current);
    }
    hideBarTimerRef.current = setTimeout(() => {
      hideBarTimerRef.current = null;
      setControlsVisible(false);
    }, controlBarHideMs);
  }, [controlBarHideMs]);

  useEffect(() => {
    resetControlBarTimer();
    return () => {
      if (hideBarTimerRef.current !== null) {
        clearTimeout(hideBarTimerRef.current);
        hideBarTimerRef.current = null;
      }
    };
  }, [resetControlBarTimer]);

  // Tick displayed clock every second from server_now offset
  useEffect(() => {
    const timer = setInterval(() => {
      setClockNowMs(clock.nowMs());
    }, 1_000);
    return () => clearInterval(timer);
  }, [clock]);

  // Probe audio autoplay on mount
  useEffect(() => {
    ownedDucking.setMuted(initialMuted);
    if (initialMuted) {
      return;
    }
    let cancelled = false;
    void ownedDucking.probeAutoplay().then((allowed) => {
      if (!cancelled) {
        setAutoplayBlocked(!allowed);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ownedDucking, initialMuted]);

  const runDuckedSpeechSequence = useCallback(
    async (speakText: string | null) => {
      await ownedDucking.duck(TV_DUCK_VOLUME, TV_DUCK_DOWN_MS);
      try {
        await ownedDucking.playTwoToneChime();
        if (!mutedRef.current && speakText) {
          const outcome = await ownedSpeaker.speak(speakText, {
            locale: activeLocaleRef.current,
          });
          if (
            outcome === 'language-unavailable' ||
            outcome === 'voice-unavailable'
          ) {
            setVoiceUnavailable(true);
          } else if (outcome === 'completed') {
            setVoiceUnavailable(false);
          }
        }
      } finally {
        await ownedDucking.restore(TV_FULL_VOLUME, TV_DUCK_UP_MS);
      }
    },
    [ownedDucking, ownedSpeaker],
  );

  const runCallAudioSequence = useCallback(
    async (item: TvChamadaItem) => {
      if (mutedRef.current) {
        return;
      }
      const speechText = configRef.current.voz_sintetizada
        ? buildTvSpeechText(
            item,
            configRef.current.modo_privacidade_lgpd,
            activeLocaleRef.current,
          )
        : null;
      await runDuckedSpeechSequence(speechText);
    },
    [runDuckedSpeechSequence],
  );

  const announcementQueue = useMemo(
    () =>
      createTvAnnouncementQueue({
        minDisplayMs: minAnnouncementMs,
        expansionMs,
        ...(nowFn ? { nowFn } : {}),
        onActivate: ({ item }) => {
          setState((prev) => ({
            ...prev,
            displayedCurrent: item,
            history: promoteTvHistoryItem(prev.history, item),
          }));
        },
        onExpansionChange: (expanded) => {
          setState((prev) =>
            prev.isExpanded === expanded ? prev : { ...prev, isExpanded: expanded },
          );
        },
        runAudioSequence: runCallAudioSequence,
      }),
    [minAnnouncementMs, expansionMs, nowFn, runCallAudioSequence],
  );

  useEffect(() => {
    return () => {
      announcementQueue.dispose();
      if (!providedSpeaker) {
        ownedSpeaker.dispose();
      }
      if (!providedDucking) {
        ownedDucking.dispose();
      }
    };
  }, [
    announcementQueue,
    ownedSpeaker,
    ownedDucking,
    providedSpeaker,
    providedDucking,
  ]);

  useEffect(() => {
    const syncClock = (serverNow: string) => {
      clock.sync(serverNow);
      syncFromServerNow(serverNow);
      setClockNowMs(clock.nowMs());
    };

    const handleSnapshot = (snapshot: TvStreamSnapshot) => {
      lastSeqRef.current = snapshot.last_seq;
      syncClock(snapshot.server_now);
      announcementQueue.clear();
      announcementQueue.seedActivePassagens(
        snapshot.ultimas_chamadas.map((c) => c.passagem_id),
      );
      setState((prev) => applyTvSnapshot(prev, snapshot));
    };

    const handleEvent = (event: TvStreamEvent) => {
      if (event.seq <= lastSeqRef.current) {
        return;
      }
      lastSeqRef.current = event.seq;
      syncClock(event.server_now);

      switch (event.type) {
        case 'call_announced':
          announcementQueue.enqueue(event.data, { recalled: false });
          break;
        case 'call_recalled':
          announcementQueue.enqueue(event.data, { recalled: true });
          break;
        case 'passagem_updated':
          if (event.data.estado !== 'em_atendimento') {
            announcementQueue.markPassagemNotInService(event.data.passagem_id);
          }
          break;
        case 'unit_config_updated':
          setState((prev) => applyTvUnitConfig(prev, event.data));
          break;
        case 'device_revoked':
          markRevoked(event.data.dispositivo_id);
          onDeviceRevokedRef.current?.();
          break;
      }
    };

    const sub = transport.connect(
      'tv',
      dispositivoId
        ? { unidade_id: unidadeId, dispositivo_id: dispositivoId }
        : { unidade_id: unidadeId },
      {
        onSnapshot: handleSnapshot,
        onEvent: handleEvent,
        onStatusChange: (status) => setConnectionStatus(status),
      },
    );

    return () => {
      sub.close();
    };
  }, [
    transport,
    unidadeId,
    dispositivoId,
    clock,
    announcementQueue,
    setConnectionStatus,
    syncFromServerNow,
    markRevoked,
  ]);

  const handleUnlockAutoplay = useCallback(async () => {
    ownedSpeaker.warmup(activeLocaleRef.current);
    await ownedDucking.unlockAudio();
    setAutoplayBlocked(false);
    if (mutedRef.current) {
      setMuted(false);
      ownedDucking.setMuted(false);
    }
  }, [ownedSpeaker, ownedDucking]);

  const handleTestAudio = useCallback(async () => {
    if (mutedRef.current) {
      setMuted(false);
      ownedDucking.setMuted(false);
    }
    ownedSpeaker.warmup(activeLocaleRef.current);
    await ownedDucking.unlockAudio();
    setAutoplayBlocked(false);

    await runDuckedSpeechSequence(t('speech.testAnnouncement'));
  }, [ownedDucking, ownedSpeaker, runDuckedSpeechSequence, t]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      ownedDucking.setMuted(next);
      if (next) {
        ownedSpeaker.stop();
      }
      return next;
    });
  }, [ownedDucking, ownedSpeaker]);

  const handleToggleTheme = useCallback(() => {
    setTvTheme(tvTheme === 'dark' ? 'light' : 'dark');
  }, [tvTheme, setTvTheme]);

  const handleChangeStageMode = useCallback((mode: TvStageMode) => {
    setState((prev) => ({
      ...prev,
      localStageOverride: mode,
    }));
  }, []);

  const handleMediaError = useCallback(() => {
    setState((prev) =>
      prev.mediaFailed ? prev : { ...prev, mediaFailed: true },
    );
  }, []);

  const { mode, mediaSource, canUseMedia } = resolveEffectiveStageMode(state);
  const { clock: clockText, dateLabel } = formatTvServerTime(
    clockNowMs,
    activeLocale,
    activeTimezone,
  );
  const displayOrgNome = state.organizacao?.nome ?? organizacaoNome ?? null;
  const displayUnitNome = state.unidade?.nome ?? unidadeNome ?? null;
  const scopeLabel = formatTvScopeLabel(
    state.escopoAtivo,
    state.config.modo_privacidade_lgpd,
    {
      filteredGeneric: t('scope.filteredGeneric'),
      filteredLabels: (labels) => t('scope.filteredLabels', { labels }),
    },
  );
  const showVoiceUnavailable =
    state.config.voz_sintetizada && voiceUnavailable;

  return (
    <SurfaceFrame
      surface="tv"
      root={isRoot}
      onPointerMove={resetControlBarTimer}
      onMouseMove={resetControlBarTimer}
      onTouchStart={resetControlBarTimer}
      onKeyDown={resetControlBarTimer}
      className={`relative flex flex-col @container ${
        isRoot
          ? 'min-h-screen lg:h-screen lg:overflow-hidden'
          : 'min-h-full'
      }`}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-6 pt-5 pb-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3.5">
            <QFlowLogo size="md" />
            {displayOrgNome || displayUnitNome ? (
              <>
                <span
                  aria-hidden="true"
                  className="hidden h-5 w-px shrink-0 bg-[var(--qf-border-strong)] sm:inline-block"
                />
                <div
                  data-testid="tv-context-lockup"
                  className="flex min-w-0 items-center gap-2 text-[length:var(--qf-text-body-base)] leading-snug"
                >
                  {displayOrgNome ? (
                    <span className="truncate font-semibold text-[var(--qf-ink)]">
                      {displayOrgNome}
                    </span>
                  ) : null}
                  {displayOrgNome && displayUnitNome ? (
                    <span
                      aria-hidden="true"
                      className="shrink-0 text-[var(--qf-ink-muted)]"
                    >
                      ·
                    </span>
                  ) : null}
                  {displayUnitNome ? (
                    <span className="truncate font-medium text-[var(--qf-ink-muted)]">
                      {displayUnitNome}
                    </span>
                  ) : null}
                </div>
              </>
            ) : null}
            {state.config.modo_privacidade_lgpd ? (
              <span
                data-testid="tv-privacy-badge"
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--qf-surface-recessed)] px-3 py-1 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]"
              >
                <ShieldCheck
                  size={14}
                  strokeWidth={2.25}
                  aria-hidden="true"
                  className="shrink-0"
                />
                <span>{t('privacy.badgeLabel')}</span>
              </span>
            ) : null}
            {scopeLabel ? (
              <div
                data-testid="tv-scope-indicator"
                role="status"
                title={scopeLabel}
                className="inline-flex max-w-[34ch] items-center gap-1.5 rounded-full bg-[var(--qf-surface-recessed)] px-3 py-1 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink)]"
              >
                <Filter
                  size={14}
                  strokeWidth={2.25}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--qf-ink-muted)]"
                />
                <span className="truncate">{scopeLabel}</span>
              </div>
            ) : null}
            <ConnectionBanner className="py-1.5 text-[length:var(--qf-text-body-sm)]" />
          </div>

          <div className="ml-auto flex flex-wrap items-center justify-end gap-4">
            <div
              data-testid="tv-server-clock"
              className="flex items-baseline gap-2.5 text-right"
            >
              {dateLabel ? (
                <span className="hidden text-[length:var(--qf-text-body-base)] font-medium text-[var(--qf-ink-muted)] sm:inline">
                  {dateLabel}
                </span>
              ) : null}
              <span className="qf-tabular-nums text-[length:var(--qf-text-page-title)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)]">
                {clockText}
              </span>
            </div>

            <TvControlBar
              visible={controlsVisible}
              stageMode={mode}
              canUseMedia={canUseMedia}
              theme={tvTheme}
              muted={muted}
              voiceUnavailable={showVoiceUnavailable}
              onChangeStageMode={handleChangeStageMode}
              onToggleTheme={handleToggleTheme}
              onTestAudio={() => void handleTestAudio()}
              onToggleMute={handleToggleMute}
              onInteract={resetControlBarTimer}
            />
          </div>
        </header>

        <TvAnnouncementStage
          mode={mode}
          mediaSource={mediaSource}
          muted={muted}
          theme={tvTheme}
          currentItem={state.displayedCurrent}
          history={state.history}
          isExpanded={state.isExpanded}
          modoPrivacidadeLgpd={state.config.modo_privacidade_lgpd}
          recepcaoAberta={state.config.recepcao_aberta}
          clockText={clockText}
          locale={activeLocale}
          timeZone={activeTimezone}
          duckingController={ownedDucking}
          onMediaError={handleMediaError}
        />

        {autoplayBlocked ? (
          <div
            data-testid="tv-autoplay-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="tv-autoplay-title"
            className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm"
          >
            <div className="w-full max-w-md rounded-[24px] border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] p-8 text-center shadow-2xl">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--qf-surface-recessed)] text-[var(--qf-ink)]">
                <Volume2 size={28} strokeWidth={2.25} aria-hidden="true" />
              </div>
              <h2
                id="tv-autoplay-title"
                className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]"
              >
                {t('autoplay.title')}
              </h2>
              <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
                {t('autoplay.body')}
              </p>
              <div className="mt-6 flex justify-center">
                <PillButton
                  variant="primary"
                  icon={<Volume2 size={18} strokeWidth={2.25} />}
                  onClick={() => void handleUnlockAutoplay()}
                >
                  {t('autoplay.activateButton')}
                </PillButton>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </SurfaceFrame>
  );
}
