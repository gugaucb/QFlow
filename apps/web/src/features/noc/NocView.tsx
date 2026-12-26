import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Lock, WifiOff } from 'lucide-react';
import { resolveQFlowLocale, type QFlowLocale } from '@qflow/domain';
import type { QueueTransport, UnidadeDto } from '@qflow/contracts';
import {
  ConnectionBanner,
  QFlowLogo,
  SegmentedControl,
  SurfaceContextLockup,
  SurfaceFrame,
  SurfaceSessionModeIndicator,
  type SegmentedOption,
  type SurfaceSessionMode,
} from '../../components/ui/index.js';
import {
  formatNumber,
  getActiveQFlowLocale,
  readNavigatorLocales,
  readStoredLocale,
  resolveLocalePrecedence,
  setQFlowLocale,
  syncDocumentMeta,
} from '../../i18n/index.js';
import { UserLanguageSelector } from '../../i18n/UserLanguageSelector.js';
import { useConnectionStore } from '../../stores/connection-store.js';
import { NocCharts } from './charts.js';
import { NocFlowSvg } from './flow-svg.js';
import {
  applyNocEvent,
  applyNocSnapshot,
  buildNocFlowGraph,
  createInitialNocState,
  formatNocDuration,
  formatNocPercent,
  selectNocFilaDistribution,
  selectNocHeaderIncidents,
  selectNocHourlySeries,
  selectNocScopedKpis,
  selectNocTmaByMesa,
  type NocEtapaScope,
  type NocViewState,
} from './noc-state.js';

export type NocCompactSection = 'fluxo' | 'graficos';

export interface NocViewProps {
  transport: QueueTransport;
  unidadeId: string;
  organizacaoNome?: string | undefined;
  unidadeNome?: string | undefined;
  usuarioLocale?: string | null;
  unidadeLocale?: string | null;
  autoResolveLocale?: boolean;
  sessionMode?: SurfaceSessionMode | undefined;
  unidades?: readonly UnidadeDto[];
  onSelectUnidade?: (unidadeId: string) => void;
  isReadOnlyDevice?: boolean;
  isRoot?: boolean;
  compactSectionToggle?: boolean;
  onDeviceRevoked?: (dispositivoId?: string) => void;
}

function formatClockHhMm(
  nowMs: number,
  locale: QFlowLocale,
  timeZone?: string,
): string {
  const date = new Date(nowMs);
  if (Number.isNaN(date.getTime())) {
    return '--:--';
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  }
}

/**
 * Visão 3 — Modo NOC Gerencial (`/noc`).
 * Locked to Sober Dark (`#09090b` / `#18181b`), immune to `Fonte Extra Grande`,
 * 100% read-only operational telemetry with synchronized Etapa filtering,
 * custom 0 KB SVG flow diagram, and 3 Recharts analytics panels.
 */
export function NocView({
  transport,
  unidadeId,
  organizacaoNome,
  unidadeNome,
  usuarioLocale = null,
  unidadeLocale = null,
  autoResolveLocale = false,
  sessionMode,
  unidades,
  onSelectUnidade,
  isReadOnlyDevice = false,
  isRoot = false,
  compactSectionToggle = false,
  onDeviceRevoked,
}: NocViewProps) {
  const { t, i18n } = useTranslation('noc');
  const activeLocale = resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);
  const nocT = useCallback(
    (key: string, options?: Record<string, unknown>) =>
      String(t(key as never, options as never)),
    [t],
  );

  useEffect(() => {
    const shouldResolve = Boolean(
      autoResolveLocale || usuarioLocale || unidadeLocale,
    );
    if (!shouldResolve) {
      return;
    }
    const targetLocale = resolveLocalePrecedence({
      surface: 'workspace',
      usuarioLocale,
      storedLocale: readStoredLocale(),
      unidadeLocale,
      browserLocales: readNavigatorLocales(),
    });
    if (targetLocale !== getActiveQFlowLocale()) {
      void setQFlowLocale(targetLocale, {
        persist: false,
        namespaces: ['noc'],
      });
    }
  }, [autoResolveLocale, usuarioLocale, unidadeLocale]);

  useEffect(() => {
    if (!isRoot) {
      return;
    }
    syncDocumentMeta({
      locale: activeLocale,
      title: t('pageTitle'),
    });
  }, [activeLocale, isRoot, t]);
  const [nocState, setNocState] = useState<NocViewState>(() =>
    createInitialNocState(),
  );
  const [selectedEtapaId, setSelectedEtapaId] = useState<NocEtapaScope>('all');
  const [compactSection, setCompactSection] = useState<NocCompactSection>('fluxo');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const serverOffsetMs = useConnectionStore((s) => s.serverOffsetMs);

  useEffect(() => {
    setNocState(createInitialNocState());
    setSelectedEtapaId('all');

    const sub = transport.connect(
      'noc',
      { unidade_id: unidadeId },
      {
        onSnapshot: (snapshot) => {
          setNocState((prev) => applyNocSnapshot(prev, snapshot));
          const parsedNow = Date.parse(snapshot.server_now);
          if (!Number.isNaN(parsedNow)) {
            setNowMs(parsedNow);
          }
        },
        onEvent: (event) => {
          setNocState((prev) => applyNocEvent(prev, event));
          if (event.type === 'device_revoked') {
            onDeviceRevoked?.(event.data.dispositivo_id);
          }
        },
      },
    );

    return () => {
      sub.close();
    };
  }, [transport, unidadeId, onDeviceRevoked]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1_000);
    return () => clearInterval(timer);
  }, [serverOffsetMs]);

  const activeEtapas = useMemo(
    () =>
      [...nocState.etapas]
        .filter((e) => e.ativo)
        .sort((a, b) => a.ordem - b.ordem),
    [nocState.etapas],
  );

  useEffect(() => {
    if (
      selectedEtapaId !== 'all' &&
      !activeEtapas.some((e) => e.id === selectedEtapaId)
    ) {
      setSelectedEtapaId('all');
    }
  }, [activeEtapas, selectedEtapaId]);

  const currentUnidade = useMemo(
    () => unidades?.find((u) => u.id === unidadeId),
    [unidades, unidadeId],
  );

  const etapaOptions: readonly SegmentedOption<NocEtapaScope>[] = useMemo(
    () => [
      { value: 'all', label: t('header.allStages') },
      ...activeEtapas.map((e) => ({
        value: e.id,
        label: e.nome,
      })),
    ],
    [activeEtapas, t],
  );

  const incidents = useMemo(
    () => selectNocHeaderIncidents(nocState, nowMs, nocT),
    [nocState, nowMs, nocT],
  );

  const kpis = useMemo(
    () => selectNocScopedKpis(nocState, selectedEtapaId, nowMs),
    [nocState, selectedEtapaId, nowMs],
  );

  const flowGraph = useMemo(
    () => buildNocFlowGraph(nocState, selectedEtapaId, nowMs, nocT),
    [nocState, selectedEtapaId, nowMs, nocT],
  );

  /**
   * Read-only observability hook: the rendered KPIs are derived from
   * `nocState.passagensById`, so exposing the same projection as a data attribute
   * lets E2E runs and support report what the surface actually holds when a KPI
   * disagrees with the API snapshot.
   */
  const stateSnapshotDebug = useMemo(
    () =>
      JSON.stringify({
        last_seq: nocState.lastSeq,
        expansao_completa: nocState.hasFullExpedientePassagens,
        passagens: Object.values(nocState.passagensById).map((p) => ({
          id: p.id.slice(-6),
          codigo: p.codigo,
          estado: p.estado,
          etapa: p.etapa_id.slice(-6),
          mesa: p.mesa_id ? p.mesa_id.slice(-6) : null,
          chamadas: p.total_chamadas,
        })),
      }),
    [nocState.passagensById, nocState.lastSeq, nocState.hasFullExpedientePassagens],
  );

  const effectiveTimeZone =
    currentUnidade?.timezone ??
    (typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : 'UTC');

  const hourlySeries = useMemo(() => {
    if (
      selectedEtapaId === 'all' &&
      !currentUnidade &&
      nocState.rawSeriesHorarias.length > 0
    ) {
      return [...nocState.rawSeriesHorarias].sort((a, b) =>
        a.hora.localeCompare(b.hora),
      );
    }
    return selectNocHourlySeries(nocState, selectedEtapaId, effectiveTimeZone);
  }, [nocState, selectedEtapaId, currentUnidade, effectiveTimeZone]);

  const filaDistribution = useMemo(
    () => selectNocFilaDistribution(nocState, selectedEtapaId),
    [nocState, selectedEtapaId],
  );

  const tmaByMesa = useMemo(
    () => selectNocTmaByMesa(nocState, selectedEtapaId),
    [nocState, selectedEtapaId],
  );

  const showUnitSelector =
    !isReadOnlyDevice && Boolean(unidades && unidades.length > 1);
  const clockLabel = formatClockHhMm(nowMs, activeLocale, currentUnidade?.timezone);
  const displayOrgNome = nocState.organizacao?.nome ?? organizacaoNome ?? null;
  const displayUnitNome =
    nocState.unidade?.nome ?? unidadeNome ?? currentUnidade?.nome ?? null;

  return (
    <SurfaceFrame
      surface="noc"
      root={isRoot}
      className="flex flex-col @container"
      data-noc-state={stateSnapshotDebug}
    >
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <QFlowLogo size="sm" />
            <span
              className="hidden h-5 w-px bg-[var(--qf-border-strong)] sm:inline-block"
              aria-hidden="true"
            />
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)]">
              {t('title')}
            </h1>
            <SurfaceContextLockup
              testId="noc-context-lockup"
              organizacaoNome={displayOrgNome}
              unidadeNome={displayUnitNome}
              variant="divided"
            />
            <SurfaceSessionModeIndicator
              testId="noc-session-mode"
              sessionMode={sessionMode}
            />
            {showUnitSelector && unidades ? (
              <select
                aria-label={t('header.selectUnitAriaLabel')}
                value={unidadeId}
                onChange={(e) => onSelectUnidade?.(e.target.value)}
                className="min-h-[38px] rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface-recessed)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nome}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="flex max-w-full flex-wrap items-center gap-3">
            <div className="max-w-full overflow-x-auto">
              <SegmentedControl
                ariaLabel={t('header.filterStageAriaLabel')}
                value={selectedEtapaId}
                options={etapaOptions}
                onChange={setSelectedEtapaId}
              />
            </div>
            {!isReadOnlyDevice ? <UserLanguageSelector /> : null}
            <span className="qf-tabular-nums text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
              {clockLabel}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] space-y-5 px-5 py-6">
        <ConnectionBanner />

        {incidents.length > 0 ? (
          <section
            data-testid="noc-incidents-bar"
            role="status"
            aria-label={t('incidents.ariaLabel')}
            className="flex flex-wrap items-center gap-4 rounded-2xl border border-[#f59e0b]/45 bg-[var(--qf-surface)] px-4 py-3"
          >
            {incidents.map((incident) => (
              <div
                key={incident.id}
                className="flex items-center gap-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
              >
                {incident.tipo === 'dispositivo_offline' ? (
                  <WifiOff
                    size={16}
                    strokeWidth={2.25}
                    className="shrink-0 text-[#fca5a5]"
                    aria-hidden="true"
                  />
                ) : (
                  <Lock
                    size={16}
                    strokeWidth={2.25}
                    className="shrink-0 text-[#f59e0b]"
                    aria-hidden="true"
                  />
                )}
                <span className="font-semibold">{incident.titulo}</span>
                <span className="text-[var(--qf-ink-muted)]">
                  {incident.detalhe}
                </span>
              </div>
            ))}
          </section>
        ) : null}

        {/* 4 KPIs in Plus Jakarta Sans tabular-nums */}
        <section
          aria-label={t('kpis.ariaLabel')}
          className="grid grid-cols-1 gap-4 @md:grid-cols-2 @4xl:grid-cols-4"
        >
          <article
            data-testid="noc-kpi-fila"
            className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-5"
          >
            <h2 className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
              {t('kpis.queueNow.label')}
            </h2>
            <p className="qf-tabular-nums mt-2 text-[length:var(--qf-text-page-title)] font-bold leading-tight tracking-[-0.02em] text-[var(--qf-ink)]">
              {formatNumber(kpis.filaAgora, activeLocale)}
            </p>
            <p
              className={`qf-tabular-nums mt-1 text-[length:var(--qf-text-body-sm)] font-medium ${
                kpis.acimaSla > 0 ? 'text-[#f59e0b]' : 'text-[var(--qf-ink-muted)]'
              }`}
            >
              {t('kpis.queueNow.overSla', { count: kpis.acimaSla })}
            </p>
          </article>

          <article
            data-testid="noc-kpi-atendimento"
            className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-5"
          >
            <h2 className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
              {t('kpis.inService.label')}
            </h2>
            <p className="qf-tabular-nums mt-2 text-[length:var(--qf-text-page-title)] font-bold leading-tight tracking-[-0.02em] text-[var(--qf-ink)]">
              {t('kpis.inService.openFraction', {
                active: kpis.emAtendimento,
                open: kpis.mesasAbertas,
              })}
            </p>
            <p className="qf-tabular-nums mt-1 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
              {t('kpis.inService.pausedAndClosed', {
                paused: kpis.mesasPausa,
                closed: kpis.mesasFechadas,
              })}
            </p>
          </article>

          <article
            data-testid="noc-kpi-tma"
            className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-5"
          >
            <h2 className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
              {t('kpis.tma.label')}
            </h2>
            <p className="qf-tabular-nums mt-2 text-[length:var(--qf-text-page-title)] font-bold leading-tight tracking-[-0.02em] text-[var(--qf-ink)]">
              {formatNocDuration(kpis.tmaSegundos, nocT)}
            </p>
            <p
              className={`qf-tabular-nums mt-1 text-[length:var(--qf-text-body-sm)] font-medium ${
                kpis.tmaAcimaMeta ? 'text-[#f59e0b]' : 'text-[var(--qf-ink-muted)]'
              }`}
            >
              {kpis.metaTmaMinutos !== null
                ? kpis.tmaAcimaMeta
                  ? t('kpis.tma.aboveTarget', { minutes: kpis.metaTmaMinutos })
                  : t('kpis.tma.stageTarget', { minutes: kpis.metaTmaMinutos })
                : t('kpis.tma.defaultHint')}
            </p>
          </article>

          <article
            data-testid="noc-kpi-conclusao"
            className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-5"
          >
            <h2 className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
              {t('kpis.completionRate.label')}
            </h2>
            <p className="qf-tabular-nums mt-2 text-[length:var(--qf-text-page-title)] font-bold leading-tight tracking-[-0.02em] text-[var(--qf-ink)]">
              {formatNocPercent(kpis.taxaConclusao, activeLocale)}
            </p>
            <p className="qf-tabular-nums mt-1 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
              {t('kpis.completionRate.breakdown', {
                completed: kpis.concluidas,
                skipped: kpis.puladas,
              })}
            </p>
          </article>
        </section>

        {compactSectionToggle ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              ariaLabel={t('compact.ariaLabel')}
              value={compactSection}
              options={[
                { value: 'fluxo', label: t('compact.flow') },
                { value: 'graficos', label: t('compact.charts') },
              ]}
              onChange={setCompactSection}
            />
          </div>
        ) : null}

        {!compactSectionToggle || compactSection === 'fluxo' ? (
          <NocFlowSvg graph={flowGraph} />
        ) : null}

        {!compactSectionToggle || compactSection === 'graficos' ? (
          <NocCharts
            hourlySeries={hourlySeries}
            filaDistribution={filaDistribution}
            tmaByMesa={tmaByMesa}
          />
        ) : null}
      </main>
    </SurfaceFrame>
  );
}
