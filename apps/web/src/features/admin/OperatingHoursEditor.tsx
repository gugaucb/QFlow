import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  DIAS_SEMANA_ORDEM_UI,
  MAX_PERIODOS_POR_DIA,
  createDefaultHorariosFuncionamento,
  parseHoraMinuto,
  validateHorariosFuncionamento,
  type DiaSemanaKey,
  type HorariosFuncionamentoPorDia,
  type PeriodoFuncionamento,
} from '@qflow/domain';
import { EditorialSwitch } from './AdminPrimitives.js';

export interface OperatingHoursEditorProps {
  value: HorariosFuncionamentoPorDia | null;
  onChange: (next: HorariosFuncionamentoPorDia | null) => void;
  disabled?: boolean;
  idPrefix?: string;
}

function minutesToHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMinutes));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function suggestNextPeriod(
  existing: readonly PeriodoFuncionamento[],
): PeriodoFuncionamento {
  if (existing.length === 0) {
    return { inicio: '08:00', fim: '12:00' };
  }
  const last = existing[existing.length - 1]!;
  if (last.fim === '12:00') {
    return { inicio: '14:00', fim: '18:00' };
  }
  const lastFimMin = parseHoraMinuto(last.fim) ?? 12 * 60;
  const startMin = Math.min(lastFimMin + 60, 22 * 60);
  const endMin = Math.min(startMin + 240, 23 * 60 + 30);
  if (endMin <= startMin) {
    return { inicio: '22:00', fim: '23:59' };
  }
  return {
    inicio: minutesToHhmm(startMin),
    fim: minutesToHhmm(endMin),
  };
}

export function OperatingHoursEditor({
  value,
  onChange,
  disabled = false,
  idPrefix = 'operating-hours',
}: OperatingHoursEditorProps) {
  const { t } = useTranslation('admin');
  const validation = value ? validateHorariosFuncionamento(value) : null;
  const summary = value
    ? (() => {
        const groups: Array<{ startDia: DiaSemanaKey; endDia: DiaSemanaKey; text: string }> = [];
        for (const dia of DIAS_SEMANA_ORDEM_UI) {
          const periods = [...(value[dia] ?? [])].sort((a, b) => a.inicio.localeCompare(b.inicio));
          if (periods.length === 0) continue;
          const text = periods.map((p) => `${p.inicio}–${p.fim}`).join(', ');
          const prev = groups[groups.length - 1];
          if (
            prev &&
            prev.text === text &&
            DIAS_SEMANA_ORDEM_UI.indexOf(prev.endDia) + 1 === DIAS_SEMANA_ORDEM_UI.indexOf(dia)
          ) {
            prev.endDia = dia;
          } else {
            groups.push({ startDia: dia, endDia: dia, text });
          }
        }
        if (groups.length === 0) return t('operatingHours.closed');
        return groups
          .map((g) => {
            const label =
              g.startDia === g.endDia
                ? t(`weekdaysShort.${g.startDia}`)
                : `${t(`weekdaysShort.${g.startDia}`)}–${t(`weekdaysShort.${g.endDia}`)}`;
            return `${label}: ${g.text}`;
          })
          .join(' · ');
      })()
    : '';

  function handleToggleEnabled(enabled: boolean) {
    if (enabled) {
      onChange(createDefaultHorariosFuncionamento());
    } else {
      onChange(null);
    }
  }

  function updateDay(dia: DiaSemanaKey, periods: readonly PeriodoFuncionamento[]) {
    if (!value) return;
    onChange({
      ...value,
      [dia]: periods,
    });
  }

  function handleToggleDay(dia: DiaSemanaKey, open: boolean) {
    if (!value) return;
    if (open) {
      updateDay(dia, [
        { inicio: '08:00', fim: '12:00' },
        { inicio: '14:00', fim: '18:00' },
      ]);
    } else {
      updateDay(dia, []);
    }
  }

  function handlePeriodChange(
    dia: DiaSemanaKey,
    index: number,
    field: 'inicio' | 'fim',
    nextVal: string,
  ) {
    if (!value) return;
    const current = value[dia];
    const updated = current.map((p, idx) =>
      idx === index ? { ...p, [field]: nextVal } : p,
    );
    updateDay(dia, updated);
  }

  function handleAddPeriod(dia: DiaSemanaKey) {
    if (!value) return;
    const current = value[dia];
    if (current.length >= MAX_PERIODOS_POR_DIA) return;
    updateDay(dia, [...current, suggestNextPeriod(current)]);
  }

  function handleRemovePeriod(dia: DiaSemanaKey, index: number) {
    if (!value) return;
    const current = value[dia];
    updateDay(
      dia,
      current.filter((_, idx) => idx !== index),
    );
  }

  function handleCopyMondayToWeekdays() {
    if (!value) return;
    const segPeriods = value.seg.map((p) => ({ ...p }));
    onChange({
      ...value,
      ter: segPeriods.map((p) => ({ ...p })),
      qua: segPeriods.map((p) => ({ ...p })),
      qui: segPeriods.map((p) => ({ ...p })),
      sex: segPeriods.map((p) => ({ ...p })),
    });
  }

  return (
    <div
      data-testid="operating-hours-editor"
      className="rounded-2xl border border-[var(--qf-border)] bg-[var(--qf-surface-recessed)] p-4"
    >
      <EditorialSwitch
        id={`${idPrefix}-toggle`}
        checked={value !== null}
        onChange={handleToggleEnabled}
        disabled={disabled}
        label={t('operatingHours.toggleLabel')}
        description={t('operatingHours.toggleDescription')}
      />

      {value ? (
        <div className="mt-3 space-y-3 border-t border-[var(--qf-border)] pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--qf-text-body-sm)]">
            <span className="text-[var(--qf-ink-muted)]">
              {t('operatingHours.summaryLabel')}{' '}
              <strong className="font-semibold text-[var(--qf-ink)]">
                {summary}
              </strong>
            </span>
          </div>

          {validation && !validation.ok ? (
            <div
              role="alert"
              className="rounded-xl border border-[var(--qf-error)] bg-[var(--qf-error-container)] px-3 py-2 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
            >
              {validation.error}
            </div>
          ) : null}

          <div className="space-y-2.5">
            {DIAS_SEMANA_ORDEM_UI.map((dia) => {
              const periods = value[dia];
              const isOpen = periods.length > 0;
              const label = t(`weekdays.${dia}`);

              return (
                <div
                  key={dia}
                  data-testid={`operating-hours-day-${dia}`}
                  className="rounded-xl border border-[var(--qf-border)] bg-[var(--qf-surface)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isOpen}
                        disabled={disabled}
                        aria-label={t('operatingHours.activateDayAria', { day: label })}
                        onChange={(e) => handleToggleDay(dia, e.target.checked)}
                        className="h-4 w-4 accent-[var(--qf-primary)]"
                      />
                      <span className="text-[length:var(--qf-text-body-sm)] font-bold text-[var(--qf-ink)]">
                        {label}
                      </span>
                      <span className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                        {isOpen
                          ? t('operatingHours.periodCount', { count: periods.length })
                          : t('operatingHours.closed')}
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center gap-2">
                      {dia === 'seg' && isOpen ? (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={handleCopyMondayToWeekdays}
                          className="rounded-lg border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-2.5 py-1 text-[12px] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)] disabled:opacity-50"
                        >
                          {t('operatingHours.copyMonToWeekdays')}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={disabled || periods.length >= MAX_PERIODOS_POR_DIA}
                        aria-label={t('operatingHours.addPeriodAria', { day: label })}
                        onClick={() => handleAddPeriod(dia)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-2.5 py-1 text-[12px] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)] disabled:opacity-50"
                      >
                        <Plus size={14} strokeWidth={2.25} aria-hidden="true" />
                        <span>{t('operatingHours.addPeriod')}</span>
                      </button>
                    </div>
                  </div>

                  {isOpen ? (
                    <div className="mt-2.5 flex flex-col gap-2">
                      {periods.map((periodo, idx) => (
                        <div
                          key={`${dia}-${idx}`}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <span className="w-20 text-[12px] font-medium text-[var(--qf-ink-muted)]">
                            {t('operatingHours.periodIndex', { index: idx + 1 })}
                          </span>
                          <input
                            type="time"
                            required
                            disabled={disabled}
                            aria-label={t('operatingHours.startAria', { day: label, index: idx + 1 })}
                            value={periodo.inicio}
                            onChange={(e) =>
                              handlePeriodChange(dia, idx, 'inicio', e.target.value)
                            }
                            className="qf-mono min-h-[36px] rounded-lg border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-2.5 py-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
                          />
                          <span className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                            {t('operatingHours.to')}
                          </span>
                          <input
                            type="time"
                            required
                            disabled={disabled}
                            aria-label={t('operatingHours.endAria', { day: label, index: idx + 1 })}
                            value={periodo.fim}
                            onChange={(e) =>
                              handlePeriodChange(dia, idx, 'fim', e.target.value)
                            }
                            className="qf-mono min-h-[36px] rounded-lg border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-2.5 py-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
                          />
                          <button
                            type="button"
                            disabled={disabled}
                            aria-label={t('operatingHours.removeAria', { index: idx + 1, day: label })}
                            onClick={() => handleRemovePeriod(dia, idx)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--qf-border)] text-[var(--qf-ink-muted)] cursor-pointer hover:border-[var(--qf-error)] hover:text-[var(--qf-error)] disabled:opacity-50"
                          >
                            <Trash2 size={14} strokeWidth={2.25} aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
