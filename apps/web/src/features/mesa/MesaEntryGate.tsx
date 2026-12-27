import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  KeyRound,
  Lock,
  UserCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MesaDto } from '@qflow/contracts';
import { PillButton } from '../../components/ui/index.js';
import { NumericKeypad } from './NumericKeypad.js';
import { formatElapsedDuration, type MesaStreamState } from './mesa-state.js';

export type MesaEntryMode = 'station' | 'individual';

export interface MesaEntryGateProps {
  readonly state: MesaStreamState;
  readonly entryMode: MesaEntryMode;
  readonly mesaPadraoId?: string | null;
  readonly pinFallbackMesaId?: string | null;
  readonly pinFallbackNotice?: string | null;
  readonly nowMs: number;
  readonly submitting: boolean;
  readonly errorMessage: string | null;
  readonly occupiedConfirmMesa: {
    readonly mesaId: string;
    readonly mesaNome: string;
    readonly ocupanteNome: string | null;
    readonly pin?: string;
  } | null;
  readonly onSubmitPin: (
    mesaId: string,
    pin: string,
    confirmarAssumir: boolean,
  ) => Promise<void>;
  readonly onEnterIndividual: (
    mesaId: string,
    confirmarAssumir: boolean,
  ) => Promise<void>;
  readonly onCancelOccupiedConfirm: () => void;
  readonly onClearPinFallback?: () => void;
  readonly onClearError: () => void;
}

export function MesaEntryGate({
  state,
  entryMode,
  mesaPadraoId,
  pinFallbackMesaId = null,
  pinFallbackNotice = null,
  nowMs,
  submitting,
  errorMessage,
  occupiedConfirmMesa,
  onSubmitPin,
  onEnterIndividual,
  onCancelOccupiedConfirm,
  onClearPinFallback,
  onClearError,
}: MesaEntryGateProps) {
  const { t } = useTranslation('mesa');
  const [selectedMesaId, setSelectedMesaId] = useState<string | null>(() =>
    entryMode === 'station' && mesaPadraoId
      ? mesaPadraoId
      : pinFallbackMesaId ?? null,
  );
  const [pin, setPin] = useState('');
  const didAutoSelectDefaultRef = useRef<boolean>(
    Boolean(entryMode === 'station' && mesaPadraoId),
  );

  useEffect(() => {
    if (pinFallbackMesaId) {
      setSelectedMesaId(pinFallbackMesaId);
      setPin('');
    }
  }, [pinFallbackMesaId]);

  useEffect(() => {
    if (errorMessage) {
      setPin('');
    }
  }, [errorMessage]);

  useEffect(() => {
    if (
      entryMode === 'station' &&
      mesaPadraoId &&
      !didAutoSelectDefaultRef.current &&
      selectedMesaId === null
    ) {
      const exists = state.mesas.some((m) => m.id === mesaPadraoId && m.ativo);
      if (exists) {
        didAutoSelectDefaultRef.current = true;
        setSelectedMesaId(mesaPadraoId);
      }
    }
  }, [entryMode, mesaPadraoId, selectedMesaId, state.mesas]);

  const activeMesas = useMemo(
    () => state.mesas.filter((m) => m.ativo),
    [state.mesas],
  );

  const selectedMesa = useMemo(
    () => activeMesas.find((m) => m.id === selectedMesaId) ?? null,
    [activeMesas, selectedMesaId],
  );

  const selectedEtapa = useMemo(
    () =>
      selectedMesa
        ? state.etapas.find((e) => e.id === selectedMesa.etapa_id) ?? null
        : null,
    [selectedMesa, state.etapas],
  );

  const selectedDestino = useMemo(
    () =>
      selectedMesa
        ? state.destinos.find((d) => d.id === selectedMesa.destino_id) ?? null
        : null,
    [selectedMesa, state.destinos],
  );

  const groupedMesas = useMemo(() => {
    const etapasSorted = [...state.etapas]
      .filter((e) => e.ativo)
      .sort((a, b) => a.ordem - b.ordem);
    const destinosById = new Map(state.destinos.map((d) => [d.id, d]));

    return etapasSorted
      .map((etapa) => ({
        etapa,
        items: activeMesas
          .filter((m) => m.etapa_id === etapa.id)
          .sort((a, b) => a.nome.localeCompare(b.nome))
          .map((mesa) => ({
            mesa,
            destino: destinosById.get(mesa.destino_id) ?? null,
          })),
      }))
      .filter((group) => group.items.length > 0);
  }, [activeMesas, state.etapas, state.destinos]);

  const isSelectedMesaLocked = Boolean(
    selectedMesa?.pin_bloqueada_ate &&
      Date.parse(selectedMesa.pin_bloqueada_ate) > nowMs,
  );

  const lockoutRemaining = useMemo(() => {
    if (!selectedMesa?.pin_bloqueada_ate) {
      return null;
    }
    const targetMs = Date.parse(selectedMesa.pin_bloqueada_ate);
    if (Number.isNaN(targetMs) || targetMs <= nowMs) {
      return null;
    }
    const diffSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }, [selectedMesa?.pin_bloqueada_ate, nowMs]);

  const handleDigit = useCallback(
    (digit: string) => {
      onClearError();
      setPin((prev) => (prev.length >= 4 ? prev : `${prev}${digit}`));
    },
    [onClearError],
  );

  const handleBackspace = useCallback(() => {
    onClearError();
    setPin((prev) => prev.slice(0, -1));
  }, [onClearError]);

  const handleClearPin = useCallback(() => {
    onClearError();
    setPin('');
  }, [onClearError]);

  const isPinEntryActive =
    (entryMode === 'station' || Boolean(pinFallbackMesaId)) &&
    Boolean(selectedMesa);

  useEffect(() => {
    if (!isPinEntryActive || !selectedMesa || occupiedConfirmMesa) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (/^[0-9]$/.test(e.key) && !submitting) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace' && !submitting) {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Enter' && pin.length === 4 && !submitting) {
        e.preventDefault();
        void onSubmitPin(selectedMesa.id, pin, false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isPinEntryActive,
    selectedMesa,
    occupiedConfirmMesa,
    submitting,
    pin,
    handleDigit,
    handleBackspace,
    onSubmitPin,
  ]);

  const handlePinSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedMesa || pin.length !== 4 || submitting) {
      return;
    }
    void onSubmitPin(selectedMesa.id, pin, false);
  };

  const handleSelectMesaFromList = (mesa: MesaDto) => {
    onClearError();
    onCancelOccupiedConfirm();
    onClearPinFallback?.();
    setPin('');
    if (entryMode === 'individual') {
      void onEnterIndividual(mesa.id, false);
      return;
    }
    setSelectedMesaId(mesa.id);
  };

  if (occupiedConfirmMesa) {
    return (
      <section className="mx-auto w-full max-w-lg min-w-0 rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-7">
        <div className="flex items-start gap-3">
          <UserCheck
            size={28}
            strokeWidth={2}
            className="mt-0.5 shrink-0 text-[var(--qf-action-skip-lip)]"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
              {t('entry.occupiedConfirmTitle', {
                mesaNome: occupiedConfirmMesa.mesaNome,
              })}
            </h1>
            <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {occupiedConfirmMesa.ocupanteNome
                ? t('entry.occupiedConfirmBodyNamed', {
                    ocupanteNome: occupiedConfirmMesa.ocupanteNome,
                  })
                : t('entry.occupiedConfirmBodyUnnamed')}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              if (occupiedConfirmMesa.pin !== undefined) {
                void onSubmitPin(
                  occupiedConfirmMesa.mesaId,
                  occupiedConfirmMesa.pin,
                  true,
                );
              } else if (entryMode === 'individual') {
                void onEnterIndividual(occupiedConfirmMesa.mesaId, true);
              }
            }}
            className="qf-transition-transform inline-flex min-h-[60px] flex-1 items-center justify-center gap-2.5 rounded-2xl border-b-4 border-[var(--qf-action-next-lip)] bg-[var(--qf-action-next)] px-5 py-3 text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-on-action-next)] cursor-pointer active:translate-y-[2px] disabled:opacity-50"
          >
            <Check size={24} strokeWidth={2.25} aria-hidden="true" />
            <span>
              {submitting ? t('entry.takingOverDesk') : t('entry.takeOverDesk')}
            </span>
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={onCancelOccupiedConfirm}
            className="qf-transition-transform inline-flex min-h-[60px] items-center justify-center gap-2 rounded-2xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-5 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)]"
          >
            <ArrowLeft size={20} strokeWidth={2} aria-hidden="true" />
            <span>{t('actions.back')}</span>
          </button>
        </div>
      </section>
    );
  }

  if (isPinEntryActive && selectedMesa) {
    const rotuloMesa = selectedEtapa?.rotulo_mesa ?? t('entry.defaultDeskLabel');
    return (
      <section className="mx-auto w-full max-w-md min-w-0 rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
              {selectedMesa.nome}
            </h1>
            <p className="mt-1 truncate text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {selectedEtapa?.nome ?? t('entry.defaultStageName')}
              {selectedDestino ? ` · ${selectedDestino.nome}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onClearError();
              onClearPinFallback?.();
              setPin('');
              setSelectedMesaId(null);
            }}
            className="shrink-0 whitespace-nowrap rounded-lg px-2 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-action-recall)] underline underline-offset-4 cursor-pointer hover:bg-[var(--qf-surface-hover)]"
          >
            {t('entry.switchDesk', { rotuloMesa })}
          </button>
        </div>

        {pinFallbackNotice ? (
          <p
            role="status"
            className="mt-3 rounded-xl bg-[var(--qf-surface-recessed)] px-3.5 py-2.5 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink)]"
          >
            {pinFallbackNotice}
          </p>
        ) : null}

        {selectedMesa.status !== 'fechada' && selectedMesa.atendente_atual_nome ? (
          <p className="mt-3 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
            {t('entry.occupiedCurrently', {
              nome: selectedMesa.atendente_atual_nome,
            })}
          </p>
        ) : null}

        {isSelectedMesaLocked ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-3 rounded-2xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
          >
            <Lock size={22} strokeWidth={2.25} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p>{t('entry.pinLockedTitle')}</p>
              {lockoutRemaining ? (
                <p className="mt-1 text-[length:var(--qf-text-body-sm)] qf-tabular-nums">
                  {t('entry.pinLockedCountdown', { time: lockoutRemaining })}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {errorMessage && !isSelectedMesaLocked ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-3 rounded-2xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
          >
            <AlertTriangle size={20} strokeWidth={2.25} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <form onSubmit={handlePinSubmit} className="mt-4">
          <label
            htmlFor="mesa-pin-input"
            className="block text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
          >
            {t('entry.pinPrompt')}
          </label>

          <div className="mt-2.5 flex items-center gap-3">
            <div className="grid flex-1 grid-cols-4 gap-2.5" aria-hidden="true">
              {[0, 1, 2, 3].map((slot) => {
                const filled = slot < pin.length;
                return (
                  <div
                    key={slot}
                    className={`qf-mono flex h-12 items-center justify-center rounded-xl border-2 text-[length:var(--qf-text-page-title)] font-bold ${
                      filled
                        ? 'border-[var(--qf-ink)] bg-[var(--qf-surface-low)] text-[var(--qf-ink)]'
                        : 'border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] text-[var(--qf-ink-muted)]'
                    }`}
                  >
                    {filled ? '•' : ''}
                  </div>
                );
              })}
            </div>
          </div>

          <input
            id="mesa-pin-input"
            type="password"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            value={pin}
            onChange={(e) => {
              onClearError();
              const clean = e.target.value.replace(/\D/g, '').slice(0, 4);
              setPin(clean);
            }}
            aria-label={t('entry.pinAriaLabel')}
            className="sr-only"
          />

          <div className="mt-4">
            <NumericKeypad
              disabled={submitting}
              disableClear={pin.length === 0}
              onDigit={handleDigit}
              onClear={handleClearPin}
              onBackspace={handleBackspace}
            />
          </div>

          <button
            type="submit"
            disabled={pin.length !== 4 || submitting}
            className="qf-transition-transform mt-4 flex min-h-[56px] w-full items-center justify-center gap-3 rounded-2xl border-b-4 border-[var(--qf-action-next-lip)] bg-[var(--qf-action-next)] px-6 py-3 text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-on-action-next)] cursor-pointer active:translate-y-[2px] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <KeyRound size={24} strokeWidth={2} aria-hidden="true" />
            <span>{submitting ? t('entry.enteringDesk') : t('entry.enterDesk')}</span>
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className="mx-auto w-full max-w-3xl min-w-0 rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-7">
      <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
        {t('entry.selectDeskTitle')}
      </h1>
      <p className="mt-1.5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        {entryMode === 'individual'
          ? t('entry.selectDeskSubtitleIndividual')
          : t('entry.selectDeskSubtitleStation')}
      </p>

      {errorMessage ? (
        <div
          role="alert"
          className="mt-5 flex items-start gap-3 rounded-2xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
        >
          <AlertTriangle size={20} strokeWidth={2.25} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <div className="mt-6 space-y-6">
        {groupedMesas.length === 0 ? (
          <p className="text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
            {t('entry.noActiveDesks')}
          </p>
        ) : (
          groupedMesas.map(({ etapa, items }) => (
            <div key={etapa.id} className="border-t border-[var(--qf-border)] pt-5 first:border-t-0 first:pt-0">
              <h2 className="text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
                {etapa.nome}
              </h2>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {items.map(({ mesa, destino }) => {
                  const locked = Boolean(
                    mesa.pin_bloqueada_ate &&
                      Date.parse(mesa.pin_bloqueada_ate) > nowMs,
                  );
                  const attendantName =
                    mesa.atendente_atual_nome ?? t('entry.defaultAttendantName');
                  const statusLabel = locked
                    ? t('entry.deskStatusLocked', {
                        time: formatElapsedDuration(mesa.pin_bloqueada_ate, nowMs),
                      })
                    : mesa.status === 'fechada'
                      ? t('entry.deskStatusAvailable')
                      : mesa.status === 'pausa'
                        ? t('entry.deskStatusPaused', { name: attendantName })
                        : t('entry.deskStatusOperating', { name: attendantName });

                  return (
                    <button
                      key={mesa.id}
                      type="button"
                      disabled={submitting}
                      onClick={() => handleSelectMesaFromList(mesa)}
                      className="qf-transition-transform flex min-h-[76px] min-w-0 flex-col items-start justify-center rounded-2xl border-2 border-[var(--qf-border-assistive)] border-b-4 bg-[var(--qf-surface)] px-5 py-3.5 text-left cursor-pointer hover:bg-[var(--qf-surface-hover)] active:translate-y-[1px] disabled:opacity-50"
                    >
                      <span className="max-w-full truncate text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
                        {mesa.nome}
                      </span>
                      <span className="mt-0.5 max-w-full truncate text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                        {destino ? `${destino.nome} · ` : ''}
                        {statusLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {entryMode === 'station' && mesaPadraoId ? (
        <div className="mt-6 border-t border-[var(--qf-border)] pt-4">
          <PillButton
            variant="secondary"
            onClick={() => setSelectedMesaId(mesaPadraoId)}
          >
            {t('entry.backToDefaultDesk')}
          </PillButton>
        </div>
      ) : null}
    </section>
  );
}
