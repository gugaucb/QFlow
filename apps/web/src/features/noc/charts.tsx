import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { resolveQFlowLocale } from '@qflow/domain';
import { formatNumber } from '../../i18n/index.js';
import {
  formatNocDuration,
  type NocFilaDistributionSlice,
  type NocHourlyPoint,
  type NocTmaByMesaResult,
} from './noc-state.js';

export interface NocChartsProps {
  hourlySeries: readonly NocHourlyPoint[];
  filaDistribution: readonly NocFilaDistributionSlice[];
  tmaByMesa: NocTmaByMesaResult;
}

const CHART_HEIGHT = 220;
const FALLBACK_CHART_WIDTH = 360;

function MeasuredChartBox({
  children,
}: {
  children: (width: number, height: number) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(FALLBACK_CHART_WIDTH);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const measured = Math.floor(el.clientWidth);
      if (measured > 0) {
        setWidth(measured);
      }
    };

    updateWidth();

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  return (
    <div ref={containerRef} className="w-full min-w-0">
      {children(width, CHART_HEIGHT)}
    </div>
  );
}

const DARK_TOOLTIP_STYLE = {
  backgroundColor: '#09090b',
  border: '1px solid #3f3f46',
  borderRadius: '12px',
  color: '#f5f6f8',
  fontSize: '13.5px',
  fontFamily: 'var(--qf-font-sans)',
} as const;

const DARK_TOOLTIP_ITEM_STYLE = {
  color: '#f5f6f8',
  fontSize: '13.5px',
  fontVariantNumeric: 'tabular-nums',
} as const;

/**
 * Three real Recharts analytics panels locked to Dark AAA swatches:
 * 1. Entradas vs. concluídos por hora
 * 2. Distribuição por filas (Donut without "Ocioso")
 * 3. TMA por mesa (with Etapa average & optional meta_tma_minutos, never SLA)
 */
export function NocCharts({
  hourlySeries,
  filaDistribution,
  tmaByMesa,
}: NocChartsProps) {
  const { t, i18n } = useTranslation('noc');
  const activeLocale = resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);
  const nocT = (key: string, options?: Record<string, unknown>) =>
    String(t(key as never, options as never));
  const mediaMinutos =
    tmaByMesa.mediaEtapaSegundos !== null
      ? Number((tmaByMesa.mediaEtapaSegundos / 60).toFixed(2))
      : null;

  return (
    <section
      aria-label={t('charts.ariaLabel')}
      className="@container grid grid-cols-1 gap-4 @4xl:grid-cols-3"
    >
      {/* 1. Entries vs. completed per hour */}
      <article
        data-testid="noc-chart-hourly"
        className="flex flex-col rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-5 md:p-6"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-[length:var(--qf-text-body-lg)] font-semibold tracking-[-0.01em] text-[var(--qf-ink)]">
            {t('charts.hourly.title')}
          </h2>
        </div>
        <div className="mt-1 flex items-center gap-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm bg-[#93c5fd]"
              aria-hidden="true"
            />
            {t('charts.hourly.entries')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm bg-[#34d399]"
              aria-hidden="true"
            />
            {t('charts.hourly.completed')}
          </span>
        </div>

        <div className="mt-4 flex-1">
          {hourlySeries.length === 0 ? (
            <p className="py-12 text-center text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('charts.hourly.empty')}
            </p>
          ) : (
            <MeasuredChartBox>
              {(width, height) => (
                <BarChart
                  width={width}
                  height={height}
                  data={[...hourlySeries]}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                >
                  <CartesianGrid
                    stroke="#27272a"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="hora"
                    stroke="#3f3f46"
                    tick={{ fill: '#a1a7b3', fontSize: 13.5 }}
                  />
                  <YAxis
                    allowDecimals={false}
                    stroke="#3f3f46"
                    tick={{ fill: '#a1a7b3', fontSize: 13.5 }}
                  />
                  <Tooltip
                    contentStyle={DARK_TOOLTIP_STYLE}
                    itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                    cursor={{ fill: 'rgba(255, 255, 255, 0.04)' }}
                  />
                  <Bar
                    dataKey="entradas"
                    name={t('charts.hourly.entries')}
                    fill="#93c5fd"
                    radius={[6, 6, 0, 0]}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="concluidas"
                    name={t('charts.hourly.completed')}
                    fill="#34d399"
                    radius={[6, 6, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              )}
            </MeasuredChartBox>
          )}
        </div>
      </article>

      {/* 2. Queue distribution */}
      <article
        data-testid="noc-chart-filas"
        className="flex flex-col rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-5 md:p-6"
      >
        <h2 className="text-[length:var(--qf-text-body-lg)] font-semibold tracking-[-0.01em] text-[var(--qf-ink)]">
          {t('charts.queues.title')}
        </h2>
        <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
          {t('charts.queues.subtitle')}
        </p>

        <div className="mt-4 flex-1">
          {filaDistribution.length === 0 ? (
            <p className="py-12 text-center text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('charts.queues.empty')}
            </p>
          ) : (
            <>
              <MeasuredChartBox>
                {(width, height) => (
                  <PieChart width={width} height={Math.min(height, 190)}>
                    <Pie
                      data={[...filaDistribution]}
                      dataKey="quantidade"
                      nameKey="nome"
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={78}
                      paddingAngle={2}
                      stroke="#18181b"
                      strokeWidth={2}
                      isAnimationActive={false}
                    >
                      {filaDistribution.map((slice) => (
                        <Cell key={slice.filaId} fill={slice.corDark} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={DARK_TOOLTIP_STYLE}
                      itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                    />
                  </PieChart>
                )}
              </MeasuredChartBox>

              <ul className="mt-2 space-y-1.5 border-t border-[var(--qf-border)] pt-3">
                {filaDistribution.map((slice) => (
                  <li
                    key={slice.filaId}
                    className="flex items-center justify-between gap-3 text-[length:var(--qf-text-body-sm)]"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-[var(--qf-ink)]">
                      <span
                        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: slice.corDark }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{slice.nome}</span>
                    </span>
                    <span className="qf-tabular-nums shrink-0 font-semibold text-[var(--qf-ink)]">
                      {formatNumber(slice.quantidade, activeLocale)} ({formatNumber(slice.percentual, activeLocale)}%)
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </article>

      {/* 3. TMA by counter */}
      <article
        data-testid="noc-chart-tma"
        className="flex flex-col rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-5 md:p-6"
      >
        <h2 className="text-[length:var(--qf-text-body-lg)] font-semibold tracking-[-0.01em] text-[var(--qf-ink)]">
          {t('charts.tma.title')}
        </h2>
        <p className="qf-tabular-nums mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
          {t('charts.tma.stageAverage', {
            duration: formatNocDuration(tmaByMesa.mediaEtapaSegundos, nocT),
          })}
          {tmaByMesa.metaTmaMinutos !== null
            ? ` · ${t('charts.tma.targetLabel', { minutes: tmaByMesa.metaTmaMinutos })}`
            : ''}
        </p>

        <div className="mt-4 flex-1">
          {tmaByMesa.items.length === 0 ? (
            <p className="py-12 text-center text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('charts.tma.empty')}
            </p>
          ) : (
            <MeasuredChartBox>
              {(width, height) => (
                <BarChart
                  width={width}
                  height={height}
                  layout="vertical"
                  data={[...tmaByMesa.items]}
                  margin={{ top: 24, right: 28, left: 4, bottom: 0 }}
                >
                  <CartesianGrid
                    stroke="#27272a"
                    strokeDasharray="3 3"
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    tickCount={4}
                    domain={
                      tmaByMesa.metaTmaMinutos !== null
                        ? [
                            0,
                            (dataMax: number) =>
                              Math.max(dataMax, tmaByMesa.metaTmaMinutos!),
                          ]
                        : [0, 'auto']
                    }
                    tickFormatter={(value: number) =>
                      t('charts.tma.minutesShort', {
                        value: formatNumber(Number(value), activeLocale, {
                          maximumFractionDigits: 1,
                        }),
                      })
                    }
                    stroke="#3f3f46"
                    tick={{ fill: '#a1a7b3', fontSize: 13.5 }}
                  />
                  <YAxis
                    type="category"
                    dataKey="mesaNome"
                    width={112}
                    stroke="#3f3f46"
                    tick={{ fill: '#f5f6f8', fontSize: 13.5 }}
                  />
                  <Tooltip
                    contentStyle={DARK_TOOLTIP_STYLE}
                    itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                    cursor={{ fill: 'rgba(255, 255, 255, 0.04)' }}
                    formatter={(value: unknown) => [
                      t('charts.tma.minutesShort', { value: String(value) }),
                      t('charts.tma.seriesName'),
                    ]}
                  />
                  {mediaMinutos !== null ? (
                    <ReferenceLine
                      x={mediaMinutos}
                      stroke="#a1a7b3"
                      strokeDasharray="4 4"
                      label={{
                        value: t('charts.tma.averageShort'),
                        fill: '#a1a7b3',
                        fontSize: 13.5,
                        position: 'top',
                      }}
                    />
                  ) : null}
                  {tmaByMesa.metaTmaMinutos !== null ? (
                    <ReferenceLine
                      x={tmaByMesa.metaTmaMinutos}
                      stroke="#f59e0b"
                      strokeWidth={2}
                      label={{
                        value: t('charts.tma.targetShort'),
                        fill: '#f59e0b',
                        fontSize: 13.5,
                        position: 'top',
                      }}
                    />
                  ) : null}
                  <Bar
                    dataKey="tmaMinutos"
                    name={t('charts.tma.seriesName')}
                    radius={[0, 6, 6, 0]}
                    isAnimationActive={false}
                  >
                    {tmaByMesa.items.map((item) => (
                      <Cell
                        key={item.mesaId}
                        fill={item.acimaMeta ? '#f59e0b' : '#93c5fd'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              )}
            </MeasuredChartBox>
          )}
        </div>
      </article>
    </section>
  );
}
