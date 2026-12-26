import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Megaphone,
  PauseCircle,
  SkipForward,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { FilaDto, PassagemDto, PreviewSenhaResponse } from '@qflow/contracts';
import { SegmentedControl } from '../../components/ui/index.js';
import { translateApiError } from '../../i18n/index.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { NumericKeypad } from './NumericKeypad.js';
import type { AvailableDestinoOption } from './mesa-state.js';

interface MesaModalFrameProps {
  readonly open: boolean;
  readonly titleId: string;
  readonly title: ReactNode;
  readonly subtitle?: ReactNode;
  readonly maxWidthClass: string;
  readonly icon?: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

function MesaModalFrame({
  open,
  titleId,
  title,
  subtitle,
  maxWidthClass,
  icon,
  onClose,
  children,
}: MesaModalFrameProps) {
  const { t } = useTranslation('mesa');

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`qf-transition-enter max-h-[92vh] w-full overflow-y-auto rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-6 sm:p-7 ${maxWidthClass}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            {icon}
            <div className="min-w-0">
              <h2
                id={titleId}
                className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]"
              >
                {title}
              </h2>
              {subtitle ? (
                <p className="mt-1 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
                  {subtitle}
                </p>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('actions.closeDialogAria')}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)]"
          >
            <X size={20} strokeWidth={2.25} aria-hidden="true" />
          </button>
        </div>

        {children}
      </div>
    </div>
  );
}

export interface ForwardDestinoModalProps {
  readonly open: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly destinos: readonly AvailableDestinoOption[];
  readonly excludedDestinoId?: string | null;
  readonly submitting: boolean;
  readonly onSelectDestino: (destinoId: string) => void;
  readonly onClose: () => void;
}

export function ForwardDestinoModal({
  open,
  title,
  subtitle,
  destinos,
  excludedDestinoId,
  submitting,
  onSelectDestino,
  onClose,
}: ForwardDestinoModalProps) {
  const { t } = useTranslation('mesa');
  const visibleDestinos = excludedDestinoId
    ? destinos.filter((d) => d.destino.id !== excludedDestinoId)
    : destinos;

  return (
    <MesaModalFrame
      open={open}
      titleId="forward-destino-title"
      title={title}
      subtitle={subtitle}
      maxWidthClass="max-w-2xl"
      onClose={onClose}
    >
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {visibleDestinos.length === 0 ? (
          <p className="col-span-full py-4 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
            {t('modals.forward.empty')}
          </p>
        ) : (
          visibleDestinos.map(({ destino, etapa, waitingCount }) => (
            <button
              key={destino.id}
              type="button"
              disabled={submitting}
              onClick={() => onSelectDestino(destino.id)}
              className="qf-transition-transform flex min-h-[84px] items-center justify-between gap-3 rounded-2xl border-2 border-[var(--qf-border-assistive)] border-b-4 bg-[var(--qf-surface)] px-5 py-4 text-left cursor-pointer hover:bg-[var(--qf-surface-hover)] active:translate-y-[2px] disabled:opacity-50"
            >
              <div className="min-w-0">
                <p className="truncate text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
                  {destino.nome}
                </p>
                <p className="mt-0.5 truncate text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
                  {t('modals.forward.destinationMeta', {
                    etapa: etapa.nome,
                    waiting: t('sidebar.waitingCount', { count: waitingCount }),
                  })}
                </p>
              </div>
              <ArrowRight
                size={24}
                strokeWidth={2}
                className="shrink-0 text-[var(--qf-ink)]"
                aria-hidden="true"
              />
            </button>
          ))
        )}
      </div>
    </MesaModalFrame>
  );
}

export interface SkipConfirmModalProps {
  readonly open: boolean;
  readonly senhaCodigo: string;
  readonly submitting: boolean;
  readonly onConfirm: (motivo?: string) => void;
  readonly onClose: () => void;
}

export function SkipConfirmModal({
  open,
  senhaCodigo,
  submitting,
  onConfirm,
  onClose,
}: SkipConfirmModalProps) {
  const { t } = useTranslation('mesa');
  const [motivo, setMotivo] = useState('');

  useEffect(() => {
    if (!open) {
      setMotivo('');
    }
  }, [open]);

  return (
    <MesaModalFrame
      open={open}
      titleId="skip-confirm-title"
      title={t('modals.skip.title', { codigo: senhaCodigo })}
      subtitle={t('modals.skip.subtitle')}
      maxWidthClass="max-w-lg"
      onClose={onClose}
    >
      <div className="mt-5">
        <label
          htmlFor="skip-motivo-input"
          className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
        >
          {t('modals.skip.noteLabel')}
        </label>
        <input
          id="skip-motivo-input"
          type="text"
          maxLength={200}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder={t('modals.skip.notePlaceholder')}
          className="mt-1.5 min-h-[46px] w-full rounded-xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-3.5 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
        />
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          disabled={submitting}
          onClick={() => {
            const trimmed = motivo.trim();
            onConfirm(trimmed.length > 0 ? trimmed : undefined);
          }}
          className="qf-transition-transform inline-flex min-h-[60px] flex-1 items-center justify-center gap-2.5 rounded-2xl border-b-4 border-[var(--qf-action-skip-lip)] bg-[var(--qf-action-skip)] px-5 py-3 text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-action-skip-ink)] cursor-pointer active:translate-y-[2px] disabled:opacity-50"
        >
          <SkipForward size={24} strokeWidth={2} aria-hidden="true" />
          <span>{submitting ? t('modals.skip.confirming') : t('modals.skip.confirm')}</span>
        </button>

        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          className="qf-transition-transform inline-flex min-h-[60px] items-center justify-center rounded-2xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-5 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)]"
        >
          {t('actions.cancel')}
        </button>
      </div>
    </MesaModalFrame>
  );
}

export interface PauseConfirmModalProps {
  readonly open: boolean;
  readonly senhaCodigo: string;
  readonly canForward: boolean;
  readonly submitting: boolean;
  readonly onConcludeAndPause: () => void;
  readonly onForwardAndPause: () => void;
  readonly onClose: () => void;
}

export function PauseConfirmModal({
  open,
  senhaCodigo,
  canForward,
  submitting,
  onConcludeAndPause,
  onForwardAndPause,
  onClose,
}: PauseConfirmModalProps) {
  const { t } = useTranslation('mesa');

  return (
    <MesaModalFrame
      open={open}
      titleId="pause-confirm-title"
      title={t('modals.pause.title')}
      subtitle={
        <>
          {t('modals.pause.subtitleBefore')}
          <span className="qf-mono font-bold text-[var(--qf-ink)]">{senhaCodigo}</span>
          {t('modals.pause.subtitleAfter')}
        </>
      }
      maxWidthClass="max-w-xl"
      icon={
        <PauseCircle
          size={28}
          strokeWidth={2}
          className="mt-0.5 shrink-0 text-[var(--qf-ink)]"
          aria-hidden="true"
        />
      }
      onClose={onClose}
    >
      <div className="mt-6 space-y-3">
        <button
          type="button"
          disabled={submitting}
          onClick={onConcludeAndPause}
          className="qf-transition-transform flex min-h-[68px] w-full items-center justify-center gap-2.5 rounded-2xl border-b-4 border-[var(--qf-action-next-lip)] bg-[var(--qf-action-next)] px-5 py-3 text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-on-action-next)] cursor-pointer active:translate-y-[2px] disabled:opacity-50"
        >
          <span>{t('modals.pause.concludeAndPause')}</span>
        </button>

        {canForward ? (
          <button
            type="button"
            disabled={submitting}
            onClick={onForwardAndPause}
            className="qf-transition-transform flex min-h-[68px] w-full items-center justify-center gap-2.5 rounded-2xl border-b-4 border-[var(--qf-action-forward-lip)] bg-[var(--qf-action-forward)] px-5 py-3 text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-on-action-forward)] cursor-pointer active:translate-y-[2px] disabled:opacity-50"
          >
            <ArrowRight size={22} strokeWidth={2} aria-hidden="true" />
            <span>{t('modals.pause.forwardAndPause')}</span>
          </button>
        ) : null}

        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          className="qf-transition-transform flex min-h-[56px] w-full items-center justify-center rounded-2xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-5 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)]"
        >
          {t('actions.back')}
        </button>
      </div>
    </MesaModalFrame>
  );
}

export interface CallSpecificModalProps {
  readonly open: boolean;
  readonly filas: readonly FilaDto[];
  readonly puladasEscopo: readonly PassagemDto[];
  readonly submitting: boolean;
  readonly previewSenha: (codigo: string) => Promise<PreviewSenhaResponse>;
  readonly onCallSpecific: (passagemId: string) => void;
  readonly onClose: () => void;
}

export function CallSpecificModal({
  open,
  filas,
  puladasEscopo,
  submitting,
  previewSenha,
  onCallSpecific,
  onClose,
}: CallSpecificModalProps) {
  const { t } = useTranslation(['mesa', 'errors']);
  const activeFilas = useMemo(() => filas.filter((f) => f.ativo), [filas]);
  const [selectedPrefixo, setSelectedPrefixo] = useState<string>('');
  const [digits, setDigits] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewResult, setPreviewResult] = useState<PreviewSenhaResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const requestCounterRef = useRef(0);
  const prefixKeyBufferRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  const effectivePrefixo = useMemo(() => {
    if (selectedPrefixo && activeFilas.some((f) => f.prefixo === selectedPrefixo)) {
      return selectedPrefixo;
    }
    return activeFilas[0]?.prefixo ?? '';
  }, [selectedPrefixo, activeFilas]);

  const formattedCode = useMemo(() => {
    if (!effectivePrefixo || digits.length === 0) {
      return '';
    }
    const padded = digits.length <= 3 ? digits.padStart(3, '0') : digits;
    return `${effectivePrefixo}-${padded}`;
  }, [effectivePrefixo, digits]);

  useEffect(() => {
    if (!open) {
      setDigits('');
      setPreviewResult(null);
      setPreviewError(null);
      setPreviewLoading(false);
      prefixKeyBufferRef.current = { text: '', at: 0 };
      return;
    }
    if (!selectedPrefixo && activeFilas[0]) {
      setSelectedPrefixo(activeFilas[0].prefixo);
    }
  }, [open, activeFilas, selectedPrefixo]);

  useEffect(() => {
    if (!open || !formattedCode) {
      setPreviewResult(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    const reqId = ++requestCounterRef.current;
    const delayMs = digits.length >= 3 ? 0 : 180;

    const runPreview = () => {
      setPreviewLoading(true);
      setPreviewError(null);
      void previewSenha(formattedCode)
        .then((res) => {
          if (reqId === requestCounterRef.current) {
            setPreviewResult(res);
            setPreviewError(null);
          }
        })
        .catch((err: unknown) => {
          if (reqId === requestCounterRef.current) {
            setPreviewResult(null);
            if (err instanceof ApiTransportError) {
              setPreviewError(translateApiError(t, err));
            } else {
              setPreviewError(
                err instanceof Error ? err.message : t('mesa:modals.specific.notFound'),
              );
            }
          }
        })
        .finally(() => {
          if (reqId === requestCounterRef.current) {
            setPreviewLoading(false);
          }
        });
    };

    if (delayMs === 0) {
      runPreview();
      return;
    }
    const timer = setTimeout(runPreview, delayMs);
    return () => clearTimeout(timer);
  }, [open, formattedCode, digits.length, previewSenha, t]);

  // Physical keyboard restricted strictly to when this modal is open
  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        setDigits((prev) => (prev.length >= 4 ? prev : `${prev}${e.key}`));
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        setDigits((prev) => prev.slice(0, -1));
        return;
      }
      if (e.key === 'Enter' && previewResult?.chamavel && !submitting) {
        e.preventDefault();
        onCallSpecific(previewResult.passagem.id);
        return;
      }

      const upper = e.key.toUpperCase();
      if (/^[A-Z]$/.test(upper)) {
        const now = Date.now();
        const prevBuf = prefixKeyBufferRef.current;
        const twoCharCandidate =
          now - prevBuf.at <= 700 && prevBuf.text.length === 1
            ? `${prevBuf.text}${upper}`
            : '';

        const twoCharMatch = twoCharCandidate
          ? activeFilas.find((f) => f.prefixo === twoCharCandidate)
          : undefined;
        if (twoCharMatch) {
          e.preventDefault();
          prefixKeyBufferRef.current = { text: '', at: 0 };
          setSelectedPrefixo(twoCharMatch.prefixo);
          return;
        }

        const singleMatch = activeFilas.find((f) => f.prefixo === upper);
        const couldBeTwoChar = activeFilas.some(
          (f) => f.prefixo.length === 2 && f.prefixo.startsWith(upper),
        );
        if (singleMatch || couldBeTwoChar) {
          e.preventDefault();
          prefixKeyBufferRef.current = { text: upper, at: now };
          if (singleMatch) {
            setSelectedPrefixo(singleMatch.prefixo);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, activeFilas, previewResult, submitting, onCallSpecific]);

  return (
    <MesaModalFrame
      open={open}
      titleId="call-specific-title"
      title={t('mesa:modals.specific.title')}
      subtitle={t('mesa:modals.specific.subtitle')}
      maxWidthClass="max-w-3xl"
      onClose={onClose}
    >
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <div>
            <p className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
              {t('mesa:modals.specific.prefixLabel')}
            </p>
            <div className="mt-2 max-w-full overflow-x-auto">
              <SegmentedControl
                ariaLabel={t('mesa:modals.specific.prefixLabel')}
                value={effectivePrefixo}
                onChange={setSelectedPrefixo}
                options={activeFilas.map((fila) => ({
                  value: fila.prefixo,
                  label: fila.prefixo,
                }))}
              />
            </div>
          </div>

          <div className="rounded-2xl bg-[var(--qf-surface-recessed)] px-4 py-3 text-center">
            <span className="qf-mono text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
              {formattedCode || `${effectivePrefixo || '?'}-___`}
            </span>
          </div>

          <NumericKeypad
            disableClear={digits.length === 0}
            onDigit={(d) =>
              setDigits((prev) => (prev.length >= 4 ? prev : `${prev}${d}`))
            }
            onClear={() => setDigits('')}
            onBackspace={() => setDigits((prev) => prev.slice(0, -1))}
          />

          <div className="min-h-[76px]">
            {previewLoading ? (
              <p className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                {t('mesa:modals.specific.loading')}
              </p>
            ) : null}

            {previewError && !previewLoading ? (
              <div
                role="alert"
                className="rounded-xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-3.5 py-2.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
              >
                {previewError}
              </div>
            ) : null}

            {previewResult && !previewLoading ? (
              previewResult.chamavel ? (
                <div className="space-y-2 rounded-xl border-2 border-[var(--qf-action-next)] bg-[var(--qf-alert-turn-bg)] px-4 py-3">
                  <div className="flex items-center gap-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
                    <CheckCircle2
                      size={18}
                      strokeWidth={2.25}
                      className="shrink-0 text-[var(--qf-action-next)]"
                      aria-hidden="true"
                    />
                    <span>
                      {t('mesa:modals.specific.readyPrefix')}
                      <span className="qf-mono">{previewResult.passagem.codigo}</span>
                      {t('mesa:modals.specific.readySuffix', {
                        estado: previewResult.passagem.estado,
                      })}
                    </span>
                  </div>
                  {previewResult.fora_do_filtro_mesa ? (
                    <p className="flex items-start gap-2 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-action-skip-text)]">
                      <AlertTriangle size={16} strokeWidth={2.25} className="mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{t('mesa:modals.specific.outOfFilterWarning')}</span>
                    </p>
                  ) : null}
                </div>
              ) : (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
                >
                  <AlertTriangle size={18} strokeWidth={2.25} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    {previewResult.motivo_bloqueio ??
                      t('mesa:modals.specific.blockedFallback')}
                  </span>
                </div>
              )
            ) : null}
          </div>

          <button
            type="button"
            disabled={!previewResult?.chamavel || submitting}
            onClick={() => {
              if (previewResult?.chamavel) {
                onCallSpecific(previewResult.passagem.id);
              }
            }}
            className="qf-transition-transform flex min-h-[60px] w-full items-center justify-center gap-2.5 rounded-2xl border-b-4 border-[var(--qf-action-specific-lip)] bg-[var(--qf-action-specific)] px-5 py-3 text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-on-action-specific)] cursor-pointer active:translate-y-[2px] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Megaphone size={22} strokeWidth={2} aria-hidden="true" />
            <span>
              {submitting
                ? t('mesa:modals.specific.calling')
                : t('mesa:modals.specific.callThis')}
            </span>
          </button>
        </div>

        <div className="min-w-0 border-t border-[var(--qf-border)] pt-5 md:border-t-0 md:border-l md:pl-6 md:pt-0">
          <h3 className="text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
            {t('mesa:modals.specific.skippedTitle')}
          </h3>
          <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            {t('mesa:modals.specific.skippedSubtitle')}
          </p>

          <div
            data-testid="puladas-recentemente-list"
            className="mt-3 divide-y divide-[var(--qf-border)]"
          >
            {puladasEscopo.length === 0 ? (
              <p className="py-6 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
                {t('mesa:modals.specific.skippedEmpty')}
              </p>
            ) : (
              puladasEscopo.map((passagem) => (
                <div
                  key={passagem.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <span className="qf-mono text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
                      {passagem.codigo}
                    </span>
                    <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
                      {t('mesa:modals.specific.callsCount', {
                        count: passagem.total_chamadas,
                      })}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={t('mesa:modals.specific.callCodeAria', {
                      codigo: passagem.codigo,
                    })}
                    disabled={submitting}
                    onClick={() => onCallSpecific(passagem.id)}
                    className="qf-transition-transform inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border-b-4 border-[var(--qf-action-specific-lip)] bg-[var(--qf-action-specific)] px-4 py-2 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-on-action-specific)] cursor-pointer active:translate-y-[1px] disabled:opacity-50"
                  >
                    {t('mesa:modals.specific.callShort')}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </MesaModalFrame>
  );
}
