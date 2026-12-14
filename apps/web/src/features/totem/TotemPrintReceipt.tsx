import {
  PRINT_80MM_PAGE_RULE,
  formatEmitidaEmPtBr,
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
  const formattedTime = formatEmitidaEmPtBr(payload.emitidaEm);
  const headerTitle = payload.organizacaoNome?.trim()
    ? `${payload.organizacaoNome.trim()} · ${payload.unidadeNome}`
    : payload.unidadeNome;

  return (
    <aside
      data-testid="totem-print-80mm"
      data-page-rule={PRINT_80MM_PAGE_RULE}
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
          ariaLabel={`QR Code da senha ${payload.codigo}`}
        />
      </div>

      <div className="border-t border-dashed border-black pt-2 text-[13px] leading-snug">
        <div>Acompanhe pelo celular:</div>
        <div className="break-all font-semibold">{payload.urlCurtaUnidade}</div>
        <div className="mt-1">
          Código verificador:{' '}
          <span className="qf-mono font-bold tracking-[0.12em]">
            {payload.codigoVerificador}
          </span>
        </div>
        <div className="mt-1 qf-tabular-nums">{formattedTime}</div>
      </div>
    </aside>
  );
}
