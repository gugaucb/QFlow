import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  FlaskConical,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Volume2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  DestinoDto,
  EtapaDto,
  FilaDto,
  PassagemDto,
  UnidadeDto,
} from '@qflow/contracts';
import {
  CURATED_SWATCHES,
  TEMPLATE_NICHO_KEYS,
  getNicheTemplate,
  resolveQFlowLocale,
  type CorSwatchKey,
  type TemplateNichoKey,
} from '@qflow/domain';
import { PillButton, SwatchSelector } from '../../components/ui/index.js';
import { playTotemConfirmBeep } from '../../lib/web-audio-beep.js';
import { getSwatchInkOnWhite } from '../../styles/swatches.js';
import type { AdminUnitApi } from '../../transports/admin-api.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { TotemQueueIcon } from '../totem/TotemQueueIcon.js';
import { EditorialSwitch, ModalDialog } from './AdminPrimitives.js';
import {
  QUEUE_ICON_OPTIONS,
  canReapplyNicheTemplate,
  sortFilasForAdmin,
  validateFilaForm,
} from './admin-state.js';

export interface FilasFluxoTabProps {
  unidade: UnidadeDto;
  adminApi: AdminUnitApi;
  filas: readonly FilaDto[];
  etapas: readonly EtapaDto[];
  destinos: readonly DestinoDto[];
  passagensAtivas: readonly PassagemDto[];
  onUnidadeUpdated: (unidade: UnidadeDto) => void;
  onRefreshAll: () => Promise<void>;
  onFeedback: (msg: string, isError?: boolean) => void;
}

interface SandboxPreviewData {
  nome: string;
  prefixo: string;
  descricao_curta: string | null;
  icone: string;
  cor_swatch: CorSwatchKey;
}

export function FilasFluxoTab({
  unidade,
  adminApi,
  filas,
  etapas,
  destinos,
  passagensAtivas,
  onUnidadeUpdated,
  onRefreshAll,
  onFeedback,
}: FilasFluxoTabProps) {
  const { t, i18n } = useTranslation('admin');
  const activeLocale = resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);
  const [busy, setBusy] = useState(false);

  // Fila drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingFila, setEditingFila] = useState<FilaDto | null>(null);
  const [filaNome, setFilaNome] = useState('');
  const [filaPrefixo, setFilaPrefixo] = useState('');
  const [filaPeso, setFilaPeso] = useState('1');
  const [filaSla, setFilaSla] = useState('');
  const [filaEncaminha, setFilaEncaminha] = useState(unidade.modo_multi_etapa);
  const [filaDescricao, setFilaDescricao] = useState('');
  const [filaIcone, setFilaIcone] = useState('Users');
  const [filaSwatch, setFilaSwatch] = useState<CorSwatchKey>('emerald');
  const [filaError, setFilaError] = useState<string | null>(null);

  // Local Sandbox Preview state (never hits backend)
  const [sandboxPreview, setSandboxPreview] = useState<SandboxPreviewData | null>(null);

  // Etapa modal state
  const [etapaModalOpen, setEtapaModalOpen] = useState(false);
  const [editingEtapa, setEditingEtapa] = useState<EtapaDto | null>(null);
  const [etapaNome, setEtapaNome] = useState('');
  const [etapaOrdem, setEtapaOrdem] = useState('1');
  const [etapaRotuloMesa, setEtapaRotuloMesa] = useState('Mesa');
  const [etapaMetaTma, setEtapaMetaTma] = useState('');

  // Destino modal state
  const [destinoModalOpen, setDestinoModalOpen] = useState(false);
  const [editingDestino, setEditingDestino] = useState<DestinoDto | null>(null);
  const [destinoEtapaId, setDestinoEtapaId] = useState('');
  const [destinoNome, setDestinoNome] = useState('');
  const [destinoSla, setDestinoSla] = useState('');

  // Labels & Template state
  const [rotuloPessoa, setRotuloPessoa] = useState(
    unidade.dicionario_rotulos.rotulo_pessoa,
  );
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateNichoKey>(
    unidade.template_nicho,
  );
  const [confirmReapplyOpen, setConfirmReapplyOpen] = useState(false);

  useEffect(() => {
    setRotuloPessoa(unidade.dicionario_rotulos.rotulo_pessoa);
    setSelectedTemplate(unidade.template_nicho);
  }, [unidade]);

  const sortedFilas = useMemo(() => sortFilasForAdmin(filas), [filas]);
  const sortedEtapas = useMemo(
    () => [...etapas].sort((a, b) => a.ordem - b.ordem),
    [etapas],
  );
  const reapplyGuard = useMemo(() => {
    const raw = canReapplyNicheTemplate({
      recepcaoAberta: unidade.recepcao_aberta,
      passagensAtivas,
    });
    if (raw.allowed) {
      return raw;
    }
    return {
      allowed: false,
      reason: unidade.recepcao_aberta
        ? t('filasFluxo.guards.closeReceptionFirst')
        : t('filasFluxo.guards.finishActiveVisits'),
    };
  }, [unidade.recepcao_aberta, passagensAtivas, t]);

  function openNewFilaDrawer() {
    setEditingFila(null);
    setFilaNome('');
    setFilaPrefixo('');
    setFilaPeso('1');
    setFilaSla('');
    setFilaEncaminha(unidade.modo_multi_etapa);
    setFilaDescricao('');
    setFilaIcone('Users');
    setFilaSwatch('emerald');
    setFilaError(null);
    setDrawerOpen(true);
  }

  function openEditFilaDrawer(fila: FilaDto) {
    setEditingFila(fila);
    setFilaNome(fila.nome);
    setFilaPrefixo(fila.prefixo);
    setFilaPeso(String(fila.peso));
    setFilaSla(fila.sla_minutos !== null ? String(fila.sla_minutos) : '');
    setFilaEncaminha(fila.encaminha_por_padrao);
    setFilaDescricao(fila.descricao_curta ?? '');
    setFilaIcone(fila.icone);
    setFilaSwatch(fila.cor_swatch);
    setFilaError(null);
    setDrawerOpen(true);
  }

  function triggerSandboxTest(data: SandboxPreviewData) {
    playTotemConfirmBeep();
    setSandboxPreview({
      ...data,
      prefixo: data.prefixo.trim().toUpperCase() || 'T',
      nome: data.nome.trim() || t('filasFluxo.filas.testQueueFallback'),
    });
  }

  async function handleSubmitFila(e: FormEvent) {
    e.preventDefault();
    const parsedPeso = Number(filaPeso);
    const parsedSla = filaSla.trim() === '' ? null : Number(filaSla);

    const validationMsg = validateFilaForm(
      {
        nome: filaNome,
        prefixo: filaPrefixo,
        peso: parsedPeso,
        sla_minutos: parsedSla,
        encaminha_por_padrao: filaEncaminha,
        descricao_curta: filaDescricao.trim() || null,
        icone: filaIcone,
        cor_swatch: filaSwatch,
      },
      filas,
      editingFila,
    );
    if (validationMsg) {
      setFilaError(validationMsg);
      return;
    }

    setBusy(true);
    setFilaError(null);
    try {
      if (editingFila) {
        // Strictly omit `prefixo` when updating an existing Fila
        await adminApi.atualizarFila(unidade.id, editingFila.id, {
          nome: filaNome.trim(),
          peso: parsedPeso,
          sla_minutos: parsedSla,
          encaminha_por_padrao: filaEncaminha,
          descricao_curta: filaDescricao.trim() || null,
          icone: filaIcone,
          cor_swatch: filaSwatch,
        });
        onFeedback(t('filasFluxo.feedback.filaUpdated', { prefix: editingFila.prefixo }));
      } else {
        await adminApi.criarFila(unidade.id, {
          nome: filaNome.trim(),
          prefixo: filaPrefixo.trim().toUpperCase(),
          peso: parsedPeso,
          sla_minutos: parsedSla,
          encaminha_por_padrao: filaEncaminha,
          descricao_curta: filaDescricao.trim() || null,
          icone: filaIcone,
          cor_swatch: filaSwatch,
        });
        onFeedback(t('filasFluxo.feedback.filaCreated'));
      }
      setDrawerOpen(false);
      await onRefreshAll();
    } catch (err) {
      const msg = err instanceof ApiTransportError ? err.message : t('filasFluxo.feedback.filaSaveError');
      setFilaError(msg);
      onFeedback(msg, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleFilaAtivo(fila: FilaDto) {
    if (fila.obrigatoria) {
      return;
    }
    setBusy(true);
    try {
      await adminApi.atualizarFila(unidade.id, fila.id, { ativo: !fila.ativo });
      onFeedback(
        fila.ativo
          ? t('filasFluxo.feedback.filaDisabled', { prefix: fila.prefixo })
          : t('filasFluxo.feedback.filaEnabled', { prefix: fila.prefixo }),
      );
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('filasFluxo.feedback.filaToggleError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  function openNewEtapaModal() {
    setEditingEtapa(null);
    setEtapaNome('');
    setEtapaOrdem(String(sortedEtapas.length + 1));
    setEtapaRotuloMesa('Mesa');
    setEtapaMetaTma('');
    setEtapaModalOpen(true);
  }

  function openEditEtapaModal(etapa: EtapaDto) {
    setEditingEtapa(etapa);
    setEtapaNome(etapa.nome);
    setEtapaOrdem(String(etapa.ordem));
    setEtapaRotuloMesa(etapa.rotulo_mesa);
    setEtapaMetaTma(etapa.meta_tma_minutos !== null ? String(etapa.meta_tma_minutos) : '');
    setEtapaModalOpen(true);
  }

  async function handleSubmitEtapa(e: FormEvent) {
    e.preventDefault();
    const ordem = Number(etapaOrdem);
    const metaTma = etapaMetaTma.trim() === '' ? null : Number(etapaMetaTma);
    if (!etapaNome.trim() || !etapaRotuloMesa.trim() || !Number.isInteger(ordem) || ordem < 1) {
      onFeedback(t('filasFluxo.feedback.etapaMissingFields'), true);
      return;
    }
    setBusy(true);
    try {
      if (editingEtapa) {
        await adminApi.atualizarEtapa(unidade.id, editingEtapa.id, {
          nome: etapaNome.trim(),
          ordem,
          rotulo_mesa: etapaRotuloMesa.trim(),
          meta_tma_minutos: metaTma,
        });
        onFeedback(t('filasFluxo.feedback.etapaUpdated'));
      } else {
        await adminApi.criarEtapa(unidade.id, {
          nome: etapaNome.trim(),
          ordem,
          rotulo_mesa: etapaRotuloMesa.trim(),
          meta_tma_minutos: metaTma,
        });
        onFeedback(t('filasFluxo.feedback.etapaCreated'));
      }
      setEtapaModalOpen(false);
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('filasFluxo.feedback.etapaSaveError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleEtapaAtiva(etapa: EtapaDto) {
    setBusy(true);
    try {
      await adminApi.atualizarEtapa(unidade.id, etapa.id, { ativo: !etapa.ativo });
      onFeedback(
        etapa.ativo
          ? t('filasFluxo.feedback.etapaDisabled', { name: etapa.nome })
          : t('filasFluxo.feedback.etapaEnabled', { name: etapa.nome }),
      );
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('filasFluxo.feedback.etapaToggleError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  function openNewDestinoModal(etapaId: string) {
    setEditingDestino(null);
    setDestinoEtapaId(etapaId);
    setDestinoNome('');
    setDestinoSla('');
    setDestinoModalOpen(true);
  }

  function openEditDestinoModal(destino: DestinoDto) {
    setEditingDestino(destino);
    setDestinoEtapaId(destino.etapa_id);
    setDestinoNome(destino.nome);
    setDestinoSla(destino.sla_minutos !== null ? String(destino.sla_minutos) : '');
    setDestinoModalOpen(true);
  }

  async function handleSubmitDestino(e: FormEvent) {
    e.preventDefault();
    const sla = destinoSla.trim() === '' ? null : Number(destinoSla);
    if (!destinoNome.trim() || !destinoEtapaId) {
      onFeedback(t('filasFluxo.feedback.destinoMissingFields'), true);
      return;
    }
    setBusy(true);
    try {
      if (editingDestino) {
        await adminApi.atualizarDestino(unidade.id, editingDestino.id, {
          nome: destinoNome.trim(),
          sla_minutos: sla,
        });
        onFeedback(t('filasFluxo.feedback.destinoUpdated'));
      } else {
        await adminApi.criarDestino(unidade.id, {
          etapa_id: destinoEtapaId,
          nome: destinoNome.trim(),
          sla_minutos: sla,
        });
        onFeedback(t('filasFluxo.feedback.destinoCreated'));
      }
      setDestinoModalOpen(false);
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('filasFluxo.feedback.destinoSaveError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleDestinoAtivo(destino: DestinoDto) {
    setBusy(true);
    try {
      await adminApi.atualizarDestino(unidade.id, destino.id, { ativo: !destino.ativo });
      onFeedback(
        destino.ativo
          ? t('filasFluxo.feedback.destinoDisabled', { name: destino.nome })
          : t('filasFluxo.feedback.destinoEnabled', { name: destino.nome }),
      );
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('filasFluxo.feedback.destinoToggleError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRotulos(e: FormEvent) {
    e.preventDefault();
    if (!rotuloPessoa.trim()) {
      onFeedback(t('filasFluxo.feedback.personLabelRequired'), true);
      return;
    }
    setBusy(true);
    try {
      const res = await adminApi.atualizarConfiguracoes(unidade.id, {
        dicionario_rotulos: { rotulo_pessoa: rotuloPessoa.trim() },
      });
      onUnidadeUpdated(res.unidade);
      onFeedback(t('filasFluxo.feedback.labelsUpdated'));
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('filasFluxo.feedback.labelsSaveError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleReapplyTemplate() {
    if (!reapplyGuard.allowed) {
      return;
    }
    setBusy(true);
    try {
      const res = await adminApi.reaplicarTemplate(unidade.id, selectedTemplate);
      onUnidadeUpdated(res.unidade);
      setConfirmReapplyOpen(false);
      onFeedback(
        t('filasFluxo.feedback.templateApplied', {
          name: t(`templates.${selectedTemplate}.titulo`),
        }),
      );
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('filasFluxo.feedback.templateApplyError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 @4xl:grid-cols-12">
      {/* Filas de atendimento */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              {t('filasFluxo.filas.title')}
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('filasFluxo.filas.subtitle')}
            </p>
          </div>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={openNewFilaDrawer}
          >
            {t('filasFluxo.filas.newFila')}
          </PillButton>
        </div>

        <div className="mt-4 divide-y divide-[var(--qf-border)]">
          {sortedFilas.map((fila) => {
            const swatch = CURATED_SWATCHES[fila.cor_swatch] ?? CURATED_SWATCHES.emerald;
            const iconColor = getSwatchInkOnWhite(fila.cor_swatch);
            return (
              <div
                key={fila.id}
                data-testid={`fila-row-${fila.prefixo}`}
                className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className="h-10 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: swatch.light_bg }}
                    aria-hidden="true"
                  />
                  <TotemQueueIcon name={fila.icone} color={iconColor} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="qf-mono text-[length:var(--qf-text-code-ticket)] font-bold text-[var(--qf-ink)]">
                        {fila.prefixo}
                      </span>
                      <span className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                        {fila.nome}
                      </span>
                      {!fila.ativo ? (
                        <span className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
                          {t('common.drainingInactive')}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
                      {t('filasFluxo.filas.metaWeight', { peso: fila.peso })} ·{' '}
                      {fila.sla_minutos !== null
                        ? t('common.slaMinutes', { minutes: fila.sla_minutos })
                        : t('common.noSla')}
                      {fila.encaminha_por_padrao ? ` · ${t('filasFluxo.filas.forwardsDefault')}` : ''}
                      {fila.obrigatoria ? ` · ${t('filasFluxo.filas.mandatory')}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <PillButton
                    variant="secondary"
                    icon={<FlaskConical size={15} strokeWidth={2.25} />}
                    onClick={() =>
                      triggerSandboxTest({
                        nome: fila.nome,
                        prefixo: fila.prefixo,
                        descricao_curta: fila.descricao_curta,
                        icone: fila.icone,
                        cor_swatch: fila.cor_swatch,
                      })
                    }
                  >
                    {t('filasFluxo.filas.test')}
                  </PillButton>
                  <PillButton
                    variant="secondary"
                    icon={<Pencil size={15} strokeWidth={2.25} />}
                    onClick={() => openEditFilaDrawer(fila)}
                  >
                    {t('common.edit')}
                  </PillButton>
                  {!fila.obrigatoria ? (
                    <PillButton
                      variant="secondary"
                      onClick={() => void handleToggleFilaAtivo(fila)}
                      disabled={busy}
                    >
                      {fila.ativo ? t('common.disable') : t('common.enable')}
                    </PillButton>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        {/* Sandbox Preview local */}
        {sandboxPreview ? (
          <div
            data-testid="fila-sandbox-preview"
            className="mt-5 rounded-2xl bg-[var(--qf-surface-recessed)] p-5"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                  {t('filasFluxo.filas.sandboxTitle')}
                </h3>
                <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                  {t('filasFluxo.filas.sandboxSubtitle')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <PillButton
                  variant="secondary"
                  icon={<Volume2 size={15} strokeWidth={2.25} />}
                  onClick={() => playTotemConfirmBeep()}
                >
                  {t('filasFluxo.filas.hearBeep')}
                </PillButton>
                <PillButton
                  variant="secondary"
                  onClick={() => setSandboxPreview(null)}
                >
                  {t('filasFluxo.filas.closeSandbox')}
                </PillButton>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <div
                className="flex min-h-[84px] flex-1 items-center gap-4 overflow-hidden rounded-2xl border-2 border-[var(--qf-border-assistive)] bg-[#ffffff] pr-4 text-[#111318]"
                style={{ borderBottomWidth: '4px' }}
              >
                <div
                  className="w-2 self-stretch shrink-0"
                  style={{
                    backgroundColor:
                      CURATED_SWATCHES[sandboxPreview.cor_swatch].light_bg,
                  }}
                />
                <TotemQueueIcon
                  name={sandboxPreview.icone}
                  color={getSwatchInkOnWhite(sandboxPreview.cor_swatch)}
                />
                <div className="min-w-0 flex-1 py-3">
                  <div className="text-[length:var(--qf-text-body-lg)] font-bold text-[#111318]">
                    {sandboxPreview.nome}
                  </div>
                  {sandboxPreview.descricao_curta ? (
                    <div className="text-[length:var(--qf-text-body-sm)] text-[#525866]">
                      {sandboxPreview.descricao_curta}
                    </div>
                  ) : null}
                </div>
                <span className="qf-mono text-[length:var(--qf-text-body-lg)] font-bold text-[#111318]">
                  {sandboxPreview.prefixo}
                </span>
              </div>
              <div className="px-2 text-left sm:text-right">
                <span className="block text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                  {t('filasFluxo.filas.exampleCode')}
                </span>
                <span className="qf-mono text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
                  {sandboxPreview.prefixo}-001
                </span>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {/* Rótulos e Template de Nicho */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-5">
        <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
          {t('filasFluxo.labelsAndTemplate.title')}
        </h2>
        <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
          {t('filasFluxo.labelsAndTemplate.subtitle')}
        </p>

        <form onSubmit={handleSaveRotulos} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="rotulo-pessoa-input"
              className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
            >
              {t('filasFluxo.labelsAndTemplate.personLabel')}
            </label>
            <input
              id="rotulo-pessoa-input"
              type="text"
              value={rotuloPessoa}
              onChange={(e) => setRotuloPessoa(e.target.value)}
              maxLength={60}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
            />
          </div>

          <PillButton type="submit" variant="primary" disabled={busy}>
            {t('filasFluxo.labelsAndTemplate.saveLabels')}
          </PillButton>
        </form>

        <div className="mt-6 border-t border-[var(--qf-border)] pt-5">
          <h3 className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
            {t('filasFluxo.labelsAndTemplate.reapplyTitle')}
          </h3>
          <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            {t('filasFluxo.labelsAndTemplate.reapplySubtitle')}
          </p>

          <div className="mt-3 space-y-3">
            <div>
              <label
                htmlFor="reapply-template-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('filasFluxo.labelsAndTemplate.templateLabel')}
              </label>
              <select
                id="reapply-template-select"
                value={selectedTemplate}
                onChange={(e) => setSelectedTemplate(e.target.value as TemplateNichoKey)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {TEMPLATE_NICHO_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {t(`templates.${key}.titulo`)}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                {t(`templates.${selectedTemplate}.resumo`)}
              </p>
            </div>

            {!reapplyGuard.allowed && reapplyGuard.reason ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-2xl bg-[var(--qf-surface-recessed)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink)]"
              >
                <Lock size={16} strokeWidth={2.25} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{reapplyGuard.reason}</span>
              </div>
            ) : null}

            <PillButton
              variant="secondary"
              icon={<RefreshCw size={15} strokeWidth={2.25} />}
              disabled={!reapplyGuard.allowed || busy}
              onClick={() => setConfirmReapplyOpen(true)}
            >
              {t('filasFluxo.labelsAndTemplate.reapplyButton')}
            </PillButton>
          </div>
        </div>
      </section>

      {/* Etapas e Destinos */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-12">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              {t('filasFluxo.etapasDestinos.title')}
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('filasFluxo.etapasDestinos.subtitle')}
            </p>
          </div>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={openNewEtapaModal}
          >
            {t('filasFluxo.etapasDestinos.newEtapa')}
          </PillButton>
        </div>

        <div className="mt-4 divide-y divide-[var(--qf-border)]">
          {sortedEtapas.map((etapa) => {
            const etapaDestinos = destinos.filter((d) => d.etapa_id === etapa.id);
            return (
              <div key={etapa.id} className="py-5 first:pt-2 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <span className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)] qf-tabular-nums">
                        {t('filasFluxo.etapasDestinos.etapaHeading', {
                          ordem: etapa.ordem,
                          nome: etapa.nome,
                        })}
                      </span>
                      {!etapa.ativo ? (
                        <span className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
                          {t('common.drainingInactive')}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
                      {t('filasFluxo.etapasDestinos.mesaLabelMeta', {
                        label: etapa.rotulo_mesa,
                      })}{' '}
                      ·{' '}
                      {etapa.meta_tma_minutos !== null
                        ? t('filasFluxo.etapasDestinos.metaTma', {
                            minutes: etapa.meta_tma_minutos,
                          })
                        : t('filasFluxo.etapasDestinos.noTma')}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <PillButton
                      variant="secondary"
                      icon={<Plus size={15} strokeWidth={2.25} />}
                      onClick={() => openNewDestinoModal(etapa.id)}
                    >
                      {t('filasFluxo.etapasDestinos.newDestino')}
                    </PillButton>
                    <PillButton
                      variant="secondary"
                      icon={<Pencil size={15} strokeWidth={2.25} />}
                      onClick={() => openEditEtapaModal(etapa)}
                    >
                      {t('filasFluxo.etapasDestinos.editEtapa')}
                    </PillButton>
                    <PillButton
                      variant="secondary"
                      onClick={() => void handleToggleEtapaAtiva(etapa)}
                      disabled={busy}
                    >
                      {etapa.ativo
                        ? t('filasFluxo.etapasDestinos.disableEtapa')
                        : t('filasFluxo.etapasDestinos.enableEtapa')}
                    </PillButton>
                  </div>
                </div>

                {etapaDestinos.length > 0 ? (
                  <div className="mt-3 rounded-2xl bg-[var(--qf-surface-recessed)] px-4 divide-y divide-[var(--qf-border)]">
                    {etapaDestinos.map((dest) => (
                      <div
                        key={dest.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div>
                          <span className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
                            {dest.nome}
                          </span>
                          <span className="ml-2.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
                            {dest.sla_minutos !== null
                              ? t('common.slaMinutes', { minutes: dest.sla_minutos })
                              : t('common.noSla')}
                            {!dest.ativo ? ` · ${t('common.inactiveDraining')}` : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <PillButton
                            variant="secondary"
                            icon={<Pencil size={14} strokeWidth={2.25} />}
                            onClick={() => openEditDestinoModal(dest)}
                          >
                            {t('common.edit')}
                          </PillButton>
                          <PillButton
                            variant="secondary"
                            onClick={() => void handleToggleDestinoAtivo(dest)}
                            disabled={busy}
                          >
                            {dest.ativo ? t('common.disable') : t('common.enable')}
                          </PillButton>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {/* Drawer + Nova Fila / Editar Fila */}
      {drawerOpen ? (
        <ModalDialog
          variant="drawer"
          title={
            editingFila
              ? t('filasFluxo.modals.editFilaTitle', { prefix: editingFila.prefixo })
              : t('filasFluxo.modals.newFilaTitle')
          }
          description={t('filasFluxo.modals.filaDrawerDescription')}
          onClose={() => setDrawerOpen(false)}
        >
          <form onSubmit={handleSubmitFila} className="space-y-4">
            {filaError ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
              >
                {filaError}
              </div>
            ) : null}

            <div>
              <label
                htmlFor="fila-nome-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('filasFluxo.modals.filaNameLabel')}
              </label>
              <input
                id="fila-nome-input"
                type="text"
                required
                value={filaNome}
                onChange={(e) => setFilaNome(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                placeholder={t('filasFluxo.modals.filaNamePlaceholder')}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="fila-prefixo-input"
                  className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                >
                  {t('filasFluxo.modals.filaPrefixLabel')}
                </label>
                <input
                  id="fila-prefixo-input"
                  type="text"
                  required
                  maxLength={2}
                  disabled={Boolean(editingFila)}
                  value={filaPrefixo}
                  onChange={(e) => setFilaPrefixo(e.target.value.toUpperCase())}
                  className="qf-mono mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)] disabled:bg-[var(--qf-surface-recessed)] disabled:text-[var(--qf-ink-muted)]"
                  placeholder={t('filasFluxo.modals.filaPrefixPlaceholder')}
                />
                {editingFila ? (
                  <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                    {t('filasFluxo.modals.prefixImmutable')}
                  </p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="fila-peso-input"
                  className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                >
                  {t('filasFluxo.modals.filaWeightLabel')}
                </label>
                <input
                  id="fila-peso-input"
                  type="number"
                  min={1}
                  max={100}
                  required
                  value={filaPeso}
                  onChange={(e) => setFilaPeso(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)] qf-tabular-nums"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="fila-sla-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('filasFluxo.modals.filaSlaLabel')}
              </label>
              <input
                id="fila-sla-input"
                type="number"
                min={1}
                max={1440}
                value={filaSla}
                onChange={(e) => setFilaSla(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)] qf-tabular-nums"
                placeholder={t('filasFluxo.modals.filaSlaPlaceholder')}
              />
            </div>

            <div>
              <label
                htmlFor="fila-descricao-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('filasFluxo.modals.filaDescriptionLabel')}
              </label>
              <input
                id="fila-descricao-input"
                type="text"
                maxLength={180}
                value={filaDescricao}
                onChange={(e) => setFilaDescricao(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              />
            </div>

            <div>
              <label
                htmlFor="fila-icone-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('filasFluxo.modals.filaIconLabel')}
              </label>
              <select
                id="fila-icone-select"
                value={filaIcone}
                onChange={(e) => setFilaIcone(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {QUEUE_ICON_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(`queueIcons.${opt.value}` as never, { defaultValue: opt.label })}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="mb-2 block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
                {t('filasFluxo.modals.filaColorLabel')}
              </span>
              <SwatchSelector value={filaSwatch} onChange={setFilaSwatch} />
            </div>

            <EditorialSwitch
              id="fila-encaminha-switch"
              checked={filaEncaminha}
              onChange={setFilaEncaminha}
              label={t('filasFluxo.modals.filaForwardsLabel')}
              description={t('filasFluxo.modals.filaForwardsDescription')}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--qf-border)] pt-4">
              <PillButton
                variant="secondary"
                icon={<FlaskConical size={15} strokeWidth={2.25} />}
                onClick={() =>
                  triggerSandboxTest({
                    nome: filaNome,
                    prefixo: filaPrefixo,
                    descricao_curta: filaDescricao.trim() || null,
                    icone: filaIcone,
                    cor_swatch: filaSwatch,
                  })
                }
              >
                {t('filasFluxo.modals.testInSandbox')}
              </PillButton>

              <div className="flex items-center gap-2">
                <PillButton
                  variant="secondary"
                  onClick={() => setDrawerOpen(false)}
                >
                  {t('common.cancel')}
                </PillButton>
                <PillButton type="submit" variant="primary" disabled={busy}>
                  {editingFila
                    ? t('filasFluxo.modals.saveChanges')
                    : t('filasFluxo.modals.createFila')}
                </PillButton>
              </div>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Etapa */}
      {etapaModalOpen ? (
        <ModalDialog
          title={
            editingEtapa
              ? t('filasFluxo.modals.editEtapaTitle', { name: editingEtapa.nome })
              : t('filasFluxo.modals.newEtapaTitle')
          }
          onClose={() => setEtapaModalOpen(false)}
        >
          <form onSubmit={handleSubmitEtapa} className="space-y-4">
            <div>
              <label
                htmlFor="etapa-nome-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('filasFluxo.modals.etapaNameLabel')}
              </label>
              <input
                id="etapa-nome-input"
                type="text"
                required
                value={etapaNome}
                onChange={(e) => setEtapaNome(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="etapa-ordem-input"
                  className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                >
                  {t('filasFluxo.modals.etapaOrderLabel')}
                </label>
                <input
                  id="etapa-ordem-input"
                  type="number"
                  min={1}
                  max={50}
                  required
                  value={etapaOrdem}
                  onChange={(e) => setEtapaOrdem(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)] qf-tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="etapa-rotulo-mesa-input"
                  className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                >
                  {t('filasFluxo.modals.etapaMesaLabel')}
                </label>
                <input
                  id="etapa-rotulo-mesa-input"
                  type="text"
                  required
                  value={etapaRotuloMesa}
                  onChange={(e) => setEtapaRotuloMesa(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                  placeholder={t('filasFluxo.modals.etapaMesaPlaceholder')}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="etapa-meta-tma-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('filasFluxo.modals.etapaTmaLabel')}
              </label>
              <input
                id="etapa-meta-tma-input"
                type="number"
                min={1}
                max={480}
                value={etapaMetaTma}
                onChange={(e) => setEtapaMetaTma(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)] qf-tabular-nums"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <PillButton variant="secondary" onClick={() => setEtapaModalOpen(false)}>
                {t('common.cancel')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                {t('filasFluxo.modals.saveEtapa')}
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Destino */}
      {destinoModalOpen ? (
        <ModalDialog
          title={
            editingDestino
              ? t('filasFluxo.modals.editDestinoTitle', { name: editingDestino.nome })
              : t('filasFluxo.modals.newDestinoTitle')
          }
          onClose={() => setDestinoModalOpen(false)}
        >
          <form onSubmit={handleSubmitDestino} className="space-y-4">
            <div>
              <label
                htmlFor="destino-nome-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('filasFluxo.modals.destinoNameLabel')}
              </label>
              <input
                id="destino-nome-input"
                type="text"
                required
                value={destinoNome}
                onChange={(e) => setDestinoNome(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              />
            </div>

            <div>
              <label
                htmlFor="destino-sla-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('filasFluxo.modals.destinoSlaLabel')}
              </label>
              <input
                id="destino-sla-input"
                type="number"
                min={1}
                max={1440}
                value={destinoSla}
                onChange={(e) => setDestinoSla(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)] qf-tabular-nums"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <PillButton variant="secondary" onClick={() => setDestinoModalOpen(false)}>
                {t('common.cancel')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                {t('filasFluxo.modals.saveDestino')}
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Confirmação Reaplicar Template */}
      {confirmReapplyOpen ? (
        <ModalDialog
          title={t('filasFluxo.modals.confirmReapplyTitle')}
          description={t('filasFluxo.modals.confirmReapplyDescription', {
            templateName: getNicheTemplate(selectedTemplate, activeLocale).nome,
          })}
          onClose={() => setConfirmReapplyOpen(false)}
        >
          <div className="flex justify-end gap-2 pt-2">
            <PillButton
              variant="secondary"
              onClick={() => setConfirmReapplyOpen(false)}
            >
              {t('common.cancel')}
            </PillButton>
            <PillButton
              variant="primary"
              onClick={() => void handleReapplyTemplate()}
              disabled={busy}
            >
              {t('filasFluxo.modals.confirmReapplyButton')}
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}
    </div>
  );
}
