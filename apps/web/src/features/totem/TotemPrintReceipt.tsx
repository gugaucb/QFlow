import { useTranslation } from 'react-i18next';
import { resolveQFlowLocale } from '@qflow/domain';
import {
  PRINT_80MM_PAGE_RULE,
  formatEmitidaEm,
  formatThermalHeaderTitle,
  type ThermalSenhaPayload,
} from '../../lib/print-80mm.js';
import { TotemQrCode } from './TotemQrCode.js';

export interface TotemPrintReceiptProps {
  payload: ThermalSenhaPayload;
}

/**
 * Hidden on screen, formatted exclusively for 80mm thermal paper
 * (`@page { size: 80mm 297mm; margin: 0; }`) when `window.print()` executes.
 */
export function TotemPrintReceipt({ payload }: TotemPrintReceiptProps) {
  const { t, i18n } = useTranslation('totem');
  const locale = resolveQFlowLocale(
    payload.locale ?? i18n.resolvedLanguage ?? i18n.language,
  );
  const formattedTime = formatEmitidaEm(
    payload.emitidaEm,
    locale,
    payload.timeZone,
  );
  const headerTitle = formatThermalHeaderTitle(payload);

  return (
    <aside
      data-testid="totem-print-80mm"
      data-page-rule={PRINT_80MM_PAGE_RULE}
      data-locale={locale}
      className="qf-print-80mm-only text-center text-black"
      aria-hidden="true"
    >
      <style>{PRINT_80MM_PAGE_RULE}</style>
      <div className="border-b border-dashed border-black pb-2 text-[14px] font-bold">
        {headerTitle}
      </div>

      <div className="py-3">
        <div className="qf-mono text-[44px] font-bold leading-none tracking-[-0.02em]">
          {payload.codigo}
        </div>
        <div className="mt-2 text-[15px] font-semibold">{payload.filaNome}</div>
      </div>

      <div className="flex justify-center py-2">
        <TotemQrCode
          value={payload.urlAcompanhamentoAbsoluta}
          size={132}
          ariaLabel={t('receipt.qrAriaLabel', { code: payload.codigo })}
        />
      </div>

      <div className="border-t border-dashed border-black pt-2 text-[13px] leading-snug">
        <div>{t('receipt.trackOnPhone')}</div>
        <div className="break-all font-semibold">{payload.urlCurtaUnidade}</div>
        <div className="mt-1">
          {t('receipt.verifierCodeLabel')}{' '}
          <span className="qf-mono font-bold tracking-[0.12em]">
            {payload.codigoVerificador}
          </span>
        </div>
        <div className="mt-1 qf-tabular-nums">{formattedTime}</div>
      </div>
    </aside>
  );
}
