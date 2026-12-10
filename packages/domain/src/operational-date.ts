import { DomainError } from './errors.js';

const HORA_VIRADA_REGEX = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;

function parseHoraViradaSegundos(horaVirada: string): number {
  const match = HORA_VIRADA_REGEX.exec(horaVirada);
  if (!match) {
    throw new DomainError('VALIDATION_ERROR', 'Formato invalido para hora_virada_expediente.', {
      hora_virada_expediente: horaVirada,
    });
  }
  const horas = Number(match[1]);
  const minutos = Number(match[2]);
  const segundos = Number(match[3] ?? '0');

  if (horas > 23 || minutos > 59 || segundos > 59) {
    throw new DomainError('VALIDATION_ERROR', 'Hora de virada fora do intervalo valido.', {
      hora_virada_expediente: horaVirada,
    });
  }
  return horas * 3600 + minutos * 60 + segundos;
}

/**
 * Computes `((NOW() AT TIME ZONE timezone) - hora_virada_expediente::interval)::date`
 * in pure TypeScript without mutating host timezone assumptions.
 */
export function calcularDataOperacional(
  serverNowIso: string,
  timezone: string,
  horaViradaExpediente = '00:00',
): string {
  const instant = new Date(serverNowIso);
  if (Number.isNaN(instant.getTime())) {
    throw new DomainError('VALIDATION_ERROR', 'Timestamp server_now invalido.', {
      server_now: serverNowIso,
    });
  }

  const viradaSegundos = parseHoraViradaSegundos(horaViradaExpediente);

  let parts: Intl.DateTimeFormatPart[];
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    parts = formatter.formatToParts(instant);
  } catch {
    throw new DomainError('VALIDATION_ERROR', `Timezone invalido: ${timezone}.`, { timezone });
  }

  const getPart = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type)?.value;
    return Number(found ?? '0');
  };

  const year = getPart('year');
  const month = getPart('month');
  const day = getPart('day');
  const hour = getPart('hour');
  const minute = getPart('minute');
  const second = getPart('second');

  const localSegundos = hour * 3600 + minute * 60 + second;
  const calendarUtc = new Date(Date.UTC(year, month - 1, day));

  if (localSegundos < viradaSegundos) {
    calendarUtc.setUTCDate(calendarUtc.getUTCDate() - 1);
  }

  const y = String(calendarUtc.getUTCFullYear()).padStart(4, '0');
  const m = String(calendarUtc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(calendarUtc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
