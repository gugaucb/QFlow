import { describe, expect, it } from 'vitest';
import {
  avaliarHorarioFuncionamento,
  createDefaultHorariosFuncionamento,
  formatHorariosFuncionamentoResumo,
  formatProximoRetorno,
  parseHoraMinuto,
  validateHorariosFuncionamento,
  type HorariosFuncionamentoPorDia,
} from '../src/operating-hours.js';

describe('operating-hours domain logic', () => {
  it('parses HH:MM bounds and validates multi-period schedules', () => {
    expect(parseHoraMinuto('08:00')).toBe(480);
    expect(parseHoraMinuto('23:59')).toBe(1439);
    expect(parseHoraMinuto('24:00')).toBeNull();
    expect(parseHoraMinuto('8:00')).toBeNull();

    const defaults = createDefaultHorariosFuncionamento();
    const validResult = validateHorariosFuncionamento({
      ...defaults,
      seg: [
        { inicio: '14:00', fim: '18:00' },
        { inicio: '08:00', fim: '12:00' },
      ],
      ter: [
        { inicio: '08:00', fim: '12:00' },
        { inicio: '12:00', fim: '16:00' }, // touching interval is valid
      ],
    });
    expect(validResult.ok).toBe(true);
    if (validResult.ok) {
      expect(validResult.normalized.seg).toEqual([
        { inicio: '08:00', fim: '12:00' },
        { inicio: '14:00', fim: '18:00' },
      ]);
    }

    const inverted = validateHorariosFuncionamento({
      ...defaults,
      qua: [{ inicio: '12:00', fim: '12:00' }],
    });
    expect(inverted.ok).toBe(false);

    const overlapping = validateHorariosFuncionamento({
      ...defaults,
      qui: [
        { inicio: '08:00', fim: '13:00' },
        { inicio: '12:30', fim: '17:00' },
      ],
    });
    expect(overlapping.ok).toBe(false);

    const tooMany = validateHorariosFuncionamento({
      ...defaults,
      sex: [
        { inicio: '08:00', fim: '09:00' },
        { inicio: '09:00', fim: '10:00' },
        { inicio: '10:00', fim: '11:00' },
        { inicio: '11:00', fim: '12:00' },
        { inicio: '13:00', fim: '14:00' },
        { inicio: '14:00', fim: '15:00' },
        { inicio: '15:00', fim: '16:00' },
      ],
    });
    expect(tooMany.ok).toBe(false);
  });

  it('evaluates split-shift periods, lunch breaks, exact boundaries, and weekend rollover in unit timezone', () => {
    const horarios = createDefaultHorariosFuncionamento();
    // 2026-12-14 is Monday; America/Sao_Paulo is UTC-3

    // 08:00 BRT = 11:00 UTC -> inside first period
    const at0800 = avaliarHorarioFuncionamento(
      horarios,
      'America/Sao_Paulo',
      Date.parse('2026-12-14T11:00:00.000Z'),
    );
    expect(at0800.configurado).toBe(true);
    expect(at0800.dentroHorario).toBe(true);
    expect(at0800.periodoAtual).toEqual({ inicio: '08:00', fim: '12:00' });

    // 12:00 BRT = 15:00 UTC -> half-open [08:00, 12:00) is closed; next period today 14:00
    const at1200 = avaliarHorarioFuncionamento(
      horarios,
      'America/Sao_Paulo',
      Date.parse('2026-12-14T15:00:00.000Z'),
    );
    expect(at1200.dentroHorario).toBe(false);
    expect(formatProximoRetorno(at1200.proximoPeriodo)).toBe(
      'Retornamos hoje às 14:00.',
    );

    // 14:00 BRT = 17:00 UTC -> inside second period
    const at1400 = avaliarHorarioFuncionamento(
      horarios,
      'America/Sao_Paulo',
      Date.parse('2026-12-14T17:00:00.000Z'),
    );
    expect(at1400.dentroHorario).toBe(true);
    expect(at1400.periodoAtual).toEqual({ inicio: '14:00', fim: '18:00' });

    // 18:00 BRT = 21:00 UTC -> closed; next period is tomorrow (Tuesday) 08:00
    const at1800 = avaliarHorarioFuncionamento(
      horarios,
      'America/Sao_Paulo',
      Date.parse('2026-12-14T21:00:00.000Z'),
    );
    expect(at1800.dentroHorario).toBe(false);
    expect(formatProximoRetorno(at1800.proximoPeriodo)).toBe(
      'Retornamos amanhã às 08:00.',
    );

    // Same instant 11:00 UTC is 07:00 in America/Manaus (UTC-4) -> still closed until 08:00
    const manausAt1100Utc = avaliarHorarioFuncionamento(
      horarios,
      'America/Manaus',
      Date.parse('2026-12-14T11:00:00.000Z'),
    );
    expect(manausAt1100Utc.dentroHorario).toBe(false);
    expect(formatProximoRetorno(manausAt1100Utc.proximoPeriodo)).toBe(
      'Retornamos hoje às 08:00.',
    );

    // Friday 2026-12-18 19:00 BRT -> closed until Monday 08:00
    const fridayNight = avaliarHorarioFuncionamento(
      horarios,
      'America/Sao_Paulo',
      Date.parse('2026-12-18T22:00:00.000Z'),
    );
    expect(fridayNight.dentroHorario).toBe(false);
    expect(formatProximoRetorno(fridayNight.proximoPeriodo)).toBe(
      'Retornamos na segunda-feira às 08:00.',
    );

    // Null schedule means unconfigured (always open)
    const unconfigured = avaliarHorarioFuncionamento(
      null,
      'America/Sao_Paulo',
      Date.parse('2026-12-14T22:00:00.000Z'),
    );
    expect(unconfigured).toEqual({
      configurado: false,
      dentroHorario: true,
      periodoAtual: null,
      proximoPeriodo: null,
    });
  });

  it('formats consecutive identical days into a compact summary', () => {
    const defaults = createDefaultHorariosFuncionamento();
    expect(formatHorariosFuncionamentoResumo(defaults)).toBe(
      'Seg–Sex: 08:00–12:00 e 14:00–18:00',
    );

    const withSaturday: HorariosFuncionamentoPorDia = {
      ...defaults,
      sab: [{ inicio: '08:00', fim: '12:00' }],
    };
    expect(formatHorariosFuncionamentoResumo(withSaturday)).toBe(
      'Seg–Sex: 08:00–12:00 e 14:00–18:00 · Sáb: 08:00–12:00',
    );

    const allClosed: HorariosFuncionamentoPorDia = {
      dom: [],
      seg: [],
      ter: [],
      qua: [],
      qui: [],
      sex: [],
      sab: [],
    };
    expect(formatHorariosFuncionamentoResumo(allClosed)).toBe('Fechado');
  });
});
