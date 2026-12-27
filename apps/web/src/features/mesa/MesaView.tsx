import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Info,
  LogOut,
  Megaphone,
  PauseCircle,
  Search,
  SkipForward,
  Volume2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  CURATED_SWATCHES,
  DomainError,
  RECHAMADA_COOLDOWN_MS,
  RECHAMADA_LEMBRETE_A_PARTIR_DE,
  resolveQFlowLocale,
} from '@qflow/domain';
import type {
  AtendenteDto,
  MesaDto,
  PassagemDto,
  QueueTransport,
  TransportConnectionStatus,
} from '@qflow/contracts';
import {
  ConnectionBanner,
  QFlowLogo,
  SurfaceContextLockup,
  SurfaceFrame,
  SurfaceSessionModeIndicator,
  TactileButton,
  TextScaleToggle,
  type SurfaceSessionMode,
} from '../../components/ui/index.js';
import {
  formatTime,
  getActiveQFlowLocale,
  readNavigatorLocales,
  readStoredLocale,
  resolveLocalePrecedence,
  setQFlowLocale,
  syncDocumentMeta,
  translateApiError,
} from '../../i18n/index.js';
import { useConnectionStore } from '../../stores/connection-store.js';
import { getSwatchInkOnWhite } from '../../styles/swatches.js';
import { ApiTransportError } from '../../transports/api-realtime-transport.js';
import { MesaCompactQueueDrawer } from './MesaCompactQueueDrawer.js';
import { MesaEntryGate, type MesaEntryMode } from './MesaEntryGate.js';
import {
  CallSpecificModal,
  ForwardDestinoModal,
  PauseConfirmModal,
  SkipConfirmModal,
} from './MesaModals.js';
import { MesaPausedScreen } from './MesaPausedScreen.js';
import { MesaSidebar } from './MesaSidebar.js';
import {
  applyStationEvent,
  applyStationSnapshot,
  formatElapsedDuration,
  selectMesaViewModel,
  type MesaStreamState,
  type MesaViewModel,
  type RemoteAdminNotice,
} from './mesa-state.js';

export const POST_CALL_LOCK_MS = 2_000;

export interface MesaViewProps {
  readonly transport: QueueTransport;
  readonly unidadeId: string;
  readonly entryMode: MesaEntryMode;
  readonly organizacaoNome?: string | undefined;
  readonly unidadeNome?: string | undefined;
  readonly usuarioLocale?: string | null;
  readonly unidadeLocale?: string | null;
  readonly unidadeTimezone?: string | null;
  readonly autoResolveLocale?: boolean;
  readonly sessionMode?: SurfaceSessionMode | undefined;
  readonly mesaPadraoId?: string | null;
  readonly initialTargetMesaId?: string | null;
  readonly initialSeatedMesaId?: string | null;
  readonly isRoot?: boolean;
  readonly onDeviceRevoked?: () => void;
  readonly onLeaveToLogin?: () => void;
}

type PendingRemotePauseOutcome =
  | { readonly kind: 'devolver_espera'; readonly codigo: string }
  | { readonly kind: 'concluir'; readonly codigo: string; readonly senhaId: string }
  | { readonly kind: 'encaminhar'; readonly codigo: string; readonly destinoNome: string };

function extractErrorInfo(
  err: unknown,
  fallbackMessage: string,
): {
  code: string | null;
  message: string;
  details?: Record<string, unknown>;
} {
  if (err instanceof ApiTransportError || err instanceof DomainError) {
    return {
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    };
  }
  return {
    code: null,
    message: fallbackMessage,
  };
}

function applyPassagemLocally(
  prev: MesaStreamState | null,
  passagem: PassagemDto,
): MesaStreamState | null {
  if (!prev) {
    return prev;
  }
  return applyStationEvent(prev, {
    type: 'passagem_updated',
    seq: prev.lastSeq,
    server_now: prev.serverNow,
    data: { passagem },
  });
}

function applyMesaLocally(
  prev: MesaStreamState | null,
  mesa: MesaDto,
): MesaStreamState | null {
  if (!prev) {
    return prev;
  }
  return applyStationEvent(prev, {
    type: 'mesa_updated',
    seq: prev.lastSeq,
    server_now: prev.serverNow,
    data: { mesa },
  });
}

function MesaStatusBanners({
  actionError,
  remoteNotice,
  lembrarPular,
  activePassagem,
  onDismissRemoteNotice,
}: {
  readonly actionError: string | null;
  readonly remoteNotice: RemoteAdminNotice | null;
  readonly lembrarPular: boolean;
  readonly activePassagem: PassagemDto | null;
  readonly onDismissRemoteNotice: () => void;
}) {
  const { t } = useTranslation('mesa');

  return (
    <>
      {actionError ? (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-2xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
        >
          <AlertTriangle size={20} strokeWidth={2.25} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{actionError}</span>
        </div>
      ) : null}

      {remoteNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border-2 border-[var(--qf-action-recall)] bg-[var(--qf-surface)] px-4 py-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Info
              size={20}
              strokeWidth={2.25}
              className="shrink-0 text-[var(--qf-action-recall)]"
              aria-hidden="true"
            />
            <span className="min-w-0 break-words">{remoteNotice.message}</span>
          </div>
          <button
            type="button"
            onClick={onDismissRemoteNotice}
            className="shrink-0 whitespace-nowrap text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)] underline underline-offset-4 cursor-pointer"
          >
            {t('actions.dismiss')}
          </button>
        </div>
      ) : null}

      {lembrarPular && activePassagem ? (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-2xl border-2 border-[var(--qf-action-skip-lip)] bg-[var(--qf-surface)] px-4 py-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
        >
          <Info
            size={20}
            strokeWidth={2.25}
            className="shrink-0 text-[var(--qf-action-skip-text)]"
            aria-hidden="true"
          />
          <span className="min-w-0">
            {t('banners.recallReminder', {
              count: activePassagem.total_chamadas,
            })}
          </span>
        </div>
      ) : null}
    </>
  );
}

function ActiveSenhaCard({
  viewModel,
  nowMs,
  compact,
  unidadeTimezone,
}: {
  readonly viewModel: MesaViewModel;
  readonly nowMs: number;
  readonly compact: boolean;
  readonly unidadeTimezone?: string | null;
}) {
  const { t, i18n } = useTranslation('mesa');
  const locale = resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);
  const activeSwatch = viewModel.activeFila
    ? CURATED_SWATCHES[viewModel.activeFila.cor_swatch] ?? CURATED_SWATCHES.emerald
    : null;
  const activeSwatchInk = viewModel.activeFila
    ? getSwatchInkOnWhite(viewModel.activeFila.cor_swatch)
    : 'var(--qf-ink-muted)';
  const calledTime = viewModel.activePassagem?.chamada_em
    ? formatTime(
        viewModel.activePassagem.chamada_em,
        locale,
        unidadeTimezone ?? undefined,
      )
    : '';

  return (
    <div
      className={`relative overflow-hidden border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] ${
        compact ? 'rounded-[22px] p-4 sm:p-5' : 'rounded-[24px] p-4'
      }`}
    >
      {activeSwatch ? (
        <span
          className="absolute inset-y-0 left-0 w-2"
          style={{ backgroundColor: activeSwatch.light_bg }}
          aria-hidden="true"
        />
      ) : null}

      {viewModel.activePassagem ? (
        <div className="flex flex-wrap items-center justify-between gap-3 pl-2">
          <div className="min-w-0">
            <p
              className={`truncate font-semibold ${
                compact
                  ? 'text-[length:var(--qf-text-body-sm)]'
                  : 'text-[length:var(--qf-text-body-base)]'
              }`}
              style={{ color: activeSwatchInk }}
            >
              {viewModel.activeFila?.nome ?? t('active.currentServiceFallback')}
              {viewModel.activePassagem.estourou_sla
                ? t('active.slaPriorityInline')
                : ''}
            </p>
            <h1
              data-testid="active-senha-code"
              className={`qf-mono mt-1 font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)] ${
                compact
                  ? 'text-[clamp(2.75rem,11vw,4.5rem)]'
                  : 'text-[clamp(3.25rem,6.5vh,5rem)]'
              }`}
            >
              {viewModel.activePassagem.codigo}
            </h1>
          </div>

          <div className={`shrink-0 ${compact ? 'text-left sm:text-right' : 'text-right'}`}>
            <p className="whitespace-nowrap text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
              {compact ? t('active.inServiceShort') : t('active.inServiceTime')}
            </p>
            <p
              data-testid="active-service-timer"
              className={`mt-0.5 inline-flex items-center gap-1.5 whitespace-nowrap font-bold text-[var(--qf-ink)] qf-tabular-nums ${
                compact
                  ? 'text-[length:var(--qf-text-body-lg)]'
                  : 'text-[length:var(--qf-text-page-title)]'
              }`}
            >
              <Clock size={compact ? 18 : 22} strokeWidth={2} aria-hidden="true" />
              <span>
                {formatElapsedDuration(viewModel.activePassagem.chamada_em, nowMs)}
              </span>
            </p>
            {calledTime ? (
              <p
                data-testid="active-called-time"
                className="whitespace-nowrap text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums"
              >
                {t('active.calledAt', { time: calledTime })}
              </p>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="min-w-0">
          <h1
            className={`truncate font-bold tracking-[-0.02em] text-[var(--qf-ink)] ${
              compact
                ? 'text-[length:var(--qf-text-body-lg)]'
                : 'text-[length:var(--qf-text-page-title)]'
            }`}
          >
            {t('active.waitingNextTitle')}
          </h1>
          <p
            className={`mt-1 text-[var(--qf-ink-muted)] qf-tabular-nums ${
              compact
                ? 'text-[length:var(--qf-text-body-sm)]'
                : 'text-[length:var(--qf-text-body-base)]'
            }`}
          >
            {compact
              ? t('active.waitingInDestino', {
                  count: viewModel.totalWaitingInScope,
                  destino:
                    viewModel.destino?.nome ?? t('sidebar.destinationFallback'),
                })
              : t('active.waitingPeople', {
                  count: viewModel.totalWaitingInScope,
                })}
          </p>
        </div>
      )}
    </div>
  );
}

export function MesaView({
  transport,
  unidadeId,
  entryMode,
  organizacaoNome,
  unidadeNome,
  usuarioLocale = null,
  unidadeLocale = null,
  unidadeTimezone = null,
  autoResolveLocale = false,
  sessionMode,
  mesaPadraoId = null,
  initialTargetMesaId = null,
  initialSeatedMesaId = null,
  isRoot = true,
  onDeviceRevoked,
  onLeaveToLogin,
}: MesaViewProps) {
  const { t, i18n } = useTranslation(['mesa', 'errors']);
  const tRef = useRef(t);
  tRef.current = t;
  const activeLocale = resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);

  useEffect(() => {
    const shouldResolve = Boolean(
      autoResolveLocale || usuarioLocale || unidadeLocale,
    );
    if (!shouldResolve) {
      return;
    }
    const targetLocale = resolveLocalePrecedence({
      surface: 'workspace',
      usuarioLocale,
      storedLocale: readStoredLocale(),
      unidadeLocale,
      browserLocales: readNavigatorLocales(),
    });
    if (targetLocale !== getActiveQFlowLocale()) {
      void setQFlowLocale(targetLocale, {
        persist: false,
        namespaces: ['mesa', 'errors'],
      });
    }
  }, [autoResolveLocale, usuarioLocale, unidadeLocale]);

  useEffect(() => {
    if (!isRoot) {
      return;
    }
    syncDocumentMeta({
      locale: activeLocale,
      title: t('mesa:pageTitle'),
    });
  }, [activeLocale, isRoot, t]);

  const [streamState, setStreamState] = useState<MesaStreamState | null>(null);
  const streamStateRef = useRef<MesaStreamState | null>(null);
  const [streamStatus, setStreamStatus] = useState<TransportConnectionStatus>('connected');
  const [seatedMesaId, setSeatedMesaId] = useState<string | null>(initialSeatedMesaId);
  const seatedMesaIdRef = useRef<string | null>(initialSeatedMesaId);
  const [seatedAtendente, setSeatedAtendente] = useState<AtendenteDto | null>(null);

  const [entrySubmitting, setEntrySubmitting] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [pinFallbackMesaId, setPinFallbackMesaId] = useState<string | null>(null);
  const [pinFallbackNotice, setPinFallbackNotice] = useState<string | null>(null);
  const [occupiedConfirmMesa, setOccupiedConfirmMesa] = useState<{
    mesaId: string;
    mesaNome: string;
    ocupanteNome: string | null;
    pin?: string;
  } | null>(null);

  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [remoteNotice, setRemoteNotice] = useState<RemoteAdminNotice | null>(null);
  const [postCallLockUntilMs, setPostCallLockUntilMs] = useState<number>(0);
  const [lastCallTimestampMs, setLastCallTimestampMs] = useState<number>(0);
  const [lembrarPular, setLembrarPular] = useState<boolean>(false);

  const [skipModalOpen, setSkipModalOpen] = useState(false);
  const [specificModalOpen, setSpecificModalOpen] = useState(false);
  const [pauseModalOpen, setPauseModalOpen] = useState(false);
  const [forwardModalState, setForwardModalState] = useState<
    | { readonly mode: 'forward' }
    | { readonly mode: 'forward_and_pause' }
    | { readonly mode: 'reforward'; readonly passagem: PassagemDto }
    | null
  >(null);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const markRevoked = useConnectionStore((s) => s.markRevoked);
  const clockOffsetMsRef = useRef<number>(0);
  const localActionInFlightRef = useRef<boolean>(false);
  const localEntryInFlightRef = useRef<boolean>(false);
  const remotePauseOutcomeRef = useRef<PendingRemotePauseOutcome | null>(null);
  const autoTargetAttemptedRef = useRef<string | null>(null);

  useEffect(() => {
    seatedMesaIdRef.current = seatedMesaId;
  }, [seatedMesaId]);

  const commitStreamState = useCallback(
    (updater: (prev: MesaStreamState | null) => MesaStreamState | null) => {
      const next = updater(streamStateRef.current);
      streamStateRef.current = next;
      setStreamState(next);
    },
    [],
  );

  useEffect(() => {
    const sub = transport.connect(
      'station',
      { unidade_id: unidadeId },
      {
        onSnapshot: (snap) => {
          clockOffsetMsRef.current = Date.parse(snap.server_now) - Date.now();
          setNowMs(Date.parse(snap.server_now));
          syncFromServerNow(snap.server_now);
          remotePauseOutcomeRef.current = null;
          commitStreamState((prev) => applyStationSnapshot(snap, prev));
        },
        onEvent: (event) => {
          syncFromServerNow(event.server_now);
          if (event.type === 'device_revoked') {
            markRevoked(event.data.dispositivo_id);
            onDeviceRevoked?.();
            return;
          }

          const prev = streamStateRef.current;
          if (!prev) {
            return;
          }
          const next = applyStationEvent(prev, event);
          streamStateRef.current = next;
          setStreamState(next);

          const activeMesaId = seatedMesaIdRef.current;
          if (!activeMesaId || localActionInFlightRef.current) {
            return;
          }

          const prevActive = prev.passagensAtivas.find(
            (p) => p.mesa_id === activeMesaId && p.estado === 'em_atendimento',
          );

          if (event.type === 'passagem_updated' && prevActive) {
            const updated = event.data.passagem;
            if (updated.id === prevActive.id) {
              if (
                event.data.tipo_evento === 'devolucao_pausa' ||
                (updated.estado === 'esperando' && updated.mesa_id === null)
              ) {
                remotePauseOutcomeRef.current = {
                  kind: 'devolver_espera',
                  codigo: prevActive.codigo,
                };
              } else if (updated.estado === 'concluida') {
                remotePauseOutcomeRef.current = {
                  kind: 'concluir',
                  codigo: prevActive.codigo,
                  senhaId: prevActive.senha_id,
                };
              }
            }
          }

          if (event.type === 'passagem_created') {
            const created = event.data.passagem;
            const pending = remotePauseOutcomeRef.current;
            if (
              pending &&
              pending.kind === 'concluir' &&
              created.senha_id === pending.senhaId &&
              created.ordem > 1
            ) {
              const dest = next.destinos.find((d) => d.id === created.destino_id);
              remotePauseOutcomeRef.current = {
                kind: 'encaminhar',
                codigo: pending.codigo,
                destinoNome:
                  dest?.nome ?? tRef.current('mesa:banners.otherDestinationFallback'),
              };
            }
          }

          if (event.type === 'mesa_updated' && event.data.mesa.id === activeMesaId) {
            const prevMesa = prev.mesas.find((m) => m.id === activeMesaId);
            const nextMesa = event.data.mesa;
            if (prevMesa && prevMesa.status !== 'pausa' && nextMesa.status === 'pausa') {
              const outcome = remotePauseOutcomeRef.current;
              remotePauseOutcomeRef.current = null;
              const translate = tRef.current;
              let message = translate('mesa:banners.forcedPauseGeneric');
              if (outcome?.kind === 'devolver_espera') {
                message = translate('mesa:banners.forcedPauseReturned', {
                  codigo: outcome.codigo,
                });
              } else if (outcome?.kind === 'encaminhar') {
                message = translate('mesa:banners.forcedPauseForwarded', {
                  codigo: outcome.codigo,
                  destinoNome: outcome.destinoNome,
                });
              } else if (outcome?.kind === 'concluir') {
                message = translate('mesa:banners.forcedPauseConcluded', {
                  codigo: outcome.codigo,
                });
              }
              setRemoteNotice({ kind: 'forced_pause', message });
              setPauseModalOpen(false);
              setSkipModalOpen(false);
              setSpecificModalOpen(false);
              setForwardModalState(null);
            } else if (
              prevMesa &&
              nextMesa.status === 'aberta' &&
              prevMesa.status === 'pausa'
            ) {
              setRemoteNotice((curr) =>
                curr?.kind === 'forced_pause' ? null : curr,
              );
            } else if (
              prevMesa &&
              !localEntryInFlightRef.current &&
              prevMesa.atendente_atual_id &&
              nextMesa.atendente_atual_id &&
              prevMesa.atendente_atual_id !== nextMesa.atendente_atual_id
            ) {
              const translate = tRef.current;
              const novoNome =
                nextMesa.atendente_atual_nome ??
                translate('mesa:banners.otherAttendantFallback');
              const currentActive = next.passagensAtivas.find(
                (p) => p.mesa_id === activeMesaId && p.estado === 'em_atendimento',
              );
              setRemoteNotice({
                kind: 'attendant_swapped',
                message: currentActive
                  ? translate('mesa:banners.attendantSwappedActive', {
                      nome: novoNome,
                      codigo: currentActive.codigo,
                    })
                  : translate('mesa:banners.attendantSwappedIdle', {
                      nome: novoNome,
                    }),
              });
            }
          }
        },
        onStatusChange: (status) => {
          setStreamStatus(status);
          setConnectionStatus(status);
          if (status === 'revoked') {
            markRevoked();
            onDeviceRevoked?.();
          }
        },
      },
    );

    return () => {
      sub.close();
    };
  }, [
    transport,
    unidadeId,
    syncFromServerNow,
    setConnectionStatus,
    markRevoked,
    onDeviceRevoked,
    commitStreamState,
  ]);

  const serverNowIso = useMemo(
    () => new Date(nowMs).toISOString(),
    [nowMs],
  );

  const viewModel = useMemo(() => {
    if (!streamState || !seatedMesaId) {
      return null;
    }
    return selectMesaViewModel(streamState, seatedMesaId, serverNowIso);
  }, [streamState, seatedMesaId, serverNowIso]);

  const activePassagemId = viewModel?.activePassagem?.id ?? null;
  const activeTotalChamadas = viewModel?.activePassagem?.total_chamadas ?? 0;

  useEffect(() => {
    if (!activePassagemId) {
      setLembrarPular(false);
      setLastCallTimestampMs(0);
      return;
    }
    setLembrarPular(activeTotalChamadas >= RECHAMADA_LEMBRETE_A_PARTIR_DE);
  }, [activePassagemId, activeTotalChamadas]);

  const postCallLockRemainingMs = Math.max(0, postCallLockUntilMs - nowMs);
  const isPostCallLocked = postCallLockRemainingMs > 0;

  const recallCooldownRemainingMs = useMemo(() => {
    if (!viewModel?.activePassagem) {
      return 0;
    }
    const ts =
      viewModel.activePassagem.ultima_chamada_em ??
      viewModel.activePassagem.chamada_em;
    const serverRefMs = ts ? Date.parse(ts) : 0;
    const refMs = Math.max(
      Number.isNaN(serverRefMs) ? 0 : serverRefMs,
      lastCallTimestampMs,
    );
    if (refMs <= 0) {
      return 0;
    }
    return Math.max(0, refMs + RECHAMADA_COOLDOWN_MS - nowMs);
  }, [viewModel?.activePassagem, lastCallTimestampMs, nowMs]);

  const recallCooldownSeconds = Math.ceil(recallCooldownRemainingMs / 1000);
  const isRecallCoolingDown = recallCooldownRemainingMs > 0;

  useEffect(() => {
    const intervalMs =
      isPostCallLocked || isRecallCoolingDown ? 200 : 1_000;
    const timer = setInterval(() => {
      setNowMs(Date.now() + clockOffsetMsRef.current);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isPostCallLocked, isRecallCoolingDown]);

  const resolveOperationalError = useCallback(
    (err: unknown): string => {
      if (err instanceof ApiTransportError) {
        return translateApiError(t, err);
      }
      return extractErrorInfo(err, t('mesa:banners.offlineReconnecting')).message;
    },
    [t],
  );

  const handleEntryError = useCallback(
    (err: unknown, mesaId: string, pin?: string) => {
      const parsed = extractErrorInfo(err, t('mesa:banners.offlineReconnecting'));
      if (parsed.code === 'MESA_OCCUPIED_CONFIRM_REQUIRED') {
        const mesa = streamState?.mesas.find((m) => m.id === mesaId);
        setOccupiedConfirmMesa({
          mesaId,
          mesaNome: mesa?.nome ?? t('mesa:entry.defaultDeskLabel'),
          ocupanteNome: mesa?.atendente_atual_nome ?? null,
          ...(pin !== undefined ? { pin } : {}),
        });
        return;
      }
      if (parsed.code === 'DESK_PIN_LOCKED') {
        setEntryError(t('mesa:entry.pinLockedTitle'));
        return;
      }
      if (parsed.code === 'PIN_INVALID') {
        const remaining = parsed.details?.tentativas_restantes;
        setEntryError(
          typeof remaining === 'number'
            ? t('mesa:entry.pinInvalidRemaining', { count: remaining })
            : translateApiError(t, err),
        );
        return;
      }
      setEntryError(resolveOperationalError(err));
    },
    [streamState?.mesas, t, resolveOperationalError],
  );

  const handleSubmitPin = useCallback(
    async (mesaId: string, pin: string, confirmarAssumir: boolean) => {
      setEntrySubmitting(true);
      setEntryError(null);
      localEntryInFlightRef.current = true;
      try {
        const res = await transport.entrarPinMesa(unidadeId, mesaId, {
          pin,
          confirmar_assumir: confirmarAssumir,
        });
        setOccupiedConfirmMesa(null);
        setPinFallbackMesaId(null);
        setPinFallbackNotice(null);
        setRemoteNotice(null);
        setSeatedAtendente(res.atendente);
        setSeatedMesaId(res.mesa.id);
        commitStreamState((prev) => applyMesaLocally(prev, res.mesa));
      } catch (err) {
        handleEntryError(err, mesaId, pin);
      } finally {
        localEntryInFlightRef.current = false;
        setEntrySubmitting(false);
      }
    },
    [transport, unidadeId, commitStreamState, handleEntryError],
  );

  const handleEnterIndividual = useCallback(
    async (mesaId: string, confirmarAssumir: boolean) => {
      if (!transport.entrarMesa) {
        setEntryError(t('mesa:entry.individualUnavailable'));
        return;
      }
      setEntrySubmitting(true);
      setEntryError(null);
      localEntryInFlightRef.current = true;
      try {
        const res = await transport.entrarMesa(unidadeId, mesaId, {
          confirmar_assumir: confirmarAssumir,
        });
        setOccupiedConfirmMesa(null);
        setPinFallbackMesaId(null);
        setPinFallbackNotice(null);
        setRemoteNotice(null);
        setSeatedAtendente(res.atendente);
        setSeatedMesaId(res.mesa.id);
        commitStreamState((prev) => applyMesaLocally(prev, res.mesa));
      } catch (err) {
        if (
          err instanceof ApiTransportError &&
          err.status === 403 &&
          err.code === 'FORBIDDEN'
        ) {
          setOccupiedConfirmMesa(null);
          setEntryError(null);
          setPinFallbackMesaId(mesaId);
          setPinFallbackNotice(t('mesa:entry.pinFallbackNotice'));
          return;
        }
        handleEntryError(err, mesaId);
      } finally {
        localEntryInFlightRef.current = false;
        setEntrySubmitting(false);
      }
    },
    [transport, unidadeId, commitStreamState, handleEntryError],
  );

  useEffect(() => {
    if (
      !initialTargetMesaId ||
      seatedMesaId ||
      !streamState ||
      entryMode !== 'individual' ||
      autoTargetAttemptedRef.current === initialTargetMesaId
    ) {
      return;
    }
    const targetExists = streamState.mesas.some(
      (m) => m.id === initialTargetMesaId && m.ativo,
    );
    if (!targetExists) {
      return;
    }
    autoTargetAttemptedRef.current = initialTargetMesaId;
    void handleEnterIndividual(initialTargetMesaId, false);
  }, [initialTargetMesaId, seatedMesaId, streamState, entryMode, handleEnterIndividual]);

  const destinosNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of streamState?.destinos ?? []) {
      map.set(d.id, d.nome);
    }
    return map;
  }, [streamState?.destinos]);

  const filasMetaMap = useMemo(() => {
    const map = new Map<string, { nome: string; cor_swatch: keyof typeof CURATED_SWATCHES }>();
    for (const f of streamState?.filas ?? []) {
      map.set(f.id, { nome: f.nome, cor_swatch: f.cor_swatch });
    }
    return map;
  }, [streamState?.filas]);

  const markCallTimestamps = useCallback(() => {
    const current = Date.now() + clockOffsetMsRef.current;
    setNowMs(current);
    setPostCallLockUntilMs(current + POST_CALL_LOCK_MS);
    setLastCallTimestampMs(current);
  }, []);

  const withLocalAction = useCallback(async (fn: () => Promise<void>) => {
    setActionBusy(true);
    setActionError(null);
    localActionInFlightRef.current = true;
    try {
      await fn();
    } finally {
      localActionInFlightRef.current = false;
      setActionBusy(false);
    }
  }, []);

  const handleCallNext = useCallback(async () => {
    if (!viewModel || actionBusy || isPostCallLocked) {
      return;
    }
    await withLocalAction(async () => {
      try {
        const res = await transport.chamarProximo(unidadeId, viewModel.mesa.id);
        commitStreamState((prev) => {
          let next = prev;
          if (res.passagem_concluida_implicitamente) {
            next = applyPassagemLocally(next, res.passagem_concluida_implicitamente);
          }
          return applyPassagemLocally(next, res.passagem);
        });
        markCallTimestamps();
      } catch (err) {
        const parsed = extractErrorInfo(err, t('mesa:banners.offlineReconnecting'));
        setActionError(
          parsed.code === 'QUEUE_EMPTY'
            ? t('mesa:banners.queueEmpty')
            : resolveOperationalError(err),
        );
      }
    });
  }, [
    viewModel,
    actionBusy,
    isPostCallLocked,
    withLocalAction,
    transport,
    unidadeId,
    commitStreamState,
    markCallTimestamps,
    t,
    resolveOperationalError,
  ]);

  const handleRecall = useCallback(async () => {
    if (!viewModel?.activePassagem || actionBusy || isRecallCoolingDown) {
      return;
    }
    await withLocalAction(async () => {
      try {
        const res = await transport.chamarNovamente(unidadeId, viewModel.mesa.id);
        commitStreamState((prev) => applyPassagemLocally(prev, res.passagem));
        const current = Date.now() + clockOffsetMsRef.current;
        setNowMs(current);
        setLastCallTimestampMs(current);
        if (res.lembrar_pular) {
          setLembrarPular(true);
        }
      } catch (err) {
        setActionError(resolveOperationalError(err));
      }
    });
  }, [
    viewModel,
    actionBusy,
    isRecallCoolingDown,
    withLocalAction,
    transport,
    unidadeId,
    commitStreamState,
    resolveOperationalError,
  ]);

  const handleConfirmSkip = useCallback(
    async (motivo?: string) => {
      if (!viewModel?.activePassagem || actionBusy) {
        return;
      }
      await withLocalAction(async () => {
        try {
          const res = await transport.pularPassagem(
            unidadeId,
            viewModel.mesa.id,
            motivo,
          );
          commitStreamState((prev) => applyPassagemLocally(prev, res.passagem));
          setSkipModalOpen(false);
        } catch (err) {
          setActionError(resolveOperationalError(err));
        }
      });
    },
    [
      viewModel,
      actionBusy,
      withLocalAction,
      transport,
      unidadeId,
      commitStreamState,
      resolveOperationalError,
    ],
  );

  const handlePreviewSenha = useCallback(
    (codigo: string) => {
      if (!viewModel) {
        return Promise.reject(new Error(t('mesa:banners.deskNotSelected')));
      }
      return transport.previewSenha(unidadeId, viewModel.mesa.id, codigo);
    },
    [transport, unidadeId, viewModel, t],
  );

  const handleCallSpecific = useCallback(
    async (passagemId: string) => {
      if (!viewModel || actionBusy || isPostCallLocked) {
        return;
      }
      await withLocalAction(async () => {
        try {
          const res = await transport.chamarEspecifica(
            unidadeId,
            viewModel.mesa.id,
            passagemId,
          );
          commitStreamState((prev) => {
            let next = prev;
            if (res.passagem_concluida_implicitamente) {
              next = applyPassagemLocally(
                next,
                res.passagem_concluida_implicitamente,
              );
            }
            return applyPassagemLocally(next, res.passagem);
          });
          setSpecificModalOpen(false);
          markCallTimestamps();
        } catch (err) {
          setActionError(resolveOperationalError(err));
        }
      });
    },
    [
      viewModel,
      actionBusy,
      isPostCallLocked,
      withLocalAction,
      transport,
      unidadeId,
      commitStreamState,
      markCallTimestamps,
      resolveOperationalError,
    ],
  );

  const handleConcludeActive = useCallback(async () => {
    if (!viewModel?.activePassagem || actionBusy || isPostCallLocked) {
      return;
    }
    await withLocalAction(async () => {
      try {
        const res = await transport.concluirPassagem(unidadeId, viewModel.mesa.id);
        commitStreamState((prev) => applyPassagemLocally(prev, res.passagem));
      } catch (err) {
        setActionError(resolveOperationalError(err));
      }
    });
  }, [
    viewModel,
    actionBusy,
    isPostCallLocked,
    withLocalAction,
    transport,
    unidadeId,
    commitStreamState,
    resolveOperationalError,
  ]);

  const handlePauseDirectly = useCallback(async () => {
    if (!viewModel || actionBusy) {
      return;
    }
    await withLocalAction(async () => {
      try {
        const res = await transport.pausarMesa(unidadeId, viewModel.mesa.id);
        setRemoteNotice(null);
        commitStreamState((prev) => applyMesaLocally(prev, res.mesa));
      } catch (err) {
        setActionError(resolveOperationalError(err));
      }
    });
  }, [
    viewModel,
    actionBusy,
    withLocalAction,
    transport,
    unidadeId,
    commitStreamState,
    resolveOperationalError,
  ]);

  const handleConcludeAndPause = useCallback(async () => {
    if (!viewModel || actionBusy) {
      return;
    }
    await withLocalAction(async () => {
      try {
        if (viewModel.activePassagem) {
          const concluded = await transport.concluirPassagem(
            unidadeId,
            viewModel.mesa.id,
          );
          commitStreamState((prev) =>
            applyPassagemLocally(prev, concluded.passagem),
          );
        }
        const paused = await transport.pausarMesa(unidadeId, viewModel.mesa.id);
        setRemoteNotice(null);
        commitStreamState((prev) => applyMesaLocally(prev, paused.mesa));
        setPauseModalOpen(false);
      } catch (err) {
        setActionError(resolveOperationalError(err));
      }
    });
  }, [
    viewModel,
    actionBusy,
    withLocalAction,
    transport,
    unidadeId,
    commitStreamState,
    resolveOperationalError,
  ]);

  const handleResumeFromPause = useCallback(async () => {
    if (!viewModel || actionBusy) {
      return;
    }
    await withLocalAction(async () => {
      try {
        const res = await transport.retomarMesa(unidadeId, viewModel.mesa.id);
        setRemoteNotice(null);
        commitStreamState((prev) => applyMesaLocally(prev, res.mesa));
      } catch (err) {
        setActionError(resolveOperationalError(err));
      }
    });
  }, [
    viewModel,
    actionBusy,
    withLocalAction,
    transport,
    unidadeId,
    commitStreamState,
    resolveOperationalError,
  ]);

  const handleSelectDestinoForModal = useCallback(
    async (destinoId: string) => {
      if (!viewModel || !forwardModalState || actionBusy) {
        return;
      }
      await withLocalAction(async () => {
        try {
          if (
            forwardModalState.mode === 'forward' ||
            forwardModalState.mode === 'forward_and_pause'
          ) {
            const res = await transport.encaminharPassagem(
              unidadeId,
              viewModel.mesa.id,
              destinoId,
            );
            commitStreamState((prev) => {
              let next = applyPassagemLocally(prev, res.passagem_concluida);
              if (next) {
                next = applyStationEvent(next, {
                  type: 'passagem_created',
                  seq: next.lastSeq,
                  server_now: next.serverNow,
                  data: { passagem: res.nova_passagem },
                });
              }
              return next;
            });
            if (forwardModalState.mode === 'forward_and_pause') {
              const paused = await transport.pausarMesa(
                unidadeId,
                viewModel.mesa.id,
              );
              setRemoteNotice(null);
              commitStreamState((prev) => applyMesaLocally(prev, paused.mesa));
            }
          } else {
            const res = await transport.reencaminharPassagem(
              unidadeId,
              forwardModalState.passagem.id,
              destinoId,
            );
            commitStreamState((prev) => applyPassagemLocally(prev, res.passagem));
          }
          setForwardModalState(null);
        } catch (err) {
          setActionError(resolveOperationalError(err));
        }
      });
    },
    [
      viewModel,
      forwardModalState,
      actionBusy,
      withLocalAction,
      transport,
      unidadeId,
      commitStreamState,
      resolveOperationalError,
    ],
  );

  const handleLeaveDesk = useCallback(async () => {
    if (!viewModel) {
      setSeatedMesaId(null);
      setSeatedAtendente(null);
      onLeaveToLogin?.();
      return;
    }
    setActionError(null);
    try {
      await transport.sairMesa(unidadeId, viewModel.mesa.id);
      setSeatedMesaId(null);
      setSeatedAtendente(null);
      setRemoteNotice(null);
      onLeaveToLogin?.();
    } catch (err) {
      setActionError(resolveOperationalError(err));
    }
  }, [viewModel, transport, unidadeId, onLeaveToLogin, resolveOperationalError]);

  const primaryButtonLabel = (() => {
    if (!viewModel) {
      return t('mesa:actions.callNextPerson');
    }
    switch (viewModel.primaryActionMode) {
      case 'forward':
        return t('mesa:actions.completeAndForward');
      case 'conclude_only':
        return t('mesa:actions.completeService');
      case 'conclude_and_call_next':
        return t('mesa:actions.completeAndCallNext');
      case 'call_next':
        return viewModel.isEtapa2Plus
          ? t('mesa:actions.callNextShort')
          : t('mesa:actions.callNextPerson');
    }
  })();

  const handlePrimaryClick = () => {
    if (!viewModel || isPostCallLocked) {
      return;
    }
    if (viewModel.primaryActionMode === 'forward') {
      setForwardModalState({ mode: 'forward' });
      return;
    }
    if (viewModel.primaryActionMode === 'conclude_only') {
      void handleConcludeActive();
      return;
    }
    void handleCallNext();
  };

  const handleRequestPause = () => {
    if (!viewModel || actionBusy) {
      return;
    }
    if (viewModel.activePassagem) {
      setPauseModalOpen(true);
    } else {
      void handlePauseDirectly();
    }
  };

  const attendantDisplayName =
    viewModel?.mesa.atendente_atual_nome ?? seatedAtendente?.nome ?? null;
  const displayOrgNome = streamState?.organizacao?.nome ?? organizacaoNome ?? null;
  const displayUnitNome = streamState?.unidade?.nome ?? unidadeNome ?? null;

  return (
    <SurfaceFrame surface="mesa" root={isRoot} className="flex flex-col @container">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-1.5 sm:px-6 xl:flex-nowrap">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 xl:flex-nowrap">
            <QFlowLogo size="sm" />
            <SurfaceContextLockup
              testId="mesa-context-lockup"
              organizacaoNome={displayOrgNome}
              unidadeNome={displayUnitNome}
              variant="divided"
            />
            <SurfaceSessionModeIndicator
              testId="mesa-session-mode"
              sessionMode={sessionMode}
            />
            {viewModel ? (
              <div className="flex min-w-0 items-baseline gap-x-2 border-l border-[var(--qf-border)] pl-2.5">
                <span className="truncate text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                  {viewModel.mesa.nome}
                </span>
                {viewModel.destino ? (
                  <span className="truncate text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                    · {viewModel.destino.nome}
                  </span>
                ) : null}
                {attendantDisplayName ? (
                  <span className="truncate text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                    · {attendantDisplayName}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2 xl:shrink-0 xl:flex-nowrap">
            <TextScaleToggle surface="mesa" className="whitespace-nowrap" />
            {viewModel && viewModel.mesa.status !== 'pausa' ? (
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleRequestPause}
                className="qf-transition-transform inline-flex min-h-[42px] shrink-0 items-center gap-2 whitespace-nowrap rounded-full border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)] disabled:opacity-50"
              >
                <PauseCircle size={16} strokeWidth={2.25} aria-hidden="true" />
                <span>{t('mesa:header.pause')}</span>
              </button>
            ) : null}
            {viewModel ? (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleLeaveDesk()}
                className="qf-transition-transform inline-flex min-h-[42px] shrink-0 items-center gap-2 whitespace-nowrap rounded-full border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)] disabled:opacity-50"
              >
                <LogOut size={16} strokeWidth={2.25} aria-hidden="true" />
                <span>{t('mesa:header.leave')}</span>
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-4 py-2.5 sm:px-6">
        <ConnectionBanner statusOverride={streamStatus} className="mb-2.5" />

        {!streamState ? (
          <div className="mx-auto my-auto rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-8 py-10 text-center">
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
              {t('mesa:loading.title')}
            </h1>
            <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {t('mesa:loading.connecting')}
            </p>
          </div>
        ) : !viewModel ? (
          <div className="my-auto py-3">
            <MesaEntryGate
              state={streamState}
              entryMode={entryMode}
              mesaPadraoId={mesaPadraoId ?? initialTargetMesaId}
              pinFallbackMesaId={pinFallbackMesaId}
              pinFallbackNotice={pinFallbackNotice}
              nowMs={nowMs}
              submitting={entrySubmitting}
              errorMessage={entryError}
              occupiedConfirmMesa={occupiedConfirmMesa}
              onSubmitPin={handleSubmitPin}
              onEnterIndividual={handleEnterIndividual}
              onCancelOccupiedConfirm={() => setOccupiedConfirmMesa(null)}
              onClearPinFallback={() => {
                setPinFallbackMesaId(null);
                setPinFallbackNotice(null);
              }}
              onClearError={() => setEntryError(null)}
            />
          </div>
        ) : viewModel.mesa.status === 'pausa' ? (
          <MesaPausedScreen
            mesaNome={viewModel.mesa.nome}
            atendenteNome={attendantDisplayName}
            remoteNotice={remoteNotice}
            busy={actionBusy}
            onResume={() => void handleResumeFromPause()}
            onLeave={() => void handleLeaveDesk()}
          />
        ) : viewModel.isEtapa2Plus ? (
          <section
            data-testid="mesa-etapa2-compact"
            className="mx-auto w-full max-w-lg min-w-0 space-y-2.5"
          >
            <MesaStatusBanners
              actionError={actionError}
              remoteNotice={remoteNotice}
              lembrarPular={lembrarPular}
              activePassagem={viewModel.activePassagem}
              onDismissRemoteNotice={() => setRemoteNotice(null)}
            />

            <ActiveSenhaCard
              viewModel={viewModel}
              nowMs={nowMs}
              compact
              unidadeTimezone={unidadeTimezone}
            />

            <div className="space-y-2.5">
              <TactileButton
                data-testid="mesa-tactile-btn"
                variant={viewModel.primaryActionMode === 'forward' ? 'forward' : 'next'}
                disabled={actionBusy || isPostCallLocked}
                onClick={handlePrimaryClick}
                className="w-full"
                icon={
                  viewModel.primaryActionMode === 'forward' ? (
                    <ArrowRight size={32} strokeWidth={2} />
                  ) : (
                    <Megaphone size={32} strokeWidth={2} />
                  )
                }
              >
                {primaryButtonLabel}
              </TactileButton>

              <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2">
                <TactileButton
                  data-testid="mesa-tactile-btn"
                  variant="recall"
                  disabled={
                    actionBusy || !viewModel.activePassagem || isRecallCoolingDown
                  }
                  onClick={() => void handleRecall()}
                  className="w-full qf-tabular-nums"
                  icon={<Volume2 size={32} strokeWidth={2} />}
                >
                  {isRecallCoolingDown && viewModel.activePassagem
                    ? t('mesa:actions.recallCooldown', {
                        seconds: recallCooldownSeconds,
                      })
                    : t('mesa:actions.recall')}
                </TactileButton>
                <TactileButton
                  data-testid="mesa-tactile-btn"
                  variant="skip"
                  disabled={
                    actionBusy || !viewModel.activePassagem || isPostCallLocked
                  }
                  onClick={() => setSkipModalOpen(true)}
                  className="w-full"
                  icon={<SkipForward size={32} strokeWidth={2} />}
                >
                  {t('mesa:actions.skipShort')}
                </TactileButton>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                disabled={actionBusy || isPostCallLocked}
                onClick={() => setSpecificModalOpen(true)}
                className="rounded-lg px-1 py-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-action-specific)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-ink)] disabled:opacity-50"
              >
                {t('mesa:actions.callSpecificOrSkipped')}
              </button>

              {viewModel.activePassagem && viewModel.secondaryLinkMode === 'forward_optional' ? (
                <button
                  type="button"
                  disabled={actionBusy || isPostCallLocked}
                  onClick={() => setForwardModalState({ mode: 'forward' })}
                  className="rounded-lg px-1 py-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-action-recall)] disabled:opacity-50"
                >
                  {t('mesa:actions.forwardOtherDestination')}
                </button>
              ) : null}

              {viewModel.activePassagem && viewModel.secondaryLinkMode === 'conclude_only' ? (
                <button
                  type="button"
                  disabled={actionBusy || isPostCallLocked}
                  onClick={() => void handleConcludeActive()}
                  className="rounded-lg px-1 py-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-ink)] disabled:opacity-50"
                >
                  {t('mesa:actions.completeWithoutForward')}
                </button>
              ) : null}
            </div>

            <MesaCompactQueueDrawer
              destinoNome={
                viewModel.destino?.nome ?? t('mesa:sidebar.destinationFallback')
              }
              totalWaitingCount={viewModel.totalWaitingInScope}
              proximos={viewModel.proximos}
              nowMs={nowMs}
              unidadeTimezone={unidadeTimezone}
            />
          </section>
        ) : (
          <div className="grid gap-4 @4xl:grid-cols-[minmax(0,7fr)_minmax(0,3fr)] @4xl:items-start">
            <section data-testid="mesa-command-zone" className="min-w-0 space-y-2.5">
              <MesaStatusBanners
                actionError={actionError}
                remoteNotice={remoteNotice}
                lembrarPular={lembrarPular}
                activePassagem={viewModel.activePassagem}
                onDismissRemoteNotice={() => setRemoteNotice(null)}
              />

              <ActiveSenhaCard
                viewModel={viewModel}
                nowMs={nowMs}
                compact={false}
                unidadeTimezone={unidadeTimezone}
              />

              <div className="space-y-2.5">
                <TactileButton
                  data-testid="mesa-tactile-btn"
                  variant={viewModel.primaryActionMode === 'forward' ? 'forward' : 'next'}
                  disabled={actionBusy || isPostCallLocked}
                  onClick={handlePrimaryClick}
                  className="w-full"
                  icon={
                    viewModel.primaryActionMode === 'forward' ? (
                      <ArrowRight size={32} strokeWidth={2} />
                    ) : (
                      <Megaphone size={32} strokeWidth={2} />
                    )
                  }
                >
                  {primaryButtonLabel}
                </TactileButton>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <TactileButton
                    data-testid="mesa-tactile-btn"
                    variant="recall"
                    disabled={
                      actionBusy || !viewModel.activePassagem || isRecallCoolingDown
                    }
                    onClick={() => void handleRecall()}
                    className="min-w-0 qf-tabular-nums"
                    icon={<Volume2 size={32} strokeWidth={2} />}
                  >
                    {isRecallCoolingDown && viewModel.activePassagem
                      ? t('mesa:actions.recallCooldown', {
                          seconds: recallCooldownSeconds,
                        })
                      : t('mesa:actions.recall')}
                  </TactileButton>
                  <TactileButton
                    data-testid="mesa-tactile-btn"
                    variant="skip"
                    disabled={
                      actionBusy || !viewModel.activePassagem || isPostCallLocked
                    }
                    onClick={() => setSkipModalOpen(true)}
                    className="min-w-0"
                    icon={<SkipForward size={32} strokeWidth={2} />}
                  >
                    {t('mesa:actions.skipTicket')}
                  </TactileButton>
                </div>

                <TactileButton
                  data-testid="mesa-tactile-btn"
                  variant="specific"
                  disabled={actionBusy || isPostCallLocked}
                  onClick={() => setSpecificModalOpen(true)}
                  className="w-full"
                  icon={<Search size={32} strokeWidth={2} />}
                >
                  {t('mesa:actions.callSpecific')}
                </TactileButton>
              </div>

              {viewModel.activePassagem && viewModel.secondaryLinkMode ? (
                <div className="flex flex-wrap items-center gap-4 pt-0.5">
                  {viewModel.secondaryLinkMode === 'conclude_only' ? (
                    <button
                      type="button"
                      disabled={actionBusy || isPostCallLocked}
                      onClick={() => void handleConcludeActive()}
                      className="rounded-lg px-2 py-1 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink-muted)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-ink)] disabled:opacity-50"
                    >
                      {viewModel.primaryActionMode === 'forward'
                        ? t('mesa:actions.completeWithoutForward')
                        : t('mesa:actions.completeWithoutNext')}
                    </button>
                  ) : null}

                  {viewModel.secondaryLinkMode === 'forward_optional' ? (
                    <>
                      <button
                        type="button"
                        disabled={actionBusy || isPostCallLocked}
                        onClick={() => setForwardModalState({ mode: 'forward' })}
                        className="rounded-lg px-2 py-1 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-action-recall)] disabled:opacity-50"
                      >
                        {t('mesa:actions.forwardOtherDestination')}
                      </button>
                      {viewModel.primaryActionMode !== 'conclude_only' ? (
                        <button
                          type="button"
                          disabled={actionBusy || isPostCallLocked}
                          onClick={() => void handleConcludeActive()}
                          className="rounded-lg px-2 py-1 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink-muted)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-ink)] disabled:opacity-50"
                        >
                          {t('mesa:actions.completeWithoutNext')}
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              ) : null}
            </section>

            <MesaSidebar
              viewModel={viewModel}
              stateDestinosMap={destinosNameMap}
              stateFilasMap={filasMetaMap}
              nowMs={nowMs}
              unidadeTimezone={unidadeTimezone}
              onRequestReforward={(passagem) =>
                setForwardModalState({ mode: 'reforward', passagem })
              }
            />
          </div>
        )}
      </main>

      {viewModel ? (
        <>
          <ForwardDestinoModal
            open={forwardModalState !== null}
            title={
              forwardModalState?.mode === 'reforward'
                ? t('mesa:modals.forward.reforwardTitle', {
                    codigo: forwardModalState.passagem.codigo,
                  })
                : t('mesa:modals.forward.title')
            }
            subtitle={
              forwardModalState?.mode === 'reforward'
                ? t('mesa:modals.forward.reforwardSubtitle')
                : forwardModalState?.mode === 'forward_and_pause'
                  ? t('mesa:modals.forward.pauseSubtitle')
                  : t('mesa:modals.forward.subtitle')
            }
            destinos={viewModel.availableDestinos}
            excludedDestinoId={
              forwardModalState?.mode === 'reforward'
                ? forwardModalState.passagem.destino_id
                : viewModel.mesa.destino_id
            }
            submitting={actionBusy}
            onSelectDestino={(destinoId) => void handleSelectDestinoForModal(destinoId)}
            onClose={() => setForwardModalState(null)}
          />

          <SkipConfirmModal
            open={skipModalOpen}
            senhaCodigo={viewModel.activePassagem?.codigo ?? ''}
            submitting={actionBusy}
            onConfirm={(motivo) => void handleConfirmSkip(motivo)}
            onClose={() => setSkipModalOpen(false)}
          />

          <PauseConfirmModal
            open={pauseModalOpen}
            senhaCodigo={viewModel.activePassagem?.codigo ?? ''}
            canForward={viewModel.isMultiEtapa && viewModel.availableDestinos.length > 0}
            submitting={actionBusy}
            onConcludeAndPause={() => void handleConcludeAndPause()}
            onForwardAndPause={() => {
              setPauseModalOpen(false);
              setForwardModalState({ mode: 'forward_and_pause' });
            }}
            onClose={() => setPauseModalOpen(false)}
          />

          <CallSpecificModal
            open={specificModalOpen}
            filas={streamState?.filas ?? []}
            puladasEscopo={viewModel.puladasEscopo}
            submitting={actionBusy}
            previewSenha={handlePreviewSenha}
            onCallSpecific={(passagemId) => void handleCallSpecific(passagemId)}
            onClose={() => setSpecificModalOpen(false)}
          />
        </>
      ) : null}
    </SurfaceFrame>
  );
}
