import { PRINT_80MM_PAGE_RULE } from '../../lib/print-80mm.js';
import { TotemQrCode } from './TotemQrCode.js';

export interface TotemPrintReceiptProps {
  unidadeNome: string;
  unidadeSlug: string;
  codigo: string;
  filaNome: string;
  codigoVerificador: string;
  trackingUrl: string;
  emitidaEm: string;
}

/**
 * Hidden on screen, formatted exclusively for 80mm thermal paper
 * (`@page { size: 80mm 297mm; margin: 0; }`) when `window.print()` executes.
 */
export function TotemPrintReceipt({
  unidadeNome,
  unidadeSlug,
  codigo,
  filaNome,
  codigoVerificador,
  trackingUrl,
  emitidaEm,
}: TotemPrintReceiptProps) {
  const formattedTime = new Date(emitidaEm).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <aside
      data-testid="totem-print-80mm"
      data-page-rule={PRINT_80MM_PAGE_RULE}
      className="qf-print-80mm-only text-center text-black"
      aria-hidden="true"
    >
      <style>{PRINT_80MM_PAGE_RULE}</style>
      <div className="border-b border-dashed border-black pb-2 text-[14px] font-bold">
        {unidadeNome}
      </div>

      <div className="py-3">
        <div className="qf-mono text-[44px] font-bold leading-none tracking-[-0.02em]">
          {codigo}
        </div>
        <div className="mt-2 text-[15px] font-semibold">{filaNome}</div>
      </div>

      <div className="flex justify-center py-2">
        <TotemQrCode value={trackingUrl} size={132} ariaLabel={`QR Code da senha ${codigo}`} />
      </div>

      <div className="border-t border-dashed border-black pt-2 text-[13px] leading-snug">
        <div>Acompanhe pelo celular:</div>
        <div className="font-semibold">/u/{unidadeSlug}</div>
        <div className="mt-1">
          Código verificador:{' '}
          <span className="qf-mono font-bold tracking-[0.12em]">{codigoVerificador}</span>
        </div>
        <div className="mt-1 qf-tabular-nums">{formattedTime}</div>
      </div>
    </aside>
  );
}
