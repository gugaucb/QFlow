import { DEFAULT_QFLOW_LOCALE, resolveQFlowLocale, type QFlowLocale } from '@qflow/domain';

export const PRINT_80MM_PAGE_RULE = '@page { size: 80mm 297mm; margin: 0; }';
export const THERMAL_80MM_DOT_WIDTH = 576; // 72mm printable width @ 203 dpi = 72 bytes/row
export const THERMAL_DEFAULT_BAUD_RATE = 9600;
export const THERMAL_RECOMMENDED_RASTER_BAUD_RATE = 115200;
export const THERMAL_DEFAULT_BAND_HEIGHT = 48; // Clamped to 24..64 rows (3,456 bytes @ 576 dots)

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
  locale?: QFlowLocale;
  timeZone?: string;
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

export interface TextRasterOptions {
  widthDots: number;
  fontSize: number;
  bold?: boolean;
}

/**
 * Rasterizes a line of text into a 1-bit MSB-first monochrome bitmap buffer
 * (`1` = black dot, `0` = white dot) with `Math.ceil(widthDots / 8)` bytes per row.
 * Returning `null` indicates canvas rasterization is unavailable in this environment.
 */
export type TextRasterEncoder = (
  text: string,
  options: TextRasterOptions,
) => Uint8Array | null;

export interface EscPosBuildOptions {
  locale?: QFlowLocale;
  encodeTextRaster?: TextRasterEncoder;
  /** Vertical rows per `GS v 0` band (clamped to 24..64; default 48). */
  rasterBandHeight?: number;
}

export interface ThermalPrintOptions extends EscPosBuildOptions {
  serialPort?: SerialPortLike | null;
  printFn?: () => void;
  /**
   * Serial port baud rate. Defaults to `9600`.
   * For raster/CJK (`zh-CN`) hybrid printing, `115200` bps is recommended
   * (~1 s vs. ~12 s at 9600 bps).
   */
  baudRate?: number;
}

interface ThermalReceiptLabels {
  readonly trackOnPhone: string;
  readonly verifierCode: string;
}

const THERMAL_RECEIPT_LABELS: Record<QFlowLocale, ThermalReceiptLabels> = {
  en: {
    trackOnPhone: 'Track on your phone:',
    verifierCode: 'Verifier code:',
  },
  'pt-BR': {
    trackOnPhone: 'Acompanhe pelo celular:',
    verifierCode: 'Código verificador:',
  },
  es: {
    trackOnPhone: 'Siga su turno desde el móvil:',
    verifierCode: 'Código verificador:',
  },
  'zh-CN': {
    trackOnPhone: '手机扫码查看进度：',
    verifierCode: '验证码：',
  },
};

/**
 * Windows-1252 mappings for Unicode code points in the 0x80..0x9F CP1252 block.
 * Standard Latin-1 characters (0xA0..0xFF) map directly 1:1.
 */
const CP1252_EXTRA_MAP = new Map<number, number>([
  [0x20ac, 0x80], // €
  [0x201a, 0x82], // ‚
  [0x0192, 0x83], // ƒ
  [0x201e, 0x84], // „
  [0x2026, 0x85], // …
  [0x2020, 0x86], // †
  [0x2021, 0x87], // ‡
  [0x02c6, 0x88], // ˆ
  [0x2030, 0x89], // ‰
  [0x0160, 0x8a], // Š
  [0x2039, 0x8b], // ‹
  [0x0152, 0x8c], // Œ
  [0x017d, 0x8e], // Ž
  [0x2018, 0x91], // ‘
  [0x2019, 0x92], // ’
  [0x201c, 0x93], // “
  [0x201d, 0x94], // ”
  [0x2022, 0x95], // •
  [0x2013, 0x96], // –
  [0x2014, 0x97], // —
  [0x02dc, 0x98], // ˜
  [0x2122, 0x99], // ™
  [0x0161, 0x9a], // š
  [0x203a, 0x9b], // ›
  [0x0153, 0x9c], // œ
  [0x017e, 0x9e], // ž
  [0x0178, 0x9f], // Ÿ
]);

function mapCharToCp1252(codePoint: number): number | null {
  if (codePoint === 0x0a || (codePoint >= 0x20 && codePoint <= 0x7e)) {
    return codePoint;
  }
  if (codePoint >= 0xa0 && codePoint <= 0xff) {
    return codePoint;
  }
  return CP1252_EXTRA_MAP.get(codePoint) ?? null;
}

/**
 * Checks whether every character in `text` can be represented in Windows-1252 (ESC t 16)
 * without losing diacritics or replacing non-Latin characters.
 */
export function canEncodeCp1252(text: string): boolean {
  for (const ch of text) {
    const codePoint = ch.codePointAt(0);
    if (codePoint === undefined || mapCharToCp1252(codePoint) === null) {
      return false;
    }
  }
  return true;
}

/**
 * Encodes a Latin string into Windows-1252 (WPC1252) bytes, preserving diacritics
 * for `en`, `pt-BR`, and `es` (`á`, `ã`, `ç`, `é`, `ñ`, `ó`, `ú`, etc.).
 */
export function encodeCp1252(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    const codePoint = ch.codePointAt(0);
    const mapped = codePoint !== undefined ? mapCharToCp1252(codePoint) : null;
    bytes.push(mapped ?? 0x20);
  }
  return bytes;
}

/**
 * Default browser `<canvas>` 2D monochrome 1-bit MSB-first rasterizer for non-Latin lines (e.g. CJK).
 * Returns `null` when running in environments without 2D canvas support (such as JSDOM).
 */
export function defaultCanvasTextRaster(
  text: string,
  options: TextRasterOptions,
): Uint8Array | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const widthDots = Math.max(8, options.widthDots);
  const widthBytes = Math.ceil(widthDots / 8);
  const alignedWidth = widthBytes * 8;
  const fontSize = Math.max(12, Math.round(options.fontSize));
  const lineHeight = Math.ceil(fontSize * 1.35);

  const canvas = document.createElement('canvas');
  canvas.width = alignedWidth;
  canvas.height = lineHeight + 8;

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!ctx) {
    return null;
  }

  const fontWeight = options.bold ? '700' : '400';
  const fontSpec = `${fontWeight} ${fontSize}px "Plus Jakarta Sans", "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif`;
  ctx.font = fontSpec;

  const lines: string[] = [];
  for (const rawLine of text.split('\n')) {
    if (!rawLine) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of rawLine) {
      const candidate = current + ch;
      if (current && ctx.measureText(candidate).width > alignedWidth - 16) {
        lines.push(current);
        current = ch;
      } else {
        current = candidate;
      }
    }
    if (current) {
      lines.push(current);
    }
  }

  const totalHeight = Math.max(lineHeight, lines.length * lineHeight + 8);
  if (canvas.height !== totalHeight) {
    canvas.height = totalHeight;
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, alignedWidth, totalHeight);
  ctx.fillStyle = '#000000';
  ctx.font = fontSpec;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  lines.forEach((line, index) => {
    ctx!.fillText(line, alignedWidth / 2, 4 + index * lineHeight);
  });

  const imageData = ctx.getImageData(0, 0, alignedWidth, totalHeight);
  const rgba = imageData.data;
  const output = new Uint8Array(widthBytes * totalHeight);

  for (let y = 0; y < totalHeight; y++) {
    for (let x = 0; x < alignedWidth; x++) {
      const px = (y * alignedWidth + x) * 4;
      const r = rgba[px] ?? 255;
      const g = rgba[px + 1] ?? 255;
      const b = rgba[px + 2] ?? 255;
      const a = rgba[px + 3] ?? 255;
      // Blend translucent pixels against white background
      const alpha = a / 255;
      const effR = r * alpha + 255 * (1 - alpha);
      const effG = g * alpha + 255 * (1 - alpha);
      const effB = b * alpha + 255 * (1 - alpha);
      const luminance = 0.299 * effR + 0.587 * effG + 0.114 * effB;
      if (luminance < 170) {
        const byteIndex = y * widthBytes + (x >>> 3);
        output[byteIndex] = (output[byteIndex] ?? 0) | (0x80 >>> (x & 7));
      }
    }
  }

  return output;
}

/**
 * Slices a 1-bit MSB-first bitmap into horizontal `GS v 0` raster bands (24..64 rows max)
 * so low-memory serial printer buffers (4–10 KB) never overflow.
 */
export function buildGsV0Bands(
  rasterData: Uint8Array,
  widthDots: number = THERMAL_80MM_DOT_WIDTH,
  maxBandHeight: number = THERMAL_DEFAULT_BAND_HEIGHT,
): number[] {
  const widthBytes = Math.ceil(widthDots / 8);
  if (widthBytes <= 0 || rasterData.length < widthBytes) {
    return [];
  }
  const totalHeight = Math.floor(rasterData.length / widthBytes);
  const clampedBandHeight = Math.max(24, Math.min(64, Math.round(maxBandHeight)));

  const xL = widthBytes & 0xff;
  const xH = (widthBytes >>> 8) & 0xff;
  const result: number[] = [];

  for (let yOffset = 0; yOffset < totalHeight; yOffset += clampedBandHeight) {
    const bandHeight = Math.min(clampedBandHeight, totalHeight - yOffset);
    const yL = bandHeight & 0xff;
    const yH = (bandHeight >>> 8) & 0xff;
    const startByte = yOffset * widthBytes;
    const endByte = startByte + bandHeight * widthBytes;

    // GS v 0 m xL xH yL yH d1..dk  (m = 0 normal mode)
    result.push(0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH);
    for (let i = startByte; i < endByte; i++) {
      result.push(rasterData[i] ?? 0);
    }
  }

  return result;
}

/**
 * Formats an issuance timestamp using `Intl.DateTimeFormat` for the active locale,
 * preserving the Unit's operational timezone when provided.
 */
export function formatEmitidaEm(
  isoTimestamp: string,
  locale: QFlowLocale = DEFAULT_QFLOW_LOCALE,
  timeZone?: string,
): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/** @deprecated Use `formatEmitidaEm(isoTimestamp, locale, timeZone)` instead. */
export function formatEmitidaEmPtBr(isoTimestamp: string): string {
  return formatEmitidaEm(isoTimestamp, 'pt-BR');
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

interface EscPosBuildResult {
  bytes: Uint8Array;
  usedRaster: boolean;
  missingRasterForNonLatin: boolean;
}

function buildEscPosSenhaResult(
  payload: ThermalSenhaPayload,
  options?: EscPosBuildOptions,
): EscPosBuildResult {
  const locale = resolveQFlowLocale(options?.locale ?? payload.locale ?? 'pt-BR');
  const labels = THERMAL_RECEIPT_LABELS[locale];
  const formattedTime = formatEmitidaEm(payload.emitidaEm, locale, payload.timeZone);
  const headerTitle = formatThermalHeaderTitle(payload, ' - ');
  const rasterEncoder = options?.encodeTextRaster ?? defaultCanvasTextRaster;
  const bandHeight = options?.rasterBandHeight ?? THERMAL_DEFAULT_BAND_HEIGHT;

  let usedRaster = false;
  let missingRasterForNonLatin = false;

  const appendTextLine = (
    target: number[],
    text: string,
    style: { fontSize: number; bold?: boolean } = { fontSize: 24 },
  ): void => {
    if (canEncodeCp1252(text)) {
      if (style.bold) {
        target.push(0x1b, 0x45, 0x01);
      }
      target.push(...encodeCp1252(`${text}\n`));
      if (style.bold) {
        target.push(0x1b, 0x45, 0x00);
      }
      return;
    }

    const raster = rasterEncoder(text, {
      widthDots: THERMAL_80MM_DOT_WIDTH,
      fontSize: style.fontSize,
      ...(style.bold !== undefined ? { bold: style.bold } : {}),
    });
    if (raster && raster.length >= THERMAL_80MM_DOT_WIDTH / 8) {
      const bands = buildGsV0Bands(raster, THERMAL_80MM_DOT_WIDTH, bandHeight);
      if (bands.length > 0) {
        usedRaster = true;
        target.push(...bands, 0x0a);
        return;
      }
    }

    missingRasterForNonLatin = true;
  };

  const bytes: number[] = [
    0x1b, 0x40,       // ESC @ initialize printer
    0x1b, 0x74, 0x10, // ESC t 16 select WPC1252 character code table (preserves pt-BR/es diacritics)
    0x1b, 0x61, 0x01, // ESC a 1 center align
  ];

  appendTextLine(bytes, headerTitle, { fontSize: 26, bold: true });
  bytes.push(...encodeCp1252('--------------------------------\n\n'));

  // Ticket code remains native double-width/height ASCII text even in CJK mode
  bytes.push(0x1d, 0x21, 0x33);
  bytes.push(...encodeCp1252(`${payload.codigo}\n`));
  bytes.push(0x1d, 0x21, 0x00, 0x0a);

  appendTextLine(bytes, payload.filaNome, { fontSize: 28, bold: true });
  bytes.push(0x0a);

  // Native QR Code (GS ( k)
  bytes.push(...buildEscPosQrCode(payload.urlAcompanhamentoAbsoluta), 0x0a);

  appendTextLine(bytes, labels.trackOnPhone, { fontSize: 22 });
  appendTextLine(bytes, payload.urlCurtaUnidade, { fontSize: 22, bold: true });
  appendTextLine(bytes, `${labels.verifierCode} ${payload.codigoVerificador}`, {
    fontSize: 24,
    bold: true,
  });
  appendTextLine(bytes, formattedTime, { fontSize: 20 });

  bytes.push(
    0x1b, 0x64, 0x04,       // ESC d 4 feed 4 lines
    0x1d, 0x56, 0x42, 0x00, // GS V 66 0 partial cut
  );

  return {
    bytes: new Uint8Array(bytes),
    usedRaster,
    missingRasterForNonLatin,
  };
}

/**
 * Generates an ESC/POS byte buffer for 80mm thermal printers supporting
 * Web Serial direct output:
 * - `en`, `pt-BR`, `es`: selects WPC1252 (`ESC t 16`) preserving Latin diacritics.
 * - `zh-CN` (or any line outside CP1252): hybrid `GS v 0` horizontal raster bands
 *   (24–64 rows × 72 bytes @ 576 dots / 203 dpi) strictly for non-Latin lines,
 *   keeping ticket code ASCII, native QR (`GS ( k`), feed (`ESC d`) and cut (`GS V`).
 */
export function buildEscPosSenhaBytes(
  payload: ThermalSenhaPayload,
  options?: EscPosBuildOptions,
): Uint8Array {
  return buildEscPosSenhaResult(payload, options).bytes;
}

async function tryWriteWebSerial(
  port: SerialPortLike,
  bytes: Uint8Array,
  baudRate: number,
): Promise<boolean> {
  let openedHere = false;
  if (!port.writable) {
    await port.open({ baudRate });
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
  options?: ThermalPrintOptions,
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
        const built = buildEscPosSenhaResult(payload, options);
        // Never print blank spaces for non-Latin (e.g. CJK) lines when rasterization is unavailable
        if (!built.missingRasterForNonLatin) {
          const baudRate = options?.baudRate ?? THERMAL_DEFAULT_BAUD_RATE;
          const ok = await tryWriteWebSerial(port, built.bytes, baudRate);
          if (ok) {
            return { method: 'web-serial', ok: true };
          }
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
