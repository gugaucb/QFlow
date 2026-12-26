import { useTranslation } from 'react-i18next';
import { Check, Plus, Printer, QrCode, Smartphone } from 'lucide-react';
import { CURATED_SWATCHES } from '@qflow/domain';
import type { EmitirSenhaResponse, FilaDto, TotemStreamSnapshot } from '@qflow/contracts';
import type { ThermalPrintResult, ThermalSenhaPayload } from '../../lib/print-80mm.js';
import { PillButton, TactileButton } from '../../components/ui/index.js';
import { TotemPrintReceipt } from './TotemPrintReceipt.js';
import { TotemQrCode } from './TotemQrCode.js';
import { getSwatchInkOnWhite } from './totem-layout.js';

export interface TotemConfirmationViewProps {
  unidade: TotemStreamSnapshot['unidade'];
  fila: FilaDto;
  issued: EmitirSenhaResponse;
  receiptPayload: ThermalSenhaPayload;
  remainingSeconds: number;
  printResult: ThermalPrintResult | null;
  postEmitAction?: {
    label: string;
    onClick: (issued: EmitirSenhaResponse) => void;
  };
  onExtendTimer: () => void;
  onDone: () => void;
}

export function TotemConfirmationView({
  unidade,
  fila,
  issued,
  receiptPayload,
  remainingSeconds,
  printResult,
  postEmitAction,
  onExtendTimer,
  onDone,
}: TotemConfirmationViewProps) {
  const { t } = useTranslation('totem');
  const swatch = CURATED_SWATCHES[fila.cor_swatch] ?? CURATED_SWATCHES.emerald;
  const inkOnWhite = getSwatchInkOnWhite(fila.cor_swatch);
  const codigo = issued.senha.codigo;

  return (
    <section
      data-testid="totem-confirmation"
      aria-live="polite"
      className="qf-transition-enter @container overflow-hidden rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)]"
    >
      <div
        className="h-2.5 w-full"
        style={{ backgroundColor: swatch.light_bg }}
        aria-hidden="true"
      />

      <div className="grid gap-8 p-6 sm:p-8 @2xl:grid-cols-[1.15fr_0.85fr] @2xl:items-center">
        <div>
          <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
            {t('confirmation.title')}
          </h1>

          <div
            data-testid="totem-issued-code"
            className="qf-mono mt-4 text-[clamp(4rem,9vw,5.5rem)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)]"
          >
            {codigo}
          </div>

          <p
            className="mt-3 text-[length:var(--qf-text-body-lg)] font-semibold"
            style={{ color: inkOnWhite }}
          >
            {fila.nome}
          </p>

          {unidade.impressao_termica ? (
            <div className="mt-5 flex items-start gap-3 border-t border-[var(--qf-border)] pt-4">
              <Printer
                size={24}
                strokeWidth={2}
                className="mt-0.5 shrink-0 text-[var(--qf-ink)]"
                aria-hidden="true"
              />
              <p className="max-w-[50ch] text-[length:var(--qf-text-body-lg)] font-semibold leading-snug text-[var(--qf-ink)]">
                {printResult && !printResult.ok
                  ? t('confirmation.printFallbackInstruction', { code: codigo })
                  : t('confirmation.printInstruction')}
              </p>
            </div>
          ) : (
            <p className="mt-5 max-w-[50ch] border-t border-[var(--qf-border)] pt-4 text-[length:var(--qf-text-body-lg)] font-semibold leading-snug text-[var(--qf-ink)]">
              {t('confirmation.paperlessInstruction', { code: codigo })}
            </p>
          )}
        </div>

        <div className="flex flex-col items-center rounded-2xl bg-[var(--qf-surface-low)] p-6 text-center">
          <div className="flex items-center gap-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
            <QrCode size={20} strokeWidth={2} aria-hidden="true" />
            <span>{t('confirmation.trackHeading')}</span>
          </div>

          <div className="mt-4">
            <TotemQrCode value={receiptPayload.urlAcompanhamentoAbsoluta} size={184} />
          </div>

          <div className="mt-4 w-full border-t border-[var(--qf-border)] pt-4">
            <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('confirmation.orVisit')}{' '}
              <span
                data-testid="totem-short-url"
                className="break-all font-semibold text-[var(--qf-ink)]"
              >
                {receiptPayload.urlCurtaUnidade}
              </span>
            </p>
            <p className="mt-1.5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {t('confirmation.verifierCodeLabel')}{' '}
              <span
                data-testid="totem-verifier-code"
                className="qf-mono font-bold tracking-[0.18em] text-[var(--qf-ink)]"
              >
                {issued.codigo_verificador}
              </span>
            </p>
            {postEmitAction ? (
              <div className="mt-3 flex justify-center">
                <PillButton
                  variant="secondary"
                  icon={<Smartphone size={16} strokeWidth={2.25} />}
                  onClick={() => postEmitAction.onClick(issued)}
                >
                  {postEmitAction.label}
                </PillButton>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--qf-border)] bg-[var(--qf-surface-low)] px-6 py-5 sm:px-8">
        <div className="flex flex-col gap-3 sm:flex-row">
          <TactileButton
            variant="next"
            className="flex-1"
            icon={<Check size={32} strokeWidth={2.25} />}
            onClick={onDone}
          >
            {t('confirmation.doneButton')}
          </TactileButton>

          <TactileButton
            variant="recall"
            className="sm:min-w-[240px]"
            icon={<Plus size={32} strokeWidth={2.25} />}
            onClick={onExtendTimer}
          >
            {t('confirmation.extendButton')}
          </TactileButton>
        </div>

        <p
          data-testid="totem-return-timer"
          className="qf-tabular-nums mt-4 text-center text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink-muted)]"
        >
          {t('confirmation.returnTimer', { seconds: remainingSeconds })}
        </p>
      </div>

      {unidade.impressao_termica ? <TotemPrintReceipt payload={receiptPayload} /> : null}
    </section>
  );
}
