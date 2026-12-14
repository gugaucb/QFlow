import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Building2,
  LogOut,
  Monitor,
  Moon,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import type {
  AtendenteDto,
  DestinoDto,
  DispositivoPareadoDto,
  EtapaDto,
  FilaDto,
  MesaDto,
  QueueTransport,
  UnidadeDto,
} from '@qflow/contracts';
import {
  ConnectionBanner,
  PillButton,
  QFlowLogo,
  SegmentedControl,
  SurfaceFrame,
  type SegmentedOption,
} from '../../components/ui/index.js';
import { useConnectionStore } from '../../stores/connection-store.js';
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
import type { AdminTabKey } from './admin-state.js';

export interface AdminViewProps {
  transport: QueueTransport;
  adminApi: AdminUnitApi;
  unidade: UnidadeDto;
  unidades?: readonly UnidadeDto[];
  onSelectUnidade?: (unidadeId: string) => void;
  onUnidadeUpdated?: (unidade: UnidadeDto) => void;
  isOrgAdmin?: boolean;
  onLogout?: () => void;
  isRoot?: boolean;
  initialTab?: AdminTabKey;
}

const ADMIN_TAB_OPTIONS: readonly SegmentedOption<AdminTabKey>[] = [
  {
    value: 'operacao',
    label: 'Operação',
    icon: <Activity size={15} strokeWidth={2.25} />,
  },
  {
    value: 'filas_fluxo',
    label: 'Filas e fluxo',
    icon: <SlidersHorizontal size={15} strokeWidth={2.25} />,
  },
  {
    value: 'dispositivos_unidade',
    label: 'Dispositivos e unidade',
    icon: <Monitor size={15} strokeWidth={2.25} />,
  },
];

/**
 * Visão 4 — Dashboard Admin Bento (`/admin`).
 * Editorial Light by default with optional Dark Mode toggle, strictly immune
 * to `Fonte Extra Grande`, single-line topbar, zero nested card cages,
 * zero decorative badges, and 100% Lucide Icons.
 */
export function AdminView({
  transport,
  adminApi,
  unidade,
  unidades,
  onSelectUnidade,
  onUnidadeUpdated,
  isOrgAdmin = false,
  onLogout,
  isRoot = false,
  initialTab = 'operacao',
}: AdminViewProps) {
  const adminTheme = useUiStore((s) => s.adminThemePreference);
  const setAdminTheme = useUiStore((s) => s.setAdminThemePreference);
  const serverOffsetMs = useConnectionStore((s) => s.serverOffsetMs);

  const [activeTab, setActiveTab] = useState<AdminTabKey>(initialTab);
  const [localUnidade, setLocalUnidade] = useState<UnidadeDto>(unidade);
  const [nocState, setNocState] = useState<NocViewState>(() => createInitialNocState());
  const [restFilas, setRestFilas] = useState<FilaDto[] | null>(null);
  const [restEtapas, setRestEtapas] = useState<EtapaDto[] | null>(null);
  const [restDestinos, setRestDestinos] = useState<DestinoDto[] | null>(null);
  const [restMesas, setRestMesas] = useState<MesaDto[] | null>(null);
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
      setRestMesas(res.mesas);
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

    if (filasRes.status === 'fulfilled') setRestFilas(filasRes.value.filas);
    if (etapasRes.status === 'fulfilled') setRestEtapas(etapasRes.value.etapas);
    if (destinosRes.status === 'fulfilled') setRestDestinos(destinosRes.value.destinos);
    if (mesasRes.status === 'fulfilled') setRestMesas(mesasRes.value.mesas);
    if (atendRes.status === 'fulfilled') setAtendentes(atendRes.value.atendentes);
    if (dispRes.status === 'fulfilled') setDispositivos(dispRes.value.dispositivos);
  }, [adminApi, localUnidade.id]);

  useEffect(() => {
    setNocState(createInitialNocState());
    setRestFilas(null);
    setRestEtapas(null);
    setRestDestinos(null);
    setRestMesas(null);

    const sub = transport.connect(
      'noc',
      { unidade_id: localUnidade.id },
      {
        onSnapshot: (snapshot) => {
          setNocState((prev) => applyNocSnapshot(prev, snapshot));
          setRestFilas(null);
          setRestEtapas(null);
          setRestDestinos(null);
          setRestMesas(null);
          const parsed = Date.parse(snapshot.server_now);
          if (!Number.isNaN(parsed)) {
            setNowMs(parsed);
          }
        },
        onEvent: (event) => {
          setNocState((prev) => applyNocEvent(prev, event));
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

  const effectiveFilas = restFilas ?? nocState.filas;
  const effectiveEtapas = restEtapas ?? nocState.etapas;
  const effectiveDestinos = restDestinos ?? nocState.destinos;
  const effectiveMesas = restMesas ?? nocState.mesas;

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

  const showUnitSelector = unidades && unidades.length > 1 && onSelectUnidade;

  return (
    <SurfaceFrame surface="admin" root={isRoot} className="flex flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-6 py-3.5">
          <div className="flex items-center gap-3">
            <QFlowLogo size="md" />
            {showUnitSelector ? (
              <select
                aria-label="Selecionar unidade"
                value={localUnidade.id}
                onChange={(e) => onSelectUnidade(e.target.value)}
                className="min-h-[38px] rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nome}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
                {localUnidade.nome}
              </span>
            )}
          </div>

          <div className="max-w-full overflow-x-auto">
            <SegmentedControl
              ariaLabel="Abas do painel administrativo"
              value={activeTab}
              onChange={setActiveTab}
              options={ADMIN_TAB_OPTIONS}
            />
          </div>

          <div className="flex items-center gap-2">
            {isOrgAdmin ? (
              <Link
                to="/org"
                className="qf-transition-colors inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-4 py-2 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] hover:bg-[var(--qf-surface-hover)]"
              >
                <Building2 size={16} strokeWidth={2.25} aria-hidden="true" />
                <span>Organização</span>
              </Link>
            ) : null}

            <Link
              to="/noc"
              className="qf-transition-colors inline-flex min-h-[42px] items-center rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-4 py-2 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] hover:bg-[var(--qf-surface-hover)]"
            >
              NOC
            </Link>

            <PillButton
              variant="secondary"
              onClick={() =>
                setAdminTheme(adminTheme === 'dark' ? 'light' : 'dark')
              }
              icon={
                adminTheme === 'dark' ? (
                  <Sun size={16} strokeWidth={2.25} />
                ) : (
                  <Moon size={16} strokeWidth={2.25} />
                )
              }
            >
              {adminTheme === 'dark' ? 'Modo claro' : 'Modo escuro'}
            </PillButton>

            {onLogout ? (
              <PillButton
                variant="secondary"
                onClick={onLogout}
                icon={<LogOut size={16} strokeWidth={2.25} />}
              >
                Sair
              </PillButton>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl space-y-5 px-6 py-6">
        <ConnectionBanner />

        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
              Painel administrativo
            </h1>
            <p className="mt-1 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {localUnidade.nome} · Gestão operacional, filas, etapas e dispositivos pareados.
            </p>
          </div>
        </div>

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
              Dispensar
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
            nowMs={nowMs}
            onUnidadeUpdated={handleUnidadeUpdate}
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
