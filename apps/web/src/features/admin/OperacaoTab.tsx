import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Clock,
  Download,
  ExternalLink,
  KeyRound,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  Power,
  RotateCcw,
  UserCheck,
} from 'lucide-react';
import type {
  AlertaOperacionalDto,
  AtendenteDto,
  DestinoDto,
  EtapaDto,
  EventoSenhaDto,
  FilaDto,
  MesaDto,
  PassagemDto,
  QueueTransport,
  UnidadeDto,
} from '@qflow/contracts';
import {
  avaliarHorarioFuncionamento,
  formatHorariosFuncionamentoResumo,
  formatProximoRetorno,
  type EventoSenhaTipo,
  type ExpedienteEncerramentoModo,
  type ExpedienteStatus,
  type ForcarPausaDesfecho,
} from '@qflow/domain';
import {
  PillButton,
  SECONDARY_PILL_LINK_CLASS,
  SegmentedControl,
} from '../../components/ui/index.js';
import {
  buildCanonicalUnitPath,
  isValidCanonicalSlug,
} from '../../routes/canonical-paths.js';
import { withAppBase } from '../../lib/app-base.js';
import type { AdminUnitApi } from '../../transports/admin-api.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { EditorialSwitch, ModalDialog } from './AdminPrimitives.js';
import {
  EVENTO_TIPO_LABELS,
  formatIsoDateTimePtBr,
  getUnitOperationalDateIso,
  isMesaPinLocked,
  validateCsvDateRange,
} from './admin-state.js';
import {
  resolveControleExpedienteState,
  type ControleExpedienteTone,
} from './expediente-control.js';

const CONTROLE_TONE_CLASS: Record<ControleExpedienteTone, string> = {
  ok: 'text-[var(--qf-status-ok-ink)]',
  warn: 'text-[var(--qf-status-warn-ink)]',
  error: 'text-[var(--qf-status-error-ink)]',
};

export interface OperacaoTabProps {
  unidade: UnidadeDto;
  transport: QueueTransport;
  adminApi: AdminUnitApi;
  mesas: readonly MesaDto[];
  filas: readonly FilaDto[];
  etapas: readonly EtapaDto[];
  destinos: readonly DestinoDto[];
  atendentes: readonly AtendenteDto[];
  passagensAtivas: readonly PassagemDto[];
  alertasAtivos: readonly AlertaOperacionalDto[];
  expedienteStatus?: ExpedienteStatus;
  nowMs: number;
  organizacaoSlug?: string | null;
  hideExternalNavLinks?: boolean;
  onUnidadeUpdated: (unidade: UnidadeDto) => void;
  onExpedienteStatusChange?: (status: ExpedienteStatus) => void;
  onMesasRefresh: () => Promise<void>;
  onFeedback: (msg: string, isError?: boolean) => void;
}

type AuditoriaSubTab = 'pendencias' | 'timeline';

const MESA_STATUS_LABELS: Record<MesaDto['status'], string> = {
  aberta: 'Aberta',
  pausa: 'Em pausa',
  fechada: 'Fechada',
};

export function OperacaoTab({
  unidade,
  transport,
  adminApi,
  mesas,
  filas,
  etapas,
  destinos,
  atendentes,
  passagensAtivas,
  alertasAtivos,
  expedienteStatus: expedienteStatusProp,
  nowMs,
  organizacaoSlug,
  hideExternalNavLinks = false,
  onUnidadeUpdated,
  onExpedienteStatusChange,
  onMesasRefresh,
  onFeedback,
}: OperacaoTabProps) {
  const [busyAction, setBusyAction] = useState(false);
  const canShowExternalNav =
    !hideExternalNavLinks && isValidCanonicalSlug(organizacaoSlug ?? undefined);
  const canonicalMesaPath =
    canShowExternalNav && organizacaoSlug
      ? buildCanonicalUnitPath(organizacaoSlug, unidade.slug, 'mesa')
      : null;

  const expedienteStatus: ExpedienteStatus =
    expedienteStatusProp ?? (unidade.recepcao_aberta ? 'aberto' : 'encerrado');

  const horarioEvaluation = useMemo(
    () =>
      avaliarHorarioFuncionamento(
        unidade.horarios_funcionamento ?? null,
        unidade.timezone,
        nowMs,
      ),
    [unidade.horarios_funcionamento, unidade.timezone, nowMs],
  );

  const controleState = useMemo(
    () =>
      resolveControleExpedienteState({
        expedienteStatus,
        recepcaoAberta: unidade.recepcao_aberta,
        aberturaEmergencial: Boolean(unidade.abertura_emergencial),
        horarioEvaluation,
      }),
    [
      expedienteStatus,
      unidade.recepcao_aberta,
      unidade.abertura_emergencial,
      horarioEvaluation,
    ],
  );

  const horarioResumoTexto = useMemo(() => {
    if (unidade.horarios_funcionamento) {
      return formatHorariosFuncionamentoResumo(unidade.horarios_funcionamento);
    }
    return unidade.horario_funcionamento || 'Sem controle automático de horário';
  }, [unidade.horarios_funcionamento, unidade.horario_funcionamento]);

  // Encerrar expediente modal
  const [showEncerrarModal, setShowEncerrarModal] = useState(false);

  // Mesa create/edit modal
  const [mesaModalOpen, setMesaModalOpen] = useState(false);
  const [editingMesa, setEditingMesa] = useState<MesaDto | null>(null);
  const [mesaNome, setMesaNome] = useState('');
  const [mesaEtapaId, setMesaEtapaId] = useState('');
  const [mesaDestinoId, setMesaDestinoId] = useState('');
  const [mesaFilaIds, setMesaFilaIds] = useState<string[]>([]);
  const [mesaAtivo, setMesaAtivo] = useState(true);

  // Trocar atendente modal
  const [trocarMesa, setTrocarMesa] = useState<MesaDto | null>(null);
  const [novoAtendenteId, setNovoAtendenteId] = useState('');

  // Forcar pausa modal (4 explicit options)
  const [pausaMesa, setPausaMesa] = useState<MesaDto | null>(null);
  const [pausaDestinoId, setPausaDestinoId] = useState('');

  // Auditoria subtabs
  const [auditoriaTab, setAuditoriaTab] = useState<AuditoriaSubTab>('pendencias');
  const [puladas, setPuladas] = useState<PassagemDto[]>([]);
  const [encaminhadas, setEncaminhadas] = useState<PassagemDto[]>([]);
  const [reencaminharTarget, setReencaminharTarget] = useState<PassagemDto | null>(null);
  const [reencaminharDestinoId, setReencaminharDestinoId] = useState('');

  // Timeline & CSV
  const [eventos, setEventos] = useState<EventoSenhaDto[]>([]);
  const [nextCursorSeq, setNextCursorSeq] = useState<number | null>(null);
  const [filtroTipo, setFiltroTipo] = useState<EventoSenhaTipo | ''>('');
  const [filtroData, setFiltroData] = useState<string>('');
  const [csvDe, setCsvDe] = useState(() => getUnitOperationalDateIso(nowMs, unidade.timezone));
  const [csvAte, setCsvAte] = useState(() => getUnitOperationalDateIso(nowMs, unidade.timezone));
  const [loadingEventos, setLoadingEventos] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  const activeEtapas = useMemo(
    () => [...etapas].filter((e) => e.ativo).sort((a, b) => a.ordem - b.ordem),
    [etapas],
  );
  const activeDestinos = useMemo(
    () => destinos.filter((d) => d.ativo),
    [destinos],
  );
  const activeAtendentes = useMemo(
    () => atendentes.filter((a) => a.ativo),
    [atendentes],
  );
  const activeFilas = useMemo(
    () => filas.filter((f) => f.ativo),
    [filas],
  );

  const aguardandoCount = useMemo(
    () => passagensAtivas.filter((p) => p.estado === 'esperando').length,
    [passagensAtivas],
  );
  const emAtendimentoCount = useMemo(
    () => passagensAtivas.filter((p) => p.estado === 'em_atendimento').length,
    [passagensAtivas],
  );

  const loadPendencias = useCallback(async () => {
    try {
      const res = await adminApi.listarPendencias(unidade.id);
      setPuladas(res.puladas);
      setEncaminhadas(res.encaminhadas_aguardando);
    } catch {
      // Keep previous list if offline/error
    }
  }, [adminApi, unidade.id]);

  const loadEventos = useCallback(
    async (cursor?: number) => {
      setLoadingEventos(true);
      try {
        const res = await adminApi.listarEventos(unidade.id, {
          limite: 30,
          ...(cursor !== undefined ? { cursor_seq: cursor } : {}),
          ...(filtroTipo ? { tipo: filtroTipo } : {}),
          ...(filtroData ? { data_operacional: filtroData } : {}),
        });
        setEventos((prev) => (cursor !== undefined ? [...prev, ...res.eventos] : res.eventos));
        setNextCursorSeq(res.next_cursor_seq);
      } catch (err) {
        onFeedback(
          err instanceof Error ? err.message : 'Não foi possível carregar os eventos.',
          true,
        );
      } finally {
        setLoadingEventos(false);
      }
    },
    [adminApi, unidade.id, filtroTipo, filtroData, onFeedback],
  );

  useEffect(() => {
    void loadPendencias();
  }, [loadPendencias, passagensAtivas]);

  useEffect(() => {
    if (auditoriaTab === 'timeline') {
      void loadEventos();
    }
  }, [auditoriaTab, loadEventos]);

  async function handleToggleRecepcao(
    next: boolean,
    aberturaEmergencial?: boolean,
  ) {
    setBusyAction(true);
    try {
      const res =
        aberturaEmergencial !== undefined
          ? await transport.toggleRecepcao(unidade.id, next, {
              aberturaEmergencial,
            })
          : await transport.toggleRecepcao(unidade.id, next);
      onUnidadeUpdated(res.unidade);
      if (res.expediente_status) {
        onExpedienteStatusChange?.(res.expediente_status);
      } else if (res.unidade.recepcao_aberta) {
        onExpedienteStatusChange?.('aberto');
      }
      if (aberturaEmergencial === true) {
        onFeedback('Abertura emergencial ativada para emissão de senhas fora do horário.');
      } else if (aberturaEmergencial === false) {
        onFeedback('Abertura emergencial encerrada.');
      } else if (
        res.unidade.recepcao_aberta &&
        horarioEvaluation.configurado &&
        !horarioEvaluation.dentroHorario
      ) {
        onFeedback(
          'Recepção habilitada para o próximo horário de funcionamento. O Totem permanece fechado fora do horário; use Abertura emergencial para atender agora.',
        );
      } else {
        onFeedback(
          res.unidade.recepcao_aberta
            ? 'Expediente iniciado e recepção aberta para emissão de senhas.'
            : 'Recepção fechada temporariamente para novas emissões.',
        );
      }
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao atualizar recepção.',
        true,
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleEncerrarExpediente(modo: ExpedienteEncerramentoModo) {
    setBusyAction(true);
    try {
      const res = await transport.encerrarExpediente(unidade.id, modo);
      onUnidadeUpdated({ ...unidade, recepcao_aberta: res.recepcao_aberta });
      onExpedienteStatusChange?.(modo === 'drenar' ? 'drenando' : 'encerrado');
      setShowEncerrarModal(false);
      onFeedback(
        modo === 'drenar'
          ? 'Entrada fechada. O expediente permanecerá drenando as senhas restantes.'
          : 'Expediente encerrado imediatamente.',
      );
      await loadPendencias();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao encerrar expediente.',
        true,
      );
    } finally {
      setBusyAction(false);
    }
  }

  function openCreateMesaModal() {
    const firstEtapa = activeEtapas[0];
    const firstDestino = activeDestinos.find((d) => d.etapa_id === firstEtapa?.id) ?? activeDestinos[0];
    setEditingMesa(null);
    setMesaNome('');
    setMesaEtapaId(firstEtapa?.id ?? '');
    setMesaDestinoId(firstDestino?.id ?? '');
    setMesaFilaIds(firstEtapa?.ordem === 1 ? activeFilas.map((f) => f.id) : []);
    setMesaAtivo(true);
    setMesaModalOpen(true);
  }

  function openEditMesaModal(mesa: MesaDto) {
    setEditingMesa(mesa);
    setMesaNome(mesa.nome);
    setMesaEtapaId(mesa.etapa_id);
    setMesaDestinoId(mesa.destino_id);
    setMesaFilaIds([...mesa.fila_ids]);
    setMesaAtivo(mesa.ativo);
    setMesaModalOpen(true);
  }

  async function handleSubmitMesa(e: FormEvent) {
    e.preventDefault();
    if (!mesaNome.trim() || !mesaEtapaId || !mesaDestinoId) {
      onFeedback('Informe nome, Etapa e Destino da Mesa.', true);
      return;
    }
    setBusyAction(true);
    const effectiveFilaIds = selectedEtapaObj?.ordem === 1 ? mesaFilaIds : [];
    try {
      if (editingMesa) {
        await adminApi.atualizarMesa(unidade.id, editingMesa.id, {
          nome: mesaNome.trim(),
          etapa_id: mesaEtapaId,
          destino_id: mesaDestinoId,
          fila_ids: effectiveFilaIds,
          ativo: mesaAtivo,
        });
        onFeedback('Mesa atualizada.');
      } else {
        await adminApi.criarMesa(unidade.id, {
          nome: mesaNome.trim(),
          etapa_id: mesaEtapaId,
          destino_id: mesaDestinoId,
          fila_ids: effectiveFilaIds,
        });
        onFeedback('Mesa criada.');
      }
      setMesaModalOpen(false);
      await onMesasRefresh();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao salvar Mesa.',
        true,
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleTrocarAtendente(e: FormEvent) {
    e.preventDefault();
    if (!trocarMesa || !novoAtendenteId) {
      return;
    }
    setBusyAction(true);
    try {
      await transport.trocarAtendenteMesa(unidade.id, trocarMesa.id, novoAtendenteId);
      setTrocarMesa(null);
      onFeedback(`Atendente atualizado na ${trocarMesa.nome}.`);
      await onMesasRefresh();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao trocar atendente.',
        true,
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleForcarPausa(desfecho?: ForcarPausaDesfecho) {
    if (!pausaMesa) {
      return;
    }
    if (desfecho === 'encaminhar' && !pausaDestinoId) {
      onFeedback('Selecione o Destino para encaminhar antes de pausar.', true);
      return;
    }
    setBusyAction(true);
    try {
      await transport.forcarPausaMesa(
        unidade.id,
        pausaMesa.id,
        desfecho,
        desfecho === 'encaminhar' ? pausaDestinoId : undefined,
      );
      setPausaMesa(null);
      onFeedback(`${pausaMesa.nome} colocada em pausa.`);
      await onMesasRefresh();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao forçar pausa.',
        true,
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDestravarPin(mesaId: string) {
    setBusyAction(true);
    try {
      await transport.destravarPinMesa(unidade.id, mesaId);
      onFeedback('Bloqueio de PIN removido.');
      await onMesasRefresh();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao destravar PIN.',
        true,
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleReinserir(passagemId: string) {
    setBusyAction(true);
    try {
      await transport.reinserirPassagem(unidade.id, passagemId);
      onFeedback('Senha reinserida no fim da fila com novo relógio de SLA.');
      await loadPendencias();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao reinserir senha.',
        true,
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleReencaminhar(e: FormEvent) {
    e.preventDefault();
    if (!reencaminharTarget || !reencaminharDestinoId) {
      return;
    }
    setBusyAction(true);
    try {
      await transport.reencaminharPassagem(
        unidade.id,
        reencaminharTarget.id,
        reencaminharDestinoId,
      );
      setReencaminharTarget(null);
      onFeedback('Destino atualizado preservando o horário de entrada original.');
      await loadPendencias();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao reencaminhar destino.',
        true,
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleExportarCsv() {
    const rangeErr = validateCsvDateRange(csvDe, csvAte);
    if (rangeErr) {
      onFeedback(rangeErr, true);
      return;
    }
    setExportingCsv(true);
    try {
      const file = await adminApi.exportarCsvAuditoria(unidade.id, {
        de: csvDe,
        ate: csvAte,
        ...(filtroTipo ? { tipo: filtroTipo } : {}),
      });
      if (typeof URL.createObjectURL === 'function') {
        const blob = new Blob([file.content], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = file.filename;
        anchor.click();
        URL.revokeObjectURL(url);
      }
      onFeedback(`Arquivo ${file.filename} exportado.`);
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao exportar CSV.',
        true,
      );
    } finally {
      setExportingCsv(false);
    }
  }

  const destinosForSelectedEtapa = useMemo(
    () => activeDestinos.filter((d) => d.etapa_id === mesaEtapaId),
    [activeDestinos, mesaEtapaId],
  );
  const selectedEtapaObj = useMemo(
    () => etapas.find((e) => e.id === mesaEtapaId) ?? null,
    [etapas, mesaEtapaId],
  );
  const pausaActivePassagem = useMemo(
    () =>
      pausaMesa
        ? passagensAtivas.find(
            (p) => p.mesa_id === pausaMesa.id && p.estado === 'em_atendimento',
          ) ?? null
        : null,
    [pausaMesa, passagensAtivas],
  );

  return (
    <div className="grid grid-cols-1 gap-4 @4xl:grid-cols-12">
      {/* Card Executivo */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
                Controle do expediente
              </h2>
              <span
                data-testid="expediente-status-badge"
                className={`text-[length:var(--qf-text-body-sm)] font-semibold ${CONTROLE_TONE_CLASS[controleState.statusTone]}`}
              >
                {controleState.statusLabel}
              </span>
            </div>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {controleState.subtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {controleState.primaryAction ? (
              <PillButton
                type="button"
                variant={controleState.primaryAction.variant}
                icon={
                  controleState.primaryAction.kind === 'emergencial' ? (
                    <Clock size={16} strokeWidth={2.25} />
                  ) : (
                    <Play size={16} strokeWidth={2.25} />
                  )
                }
                onClick={() =>
                  controleState.primaryAction!.kind === 'emergencial'
                    ? void handleToggleRecepcao(true, true)
                    : void handleToggleRecepcao(true)
                }
                disabled={busyAction}
              >
                {controleState.primaryAction.label}
              </PillButton>
            ) : null}
            {controleState.secondaryEmergencyAction ? (
              <PillButton
                type="button"
                variant="secondary"
                onClick={() => void handleToggleRecepcao(true, false)}
                disabled={busyAction}
              >
                {controleState.secondaryEmergencyAction.label}
              </PillButton>
            ) : null}
            {controleState.showEncerrarButton ? (
              <PillButton
                type="button"
                variant="danger"
                icon={<Power size={16} strokeWidth={2.25} />}
                onClick={() => setShowEncerrarModal(true)}
                disabled={busyAction}
              >
                Encerrar expediente
              </PillButton>
            ) : null}
          </div>
        </div>

        <div className="mt-5 border-t border-[var(--qf-border)] pt-4">
          <EditorialSwitch
            id="switch-recepcao-aberta"
            checked={unidade.recepcao_aberta}
            onChange={(next) => void handleToggleRecepcao(next)}
            label={controleState.switchLabel}
            description={controleState.switchDescription}
            disabled={busyAction}
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--qf-border)] pt-4">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Clock size={15} strokeWidth={2.25} className="text-[var(--qf-ink-muted)]" aria-hidden="true" />
              <span className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
                Horário de funcionamento
              </span>
              {controleState.showEmergencyOperatingHoursBadge ? (
                <span
                  data-testid="operating-hours-status-badge"
                  className="qf-tabular-nums text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-status-warn-ink)]"
                >
                  Abertura emergencial ativa
                </span>
              ) : horarioEvaluation.configurado && horarioEvaluation.dentroHorario && horarioEvaluation.periodoAtual ? (
                <span
                  data-testid="operating-hours-status-badge"
                  className="qf-tabular-nums text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-status-ok-ink)]"
                >
                  Dentro do horário ({horarioEvaluation.periodoAtual.inicio}–{horarioEvaluation.periodoAtual.fim})
                </span>
              ) : horarioEvaluation.configurado && !horarioEvaluation.dentroHorario ? (
                <span
                  data-testid="operating-hours-status-badge"
                  className="qf-tabular-nums text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-status-warn-ink)]"
                >
                  Fora do horário · {formatProximoRetorno(horarioEvaluation.proximoPeriodo)}
                </span>
              ) : null}
            </div>
            <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {horarioResumoTexto}
            </p>
          </div>
        </div>
      </section>

      {/* Alertas Ativos Reais */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-5">
        <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
          Alertas operacionais
        </h2>
        <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
          {aguardandoCount} aguardando · {emAtendimentoCount} em atendimento · {puladas.length} puladas
        </p>

        {alertasAtivos.length === 0 ? (
          <div className="mt-5 rounded-2xl bg-[var(--qf-surface-recessed)] px-4 py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            Nenhum alerta ativo no momento. Dispositivos e Mesas operam dentro do esperado.
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--qf-border)]">
            {alertasAtivos.map((alerta) => (
              <li
                key={alerta.id}
                className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <AlertTriangle
                    size={18}
                    strokeWidth={2.25}
                    className="mt-0.5 shrink-0 text-[var(--qf-status-warn-ink)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
                      {alerta.titulo}
                    </p>
                    <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      {alerta.detalhe}
                    </p>
                  </div>
                </div>
                {alerta.tipo === 'mesa_pin_travada' ? (
                  <PillButton
                    variant="secondary"
                    onClick={() => void handleDestravarPin(alerta.recurso_id)}
                    icon={<KeyRound size={15} strokeWidth={2.25} />}
                  >
                    Destravar PIN
                  </PillButton>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Mesas */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-12">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              Mesas
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              Gerencie postos de atendimento, troca de Atendente, pausa assistida e desbloqueio de PIN.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canonicalMesaPath ? (
              <a
                href={withAppBase(canonicalMesaPath)}
                target="_blank"
                rel="noopener noreferrer"
                className={SECONDARY_PILL_LINK_CLASS}
              >
                <ExternalLink size={15} strokeWidth={2.25} aria-hidden="true" />
                <span>Abrir painel das mesas</span>
              </a>
            ) : null}
            <PillButton
              variant="primary"
              icon={<Plus size={16} strokeWidth={2.25} />}
              onClick={openCreateMesaModal}
            >
              Nova mesa
            </PillButton>
          </div>
        </div>

        <div className="mt-4 divide-y divide-[var(--qf-border)]">
          {mesas.length === 0 ? (
            <p className="py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              Nenhuma Mesa cadastrada nesta Unidade.
            </p>
          ) : (
            mesas.map((mesa) => {
              const etapa = etapas.find((e) => e.id === mesa.etapa_id);
              const destino = destinos.find((d) => d.id === mesa.destino_id);
              const activePassagem = passagensAtivas.find(
                (p) => p.mesa_id === mesa.id && p.estado === 'em_atendimento',
              );
              const pinLocked = isMesaPinLocked(mesa, nowMs);
              const filaPrefixos = mesa.fila_ids
                .map((fid) => filas.find((f) => f.id === fid)?.prefixo)
                .filter(Boolean)
                .join(', ');

              return (
                <div
                  key={mesa.id}
                  data-testid={`mesa-row-${mesa.id}`}
                  className="flex flex-col justify-between gap-3 py-4 @4xl:flex-row @4xl:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <span className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                        {mesa.nome}
                      </span>
                      <span className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
                        {MESA_STATUS_LABELS[mesa.status]}
                        {!mesa.ativo ? ' · Inativa' : ''}
                      </span>
                      {activePassagem ? (
                        <span className="qf-mono text-[length:var(--qf-text-code-ticket)] font-bold text-[var(--qf-status-ok-ink)]">
                          {activePassagem.codigo}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      {etapa?.nome ?? 'Etapa'} · {destino?.nome ?? 'Destino'}
                      {mesa.atendente_atual_nome
                        ? ` · Atendente: ${mesa.atendente_atual_nome}`
                        : ' · Sem atendente'}
                      {filaPrefixos ? ` · Filas: ${filaPrefixos}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {pinLocked ? (
                      <PillButton
                        variant="secondary"
                        icon={<KeyRound size={15} strokeWidth={2.25} />}
                        onClick={() => void handleDestravarPin(mesa.id)}
                        disabled={busyAction}
                      >
                        Destravar PIN
                      </PillButton>
                    ) : null}
                    <PillButton
                      variant="secondary"
                      icon={<UserCheck size={15} strokeWidth={2.25} />}
                      onClick={() => {
                        setTrocarMesa(mesa);
                        setNovoAtendenteId(
                          mesa.atendente_atual_id ?? activeAtendentes[0]?.id ?? '',
                        );
                      }}
                      disabled={activeAtendentes.length === 0}
                    >
                      Trocar atendente
                    </PillButton>
                    <PillButton
                      variant="secondary"
                      icon={<PauseCircle size={15} strokeWidth={2.25} />}
                      onClick={() => {
                        setPausaMesa(mesa);
                        const firstOther = activeDestinos.find(
                          (d) => d.id !== mesa.destino_id,
                        );
                        setPausaDestinoId(firstOther?.id ?? activeDestinos[0]?.id ?? '');
                      }}
                    >
                      Forçar pausa
                    </PillButton>
                    <PillButton
                      variant="secondary"
                      icon={<Pencil size={15} strokeWidth={2.25} />}
                      onClick={() => openEditMesaModal(mesa)}
                    >
                      Editar
                    </PillButton>
                    {canonicalMesaPath && mesa.ativo ? (
                      <a
                        href={`${withAppBase(canonicalMesaPath)}?mesa=${encodeURIComponent(mesa.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={SECONDARY_PILL_LINK_CLASS}
                      >
                        <ExternalLink size={15} strokeWidth={2.25} aria-hidden="true" />
                        <span>Abrir tela</span>
                      </a>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Auditoria */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-12">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              Auditoria e exceções
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              Recupere senhas puladas, ajuste destinos encaminhados e exporte a trilha do expediente.
            </p>
          </div>
          <SegmentedControl
            ariaLabel="Modo de auditoria"
            value={auditoriaTab}
            onChange={setAuditoriaTab}
            options={[
              { value: 'pendencias', label: 'Pendências e exceções' },
              { value: 'timeline', label: 'Linha do tempo' },
            ]}
          />
        </div>

        {auditoriaTab === 'pendencias' ? (
          <div className="mt-5 grid grid-cols-1 gap-6 @4xl:grid-cols-2">
            <div>
              <h3 className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)] qf-tabular-nums">
                Senhas puladas ({puladas.length})
              </h3>
              <div className="mt-3 divide-y divide-[var(--qf-border)]">
                {puladas.length === 0 ? (
                  <p className="py-3 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                    Nenhuma senha pulada pendente neste expediente.
                  </p>
                ) : (
                  puladas.map((p) => {
                    const fila = filas.find((f) => f.id === p.fila_id);
                    const destino = destinos.find((d) => d.id === p.destino_id);
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 py-3"
                      >
                        <div>
                          <span className="qf-mono text-[length:var(--qf-text-code-ticket)] font-bold text-[var(--qf-ink)]">
                            {p.codigo}
                          </span>
                          <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                            {fila?.nome ?? 'Fila'} · {destino?.nome ?? 'Destino'}
                          </p>
                        </div>
                        <PillButton
                          variant="secondary"
                          icon={<RotateCcw size={15} strokeWidth={2.25} />}
                          onClick={() => void handleReinserir(p.id)}
                          disabled={busyAction}
                        >
                          Reinserir na fila
                        </PillButton>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div>
              <h3 className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)] qf-tabular-nums">
                Encaminhadas aguardando ({encaminhadas.length})
              </h3>
              <div className="mt-3 divide-y divide-[var(--qf-border)]">
                {encaminhadas.length === 0 ? (
                  <p className="py-3 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                    Nenhuma senha aguardando em etapa posterior.
                  </p>
                ) : (
                  encaminhadas.map((p) => {
                    const destino = destinos.find((d) => d.id === p.destino_id);
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 py-3"
                      >
                        <div>
                          <span className="qf-mono text-[length:var(--qf-text-code-ticket)] font-bold text-[var(--qf-ink)]">
                            {p.codigo}
                          </span>
                          <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                            Destino atual: {destino?.nome ?? 'Destino'}
                          </p>
                        </div>
                        <PillButton
                          variant="secondary"
                          icon={<ArrowRightLeft size={15} strokeWidth={2.25} />}
                          onClick={() => {
                            setReencaminharTarget(p);
                            const nextDest = activeDestinos.find((d) => d.id !== p.destino_id);
                            setReencaminharDestinoId(nextDest?.id ?? '');
                          }}
                        >
                          Reencaminhar destino
                        </PillButton>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--qf-border)] pb-4">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label
                    htmlFor="audit-filtro-tipo"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    Tipo de evento
                  </label>
                  <select
                    id="audit-filtro-tipo"
                    value={filtroTipo}
                    onChange={(e) => setFiltroTipo(e.target.value as EventoSenhaTipo | '')}
                    className="mt-1 min-h-[42px] rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
                  >
                    <option value="">Todos os eventos</option>
                    {Object.entries(EVENTO_TIPO_LABELS).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="audit-filtro-data"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    Data operacional
                  </label>
                  <input
                    id="audit-filtro-data"
                    type="date"
                    value={filtroData}
                    onChange={(e) => setFiltroData(e.target.value)}
                    className="mt-1 min-h-[42px] rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)] qf-tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label
                    htmlFor="audit-csv-de"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    Exportar de
                  </label>
                  <input
                    id="audit-csv-de"
                    type="date"
                    value={csvDe}
                    onChange={(e) => setCsvDe(e.target.value)}
                    className="mt-1 min-h-[42px] rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)] qf-tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="audit-csv-ate"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    Até
                  </label>
                  <input
                    id="audit-csv-ate"
                    type="date"
                    value={csvAte}
                    onChange={(e) => setCsvAte(e.target.value)}
                    className="mt-1 min-h-[42px] rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)] qf-tabular-nums"
                  />
                </div>
                <PillButton
                  variant="primary"
                  icon={<Download size={16} strokeWidth={2.25} />}
                  onClick={() => void handleExportarCsv()}
                  disabled={exportingCsv}
                >
                  {exportingCsv ? 'Exportando...' : 'Exportar CSV'}
                </PillButton>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[length:var(--qf-text-table-compact)]">
                <thead>
                  <tr className="border-b border-[var(--qf-border-strong)] text-[var(--qf-ink-muted)]">
                    <th className="py-2.5 pr-4 font-semibold">Sequência</th>
                    <th className="py-2.5 pr-4 font-semibold">Evento</th>
                    <th className="py-2.5 pr-4 font-semibold">Horário</th>
                    <th className="py-2.5 font-semibold">Detalhes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qf-border)]">
                  {eventos.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-[var(--qf-ink-muted)]">
                        {loadingEventos
                          ? 'Carregando linha do tempo...'
                          : 'Nenhum evento encontrado para os filtros aplicados.'}
                      </td>
                    </tr>
                  ) : (
                    eventos.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2.5 pr-4 qf-tabular-nums text-[var(--qf-ink-muted)]">
                          #{ev.seq}
                        </td>
                        <td className="py-2.5 pr-4 font-semibold text-[var(--qf-ink)]">
                          {EVENTO_TIPO_LABELS[ev.tipo] ?? ev.tipo}
                        </td>
                        <td className="py-2.5 pr-4 qf-tabular-nums text-[var(--qf-ink-muted)]">
                          {formatIsoDateTimePtBr(ev.criado_em)}
                        </td>
                        <td className="py-2.5 text-[var(--qf-ink-muted)]">
                          {typeof ev.payload.codigo === 'string' ? (
                            <span className="qf-mono mr-2 font-bold text-[var(--qf-ink)]">
                              {ev.payload.codigo}
                            </span>
                          ) : null}
                          {typeof ev.payload.motivo === 'string' && ev.payload.motivo
                            ? ev.payload.motivo
                            : ''}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {nextCursorSeq !== null ? (
              <div className="pt-2">
                <PillButton
                  variant="secondary"
                  onClick={() => void loadEventos(nextCursorSeq)}
                  disabled={loadingEventos}
                >
                  {loadingEventos ? 'Carregando...' : 'Carregar mais'}
                </PillButton>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* Modal Encerrar Expediente */}
      {showEncerrarModal ? (
        <ModalDialog
          title="Confirmar encerramento do expediente"
          description="Revise as pendências atuais antes de escolher como encerrar o dia."
          onClose={() => setShowEncerrarModal(false)}
        >
          <div className="rounded-2xl bg-[var(--qf-surface-recessed)] p-4 qf-tabular-nums">
            <p className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
              Resumo de pendências
            </p>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {aguardandoCount} esperando · {emAtendimentoCount} em atendimento · {puladas.length} puladas
            </p>
          </div>

          <div className="mt-5 flex flex-col gap-3">
            <PillButton
              variant="primary"
              onClick={() => void handleEncerrarExpediente('drenar')}
              disabled={busyAction}
              className="w-full"
            >
              Fechar entrada e atender restantes
            </PillButton>
            <PillButton
              variant="danger"
              onClick={() => void handleEncerrarExpediente('imediato')}
              disabled={busyAction}
              className="w-full"
            >
              Encerrar agora
            </PillButton>
            <PillButton
              variant="secondary"
              onClick={() => setShowEncerrarModal(false)}
              className="w-full"
            >
              Cancelar
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}

      {/* Modal Criar/Editar Mesa */}
      {mesaModalOpen ? (
        <ModalDialog
          title={editingMesa ? `Editar ${editingMesa.nome}` : 'Nova mesa'}
          onClose={() => setMesaModalOpen(false)}
        >
          <form onSubmit={handleSubmitMesa} className="space-y-4">
            <div>
              <label
                htmlFor="mesa-nome-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Nome da mesa
              </label>
              <input
                id="mesa-nome-input"
                type="text"
                required
                value={mesaNome}
                onChange={(e) => setMesaNome(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                placeholder="Ex.: Mesa 04"
              />
            </div>

            <div>
              <label
                htmlFor="mesa-etapa-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Etapa
              </label>
              <select
                id="mesa-etapa-select"
                value={mesaEtapaId}
                onChange={(e) => {
                  const nextEtapaId = e.target.value;
                  setMesaEtapaId(nextEtapaId);
                  const nextEtapa = activeEtapas.find((et) => et.id === nextEtapaId);
                  if (nextEtapa?.ordem !== 1) {
                    setMesaFilaIds([]);
                  }
                  const nextDest = activeDestinos.find((d) => d.etapa_id === nextEtapaId);
                  setMesaDestinoId(nextDest?.id ?? '');
                }}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {activeEtapas.map((et) => (
                  <option key={et.id} value={et.id}>
                    {et.nome} ({et.rotulo_mesa})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="mesa-destino-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Destino
              </label>
              <select
                id="mesa-destino-select"
                value={mesaDestinoId}
                onChange={(e) => setMesaDestinoId(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {destinosForSelectedEtapa.map((dest) => (
                  <option key={dest.id} value={dest.id}>
                    {dest.nome}
                  </option>
                ))}
              </select>
            </div>

            {selectedEtapaObj?.ordem === 1 ? (
              <div>
                <span className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
                  Filas atendidas nesta Mesa
                </span>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {activeFilas.map((fila) => {
                    const checked = mesaFilaIds.includes(fila.id);
                    return (
                      <label
                        key={fila.id}
                        className="flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--qf-surface-recessed)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setMesaFilaIds((prev) => [...prev, fila.id]);
                            } else {
                              setMesaFilaIds((prev) => prev.filter((id) => id !== fila.id));
                            }
                          }}
                        />
                        <span className="qf-mono font-bold">{fila.prefixo}</span>
                        <span>{fila.nome}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {editingMesa ? (
              <EditorialSwitch
                id="mesa-ativo-switch"
                checked={mesaAtivo}
                onChange={setMesaAtivo}
                label="Mesa ativa"
              />
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <PillButton
                variant="secondary"
                onClick={() => setMesaModalOpen(false)}
              >
                Cancelar
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busyAction}>
                Salvar mesa
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Trocar Atendente */}
      {trocarMesa ? (
        <ModalDialog
          title={`Trocar atendente: ${trocarMesa.nome}`}
          description="O atendimento em andamento na Mesa é preservado durante a troca."
          onClose={() => setTrocarMesa(null)}
        >
          <form onSubmit={handleTrocarAtendente} className="space-y-4">
            <div>
              <label
                htmlFor="trocar-atendente-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Novo atendente
              </label>
              <select
                id="trocar-atendente-select"
                value={novoAtendenteId}
                onChange={(e) => setNovoAtendenteId(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {activeAtendentes.map((at) => (
                  <option key={at.id} value={at.id}>
                    {at.nome}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <PillButton variant="secondary" onClick={() => setTrocarMesa(null)}>
                Cancelar
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busyAction}>
                Confirmar troca
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Forcar Pausa (4 opcoes) */}
      {pausaMesa ? (
        <ModalDialog
          title={`Forçar pausa: ${pausaMesa.nome}`}
          description={
            pausaActivePassagem
              ? `A senha ${pausaActivePassagem.codigo} está em atendimento. Escolha o desfecho antes de pausar.`
              : 'Nenhuma senha está em atendimento neste posto no momento.'
          }
          onClose={() => setPausaMesa(null)}
        >
          <div className="space-y-3">
            {pausaActivePassagem ? (
              <>
                <PillButton
                  variant="primary"
                  className="w-full"
                  onClick={() => void handleForcarPausa('concluir')}
                  disabled={busyAction}
                >
                  Concluir atendimento atual e pausar
                </PillButton>

                <div className="rounded-2xl bg-[var(--qf-surface-recessed)] p-4 space-y-2.5">
                  <label
                    htmlFor="pausa-destino-select"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    Destino para encaminhamento
                  </label>
                  <select
                    id="pausa-destino-select"
                    value={pausaDestinoId}
                    onChange={(e) => setPausaDestinoId(e.target.value)}
                    className="min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                  >
                    {activeDestinos
                      .filter((d) => d.id !== pausaMesa.destino_id)
                      .map((dest) => (
                        <option key={dest.id} value={dest.id}>
                          {dest.nome}
                        </option>
                      ))}
                  </select>
                  <PillButton
                    variant="secondary"
                    className="w-full"
                    onClick={() => void handleForcarPausa('encaminhar')}
                    disabled={
                      busyAction ||
                      activeDestinos.filter((d) => d.id !== pausaMesa.destino_id).length === 0
                    }
                  >
                    Encaminhar e pausar
                  </PillButton>
                </div>

                <PillButton
                  variant="secondary"
                  className="w-full"
                  onClick={() => void handleForcarPausa('devolver_espera')}
                  disabled={busyAction}
                >
                  Devolver ao topo da fila e pausar
                </PillButton>
              </>
            ) : (
              <PillButton
                variant="primary"
                className="w-full"
                onClick={() => void handleForcarPausa(undefined)}
                disabled={busyAction}
              >
                Pausar mesa agora
              </PillButton>
            )}

            <PillButton
              variant="secondary"
              className="w-full"
              onClick={() => setPausaMesa(null)}
            >
              Cancelar
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}

      {/* Modal Reencaminhar Destino */}
      {reencaminharTarget ? (
        <ModalDialog
          title={`Reencaminhar senha ${reencaminharTarget.codigo}`}
          description="Atualiza o destino preservando o horário de entrada original da passagem."
          onClose={() => setReencaminharTarget(null)}
        >
          <form onSubmit={handleReencaminhar} className="space-y-4">
            <div>
              <label
                htmlFor="reencaminhar-destino-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Novo destino
              </label>
              <select
                id="reencaminhar-destino-select"
                value={reencaminharDestinoId}
                onChange={(e) => setReencaminharDestinoId(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {activeDestinos
                  .filter((d) => d.id !== reencaminharTarget.destino_id)
                  .map((dest) => (
                    <option key={dest.id} value={dest.id}>
                      {dest.nome}
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <PillButton
                variant="secondary"
                onClick={() => setReencaminharTarget(null)}
              >
                Cancelar
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busyAction}>
                Confirmar destino
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}
    </div>
  );
}
