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
import {
  CURATED_SWATCHES,
  DomainError,
  RECHAMADA_COOLDOWN_MS,
  RECHAMADA_LEMBRETE_A_PARTIR_DE,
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
  SurfaceFrame,
  TactileButton,
  TextScaleToggle,
} from '../../components/ui/index.js';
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
  type RemoteAdminNotice,
} from './mesa-state.js';

export const POST_CALL_LOCK_MS = 2_000;

export interface MesaViewProps {
  readonly transport: QueueTransport;
  readonly unidadeId: string;
  readonly entryMode: MesaEntryMode;
  readonly mesaPadraoId?: string | null;
  readonly initialSeatedMesaId?: string | null;
  readonly isRoot?: boolean;
  readonly onDeviceRevoked?: () => void;
  readonly onLeaveToLogin?: () => void;
}

type PendingRemotePauseOutcome =
  | { readonly kind: 'devolver_espera'; readonly codigo: string }
  | { readonly kind: 'concluir'; readonly codigo: string; readonly senhaId: string }
  | { readonly kind: 'encaminhar'; readonly codigo: string; readonly destinoNome: string };

function extractErrorInfo(err: unknown): {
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
    message: 'Sem conexão — reconectando...',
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

export function MesaView({
  transport,
  unidadeId,
  entryMode,
  mesaPadraoId = null,
  initialSeatedMesaId = null,
  isRoot = true,
  onDeviceRevoked,
  onLeaveToLogin,
}: MesaViewProps) {
  const [streamState, setStreamState] = useState<MesaStreamState | null>(null);
  const streamStateRef = useRef<MesaStreamState | null>(null);
  const [streamStatus, setStreamStatus] = useState<TransportConnectionStatus>('connected');
  const [seatedMesaId, setSeatedMesaId] = useState<string | null>(initialSeatedMesaId);
  const seatedMesaIdRef = useRef<string | null>(initialSeatedMesaId);
  const [seatedAtendente, setSeatedAtendente] = useState<AtendenteDto | null>(null);

  const [entrySubmitting, setEntrySubmitting] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);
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
          if (!activeMesaId) {
            return;
          }

          if (!localActionInFlightRef.current) {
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
                  destinoNome: dest?.nome ?? 'outro destino',
                };
              }
            }

            if (event.type === 'mesa_updated' && event.data.mesa.id === activeMesaId) {
              const prevMesa = prev.mesas.find((m) => m.id === activeMesaId);
              const nextMesa = event.data.mesa;
              if (prevMesa && prevMesa.status !== 'pausa' && nextMesa.status === 'pausa') {
                const outcome = remotePauseOutcomeRef.current;
                remotePauseOutcomeRef.current = null;
                let message = 'Pausa aplicada pela gestão da Unidade.';
                if (outcome?.kind === 'devolver_espera') {
                  message = `Pausa aplicada pela gestão: a senha ${outcome.codigo} foi devolvida ao topo da fila.`;
                } else if (outcome?.kind === 'encaminhar') {
                  message = `Pausa aplicada pela gestão: a senha ${outcome.codigo} foi concluída e encaminhada para ${outcome.destinoNome}.`;
                } else if (outcome?.kind === 'concluir') {
                  message = `Pausa aplicada pela gestão: o atendimento da senha ${outcome.codigo} foi concluído.`;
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
                const novoNome = nextMesa.atendente_atual_nome ?? 'outro atendente';
                const currentActive = next.passagensAtivas.find(
                  (p) => p.mesa_id === activeMesaId && p.estado === 'em_atendimento',
                );
                setRemoteNotice({
                  kind: 'attendant_swapped',
                  message: currentActive
                    ? `Atendente alterado pela gestão para ${novoNome}. O atendimento da senha ${currentActive.codigo} continua ativo.`
                    : `Atendente alterado pela gestão para ${novoNome}.`,
                });
              }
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
        setRemoteNotice(null);
        setSeatedAtendente(res.atendente);
        setSeatedMesaId(res.mesa.id);
        commitStreamState((prev) => applyMesaLocally(prev, res.mesa));
      } catch (err) {
        const parsed = extractErrorInfo(err);
        if (parsed.code === 'MESA_OCCUPIED_CONFIRM_REQUIRED') {
          const mesa = streamState?.mesas.find((m) => m.id === mesaId);
          setOccupiedConfirmMesa({
            mesaId,
            mesaNome: mesa?.nome ?? 'Mesa',
            ocupanteNome: mesa?.atendente_atual_nome ?? null,
            pin,
          });
          return;
        }
        if (parsed.code === 'PIN_INVALID') {
          const remaining = parsed.details?.tentativas_restantes;
          setEntryError(
            typeof remaining === 'number'
              ? `PIN incorreto. ${remaining} ${remaining === 1 ? 'tentativa restante' : 'tentativas restantes'}.`
              : 'PIN incorreto.',
          );
          return;
        }
        setEntryError(parsed.message);
      } finally {
        localEntryInFlightRef.current = false;
        setEntrySubmitting(false);
      }
    },
    [transport, unidadeId, streamState?.mesas, commitStreamState],
  );

  const handleEnterIndividual = useCallback(
    async (mesaId: string, confirmarAssumir: boolean) => {
      if (!transport.entrarMesa) {
        setEntryError('Entrada por conta individual indisponível neste transporte.');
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
        setRemoteNotice(null);
        setSeatedAtendente(res.atendente);
        setSeatedMesaId(res.mesa.id);
        commitStreamState((prev) => applyMesaLocally(prev, res.mesa));
      } catch (err) {
        const parsed = extractErrorInfo(err);
        if (parsed.code === 'MESA_OCCUPIED_CONFIRM_REQUIRED') {
          const mesa = streamState?.mesas.find((m) => m.id === mesaId);
          setOccupiedConfirmMesa({
            mesaId,
            mesaNome: mesa?.nome ?? 'Mesa',
            ocupanteNome: mesa?.atendente_atual_nome ?? null,
          });
          return;
        }
        setEntryError(parsed.message);
      } finally {
        localEntryInFlightRef.current = false;
        setEntrySubmitting(false);
      }
    },
    [transport, unidadeId, streamState?.mesas, commitStreamState],
  );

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
        const parsed = extractErrorInfo(err);
        setActionError(
          parsed.code === 'QUEUE_EMPTY'
            ? 'Nenhuma pessoa aguardando nesta fila no momento.'
            : parsed.message,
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
        setActionError(extractErrorInfo(err).message);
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
          setActionError(extractErrorInfo(err).message);
        }
      });
    },
    [viewModel, actionBusy, withLocalAction, transport, unidadeId, commitStreamState],
  );

  const handlePreviewSenha = useCallback(
    (codigo: string) => {
      if (!viewModel) {
        return Promise.reject(new Error('Mesa não selecionada.'));
      }
      return transport.previewSenha(unidadeId, viewModel.mesa.id, codigo);
    },
    [transport, unidadeId, viewModel],
  );

  const handleCallSpecific = useCallback(
    async (passagemId: string) => {
      if (!viewModel || actionBusy) {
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
          setActionError(extractErrorInfo(err).message);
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
      markCallTimestamps,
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
        setActionError(extractErrorInfo(err).message);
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
        setActionError(extractErrorInfo(err).message);
      }
    });
  }, [viewModel, actionBusy, withLocalAction, transport, unidadeId, commitStreamState]);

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
        setActionError(extractErrorInfo(err).message);
      }
    });
  }, [viewModel, actionBusy, withLocalAction, transport, unidadeId, commitStreamState]);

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
        setActionError(extractErrorInfo(err).message);
      }
    });
  }, [viewModel, actionBusy, withLocalAction, transport, unidadeId, commitStreamState]);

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
          setActionError(extractErrorInfo(err).message);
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
      setActionError(extractErrorInfo(err).message);
    }
  }, [viewModel, transport, unidadeId, onLeaveToLogin]);

  const activeSwatch = viewModel?.activeFila
    ? CURATED_SWATCHES[viewModel.activeFila.cor_swatch] ?? CURATED_SWATCHES.emerald
    : null;
  const activeSwatchInk = viewModel?.activeFila
    ? getSwatchInkOnWhite(viewModel.activeFila.cor_swatch)
    : 'var(--qf-ink-muted)';

  const primaryButtonLabel = (() => {
    if (!viewModel) {
      return 'Chamar próxima pessoa';
    }
    switch (viewModel.primaryActionMode) {
      case 'forward':
        return 'Concluir e encaminhar';
      case 'conclude_only':
        return 'Concluir atendimento';
      case 'conclude_and_call_next':
        return 'Concluir e chamar próximo';
      case 'call_next':
        return viewModel.isEtapa2Plus ? 'Chamar próximo' : 'Chamar próxima pessoa';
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

  return (
    <SurfaceFrame surface="mesa" root={isRoot} className="flex flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex items-center gap-3.5">
            <QFlowLogo size="sm" />
            {viewModel ? (
              <div className="flex flex-wrap items-baseline gap-x-2 border-l border-[var(--qf-border)] pl-3.5">
                <span className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                  {viewModel.mesa.nome}
                </span>
                {viewModel.destino ? (
                  <span className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                    · {viewModel.destino.nome}
                  </span>
                ) : null}
                {attendantDisplayName ? (
                  <span className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                    · {attendantDisplayName}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <TextScaleToggle surface="mesa" />
            {viewModel && viewModel.mesa.status !== 'pausa' ? (
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleRequestPause}
                className="qf-transition-transform inline-flex min-h-[42px] items-center gap-2 rounded-full border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)] disabled:opacity-50"
              >
                <PauseCircle size={16} strokeWidth={2.25} aria-hidden="true" />
                <span>Fazer pausa</span>
              </button>
            ) : null}
            {viewModel ? (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleLeaveDesk()}
                className="qf-transition-transform inline-flex min-h-[42px] items-center gap-2 rounded-full border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)] disabled:opacity-50"
              >
                <LogOut size={16} strokeWidth={2.25} aria-hidden="true" />
                <span>Sair da mesa</span>
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-4 py-3 sm:px-6">
        <ConnectionBanner statusOverride={streamStatus} className="mb-3" />

        {!streamState ? (
          <div className="mx-auto my-auto rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-8 py-10 text-center">
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
              Painel da mesa
            </h1>
            <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              Conectando ao fluxo da Unidade...
            </p>
          </div>
        ) : !viewModel ? (
          <div className="my-auto py-3">
            <MesaEntryGate
              state={streamState}
              entryMode={entryMode}
              mesaPadraoId={mesaPadraoId}
              nowMs={nowMs}
              submitting={entrySubmitting}
              errorMessage={entryError}
              occupiedConfirmMesa={occupiedConfirmMesa}
              onSubmitPin={handleSubmitPin}
              onEnterIndividual={handleEnterIndividual}
              onCancelOccupiedConfirm={() => setOccupiedConfirmMesa(null)}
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
            className="mx-auto w-full max-w-lg min-w-0 space-y-3"
          >
            {actionError ? (
              <div
                role="alert"
                className="flex items-center gap-2.5 rounded-2xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-2.5 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
              >
                <AlertTriangle size={20} strokeWidth={2.25} aria-hidden="true" />
                <span>{actionError}</span>
              </div>
            ) : null}

            {remoteNotice ? (
              <div
                role="status"
                className="flex items-center justify-between gap-3 rounded-2xl border-2 border-[var(--qf-action-recall)] bg-[var(--qf-surface)] px-4 py-2.5 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
              >
                <div className="flex items-center gap-2.5">
                  <Info
                    size={20}
                    strokeWidth={2.25}
                    className="shrink-0 text-[var(--qf-action-recall)]"
                    aria-hidden="true"
                  />
                  <span>{remoteNotice.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setRemoteNotice(null)}
                  className="shrink-0 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)] underline underline-offset-4 cursor-pointer"
                >
                  Dispensar
                </button>
              </div>
            ) : null}

            {lembrarPular && viewModel.activePassagem ? (
              <div
                role="status"
                className="flex items-center gap-2.5 rounded-2xl border-2 border-[var(--qf-action-skip-lip)] bg-[var(--qf-surface)] px-4 py-2.5 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
              >
                <Info
                  size={20}
                  strokeWidth={2.25}
                  className="shrink-0 text-[#78350f]"
                  aria-hidden="true"
                />
                <span>
                  Esta senha já foi chamada {viewModel.activePassagem.total_chamadas} vezes. Se a pessoa não compareceu, você pode pular esta senha.
                </span>
              </div>
            ) : null}

            <div className="relative overflow-hidden rounded-[22px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-4 sm:p-5">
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
                      className="truncate text-[length:var(--qf-text-body-sm)] font-semibold"
                      style={{ color: activeSwatchInk }}
                    >
                      {viewModel.activeFila?.nome ?? 'Em atendimento'}
                      {viewModel.activePassagem.estourou_sla ? ' · Prioridade SLA' : ''}
                    </p>
                    <h1
                      data-testid="active-senha-code"
                      className="qf-mono mt-1 text-[clamp(2.75rem,11vw,4.5rem)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)]"
                    >
                      {viewModel.activePassagem.codigo}
                    </h1>
                  </div>

                  <div className="text-left sm:text-right">
                    <p className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                      Em atendimento
                    </p>
                    <p
                      data-testid="active-service-timer"
                      className="mt-0.5 inline-flex items-center gap-1.5 text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)] qf-tabular-nums"
                    >
                      <Clock size={18} strokeWidth={2} aria-hidden="true" />
                      <span>
                        {formatElapsedDuration(
                          viewModel.activePassagem.chamada_em,
                          nowMs,
                        )}
                      </span>
                    </p>
                  </div>
                </div>
              ) : (
                <div>
                  <h1 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
                    Aguardando próxima chamada
                  </h1>
                  <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
                    {viewModel.hasWaitingInScope
                      ? `${viewModel.proximos.length} aguardando em ${viewModel.destino?.nome ?? 'destino'}.`
                      : 'Nenhuma pessoa aguardando neste destino.'}
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <TactileButton
                data-testid="mesa-tactile-btn"
                variant={viewModel.primaryActionMode === 'forward' ? 'forward' : 'next'}
                disabled={actionBusy || isPostCallLocked}
                onClick={handlePrimaryClick}
                className="w-full"
                icon={
                  viewModel.primaryActionMode === 'forward' ? (
                    <ArrowRight size={28} strokeWidth={2} />
                  ) : (
                    <Megaphone size={28} strokeWidth={2} />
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
                  icon={<Volume2 size={28} strokeWidth={2} />}
                >
                  {isRecallCoolingDown && viewModel.activePassagem
                    ? `Chamar de novo (${recallCooldownSeconds}s)`
                    : 'Chamar de novo'}
                </TactileButton>
                <TactileButton
                  data-testid="mesa-tactile-btn"
                  variant="skip"
                  disabled={
                    actionBusy || !viewModel.activePassagem || isPostCallLocked
                  }
                  onClick={() => setSkipModalOpen(true)}
                  className="w-full"
                  icon={<SkipForward size={28} strokeWidth={2} />}
                >
                  Pular
                </TactileButton>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setSpecificModalOpen(true)}
                className="rounded-lg px-1 py-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-action-specific)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-ink)] disabled:opacity-50"
              >
                Chamar senha específica / pulada
              </button>

              {viewModel.activePassagem && viewModel.secondaryLinkMode === 'forward_optional' ? (
                <button
                  type="button"
                  disabled={actionBusy || isPostCallLocked}
                  onClick={() => setForwardModalState({ mode: 'forward' })}
                  className="rounded-lg px-1 py-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-action-recall)] disabled:opacity-50"
                >
                  Encaminhar para outro destino
                </button>
              ) : null}

              {viewModel.activePassagem && viewModel.secondaryLinkMode === 'conclude_only' ? (
                <button
                  type="button"
                  disabled={actionBusy || isPostCallLocked}
                  onClick={() => void handleConcludeActive()}
                  className="rounded-lg px-1 py-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-ink)] disabled:opacity-50"
                >
                  Concluir sem encaminhar
                </button>
              ) : null}
            </div>

            <MesaCompactQueueDrawer
              destinoNome={viewModel.destino?.nome ?? 'Destino'}
              proximos={viewModel.proximos}
              nowMs={nowMs}
            />
          </section>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)] lg:items-start">
            <section data-testid="mesa-command-zone" className="space-y-3">
              {actionError ? (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 rounded-2xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-2.5 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
                >
                  <AlertTriangle size={20} strokeWidth={2.25} aria-hidden="true" />
                  <span>{actionError}</span>
                </div>
              ) : null}

              {remoteNotice ? (
                <div
                  role="status"
                  className="flex items-center justify-between gap-3 rounded-2xl border-2 border-[var(--qf-action-recall)] bg-[var(--qf-surface)] px-4 py-2.5 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
                >
                  <div className="flex items-center gap-2.5">
                    <Info
                      size={20}
                      strokeWidth={2.25}
                      className="shrink-0 text-[var(--qf-action-recall)]"
                      aria-hidden="true"
                    />
                    <span>{remoteNotice.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRemoteNotice(null)}
                    className="shrink-0 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)] underline underline-offset-4 cursor-pointer"
                  >
                    Dispensar
                  </button>
                </div>
              ) : null}

              {lembrarPular && viewModel.activePassagem ? (
                <div
                  role="status"
                  className="flex items-center gap-2.5 rounded-2xl border-2 border-[var(--qf-action-skip-lip)] bg-[var(--qf-surface)] px-4 py-2.5 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
                >
                  <Info
                    size={20}
                    strokeWidth={2.25}
                    className="shrink-0 text-[#78350f]"
                    aria-hidden="true"
                  />
                  <span>
                    Esta senha já foi chamada {viewModel.activePassagem.total_chamadas} vezes. Se a pessoa não compareceu, você pode pular esta senha.
                  </span>
                </div>
              ) : null}

              <div className="relative overflow-hidden rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-5">
                {activeSwatch ? (
                  <span
                    className="absolute inset-y-0 left-0 w-2"
                    style={{ backgroundColor: activeSwatch.light_bg }}
                    aria-hidden="true"
                  />
                ) : null}

                {viewModel.activePassagem ? (
                  <div className="flex flex-wrap items-center justify-between gap-4 pl-2">
                    <div className="min-w-0">
                      <p
                        className="text-[length:var(--qf-text-body-base)] font-semibold"
                        style={{ color: activeSwatchInk }}
                      >
                        {viewModel.activeFila?.nome ?? 'Atendimento atual'}
                        {viewModel.activePassagem.estourou_sla ? ' · Prioridade SLA' : ''}
                      </p>
                      <h1
                        data-testid="active-senha-code"
                        className="qf-mono mt-1 text-[clamp(3.25rem,6.5vh,5rem)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)]"
                      >
                        {viewModel.activePassagem.codigo}
                      </h1>
                    </div>

                    <div className="text-right">
                      <p className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                        Tempo em atendimento
                      </p>
                      <p
                        data-testid="active-service-timer"
                        className="mt-0.5 inline-flex items-center gap-2 text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)] qf-tabular-nums"
                      >
                        <Clock size={22} strokeWidth={2} aria-hidden="true" />
                        <span>
                          {formatElapsedDuration(
                            viewModel.activePassagem.chamada_em,
                            nowMs,
                          )}
                        </span>
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
                        Aguardando próxima chamada
                      </h1>
                      <p className="mt-1 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)] qf-tabular-nums">
                        {viewModel.hasWaitingInScope
                          ? `${viewModel.proximos.length} ${viewModel.proximos.length === 1 ? 'pessoa aguardando' : 'pessoas aguardando'} na fila.`
                          : 'Nenhuma pessoa aguardando neste momento.'}
                      </p>
                    </div>
                  </div>
                )}
              </div>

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
                    className="qf-tabular-nums"
                    icon={<Volume2 size={32} strokeWidth={2} />}
                  >
                    {isRecallCoolingDown && viewModel.activePassagem
                      ? `Chamar de novo (${recallCooldownSeconds}s)`
                      : 'Chamar de novo'}
                  </TactileButton>
                  <TactileButton
                    data-testid="mesa-tactile-btn"
                    variant="skip"
                    disabled={
                      actionBusy || !viewModel.activePassagem || isPostCallLocked
                    }
                    onClick={() => setSkipModalOpen(true)}
                    icon={<SkipForward size={32} strokeWidth={2} />}
                  >
                    Pular esta senha
                  </TactileButton>
                </div>

                <TactileButton
                  data-testid="mesa-tactile-btn"
                  variant="specific"
                  disabled={actionBusy}
                  onClick={() => setSpecificModalOpen(true)}
                  className="w-full"
                  icon={<Search size={32} strokeWidth={2} />}
                >
                  Chamar senha específica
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
                        ? 'Concluir sem encaminhar'
                        : 'Concluir sem chamar próxima'}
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
                        Encaminhar para outro destino
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy || isPostCallLocked}
                        onClick={() => void handleConcludeActive()}
                        className="rounded-lg px-2 py-1 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink-muted)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-ink)] disabled:opacity-50"
                      >
                        Concluir sem chamar próxima
                      </button>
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
                ? `Reencaminhar destino — ${forwardModalState.passagem.codigo}`
                : 'Encaminhar atendimento'
            }
            subtitle={
              forwardModalState?.mode === 'reforward'
                ? 'Escolha o novo destino em 1 toque preservando o horário de entrada original.'
                : forwardModalState?.mode === 'forward_and_pause'
                  ? 'Escolha o destino para encaminhar a senha atual e entrar em pausa.'
                  : 'Escolha o destino em 1 toque para concluir esta etapa e encaminhar a pessoa.'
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
