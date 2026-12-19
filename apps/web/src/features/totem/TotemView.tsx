import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Clock } from 'lucide-react';
import { formatHorariosFuncionamentoResumo } from '@qflow/domain';
import type {
  EmitirSenhaResponse,
  FilaDto,
  QueueTransport,
  TotemStreamSnapshot,
  TransportConnectionStatus,
} from '@qflow/contracts';
import {
  ConnectionBanner,
  QFlowLogo,
  SurfaceContextLockup,
  SurfaceFrame,
  TextScaleToggle,
} from '../../components/ui/index.js';
import {
  printThermalSenha80mm,
  type SerialPortLike,
  type ThermalPrintResult,
  type ThermalSenhaPayload,
} from '../../lib/print-80mm.js';
import { playTotemConfirmBeep } from '../../lib/web-audio-beep.js';
import { withAppBase } from '../../lib/app-base.js';
import { buildCanonicalUnitPath } from '../../routes/canonical-paths.js';
import { useConnectionStore } from '../../stores/connection-store.js';
import { useUiStore } from '../../stores/ui-store.js';
import { TotemConfirmationView } from './TotemConfirmationView.js';
import { TotemQueueCard } from './TotemQueueCard.js';
import {
  TOTEM_EXTEND_SECONDS,
  TOTEM_RETURN_SECONDS_PAPERLESS,
  TOTEM_RETURN_SECONDS_PRINT,
  getTotemOperationalBlock,
  resolveTotemGridLayout,
  sortFilasForTotem,
} from './totem-layout.js';

export interface TotemPostEmitAction {
  label: string;
  onClick: (issued: EmitirSenhaResponse) => void;
}

export interface TotemViewProps {
  transport: QueueTransport;
  unidadeId: string;
  organizacaoNome?: string | undefined;
  organizacaoSlug?: string | undefined;
  unidadeNome?: string | undefined;
  isRoot?: boolean;
  origin?: string;
  onDeviceRevoked?: () => void;
  onSenhaEmitida?: (issued: EmitirSenhaResponse) => void;
  postEmitAction?: TotemPostEmitAction;
  printFn?: () => void;
  serialPort?: SerialPortLike | null;
}

interface IssuedState {
  fila: FilaDto;
  response: EmitirSenhaResponse;
  receiptPayload: ThermalSenhaPayload;
  printResult: ThermalPrintResult | null;
}

function createIntentKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `totem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function getViewportWidth(): number {
  return typeof window !== 'undefined' ? window.innerWidth : 1280;
}

export function TotemView({
  transport,
  unidadeId,
  organizacaoNome,
  organizacaoSlug,
  unidadeNome,
  isRoot = true,
  origin,
  onDeviceRevoked,
  onSenhaEmitida,
  postEmitAction,
  printFn,
  serialPort,
}: TotemViewProps) {
  const [snapshot, setSnapshot] = useState<TotemStreamSnapshot | null>(null);
  const [streamStatus, setStreamStatus] = useState<TransportConnectionStatus>('connected');
  const [emittingFilaId, setEmittingFilaId] = useState<string | null>(null);
  const [emitError, setEmitError] = useState<string | null>(null);
  const [issuedState, setIssuedState] = useState<IssuedState | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [viewportWidth, setViewportWidth] = useState<number>(getViewportWidth);
  const [hasMoreBelow, setHasMoreBelow] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const isXl = useUiStore((s) => s.textScaleXl.totem);
  const resetTotemTextScale = useUiStore((s) => s.resetTotemTextScale);
  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const serverOffsetMs = useConnectionStore((s) => s.serverOffsetMs);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const markRevoked = useConnectionStore((s) => s.markRevoked);

  const inFlightRef = useRef(false);
  const pendingIntentRef = useRef<{ filaId: string; idempotencyKey: string } | null>(null);
  const printedPassagemIdRef = useRef<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const previousDefaultXlRef = useRef<boolean | null>(null);
  const unitDefaultXlRef = useRef<boolean>(false);

  const syncDefaultTextScale = useCallback(
    (unitDefaultXl: boolean) => {
      unitDefaultXlRef.current = unitDefaultXl;
      if (previousDefaultXlRef.current !== unitDefaultXl) {
        previousDefaultXlRef.current = unitDefaultXl;
        resetTotemTextScale(unitDefaultXl);
      }
    },
    [resetTotemTextScale],
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handleResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const sub = transport.connect(
      'totem',
      { unidade_id: unidadeId },
      {
        onSnapshot: (snap) => {
          setSnapshot(snap);
          syncFromServerNow(snap.server_now);
          const parsedNow = Date.parse(snap.server_now);
          if (!Number.isNaN(parsedNow)) {
            setNowMs(parsedNow);
          }
          syncDefaultTextScale(snap.unidade.fonte_extra_grande_padrao);
        },
        onEvent: (event) => {
          syncFromServerNow(event.server_now);
          const parsedEventNow = Date.parse(event.server_now);
          if (!Number.isNaN(parsedEventNow)) {
            setNowMs(parsedEventNow);
          }
          if (event.type === 'filas_updated') {
            setSnapshot((prev) =>
              prev ? { ...prev, filas_ativas: event.data.filas_ativas } : prev,
            );
          } else if (event.type === 'unit_config_updated') {
            syncDefaultTextScale(event.data.fonte_extra_grande_padrao);
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    unidade: {
                      ...prev.unidade,
                      recepcao_aberta: event.data.recepcao_aberta,
                      fonte_extra_grande_padrao: event.data.fonte_extra_grande_padrao,
                      impressao_termica: event.data.impressao_termica,
                      dicionario_rotulos: event.data.dicionario_rotulos,
                      ...(event.data.horario_funcionamento !== undefined
                        ? { horario_funcionamento: event.data.horario_funcionamento }
                        : {}),
                      ...(event.data.timezone !== undefined
                        ? { timezone: event.data.timezone }
                        : {}),
                      ...(event.data.horarios_funcionamento !== undefined
                        ? { horarios_funcionamento: event.data.horarios_funcionamento }
                        : {}),
                      ...(event.data.abertura_emergencial !== undefined
                        ? { abertura_emergencial: event.data.abertura_emergencial }
                        : {}),
                    },
                  }
                : prev,
            );
          } else if (event.type === 'expediente_status_changed') {
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    expediente_status: event.data.status,
                    unidade: {
                      ...prev.unidade,
                      recepcao_aberta: event.data.recepcao_aberta,
                      ...(event.data.abertura_emergencial !== undefined
                        ? { abertura_emergencial: event.data.abertura_emergencial }
                        : {}),
                    },
                  }
                : prev,
            );
          } else if (event.type === 'device_revoked') {
            markRevoked(event.data.dispositivo_id);
            onDeviceRevoked?.();
          }
        },
        onStatusChange: (status) => {
          setStreamStatus(status);
          setConnectionStatus(status);
          if (status === 'revoked') {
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
    onDeviceRevoked,
    syncDefaultTextScale,
    setConnectionStatus,
    syncFromServerNow,
    markRevoked,
  ]);

  const handleReturnHome = useCallback(() => {
    setIssuedState(null);
    setRemainingSeconds(0);
    setEmitError(null);
    printedPassagemIdRef.current = null;
    resetTotemTextScale(unitDefaultXlRef.current);
  }, [resetTotemTextScale]);

  // Dispatch 80mm thermal printing strictly AFTER `<TotemPrintReceipt>` mounts in the DOM
  useEffect(() => {
    if (!issuedState || !snapshot?.unidade.impressao_termica) {
      return;
    }
    const passagemId = issuedState.response.passagem.id;
    if (printedPassagemIdRef.current === passagemId) {
      return;
    }
    printedPassagemIdRef.current = passagemId;

    let cancelled = false;
    void printThermalSenha80mm(issuedState.receiptPayload, {
      ...(serialPort !== undefined ? { serialPort } : {}),
      ...(printFn !== undefined ? { printFn } : {}),
    }).then((result) => {
      if (!cancelled) {
        setIssuedState((prev) =>
          prev && prev.response.passagem.id === passagemId
            ? { ...prev, printResult: result }
            : prev,
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [issuedState, snapshot?.unidade.impressao_termica, serialPort, printFn]);

  useEffect(() => {
    if (!issuedState) {
      return;
    }

    const timer = setInterval(() => {
      setRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1_000);

    return () => clearInterval(timer);
  }, [issuedState]);

  useEffect(() => {
    if (issuedState && remainingSeconds <= 0) {
      handleReturnHome();
    }
  }, [issuedState, remainingSeconds, handleReturnHome]);

  const sortedFilas = useMemo(
    () => (snapshot ? sortFilasForTotem(snapshot.filas_ativas) : []),
    [snapshot],
  );

  const gridLayout = useMemo(
    () =>
      resolveTotemGridLayout({
        queueCount: sortedFilas.length,
        isXl,
        viewportWidth,
      }),
    [sortedFilas.length, isXl, viewportWidth],
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 15_000);
    return () => clearInterval(timer);
  }, [serverOffsetMs]);

  const operationalBlock = useMemo(() => {
    if (!snapshot) {
      return null;
    }
    return getTotemOperationalBlock(
      snapshot.unidade,
      snapshot.expediente_status,
      nowMs,
    );
  }, [snapshot, nowMs]);

  const horarioExibicao = useMemo(() => {
    if (!snapshot) {
      return '';
    }
    if (snapshot.unidade.horarios_funcionamento) {
      return formatHorariosFuncionamentoResumo(snapshot.unidade.horarios_funcionamento);
    }
    return snapshot.unidade.horario_funcionamento ?? '';
  }, [snapshot]);

  const updateScrollIndicator = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || !gridLayout.scrollable) {
      setHasMoreBelow(false);
      return;
    }
    const remaining = el.scrollHeight - el.clientHeight - el.scrollTop;
    setHasMoreBelow(remaining > 8 || (el.scrollHeight === 0 && sortedFilas.length > 0));
  }, [gridLayout.scrollable, sortedFilas.length]);

  useEffect(() => {
    updateScrollIndicator();
  }, [updateScrollIndicator, sortedFilas.length, isXl, viewportWidth]);

  const isNetworkBlocked = streamStatus !== 'connected';
  const displayOrgNome = snapshot?.organizacao?.nome ?? organizacaoNome ?? null;
  const displayUnitNome = snapshot?.unidade.nome ?? unidadeNome ?? null;

  const handleSelectFila = useCallback(
    async (fila: FilaDto) => {
      if (!snapshot || inFlightRef.current || isNetworkBlocked || operationalBlock) {
        return;
      }

      inFlightRef.current = true;
      setEmittingFilaId(fila.id);
      setEmitError(null);
      playTotemConfirmBeep();

      if (!pendingIntentRef.current || pendingIntentRef.current.filaId !== fila.id) {
        pendingIntentRef.current = {
          filaId: fila.id,
          idempotencyKey: createIntentKey(),
        };
      }
      const { idempotencyKey } = pendingIntentRef.current;

      try {
        const res = await transport.emitirSenha(
          unidadeId,
          { fila_id: fila.id },
          { idempotencyKey },
        );

        pendingIntentRef.current = null;

        const baseOrigin =
          origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
        const effectiveOrgSlug =
          snapshot.organizacao?.slug ?? organizacaoSlug ?? null;
        const effectiveOrgNome =
          snapshot.organizacao?.nome ?? organizacaoNome ?? null;
        const urlCurtaUnidade = withAppBase(
          effectiveOrgSlug
            ? buildCanonicalUnitPath(effectiveOrgSlug, snapshot.unidade.slug)
            : `/u/${snapshot.unidade.slug}`,
        );
        const receiptPayload: ThermalSenhaPayload = {
          ...(effectiveOrgNome ? { organizacaoNome: effectiveOrgNome } : {}),
          ...(effectiveOrgSlug ? { organizacaoSlug: effectiveOrgSlug } : {}),
          unidadeNome: snapshot.unidade.nome,
          unidadeSlug: snapshot.unidade.slug,
          codigo: res.senha.codigo,
          filaNome: fila.nome,
          codigoVerificador: res.codigo_verificador,
          urlAcompanhamentoAbsoluta: `${baseOrigin}${withAppBase(res.url_acompanhamento)}`,
          urlCurtaUnidade,
          emitidaEm: res.senha.emitida_em,
        };

        setRemainingSeconds(
          snapshot.unidade.impressao_termica
            ? TOTEM_RETURN_SECONDS_PRINT
            : TOTEM_RETURN_SECONDS_PAPERLESS,
        );
        setIssuedState({
          fila,
          response: res,
          receiptPayload,
          printResult: null,
        });
        onSenhaEmitida?.(res);
      } catch (err) {
        setEmitError(
          err instanceof Error
            ? err.message
            : 'Não foi possível retirar a senha. Toque novamente para tentar.',
        );
      } finally {
        inFlightRef.current = false;
        setEmittingFilaId(null);
      }
    },
    [
      snapshot,
      isNetworkBlocked,
      operationalBlock,
      transport,
      unidadeId,
      origin,
      organizacaoNome,
      organizacaoSlug,
      onSenhaEmitida,
    ],
  );

  const handleExtendTimer = useCallback(() => {
    setRemainingSeconds((prev) => prev + TOTEM_EXTEND_SECONDS);
  }, []);

  return (
    <SurfaceFrame
      surface="totem"
      root={isRoot}
      className={`flex flex-col @container ${isRoot ? 'min-h-screen' : 'min-h-full'}`}
    >
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-4">
          <QFlowLogo size="md" />
          <SurfaceContextLockup
            testId="totem-context-lockup"
            organizacaoNome={displayOrgNome}
            unidadeNome={displayUnitNome}
            variant="plain"
          />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-between gap-6 px-6 py-6 sm:py-8">
        <div className="space-y-5">
          <ConnectionBanner statusOverride={streamStatus} />

          {!snapshot ? (
            <section className="rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-8">
              <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
                Totem de autoatendimento
              </h1>
              <p className="mt-2 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
                Conectando à Unidade para carregar as filas disponíveis...
              </p>
            </section>
          ) : issuedState ? (
            <TotemConfirmationView
              unidade={snapshot.unidade}
              fila={issuedState.fila}
              issued={issuedState.response}
              receiptPayload={issuedState.receiptPayload}
              remainingSeconds={remainingSeconds}
              printResult={issuedState.printResult}
              {...(postEmitAction ? { postEmitAction } : {})}
              onExtendTimer={handleExtendTimer}
              onDone={handleReturnHome}
            />
          ) : operationalBlock ? (
            <section
              data-testid="totem-operational-block"
              data-block-reason={operationalBlock.reason}
              className="rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-8"
            >
              <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
                {operationalBlock.title}
              </h1>
              <p className="mt-3 max-w-[65ch] text-[length:var(--qf-text-body-lg)] font-medium text-[var(--qf-ink-muted)]">
                {operationalBlock.message}
              </p>

              {horarioExibicao ? (
                <div className="mt-6 flex items-center gap-3 border-t border-[var(--qf-border)] pt-5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]">
                  <Clock
                    size={20}
                    strokeWidth={2}
                    className="shrink-0 text-[var(--qf-ink-muted)]"
                    aria-hidden="true"
                  />
                  <span>
                    Horário de funcionamento:{' '}
                    <strong className="font-semibold">{horarioExibicao}</strong>
                  </span>
                </div>
              ) : null}
            </section>
          ) : (
            <section className="space-y-5">
              <div>
                <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
                  Toque na sua fila para retirar a senha
                </h1>
                <p className="mt-1.5 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
                  Escolha o atendimento correspondente à sua necessidade.
                </p>
              </div>

              {emitError ? (
                <div
                  role="alert"
                  className="rounded-xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
                >
                  {emitError}
                </div>
              ) : null}

              <div className="relative">
                <div
                  ref={scrollContainerRef}
                  data-testid="totem-queue-grid"
                  data-grid-columns={String(gridLayout.columns)}
                  data-scroll-mode={String(gridLayout.scrollable)}
                  onScroll={updateScrollIndicator}
                  className={`grid gap-4 ${
                    gridLayout.columns === 2 ? 'grid-cols-2' : 'grid-cols-1'
                  } ${
                    gridLayout.scrollable
                      ? 'max-h-[60vh] overflow-y-auto pr-1'
                      : ''
                  }`}
                >
                  {sortedFilas.map((fila) => (
                    <TotemQueueCard
                      key={fila.id}
                      fila={fila}
                      disabled={isNetworkBlocked || emittingFilaId !== null}
                      isEmittingThis={emittingFilaId === fila.id}
                      onSelect={(selected) => void handleSelectFila(selected)}
                    />
                  ))}
                </div>

                {gridLayout.scrollable && hasMoreBelow ? (
                  <div
                    data-testid="totem-scroll-indicator"
                    className="mt-3 flex items-center justify-center gap-2 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]"
                  >
                    <ChevronDown size={18} strokeWidth={2.25} aria-hidden="true" />
                    <span>Role para ver mais opções</span>
                  </div>
                ) : null}
              </div>
            </section>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--qf-border)] pt-4">
          <TextScaleToggle surface="totem" />
          <span className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            Modo assistivo de alto contraste
          </span>
        </footer>
      </main>
    </SurfaceFrame>
  );
}
