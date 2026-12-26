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
import { useTranslation } from 'react-i18next';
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
  EVENTO_SENHA_TIPOS,
  avaliarHorarioFuncionamento,
  formatHorariosFuncionamentoResumo,
  resolveQFlowLocale,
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
import { formatDateTime } from '../../i18n/index.js';
import {
  buildCanonicalUnitPath,
  isValidCanonicalSlug,
} from '../../routes/canonical-paths.js';
import { withAppBase } from '../../lib/app-base.js';
import type { AdminUnitApi } from '../../transports/admin-api.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { EditorialSwitch, ModalDialog } from './AdminPrimitives.js';
import {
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
  const { t, i18n } = useTranslation('admin');
  const activeLocale = resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);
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

  const localizedExpediente = useMemo(() => {
    const sit = controleState.situation;
    const configured = horarioEvaluation.configurado;
    const foraHorario = configured && !horarioEvaluation.dentroHorario;
    switch (sit) {
      case 'encerrado_fora_horario':
        return {
          statusLabel: t('expediente.situations.encerrado_fora_horario.statusLabel'),
          subtitle: t('expediente.situations.encerrado_fora_horario.subtitle'),
          primaryLabel: t('expediente.situations.encerrado_fora_horario.primaryAction'),
          secondaryLabel: null,
          switchLabel: t('expediente.situations.encerrado_fora_horario.switchLabel'),
          switchDescription: t('expediente.situations.encerrado_fora_horario.switchDescription'),
        };
      case 'encerrado':
        return {
          statusLabel: t('expediente.situations.encerrado.statusLabel'),
          subtitle: configured
            ? t('expediente.situations.encerrado.subtitleConfigured')
            : t('expediente.situations.encerrado.subtitleDefault'),
          primaryLabel: t('expediente.situations.encerrado.primaryAction'),
          secondaryLabel: null,
          switchLabel: t('expediente.situations.encerrado.switchLabel'),
          switchDescription: t('expediente.situations.encerrado.switchDescription'),
        };
      case 'drenando':
        return {
          statusLabel: t('expediente.situations.drenando.statusLabel'),
          subtitle: foraHorario
            ? t('expediente.situations.drenando.subtitleOutside')
            : t('expediente.situations.drenando.subtitleDefault'),
          primaryLabel: foraHorario
            ? t('expediente.situations.drenando.primaryActionOutside')
            : t('expediente.situations.drenando.primaryActionDefault'),
          secondaryLabel: null,
          switchLabel: t('expediente.situations.drenando.switchLabel'),
          switchDescription: t('expediente.situations.drenando.switchDescription'),
        };
      case 'abertura_emergencial':
        return {
          statusLabel: t('expediente.situations.abertura_emergencial.statusLabel'),
          subtitle: t('expediente.situations.abertura_emergencial.subtitle'),
          primaryLabel: null,
          secondaryLabel: t('expediente.situations.abertura_emergencial.secondaryEmergencyAction'),
          switchLabel: t('expediente.situations.abertura_emergencial.switchLabel'),
          switchDescription: t('expediente.situations.abertura_emergencial.switchDescription'),
        };
      case 'fora_horario':
        return {
          statusLabel: t('expediente.situations.fora_horario.statusLabel'),
          subtitle: t('expediente.situations.fora_horario.subtitle'),
          primaryLabel: t('expediente.situations.fora_horario.primaryAction'),
          secondaryLabel: null,
          switchLabel: unidade.recepcao_aberta
            ? t('expediente.situations.fora_horario.switchLabelOpen')
            : t('expediente.situations.fora_horario.switchLabelClosed'),
          switchDescription: unidade.recepcao_aberta
            ? t('expediente.situations.fora_horario.switchDescriptionOpen')
            : t('expediente.situations.fora_horario.switchDescriptionClosed'),
        };
      case 'recepcao_pausada':
        return {
          statusLabel: t('expediente.situations.recepcao_pausada.statusLabel'),
          subtitle: t('expediente.situations.recepcao_pausada.subtitle'),
          primaryLabel: t('expediente.situations.recepcao_pausada.primaryAction'),
          secondaryLabel: null,
          switchLabel: t('expediente.situations.recepcao_pausada.switchLabel'),
          switchDescription: t('expediente.situations.recepcao_pausada.switchDescription'),
        };
      case 'aberto':
        return {
          statusLabel: t('expediente.situations.aberto.statusLabel'),
          subtitle: configured
            ? t('expediente.situations.aberto.subtitleConfigured')
            : t('expediente.situations.aberto.subtitleDefault'),
          primaryLabel: null,
          secondaryLabel: null,
          switchLabel: t('expediente.situations.aberto.switchLabel'),
          switchDescription: t('expediente.situations.aberto.switchDescription'),
        };
    }
  }, [controleState.situation, horarioEvaluation.configurado, horarioEvaluation.dentroHorario, t, unidade.recepcao_aberta]);

  const horarioResumoTexto = useMemo(() => {
    if (unidade.horarios_funcionamento) {
      return formatHorariosFuncionamentoResumo(unidade.horarios_funcionamento);
    }
    return unidade.horario_funcionamento || t('operatingHours.noAutoControl');
  }, [unidade.horarios_funcionamento, unidade.horario_funcionamento, t]);

  const nextReturnText = useMemo(() => {
    const proximo = horarioEvaluation.proximoPeriodo;
    if (!proximo) return t('operatingHours.nextReturnNone');
    if (proximo.offsetDias === 0) return t('operatingHours.nextReturnToday', { time: proximo.periodo.inicio });
    if (proximo.offsetDias === 1) return t('operatingHours.nextReturnTomorrow', { time: proximo.periodo.inicio });
    return t('operatingHours.nextReturnDay', {
      day: t(`weekdays.${proximo.dia}`),
      time: proximo.periodo.inicio,
    });
  }, [horarioEvaluation.proximoPeriodo, t]);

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
          err instanceof Error ? err.message : t('operacao.feedback.eventsLoadError'),
          true,
        );
      } finally {
        setLoadingEventos(false);
      }
    },
    [adminApi, unidade.id, filtroTipo, filtroData, onFeedback, t],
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
        onFeedback(t('operacao.feedback.emergencyActivated'));
      } else if (aberturaEmergencial === false) {
        onFeedback(t('operacao.feedback.emergencyEnded'));
      } else if (
        res.unidade.recepcao_aberta &&
        horarioEvaluation.configurado &&
        !horarioEvaluation.dentroHorario
      ) {
        onFeedback(t('operacao.feedback.receptionScheduled'));
      } else {
        onFeedback(
          res.unidade.recepcao_aberta
            ? t('operacao.feedback.receptionOpened')
            : t('operacao.feedback.receptionClosed'),
        );
      }
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('operacao.feedback.receptionUpdateError'),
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
          ? t('operacao.feedback.dayDraining')
          : t('operacao.feedback.dayClosed'),
      );
      await loadPendencias();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('operacao.feedback.dayCloseError'),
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
      onFeedback(t('operacao.feedback.mesaMissingFields'), true);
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
        onFeedback(t('operacao.feedback.mesaUpdated'));
      } else {
        await adminApi.criarMesa(unidade.id, {
          nome: mesaNome.trim(),
          etapa_id: mesaEtapaId,
          destino_id: mesaDestinoId,
          fila_ids: effectiveFilaIds,
        });
        onFeedback(t('operacao.feedback.mesaCreated'));
      }
      setMesaModalOpen(false);
      await onMesasRefresh();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('operacao.feedback.mesaSaveError'),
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
      onFeedback(t('operacao.feedback.attendantSwapped', { name: trocarMesa.nome }));
      await onMesasRefresh();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('operacao.feedback.attendantSwapError'),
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
      onFeedback(t('operacao.feedback.pauseSelectDestination'), true);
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
      onFeedback(t('operacao.feedback.mesaPaused', { name: pausaMesa.nome }));
      await onMesasRefresh();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('operacao.feedback.pauseError'),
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
      onFeedback(t('operacao.feedback.pinUnlocked'));
      await onMesasRefresh();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('operacao.feedback.pinUnlockError'),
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
      onFeedback(t('operacao.feedback.ticketRequeued'));
      await loadPendencias();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('operacao.feedback.requeueError'),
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
      onFeedback(t('operacao.feedback.destinationUpdated'));
      await loadPendencias();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('operacao.feedback.reforwardError'),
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
        locale: activeLocale,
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
      onFeedback(t('operacao.feedback.csvExported', { filename: file.filename }));
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('operacao.feedback.csvExportError'),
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
                {t('expediente.cardTitle')}
              </h2>
              <span
                data-testid="expediente-status-badge"
                className={`text-[length:var(--qf-text-body-sm)] font-semibold ${CONTROLE_TONE_CLASS[controleState.statusTone]}`}
              >
                {localizedExpediente.statusLabel}
              </span>
            </div>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {localizedExpediente.subtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {controleState.primaryAction && localizedExpediente.primaryLabel ? (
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
                {localizedExpediente.primaryLabel}
              </PillButton>
            ) : null}
            {controleState.secondaryEmergencyAction && localizedExpediente.secondaryLabel ? (
              <PillButton
                type="button"
                variant="secondary"
                onClick={() => void handleToggleRecepcao(true, false)}
                disabled={busyAction}
              >
                {localizedExpediente.secondaryLabel}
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
                {t('expediente.closeServiceDay')}
              </PillButton>
            ) : null}
          </div>
        </div>

        <div className="mt-5 border-t border-[var(--qf-border)] pt-4">
          <EditorialSwitch
            id="switch-recepcao-aberta"
            checked={unidade.recepcao_aberta}
            onChange={(next) => void handleToggleRecepcao(next)}
            label={localizedExpediente.switchLabel}
            description={localizedExpediente.switchDescription}
            disabled={busyAction}
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--qf-border)] pt-4">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Clock size={15} strokeWidth={2.25} className="text-[var(--qf-ink-muted)]" aria-hidden="true" />
              <span className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
                {t('expediente.operatingHoursTitle')}
              </span>
              {controleState.showEmergencyOperatingHoursBadge ? (
                <span
                  data-testid="operating-hours-status-badge"
                  className="qf-tabular-nums text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-status-warn-ink)]"
                >
                  {t('operatingHours.emergencyActive')}
                </span>
              ) : horarioEvaluation.configurado && horarioEvaluation.dentroHorario && horarioEvaluation.periodoAtual ? (
                <span
                  data-testid="operating-hours-status-badge"
                  className="qf-tabular-nums text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-status-ok-ink)]"
                >
                  {t('operatingHours.withinHours', {
                    start: horarioEvaluation.periodoAtual.inicio,
                    end: horarioEvaluation.periodoAtual.fim,
                  })}
                </span>
              ) : horarioEvaluation.configurado && !horarioEvaluation.dentroHorario ? (
                <span
                  data-testid="operating-hours-status-badge"
                  className="qf-tabular-nums text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-status-warn-ink)]"
                >
                  {t('operatingHours.outsideHours', { next: nextReturnText })}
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
          {t('operacao.alerts.title')}
        </h2>
        <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
          {t('operacao.alerts.summary', {
            count: aguardandoCount,
            inService: emAtendimentoCount,
            skipped: puladas.length,
          })}
        </p>

        {alertasAtivos.length === 0 ? (
          <div className="mt-5 rounded-2xl bg-[var(--qf-surface-recessed)] px-4 py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            {t('operacao.alerts.empty')}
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
                    {t('operacao.alerts.unlockPin')}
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
              {t('operacao.mesas.title')}
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('operacao.mesas.subtitle')}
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
                <span>{t('operacao.mesas.openBoard')}</span>
              </a>
            ) : null}
            <PillButton
              variant="primary"
              icon={<Plus size={16} strokeWidth={2.25} />}
              onClick={openCreateMesaModal}
            >
              {t('operacao.mesas.newMesa')}
            </PillButton>
          </div>
        </div>

        <div className="mt-4 divide-y divide-[var(--qf-border)]">
          {mesas.length === 0 ? (
            <p className="py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('operacao.mesas.empty')}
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
                        {t(`mesaStatus.${mesa.status}`)}
                        {!mesa.ativo ? t('operacao.mesas.inactiveSuffix') : ''}
                      </span>
                      {activePassagem ? (
                        <span className="qf-mono text-[length:var(--qf-text-code-ticket)] font-bold text-[var(--qf-status-ok-ink)]">
                          {activePassagem.codigo}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      {etapa?.nome ?? t('common.stageFallback')} · {destino?.nome ?? t('common.destinationFallback')}
                      {mesa.atendente_atual_nome
                        ? t('operacao.mesas.attendantLabel', { name: mesa.atendente_atual_nome })
                        : t('operacao.mesas.noAttendant')}
                      {filaPrefixos ? t('operacao.mesas.queuesLabel', { prefixes: filaPrefixos }) : ''}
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
                        {t('operacao.mesas.unlockPin')}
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
                      {t('operacao.mesas.swapAttendant')}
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
                      {t('operacao.mesas.forcePause')}
                    </PillButton>
                    <PillButton
                      variant="secondary"
                      icon={<Pencil size={15} strokeWidth={2.25} />}
                      onClick={() => openEditMesaModal(mesa)}
                    >
                      {t('common.edit')}
                    </PillButton>
                    {canonicalMesaPath && mesa.ativo ? (
                      <a
                        href={`${withAppBase(canonicalMesaPath)}?mesa=${encodeURIComponent(mesa.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={SECONDARY_PILL_LINK_CLASS}
                      >
                        <ExternalLink size={15} strokeWidth={2.25} aria-hidden="true" />
                        <span>{t('operacao.mesas.openScreen')}</span>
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
              {t('operacao.auditoria.title')}
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('operacao.auditoria.subtitle')}
            </p>
          </div>
          <SegmentedControl
            ariaLabel={t('operacao.auditoria.modeAria')}
            value={auditoriaTab}
            onChange={setAuditoriaTab}
            options={[
              { value: 'pendencias', label: t('operacao.auditoria.tabPendencias') },
              { value: 'timeline', label: t('operacao.auditoria.tabTimeline') },
            ]}
          />
        </div>

        {auditoriaTab === 'pendencias' ? (
          <div className="mt-5 grid grid-cols-1 gap-6 @4xl:grid-cols-2">
            <div>
              <h3 className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)] qf-tabular-nums">
                {t('operacao.auditoria.skippedHeading', { count: puladas.length })}
              </h3>
              <div className="mt-3 divide-y divide-[var(--qf-border)]">
                {puladas.length === 0 ? (
                  <p className="py-3 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                    {t('operacao.auditoria.skippedEmpty')}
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
                            {fila?.nome ?? t('common.queueFallback')} · {destino?.nome ?? t('common.destinationFallback')}
                          </p>
                        </div>
                        <PillButton
                          variant="secondary"
                          icon={<RotateCcw size={15} strokeWidth={2.25} />}
                          onClick={() => void handleReinserir(p.id)}
                          disabled={busyAction}
                        >
                          {t('operacao.auditoria.requeue')}
                        </PillButton>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div>
              <h3 className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)] qf-tabular-nums">
                {t('operacao.auditoria.forwardedHeading', { count: encaminhadas.length })}
              </h3>
              <div className="mt-3 divide-y divide-[var(--qf-border)]">
                {encaminhadas.length === 0 ? (
                  <p className="py-3 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                    {t('operacao.auditoria.forwardedEmpty')}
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
                            {t('operacao.auditoria.currentDestination', {
                              name: destino?.nome ?? t('common.destinationFallback'),
                            })}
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
                          {t('operacao.auditoria.reforward')}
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
                    {t('operacao.auditoria.filterEventType')}
                  </label>
                  <select
                    id="audit-filtro-tipo"
                    value={filtroTipo}
                    onChange={(e) => setFiltroTipo(e.target.value as EventoSenhaTipo | '')}
                    className="mt-1 min-h-[42px] rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
                  >
                    <option value="">{t('operacao.auditoria.allEvents')}</option>
                    {EVENTO_SENHA_TIPOS.map((key) => (
                      <option key={key} value={key}>
                        {t(`eventTypes.${key}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="audit-filtro-data"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    {t('operacao.auditoria.filterDate')}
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
                    {t('operacao.auditoria.exportFrom')}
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
                    {t('operacao.auditoria.exportTo')}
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
                  {exportingCsv ? t('operacao.auditoria.exportingCsv') : t('operacao.auditoria.exportCsv')}
                </PillButton>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[length:var(--qf-text-table-compact)]">
                <thead>
                  <tr className="border-b border-[var(--qf-border-strong)] text-[var(--qf-ink-muted)]">
                    <th className="py-2.5 pr-4 font-semibold">{t('operacao.auditoria.colSeq')}</th>
                    <th className="py-2.5 pr-4 font-semibold">{t('operacao.auditoria.colEvent')}</th>
                    <th className="py-2.5 pr-4 font-semibold">{t('operacao.auditoria.colTime')}</th>
                    <th className="py-2.5 font-semibold">{t('operacao.auditoria.colDetails')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qf-border)]">
                  {eventos.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-[var(--qf-ink-muted)]">
                        {loadingEventos
                          ? t('operacao.auditoria.loadingTimeline')
                          : t('operacao.auditoria.emptyTimeline')}
                      </td>
                    </tr>
                  ) : (
                    eventos.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2.5 pr-4 qf-tabular-nums text-[var(--qf-ink-muted)]">
                          #{ev.seq}
                        </td>
                        <td className="py-2.5 pr-4 font-semibold text-[var(--qf-ink)]">
                          {t(`eventTypes.${ev.tipo}`)}
                        </td>
                        <td className="py-2.5 pr-4 qf-tabular-nums text-[var(--qf-ink-muted)]">
                          {formatDateTime(ev.criado_em, activeLocale, {
                            dateStyle: 'short',
                            timeStyle: 'medium',
                            timeZone: unidade.timezone,
                          }) || t('common.noRecord')}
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
                  {loadingEventos ? t('common.loading') : t('operacao.auditoria.loadMore')}
                </PillButton>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* Modal Encerrar Expediente */}
      {showEncerrarModal ? (
        <ModalDialog
          title={t('operacao.modals.closeDayTitle')}
          description={t('operacao.modals.closeDayDescription')}
          onClose={() => setShowEncerrarModal(false)}
        >
          <div className="rounded-2xl bg-[var(--qf-surface-recessed)] p-4 qf-tabular-nums">
            <p className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
              {t('operacao.modals.pendingSummaryTitle')}
            </p>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('operacao.modals.pendingSummaryBody', {
                waiting: aguardandoCount,
                inService: emAtendimentoCount,
                skipped: puladas.length,
              })}
            </p>
          </div>

          <div className="mt-5 flex flex-col gap-3">
            <PillButton
              variant="primary"
              onClick={() => void handleEncerrarExpediente('drenar')}
              disabled={busyAction}
              className="w-full"
            >
              {t('operacao.modals.closeDrain')}
            </PillButton>
            <PillButton
              variant="danger"
              onClick={() => void handleEncerrarExpediente('imediato')}
              disabled={busyAction}
              className="w-full"
            >
              {t('operacao.modals.closeImmediate')}
            </PillButton>
            <PillButton
              variant="secondary"
              onClick={() => setShowEncerrarModal(false)}
              className="w-full"
            >
              {t('common.cancel')}
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}

      {/* Modal Criar/Editar Mesa */}
      {mesaModalOpen ? (
        <ModalDialog
          title={
            editingMesa
              ? t('operacao.modals.editMesaTitle', { name: editingMesa.nome })
              : t('operacao.modals.newMesaTitle')
          }
          onClose={() => setMesaModalOpen(false)}
        >
          <form onSubmit={handleSubmitMesa} className="space-y-4">
            <div>
              <label
                htmlFor="mesa-nome-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('operacao.modals.mesaNameLabel')}
              </label>
              <input
                id="mesa-nome-input"
                type="text"
                required
                value={mesaNome}
                onChange={(e) => setMesaNome(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                placeholder={t('operacao.modals.mesaNamePlaceholder')}
              />
            </div>

            <div>
              <label
                htmlFor="mesa-etapa-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('operacao.modals.stageLabel')}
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
                {t('operacao.modals.destinationLabel')}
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
                  {t('operacao.modals.queuesServedLabel')}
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
                label={t('operacao.modals.mesaActiveLabel')}
              />
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <PillButton
                variant="secondary"
                onClick={() => setMesaModalOpen(false)}
              >
                {t('common.cancel')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busyAction}>
                {t('operacao.modals.saveMesa')}
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Trocar Atendente */}
      {trocarMesa ? (
        <ModalDialog
          title={t('operacao.modals.swapTitle', { name: trocarMesa.nome })}
          description={t('operacao.modals.swapDescription')}
          onClose={() => setTrocarMesa(null)}
        >
          <form onSubmit={handleTrocarAtendente} className="space-y-4">
            <div>
              <label
                htmlFor="trocar-atendente-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('operacao.modals.newAttendantLabel')}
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
                {t('common.cancel')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busyAction}>
                {t('operacao.modals.confirmSwap')}
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Forcar Pausa (4 opcoes) */}
      {pausaMesa ? (
        <ModalDialog
          title={t('operacao.modals.forcePauseTitle', { name: pausaMesa.nome })}
          description={
            pausaActivePassagem
              ? t('operacao.modals.forcePauseWithTicket', { code: pausaActivePassagem.codigo })
              : t('operacao.modals.forcePauseEmpty')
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
                  {t('operacao.modals.completeAndPause')}
                </PillButton>

                <div className="rounded-2xl bg-[var(--qf-surface-recessed)] p-4 space-y-2.5">
                  <label
                    htmlFor="pausa-destino-select"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    {t('operacao.modals.forwardDestLabel')}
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
                    {t('operacao.modals.forwardAndPause')}
                  </PillButton>
                </div>

                <PillButton
                  variant="secondary"
                  className="w-full"
                  onClick={() => void handleForcarPausa('devolver_espera')}
                  disabled={busyAction}
                >
                  {t('operacao.modals.returnToTopAndPause')}
                </PillButton>
              </>
            ) : (
              <PillButton
                variant="primary"
                className="w-full"
                onClick={() => void handleForcarPausa(undefined)}
                disabled={busyAction}
              >
                {t('operacao.modals.pauseNow')}
              </PillButton>
            )}

            <PillButton
              variant="secondary"
              className="w-full"
              onClick={() => setPausaMesa(null)}
            >
              {t('common.cancel')}
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}

      {/* Modal Reencaminhar Destino */}
      {reencaminharTarget ? (
        <ModalDialog
          title={t('operacao.modals.reforwardTitle', { code: reencaminharTarget.codigo })}
          description={t('operacao.modals.reforwardDescription')}
          onClose={() => setReencaminharTarget(null)}
        >
          <form onSubmit={handleReencaminhar} className="space-y-4">
            <div>
              <label
                htmlFor="reencaminhar-destino-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('operacao.modals.newDestinationLabel')}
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
                {t('common.cancel')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busyAction}>
                {t('operacao.modals.confirmDestination')}
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}
    </div>
  );
}
