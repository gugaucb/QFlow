import {
  CSV_UTF8_BOM,
  type EventoSenhaTipo,
  type PassagemEstado,
} from './constants.js';
import { resolveQFlowLocale, type QFlowLocale } from './locale.js';

const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

/**
 * Neutralizes spreadsheet formula injection (CSV Injection) by prefixing `'`
 * before values starting with `=`, `+`, `-`, `@`, `\t`, or `\r`.
 */
export function sanitizarCelulaCsv(valor: string | number | boolean | null | undefined): string {
  if (valor === null || valor === undefined) {
    return '';
  }
  const str = String(valor);
  if (str.length === 0) {
    return '';
  }
  const first = str[0];
  if (first !== undefined && FORMULA_PREFIXES.has(first)) {
    return `'${str}`;
  }
  return str;
}

export function formatarLinhaCsv(
  celulas: ReadonlyArray<string | number | boolean | null | undefined>,
  separador = ';',
): string {
  return celulas
    .map((celula) => {
      const segura = sanitizarCelulaCsv(celula);
      const precisaAspas =
        segura.includes(separador) ||
        segura.includes('"') ||
        segura.includes('\n') ||
        segura.includes('\r');
      if (!precisaAspas) {
        return segura;
      }
      return `"${segura.replaceAll('"', '""')}"`;
    })
    .join(separador);
}

export interface CsvLocaleOptions {
  readonly locale?: QFlowLocale | string | null;
  readonly timeZone?: string;
}

/**
 * Returns the spreadsheet-compatible CSV delimiter for a locale:
 * `;` for `pt-BR` and `es`, `,` for `en` and `zh-CN`.
 * Defaults to `pt-BR` (`;`) for backward compatibility.
 */
export function getCsvDelimiterForLocale(
  locale?: QFlowLocale | string | null,
): ';' | ',' {
  const resolved = locale ? resolveQFlowLocale(locale) : 'pt-BR';
  return resolved === 'pt-BR' || resolved === 'es' ? ';' : ',';
}

export const AUDIT_CSV_HEADERS_BY_LOCALE: Record<QFlowLocale, readonly string[]> = {
  en: [
    'Seq',
    'Timestamp',
    'Service Day',
    'Event',
    'Ticket Code',
    'Queue',
    'Stage',
    'Destination',
    'Counter',
    'Attendant',
    'Reason',
    'Payload JSON',
  ],
  'pt-BR': [
    'Sequência',
    'Data e hora',
    'Data operacional',
    'Evento',
    'Código da senha',
    'Fila',
    'Etapa',
    'Destino',
    'Mesa',
    'Atendente',
    'Motivo',
    'Payload JSON',
  ],
  es: [
    'Secuencia',
    'Fecha y hora',
    'Jornada operativa',
    'Evento',
    'Código de turno',
    'Cola',
    'Etapa',
    'Destino',
    'Puesto',
    'Atendedor',
    'Motivo',
    'Payload JSON',
  ],
  'zh-CN': [
    '序号',
    '时间戳',
    '营业日',
    '事件',
    '号码',
    '队列',
    '环节',
    '去向',
    '窗口',
    '工作人员',
    '原因',
    'JSON数据',
  ],
};

export const AUDIT_EVENT_LABELS_BY_LOCALE: Record<
  QFlowLocale,
  Record<EventoSenhaTipo, string>
> = {
  en: {
    emissao: 'Issued',
    chamada: 'Called',
    rechamada: 'Recalled',
    pulo: 'Skipped',
    reinsercao: 'Re-queued',
    encaminhamento: 'Forwarded',
    reencaminhamento: 'Re-forwarded',
    conclusao: 'Completed',
    expiracao: 'Expired',
    devolucao_pausa: 'Returned on pause',
    troca_atendente: 'Attendant changed',
    encerramento_automatico: 'Auto-closed',
  },
  'pt-BR': {
    emissao: 'Emissão',
    chamada: 'Chamada',
    rechamada: 'Rechamada',
    pulo: 'Pulo',
    reinsercao: 'Reinserção',
    encaminhamento: 'Encaminhamento',
    reencaminhamento: 'Reencaminhamento',
    conclusao: 'Conclusão',
    expiracao: 'Expiração',
    devolucao_pausa: 'Devolução por pausa',
    troca_atendente: 'Troca de atendente',
    encerramento_automatico: 'Encerramento automático',
  },
  es: {
    emissao: 'Emisión',
    chamada: 'Llamada',
    rechamada: 'Rellamada',
    pulo: 'Omitido',
    reinsercao: 'Reinserción',
    encaminhamento: 'Derivación',
    reencaminhamento: 'Rederivación',
    conclusao: 'Finalización',
    expiracao: 'Expiración',
    devolucao_pausa: 'Devuelto por pausa',
    troca_atendente: 'Cambio de atendedor',
    encerramento_automatico: 'Cierre automático',
  },
  'zh-CN': {
    emissao: '已取号',
    chamada: '已叫号',
    rechamada: '重复叫号',
    pulo: '已过号',
    reinsercao: '重新入队',
    encaminhamento: '已转接',
    reencaminhamento: '已重新转接',
    conclusao: '已完成',
    expiracao: '已过期',
    devolucao_pausa: '暂停退回',
    troca_atendente: '更换工作人员',
    encerramento_automatico: '自动结束',
  },
};

export const PASSAGEM_ESTADO_LABELS_BY_LOCALE: Record<
  QFlowLocale,
  Record<PassagemEstado, string>
> = {
  en: {
    esperando: 'Waiting',
    em_atendimento: 'In service',
    concluida: 'Completed',
    pulada: 'Skipped',
    expirada: 'Expired',
  },
  'pt-BR': {
    esperando: 'Esperando',
    em_atendimento: 'Em atendimento',
    concluida: 'Concluída',
    pulada: 'Pulada',
    expirada: 'Expirada',
  },
  es: {
    esperando: 'En espera',
    em_atendimento: 'En atención',
    concluida: 'Completada',
    pulada: 'Omitida',
    expirada: 'Expirada',
  },
  'zh-CN': {
    esperando: '等待中',
    em_atendimento: '办理中',
    concluida: '已完成',
    pulada: '已过号',
    expirada: '已过期',
  },
};

export function getAuditEventLabel(
  tipo: EventoSenhaTipo,
  locale?: QFlowLocale | string | null,
): string {
  const resolved = locale ? resolveQFlowLocale(locale) : 'pt-BR';
  return AUDIT_EVENT_LABELS_BY_LOCALE[resolved][tipo] ?? tipo;
}

export function getPassagemEstadoLabel(
  estado: PassagemEstado,
  locale?: QFlowLocale | string | null,
): string {
  const resolved = locale ? resolveQFlowLocale(locale) : 'pt-BR';
  return PASSAGEM_ESTADO_LABELS_BY_LOCALE[resolved][estado] ?? estado;
}

/**
 * Formats an audit timestamp according to the exporting locale while strictly
 * preserving the Unit's operational timezone.
 */
export function formatarDataCsv(
  valor: Date | string,
  options: CsvLocaleOptions = {},
): string {
  const date = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(date.getTime())) {
    return typeof valor === 'string' ? valor : '';
  }
  const resolved = options.locale ? resolveQFlowLocale(options.locale) : 'pt-BR';
  const timeZone = options.timeZone || 'UTC';
  try {
    return new Intl.DateTimeFormat(resolved, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(resolved, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZone: 'UTC',
    }).format(date);
  }
}

export interface AuditCsvRowInput {
  readonly seq: number;
  readonly criado_em: Date | string;
  readonly data_operacional: string;
  readonly tipo: EventoSenhaTipo;
  readonly senha_codigo: string;
  readonly fila_nome: string;
  readonly etapa_nome?: string | null;
  readonly destino_nome?: string | null;
  readonly mesa_nome?: string | null;
  readonly atendente_nome?: string | null;
  readonly motivo?: string | null;
  readonly payload_json: string;
}

/**
 * Builds the UTF-8 BOM + localized header line for the audit CSV export.
 */
export function formatarCabecalhoAuditoriaCsv(
  options: CsvLocaleOptions = {},
): string {
  const resolved = options.locale ? resolveQFlowLocale(options.locale) : 'pt-BR';
  const delimiter = getCsvDelimiterForLocale(resolved);
  return (
    CSV_UTF8_BOM +
    formatarLinhaCsv(AUDIT_CSV_HEADERS_BY_LOCALE[resolved], delimiter)
  );
}

/**
 * Formats a single audit CSV data line with localized event label, localized
 * timestamp (preserving Unit timezone), locale delimiter, and formula sanitization.
 */
export function formatarLinhaAuditoriaCsv(
  row: AuditCsvRowInput,
  options: CsvLocaleOptions = {},
): string {
  const resolved = options.locale ? resolveQFlowLocale(options.locale) : 'pt-BR';
  const delimiter = getCsvDelimiterForLocale(resolved);
  return formatarLinhaCsv(
    [
      row.seq,
      formatarDataCsv(row.criado_em, { locale: resolved, ...(options.timeZone ? { timeZone: options.timeZone } : {}) }),
      row.data_operacional,
      getAuditEventLabel(row.tipo, resolved),
      row.senha_codigo,
      row.fila_nome,
      row.etapa_nome ?? '',
      row.destino_nome ?? '',
      row.mesa_nome ?? '',
      row.atendente_nome ?? '',
      row.motivo ?? '',
      row.payload_json,
    ],
    delimiter,
  );
}

/**
 * Formats a complete audit CSV payload (UTF-8 BOM + header + rows).
 */
export function formatarCsvAuditoria(
  rows: readonly AuditCsvRowInput[],
  options: CsvLocaleOptions = {},
): string {
  const lines = [
    formatarCabecalhoAuditoriaCsv(options),
    ...rows.map((row) => formatarLinhaAuditoriaCsv(row, options)),
  ];
  return `${lines.join('\n')}\n`;
}
