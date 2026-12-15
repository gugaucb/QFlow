export const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'] as const;
export type DiaSemanaKey = (typeof DIAS_SEMANA)[number];

export const DIAS_SEMANA_ORDEM_UI = [
  'seg',
  'ter',
  'qua',
  'qui',
  'sex',
  'sab',
  'dom',
] as const;

export const DIA_SEMANA_LABELS: Record<DiaSemanaKey, string> = {
  dom: 'Domingo',
  seg: 'Segunda-feira',
  ter: 'Terça-feira',
  qua: 'Quarta-feira',
  qui: 'Quinta-feira',
  sex: 'Sexta-feira',
  sab: 'Sábado',
};

export const DIA_SEMANA_SHORT_LABELS: Record<DiaSemanaKey, string> = {
  dom: 'Dom',
  seg: 'Seg',
  ter: 'Ter',
  qua: 'Qua',
  qui: 'Qui',
  sex: 'Sex',
  sab: 'Sáb',
};

export const DIA_SEMANA_COM_ARTIGO: Record<DiaSemanaKey, string> = {
  dom: 'no domingo',
  seg: 'na segunda-feira',
  ter: 'na terça-feira',
  qua: 'na quarta-feira',
  qui: 'na quinta-feira',
  sex: 'na sexta-feira',
  sab: 'no sábado',
};

export const MAX_PERIODOS_POR_DIA = 6;

export interface PeriodoFuncionamento {
  readonly inicio: string;
  readonly fim: string;
}

export type HorariosFuncionamentoPorDia = Record<
  DiaSemanaKey,
  readonly PeriodoFuncionamento[]
>;

export interface ProximoPeriodoFuncionamento {
  readonly dia: DiaSemanaKey;
  readonly offsetDias: number;
  readonly periodo: PeriodoFuncionamento;
}

export interface AvaliacaoHorarioFuncionamento {
  readonly configurado: boolean;
  readonly dentroHorario: boolean;
  readonly periodoAtual: PeriodoFuncionamento | null;
  readonly proximoPeriodo: ProximoPeriodoFuncionamento | null;
}

const HORA_MINUTO_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const EN_US_WEEKDAY_TO_KEY: Record<string, DiaSemanaKey> = {
  Sun: 'dom',
  Mon: 'seg',
  Tue: 'ter',
  Wed: 'qua',
  Thu: 'qui',
  Fri: 'sex',
  Sat: 'sab',
};

/**
 * Creates a default Monday-Friday split-shift operating schedule
 * (`08:00–12:00` and `14:00–18:00`, closed Saturday/Sunday).
 */
export function createDefaultHorariosFuncionamento(): HorariosFuncionamentoPorDia {
  const weekdayPeriods: readonly PeriodoFuncionamento[] = [
    { inicio: '08:00', fim: '12:00' },
    { inicio: '14:00', fim: '18:00' },
  ];
  return {
    dom: [],
    seg: weekdayPeriods.map((p) => ({ ...p })),
    ter: weekdayPeriods.map((p) => ({ ...p })),
    qua: weekdayPeriods.map((p) => ({ ...p })),
    qui: weekdayPeriods.map((p) => ({ ...p })),
    sex: weekdayPeriods.map((p) => ({ ...p })),
    sab: [],
  };
}

/**
 * Parses a strict `HH:MM` (00:00–23:59) string into minutes since midnight.
 */
export function parseHoraMinuto(hhmm: string): number | null {
  if (!HORA_MINUTO_REGEX.test(hhmm)) {
    return null;
  }
  const [hh, mm] = hhmm.split(':');
  return Number(hh) * 60 + Number(mm);
}

/**
 * Validates and normalizes (sorts chronologically per day) a weekly multi-period
 * operating schedule, rejecting invalid formats, inverted bounds, and overlaps.
 */
export function validateHorariosFuncionamento(
  horarios: HorariosFuncionamentoPorDia,
):
  | { readonly ok: true; readonly normalized: HorariosFuncionamentoPorDia }
  | { readonly ok: false; readonly error: string } {
  const normalized = {} as Record<DiaSemanaKey, PeriodoFuncionamento[]>;

  for (const dia of DIAS_SEMANA) {
    const rawList = horarios[dia];
    if (!Array.isArray(rawList)) {
      return {
        ok: false,
        error: `Lista de períodos inválida para ${DIA_SEMANA_LABELS[dia]}.`,
      };
    }
    if (rawList.length > MAX_PERIODOS_POR_DIA) {
      return {
        ok: false,
        error: `${DIA_SEMANA_LABELS[dia]} excede o máximo de ${MAX_PERIODOS_POR_DIA} períodos.`,
      };
    }

    const parsedList: Array<{
      inicio: string;
      fim: string;
      inicioMin: number;
      fimMin: number;
    }> = [];

    for (const periodo of rawList) {
      if (
        !periodo ||
        typeof periodo.inicio !== 'string' ||
        typeof periodo.fim !== 'string'
      ) {
        return {
          ok: false,
          error: `Período inválido em ${DIA_SEMANA_LABELS[dia]}.`,
        };
      }
      const inicioMin = parseHoraMinuto(periodo.inicio);
      const fimMin = parseHoraMinuto(periodo.fim);
      if (inicioMin === null || fimMin === null) {
        return {
          ok: false,
          error: `Horário inválido em ${DIA_SEMANA_LABELS[dia]} (use HH:MM).`,
        };
      }
      if (fimMin <= inicioMin) {
        return {
          ok: false,
          error: `Em ${DIA_SEMANA_LABELS[dia]}, o horário de fim (${periodo.fim}) deve ser maior que o início (${periodo.inicio}).`,
        };
      }
      parsedList.push({
        inicio: periodo.inicio,
        fim: periodo.fim,
        inicioMin,
        fimMin,
      });
    }

    parsedList.sort((a, b) => a.inicioMin - b.inicioMin);

    for (let i = 1; i < parsedList.length; i++) {
      const prev = parsedList[i - 1]!;
      const curr = parsedList[i]!;
      if (prev.fimMin > curr.inicioMin) {
        return {
          ok: false,
          error: `Períodos sobrepostos em ${DIA_SEMANA_LABELS[dia]} (${prev.inicio}–${prev.fim} e ${curr.inicio}–${curr.fim}).`,
        };
      }
    }

    normalized[dia] = parsedList.map(({ inicio, fim }) => ({ inicio, fim }));
  }

  return { ok: true, normalized };
}

function getLocalWeekdayAndMinutes(
  timezone: string,
  nowMs: number,
): { readonly diaIndex: number; readonly minutes: number } {
  const instant = new Date(Number.isFinite(nowMs) ? nowMs : Date.now());
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'America/Sao_Paulo',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }

  const parts = formatter.formatToParts(instant);
  const weekdayRaw = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const diaKey = EN_US_WEEKDAY_TO_KEY[weekdayRaw] ?? 'seg';
  const diaIndex = DIAS_SEMANA.indexOf(diaKey);

  return {
    diaIndex: diaIndex >= 0 ? diaIndex : 1,
    minutes: hour * 60 + minute,
  };
}

/**
 * Evaluates whether `nowMs` (in the unit's local `timezone`) falls inside any
 * configured half-open `[inicio, fim)` period, and identifies the next period
 * if currently closed.
 */
export function avaliarHorarioFuncionamento(
  horarios: HorariosFuncionamentoPorDia | null | undefined,
  timezone: string,
  nowMs: number = Date.now(),
): AvaliacaoHorarioFuncionamento {
  if (!horarios) {
    return {
      configurado: false,
      dentroHorario: true,
      periodoAtual: null,
      proximoPeriodo: null,
    };
  }

  const { diaIndex, minutes } = getLocalWeekdayAndMinutes(timezone, nowMs);
  const todayKey = DIAS_SEMANA[diaIndex]!;
  const todayPeriods = [...(horarios[todayKey] ?? [])].sort((a, b) => {
    const aMin = parseHoraMinuto(a.inicio) ?? 0;
    const bMin = parseHoraMinuto(b.inicio) ?? 0;
    return aMin - bMin;
  });

  for (const periodo of todayPeriods) {
    const inicioMin = parseHoraMinuto(periodo.inicio);
    const fimMin = parseHoraMinuto(periodo.fim);
    if (inicioMin !== null && fimMin !== null && minutes >= inicioMin && minutes < fimMin) {
      return {
        configurado: true,
        dentroHorario: true,
        periodoAtual: periodo,
        proximoPeriodo: null,
      };
    }
  }

  for (const periodo of todayPeriods) {
    const inicioMin = parseHoraMinuto(periodo.inicio);
    if (inicioMin !== null && inicioMin > minutes) {
      return {
        configurado: true,
        dentroHorario: false,
        periodoAtual: null,
        proximoPeriodo: {
          dia: todayKey,
          offsetDias: 0,
          periodo,
        },
      };
    }
  }

  for (let offset = 1; offset <= 7; offset++) {
    const candidateKey = DIAS_SEMANA[(diaIndex + offset) % 7]!;
    const candidatePeriods = [...(horarios[candidateKey] ?? [])].sort((a, b) => {
      const aMin = parseHoraMinuto(a.inicio) ?? 0;
      const bMin = parseHoraMinuto(b.inicio) ?? 0;
      return aMin - bMin;
    });
    if (candidatePeriods.length > 0) {
      return {
        configurado: true,
        dentroHorario: false,
        periodoAtual: null,
        proximoPeriodo: {
          dia: candidateKey,
          offsetDias: offset,
          periodo: candidatePeriods[0]!,
        },
      };
    }
  }

  return {
    configurado: true,
    dentroHorario: false,
    periodoAtual: null,
    proximoPeriodo: null,
  };
}

/**
 * Formats the next opening period for user-facing out-of-hours messages.
 */
export function formatProximoRetorno(
  proximo: ProximoPeriodoFuncionamento | null,
): string {
  if (!proximo) {
    return 'Nenhum próximo horário de atendimento configurado.';
  }
  if (proximo.offsetDias === 0) {
    return `Retornamos hoje às ${proximo.periodo.inicio}.`;
  }
  if (proximo.offsetDias === 1) {
    return `Retornamos amanhã às ${proximo.periodo.inicio}.`;
  }
  return `Retornamos ${DIA_SEMANA_COM_ARTIGO[proximo.dia]} às ${proximo.periodo.inicio}.`;
}

function serializeDayPeriods(periods: readonly PeriodoFuncionamento[]): string {
  if (periods.length === 0) {
    return '';
  }
  return periods.map((p) => `${p.inicio}–${p.fim}`).join(' e ');
}

/**
 * Formats a compact human-readable summary (<= 240 chars) grouping consecutive
 * days in Mon–Sun order that share identical periods.
 */
export function formatHorariosFuncionamentoResumo(
  horarios: HorariosFuncionamentoPorDia | null | undefined,
): string {
  if (!horarios) {
    return '';
  }

  const groups: Array<{
    startDia: DiaSemanaKey;
    endDia: DiaSemanaKey;
    scheduleText: string;
  }> = [];

  for (const dia of DIAS_SEMANA_ORDEM_UI) {
    const periods = [...(horarios[dia] ?? [])].sort((a, b) =>
      a.inicio.localeCompare(b.inicio),
    );
    const scheduleText = serializeDayPeriods(periods);
    if (!scheduleText) {
      continue;
    }
    const prev = groups[groups.length - 1];
    if (
      prev &&
      prev.scheduleText === scheduleText &&
      DIAS_SEMANA_ORDEM_UI.indexOf(prev.endDia) + 1 ===
        DIAS_SEMANA_ORDEM_UI.indexOf(dia)
    ) {
      prev.endDia = dia;
    } else {
      groups.push({ startDia: dia, endDia: dia, scheduleText });
    }
  }

  if (groups.length === 0) {
    return 'Fechado';
  }

  const formatted = groups
    .map((g) => {
      const label =
        g.startDia === g.endDia
          ? DIA_SEMANA_SHORT_LABELS[g.startDia]
          : `${DIA_SEMANA_SHORT_LABELS[g.startDia]}–${DIA_SEMANA_SHORT_LABELS[g.endDia]}`;
      return `${label}: ${g.scheduleText}`;
    })
    .join(' · ');

  return formatted.length <= 240 ? formatted : `${formatted.slice(0, 237)}...`;
}
