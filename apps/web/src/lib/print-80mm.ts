export const PRINT_80MM_PAGE_RULE = '@page { size: 80mm 297mm; margin: 0; }';

export interface ThermalSenhaPayload {
  organizacaoNome?: string;
  organizacaoSlug?: string;
  unidadeNome: string;
  unidadeSlug: string;
  codigo: string;
  filaNome: string;
  codigoVerificador: string;
  urlAcompanhamentoAbsoluta: string;
  urlCurtaUnidade: string;
  emitidaEm: string;
}

export interface SerialPortLike {
  readable?: ReadableStream<Uint8Array> | null;
  writable?: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}

interface NavigatorWithSerial {
  serial?: {
    getPorts(): Promise<SerialPortLike[]>;
  };
}

export interface ThermalPrintResult {
  method: 'web-serial' | 'browser-print' | 'fallback';
  ok: boolean;
  error?: string;
}

export function formatEmitidaEmPtBr(isoTimestamp: string): string {
  return new Date(isoTimestamp).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function encodeAscii(text: string): number[] {
  const normalized = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e\n]/g, ' ');
  return Array.from(normalized, (ch) => ch.charCodeAt(0));
}

function buildEscPosQrCode(url: string): number[] {
  const data = new TextEncoder().encode(url);
  const storeLen = data.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >>> 8) & 0xff;

  return [
    0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00,
    0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x06,
    0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31,
    0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30,
    ...data,
    0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30,
  ];
}

export function formatThermalHeaderTitle(
  payload: Pick<ThermalSenhaPayload, 'organizacaoNome' | 'unidadeNome'>,
  separator = ' · ',
): string {
  const org = payload.organizacaoNome?.trim();
  return org ? `${org}${separator}${payload.unidadeNome}` : payload.unidadeNome;
}

/**
 * Generates an ESC/POS byte buffer for 80mm thermal printers supporting
 * Web Serial direct output.
 */
export function buildEscPosSenhaBytes(payload: ThermalSenhaPayload): Uint8Array {
  const formattedTime = formatEmitidaEmPtBr(payload.emitidaEm);
  const headerTitle = formatThermalHeaderTitle(payload, ' - ');

  const bytes: number[] = [
    0x1b, 0x40,
    0x1b, 0x61, 0x01,
    ...encodeAscii(`${headerTitle}\n`),
    ...encodeAscii('--------------------------------\n\n'),
    0x1d, 0x21, 0x33,
    ...encodeAscii(`${payload.codigo}\n`),
    0x1d, 0x21, 0x00,
    ...encodeAscii(`\n${payload.filaNome}\n\n`),
    ...buildEscPosQrCode(payload.urlAcompanhamentoAbsoluta),
    ...encodeAscii('\nAcompanhe pelo celular:\n'),
    ...encodeAscii(`${payload.urlCurtaUnidade}\n`),
    0x1b, 0x45, 0x01,
    ...encodeAscii(`Codigo verificador: ${payload.codigoVerificador}\n`),
    0x1b, 0x45, 0x00,
    ...encodeAscii(`${formattedTime}\n`),
    0x1b, 0x64, 0x04,
    0x1d, 0x56, 0x42, 0x00,
  ];

  return new Uint8Array(bytes);
}

async function tryWriteWebSerial(
  port: SerialPortLike,
  bytes: Uint8Array,
): Promise<boolean> {
  let openedHere = false;
  if (!port.writable) {
    await port.open({ baudRate: 9600 });
    openedHere = true;
  }
  if (!port.writable) {
    return false;
  }
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
    return true;
  } finally {
    writer.releaseLock();
    if (openedHere) {
      await port.close().catch(() => {});
    }
  }
}

/**
 * Dispatches 80mm thermal printing: uses a paired Web Serial ESC/POS port
 * when provided or authorized, and falls back seamlessly to the browser's
 * `@page { size: 80mm 297mm; margin: 0; }` (`--kiosk-printing`) dialog.
 * Never throws so the on-screen confirmation remains visible as fallback.
 */
export async function printThermalSenha80mm(
  payload: ThermalSenhaPayload,
  options?: {
    serialPort?: SerialPortLike | null;
    printFn?: () => void;
  },
): Promise<ThermalPrintResult> {
  try {
    let port = options?.serialPort ?? null;
    if (!port && typeof navigator !== 'undefined') {
      const nav = navigator as unknown as NavigatorWithSerial;
      const ports = await nav.serial?.getPorts().catch(() => []);
      if (ports && ports.length > 0) {
        port = ports[0] ?? null;
      }
    }

    if (port) {
      try {
        const ok = await tryWriteWebSerial(port, buildEscPosSenhaBytes(payload));
        if (ok) {
          return { method: 'web-serial', ok: true };
        }
      } catch {
        // Fall through to browser @page 80mm printing
      }
    }

    const doPrint =
      options?.printFn ??
      (typeof window !== 'undefined' && typeof window.print === 'function'
        ? () => window.print()
        : null);

    if (!doPrint) {
      return {
        method: 'fallback',
        ok: false,
        error: 'Impressão indisponível neste ambiente',
      };
    }

    doPrint();
    return { method: 'browser-print', ok: true };
  } catch (err) {
    return {
      method: 'fallback',
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao imprimir comprovante',
    };
  }
}
