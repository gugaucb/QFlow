import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Building2,
  LogOut,
  Monitor,
  MonitorSmartphone,
  Moon,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Ticket,
  Tv,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  AtendenteDto,
  DispositivoPareadoDto,
  QueueTransport,
  UnidadeDto,
} from '@qflow/contracts';
import type { ExpedienteStatus } from '@qflow/domain';
import {
  ConnectionBanner,
  PillButton,
  QFlowLogo,
  SECONDARY_PILL_LINK_CLASS,
  SegmentedControl,
  SurfaceContextLockup,
  SurfaceFrame,
  type SegmentedOption,
} from '../../components/ui/index.js';
import {
  getActiveQFlowLocale,
  isBrowserDetectionEnabled,
  readNavigatorLocales,
  readStoredLocale,
  resolveLocalePrecedence,
  setQFlowLocale,
} from '../../i18n/index.js';
import {
  buildCanonicalOrgPath,
  buildCanonicalUnitPath,
  isValidCanonicalSlug,
} from '../../routes/canonical-paths.js';
import { useConnectionStore } from '../../stores/connection-store.js';
import { withAppBase } from '../../lib/app-base.js';
import { useUiStore } from '../../stores/ui-store.js';
import type { AdminUnitApi } from '../../transports/admin-api.js';
import {
  applyNocEvent,
  applyNocSnapshot,
  createInitialNocState,
  selectNocHeaderIncidents,
  type NocViewState,
} from '../noc/noc-state.js';
import { DispositivosUnidadeTab } from './DispositivosUnidadeTab.js';
import { FilasFluxoTab } from './FilasFluxoTab.js';
import { OperacaoTab } from './OperacaoTab.js';
import {
  buildCanonicalUnitSurfaceLinks,
  type AdminTabKey,
  type CanonicalUnitSurfaceLink,
} from './admin-state.js';

export interface AdminViewProps {
  transport: QueueTransport;
  adminApi: AdminUnitApi;
  unidade: UnidadeDto;
  usuarioLocale?: string | null;
  organizacaoNome?: string | null;
  organizacaoSlug?: string | null;
  unidades?: readonly UnidadeDto[];
  onSelectUnidade?: (unidadeId: string) => void;
  onUnidadeUpdated?: (unidade: UnidadeDto) => void;
  isOrgAdmin?: boolean;
  onLogout?: () => void;
  isRoot?: boolean;
  hideExternalNavLinks?: boolean;
  initialTab?: AdminTabKey;
}

/**
 * Visão 4: Dashboard Admin Bento (`/admin`).
 * Editorial Light by default with optional Dark Mode toggle, strictly immune
 * to `Fonte Extra Grande`, single-line topbar, zero nested card cages,
 * zero decorative badges, and 100% Lucide Icons.
 */
export function AdminView({
  transport,
  adminApi,
  unidade,
  usuarioLocale,
  organizacaoNome,
  organizacaoSlug,
  unidades,
  onSelectUnidade,
  onUnidadeUpdated,
  isOrgAdmin = false,
  onLogout,
  isRoot = false,
  hideExternalNavLinks = false,
  initialTab = 'operacao',
}: AdminViewProps) {
  const { t } = useTranslation('admin');
  const adminTheme = useUiStore((s) => s.adminThemePreference);
  const setAdminTheme = useUiStore((s) => s.setAdminThemePreference);
  const serverOffsetMs = useConnectionStore((s) => s.serverOffsetMs);

  const unidadeLocale = unidade.locale ?? null;

  useEffect(() => {
    if (
      usuarioLocale == null &&
      unidadeLocale == null &&
      !isBrowserDetectionEnabled()
    ) {
      return;
    }
    const resolved = resolveLocalePrecedence({
      surface: 'workspace',
      usuarioLocale,
      unidadeLocale,
      storedLocale: isBrowserDetectionEnabled() ? readStoredLocale() : null,
      browserLocales: isBrowserDetectionEnabled() ? readNavigatorLocales() : [],
    });
    if (resolved !== getActiveQFlowLocale()) {
      void setQFlowLocale(resolved, { persist: false, namespaces: ['admin'] });
    }
  }, [usuarioLocale, unidadeLocale]);

  const tabOptions = useMemo<readonly SegmentedOption<AdminTabKey>[]>(
    () => [
      {
        value: 'operacao',
        label: t('tabs.operacao'),
        icon: <Activity size={15} strokeWidth={2.25} />,
      },
      {
        value: 'filas_fluxo',
        label: t('tabs.filas_fluxo'),
        icon: <SlidersHorizontal size={15} strokeWidth={2.25} />,
      },
      {
        value: 'dispositivos_unidade',
        label: t('tabs.dispositivos_unidade'),
        compactLabel: t('tabs.dispositivos_compact'),
        icon: <Monitor size={15} strokeWidth={2.25} />,
      },
    ],
    [t],
  );

  const [activeTab, setActiveTab] = useState<AdminTabKey>(initialTab);
  const [localUnidade, setLocalUnidade] = useState<UnidadeDto>(unidade);
  const initialRecepcaoAbertaRef = useRef(localUnidade.recepcao_aberta);
  initialRecepcaoAbertaRef.current = localUnidade.recepcao_aberta;
  const [nocState, setNocState] = useState<NocViewState>(() =>
    createInitialNocState(unidade.recepcao_aberta ? 'aberto' : 'encerrado'),
  );
  const [atendentes, setAtendentes] = useState<AtendenteDto[]>([]);
  const [dispositivos, setDispositivos] = useState<DispositivoPareadoDto[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [feedback, setFeedback] = useState<{ message: string; isError: boolean } | null>(
    null,
  );

  useEffect(() => {
    setLocalUnidade(unidade);
  }, [unidade]);

  const handleFeedback = useCallback((message: string, isError = false) => {
    setFeedback({ message, isError });
  }, []);

  const handleUnidadeUpdate = useCallback(
    (updated: UnidadeDto) => {
      setLocalUnidade(updated);
      onUnidadeUpdated?.(updated);
    },
    [onUnidadeUpdated],
  );

  const refreshAtendentes = useCallback(async () => {
    try {
      const res = await adminApi.listarAtendentes(localUnidade.id);
      setAtendentes(res.atendentes);
    } catch {
      // Keep current list on transient failure
    }
  }, [adminApi, localUnidade.id]);

  const refreshDispositivos = useCallback(async () => {
    try {
      const res = await adminApi.listarDispositivos(localUnidade.id);
      setDispositivos(res.dispositivos);
    } catch {
      // Keep current list on transient failure
    }
  }, [adminApi, localUnidade.id]);

  const refreshMesas = useCallback(async () => {
    try {
      const res = await adminApi.listarMesas(localUnidade.id);
      setNocState((prev) => ({ ...prev, mesas: res.mesas }));
    } catch {
      // Keep SSE state on transient failure
    }
  }, [adminApi, localUnidade.id]);

  const refreshAll = useCallback(async () => {
    const [filasRes, etapasRes, destinosRes, mesasRes, atendRes, dispRes] =
      await Promise.allSettled([
        adminApi.listarFilas(localUnidade.id),
        adminApi.listarEtapas(localUnidade.id),
        adminApi.listarDestinos(localUnidade.id),
        adminApi.listarMesas(localUnidade.id),
        adminApi.listarAtendentes(localUnidade.id),
        adminApi.listarDispositivos(localUnidade.id),
      ]);

    setNocState((prev) => ({
      ...prev,
      ...(filasRes.status === 'fulfilled' ? { filas: filasRes.value.filas } : {}),
      ...(etapasRes.status === 'fulfilled' ? { etapas: etapasRes.value.etapas } : {}),
      ...(destinosRes.status === 'fulfilled' ? { destinos: destinosRes.value.destinos } : {}),
      ...(mesasRes.status === 'fulfilled' ? { mesas: mesasRes.value.mesas } : {}),
    }));
    if (atendRes.status === 'fulfilled') setAtendentes(atendRes.value.atendentes);
    if (dispRes.status === 'fulfilled') setDispositivos(dispRes.value.dispositivos);
  }, [adminApi, localUnidade.id]);

  useEffect(() => {
    setNocState(
      createInitialNocState(initialRecepcaoAbertaRef.current ? 'aberto' : 'encerrado'),
    );

    const sub = transport.connect(
      'noc',
      { unidade_id: localUnidade.id },
      {
        onSnapshot: (snapshot) => {
          setNocState((prev) => applyNocSnapshot(prev, snapshot));
          const parsed = Date.parse(snapshot.server_now);
          if (!Number.isNaN(parsed)) {
            setNowMs(parsed);
          }
        },
        onEvent: (event) => {
          setNocState((prev) => applyNocEvent(prev, event));
          if (event.type === 'expediente_status_changed') {
            setLocalUnidade((prev) => {
              const nextRecepcao = event.data.recepcao_aberta;
              const nextEmergencial =
                event.data.abertura_emergencial !== undefined
                  ? event.data.abertura_emergencial
                  : prev.abertura_emergencial;
              if (
                prev.recepcao_aberta === nextRecepcao &&
                prev.abertura_emergencial === nextEmergencial
              ) {
                return prev;
              }
              const updated: UnidadeDto = {
                ...prev,
                recepcao_aberta: nextRecepcao,
                ...(nextEmergencial !== undefined
                  ? { abertura_emergencial: nextEmergencial }
                  : {}),
              };
              onUnidadeUpdated?.(updated);
              return updated;
            });
          }
        },
      },
    );

    void refreshAll();

    return () => {
      sub.close();
    };
  }, [transport, localUnidade.id, refreshAll]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 5_000);
    return () => clearInterval(timer);
  }, [serverOffsetMs]);

  const effectiveFilas = nocState.filas;
  const effectiveEtapas = nocState.etapas;
  const effectiveDestinos = nocState.destinos;
  const effectiveMesas = nocState.mesas;

  const passagensAtivas = useMemo(
    () =>
      Object.values(nocState.passagensById).filter(
        (p) => p.estado === 'esperando' || p.estado === 'em_atendimento',
      ),
    [nocState.passagensById],
  );

  const combinedAlerts = useMemo(() => {
    const incidents = selectNocHeaderIncidents(nocState, nowMs);
    const byId = new Map(nocState.alertasAtivos.map((a) => [a.id, a]));
    for (const inc of incidents) {
      if (!byId.has(inc.id)) {
        byId.set(inc.id, {
          id: inc.id,
          tipo: inc.tipo,
          titulo: inc.titulo,
          detalhe: inc.detalhe,
          recurso_id: inc.recurso_id,
          criado_em: nocState.serverNow,
        });
      }
    }
    return [...byId.values()];
  }, [nocState, nowMs]);

  const handleExpedienteStatusChange = useCallback((status: ExpedienteStatus) => {
    setNocState((prev) => ({ ...prev, expedienteStatus: status }));
  }, []);

  const showUnitSelector = unidades && unidades.length > 1 && onSelectUnidade;
  const displayOrgNome = nocState.organizacao?.nome ?? organizacaoNome ?? null;
  const effectiveOrgSlug = nocState.organizacao?.slug ?? organizacaoSlug ?? null;
  const canShowExternalNav =
    !hideExternalNavLinks && isValidCanonicalSlug(effectiveOrgSlug ?? undefined);
  const quickSurfaceLinks = useMemo(
    () =>
      canShowExternalNav && effectiveOrgSlug
        ? buildCanonicalUnitSurfaceLinks(effectiveOrgSlug, localUnidade.slug)
        : [],
    [canShowExternalNav, effectiveOrgSlug, localUnidade.slug],
  );

  function renderQuickSurfaceIcon(key: CanonicalUnitSurfaceLink['key']) {
    switch (key) {
      case 'totem':
        return <Ticket size={15} strokeWidth={2.25} aria-hidden="true" />;
      case 'mesa':
        return <Monitor size={15} strokeWidth={2.25} aria-hidden="true" />;
      case 'tv':
        return <Tv size={15} strokeWidth={2.25} aria-hidden="true" />;
      case 'noc':
        return <Activity size={15} strokeWidth={2.25} aria-hidden="true" />;
      case 'parear':
        return <MonitorSmartphone size={15} strokeWidth={2.25} aria-hidden="true" />;
      case 'celular':
        return <Smartphone size={15} strokeWidth={2.25} aria-hidden="true" />;
    }
  }

  return (
    <SurfaceFrame surface="admin" root={isRoot} className="flex flex-col @container">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-2 gap-y-2.5 px-4 py-3 sm:px-6 sm:py-3.5 xl:flex-nowrap xl:gap-x-3">
          <div className="order-1 flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-2 sm:gap-x-3 xl:flex-initial xl:flex-nowrap">
            <QFlowLogo size="md" />
            <SurfaceContextLockup
              testId="admin-context-lockup"
              organizacaoNome={displayOrgNome}
              unidadeNome={localUnidade.nome}
              variant="divided"
            />
            {showUnitSelector ? (
              <select
                aria-label={t('header.selectUnitAria')}
                value={localUnidade.id}
                onChange={(e) => onSelectUnidade(e.target.value)}
                className="min-h-[38px] max-w-full shrink-0 rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nome}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="order-4 w-full max-w-full overflow-x-auto xl:order-2 xl:mx-auto xl:w-auto">
            <SegmentedControl
              ariaLabel={t('tabs.ariaLabel')}
              value={activeTab}
              onChange={setActiveTab}
              options={tabOptions}
              className="w-full justify-between sm:w-auto sm:justify-start"
            />
          </div>

          {canShowExternalNav && effectiveOrgSlug ? (
            <div className="order-3 flex w-full flex-wrap items-center gap-2 md:order-2 md:w-auto md:shrink-0 md:flex-nowrap xl:order-3">
              {isOrgAdmin ? (
                <Link
                  to={buildCanonicalOrgPath(effectiveOrgSlug)}
                  className={`${SECONDARY_PILL_LINK_CLASS} !px-3.5 sm:!px-4`}
                >
                  <Building2 size={16} strokeWidth={2.25} aria-hidden="true" />
                  <span>{t('header.organization')}</span>
                </Link>
              ) : null}

              <Link
                to={buildCanonicalUnitPath(
                  effectiveOrgSlug,
                  localUnidade.slug,
                  'noc',
                )}
                className={`${SECONDARY_PILL_LINK_CLASS} !px-3.5 sm:!px-4`}
              >
                {t('header.noc')}
              </Link>
            </div>
          ) : null}

          <div className="order-2 ml-auto flex shrink-0 items-center gap-2 md:order-3 md:ml-0 xl:order-4">
            <PillButton
              variant="secondary"
              title={adminTheme === 'dark' ? t('header.lightMode') : t('header.darkMode')}
              onClick={() =>
                setAdminTheme(adminTheme === 'dark' ? 'light' : 'dark')
              }
              className="whitespace-nowrap !gap-0 !px-3 sm:!gap-2 sm:!px-4"
              icon={
                adminTheme === 'dark' ? (
                  <Sun size={16} strokeWidth={2.25} />
                ) : (
                  <Moon size={16} strokeWidth={2.25} />
                )
              }
            >
              <span className="sr-only sm:not-sr-only">
                {adminTheme === 'dark' ? t('header.lightMode') : t('header.darkMode')}
              </span>
            </PillButton>

            {onLogout ? (
              <PillButton
                variant="secondary"
                onClick={onLogout}
                className="whitespace-nowrap !px-3 sm:!px-4"
                icon={<LogOut size={16} strokeWidth={2.25} />}
              >
                {t('header.logout')}
              </PillButton>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl space-y-5 px-4 py-5 sm:px-6 sm:py-6">
        <ConnectionBanner />

        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
              {t('title')}
            </h1>
            <p className="mt-1 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {displayOrgNome
                ? `${displayOrgNome} · ${localUnidade.nome}`
                : localUnidade.nome}{' '}
              · {t('subtitle')}
            </p>
          </div>
        </div>

        {canShowExternalNav && quickSurfaceLinks.length > 0 ? (
          <nav
            aria-label={t('quickAccess.ariaLabel')}
            data-testid="admin-quick-access-screens"
            className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--qf-border)] bg-[var(--qf-surface)] px-4 py-3"
          >
            <span className="mr-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
              {t('quickAccess.label')}
            </span>
            {quickSurfaceLinks.map((item) => (
              <a
                key={item.key}
                href={withAppBase(item.path)}
                target="_blank"
                rel="noopener noreferrer"
                className="qf-transition-colors inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] hover:bg-[var(--qf-surface-hover)]"
              >
                {renderQuickSurfaceIcon(item.key)}
                <span>{t(`surfaces.${item.key}.quickLabel`)}</span>
              </a>
            ))}
          </nav>
        ) : null}

        {feedback ? (
          <div
            role={feedback.isError ? 'alert' : 'status'}
            className={`flex items-center justify-between gap-4 rounded-2xl border px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold ${
              feedback.isError
                ? 'border-[var(--qf-error)] bg-[var(--qf-error-container)] text-[var(--qf-error)]'
                : 'border-[var(--qf-border-strong)] bg-[var(--qf-surface)] text-[var(--qf-ink)]'
            }`}
          >
            <span>{feedback.message}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="cursor-pointer underline"
            >
              {t('common.dismiss')}
            </button>
          </div>
        ) : null}

        {activeTab === 'operacao' ? (
          <OperacaoTab
            unidade={localUnidade}
            transport={transport}
            adminApi={adminApi}
            mesas={effectiveMesas}
            filas={effectiveFilas}
            etapas={effectiveEtapas}
            destinos={effectiveDestinos}
            atendentes={atendentes}
            passagensAtivas={passagensAtivas}
            alertasAtivos={combinedAlerts}
            expedienteStatus={nocState.expedienteStatus}
            nowMs={nowMs}
            organizacaoSlug={effectiveOrgSlug}
            hideExternalNavLinks={hideExternalNavLinks}
            onUnidadeUpdated={handleUnidadeUpdate}
            onExpedienteStatusChange={handleExpedienteStatusChange}
            onMesasRefresh={refreshMesas}
            onFeedback={handleFeedback}
          />
        ) : activeTab === 'filas_fluxo' ? (
          <FilasFluxoTab
            unidade={localUnidade}
            adminApi={adminApi}
            filas={effectiveFilas}
            etapas={effectiveEtapas}
            destinos={effectiveDestinos}
            passagensAtivas={passagensAtivas}
            onUnidadeUpdated={handleUnidadeUpdate}
            onRefreshAll={refreshAll}
            onFeedback={handleFeedback}
          />
        ) : (
          <DispositivosUnidadeTab
            unidade={localUnidade}
            adminApi={adminApi}
            atendentes={atendentes}
            dispositivos={dispositivos}
            dispositivosStatus={nocState.dispositivosStatus}
            mesas={effectiveMesas}
            etapas={effectiveEtapas}
            destinos={effectiveDestinos}
            nowMs={nowMs}
            organizacaoSlug={effectiveOrgSlug}
            hideExternalNavLinks={hideExternalNavLinks}
            onUnidadeUpdated={handleUnidadeUpdate}
            onRefreshAtendentes={refreshAtendentes}
            onRefreshDispositivos={refreshDispositivos}
            onFeedback={handleFeedback}
          />
        )}
      </main>
    </SurfaceFrame>
  );
}
