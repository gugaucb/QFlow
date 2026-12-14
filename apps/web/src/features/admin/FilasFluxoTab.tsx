import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  FlaskConical,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Volume2,
} from 'lucide-react';
import type {
  DestinoDto,
  EtapaDto,
  FilaDto,
  PassagemDto,
  UnidadeDto,
} from '@qflow/contracts';
import {
  CURATED_SWATCHES,
  NICHE_TEMPLATES,
  TEMPLATE_NICHO_KEYS,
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
  TEMPLATE_NICHO_DESCRIPTIONS,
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
  const [modoMultiEtapa, setModoMultiEtapa] = useState(unidade.modo_multi_etapa);
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateNichoKey>(
    unidade.template_nicho,
  );
  const [confirmReapplyOpen, setConfirmReapplyOpen] = useState(false);

  useEffect(() => {
    setRotuloPessoa(unidade.dicionario_rotulos.rotulo_pessoa);
    setModoMultiEtapa(unidade.modo_multi_etapa);
    setSelectedTemplate(unidade.template_nicho);
  }, [unidade]);

  const sortedFilas = useMemo(() => sortFilasForAdmin(filas), [filas]);
  const sortedEtapas = useMemo(
    () => [...etapas].sort((a, b) => a.ordem - b.ordem),
    [etapas],
  );
  const reapplyGuard = useMemo(
    () =>
      canReapplyNicheTemplate({
        recepcaoAberta: unidade.recepcao_aberta,
        passagensAtivas,
      }),
    [unidade.recepcao_aberta, passagensAtivas],
  );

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
      nome: data.nome.trim() || 'Fila de teste',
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
        onFeedback(`Fila ${editingFila.prefixo} atualizada.`);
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
        onFeedback('Nova Fila criada.');
      }
      setDrawerOpen(false);
      await onRefreshAll();
    } catch (err) {
      const msg = err instanceof ApiTransportError ? err.message : 'Falha ao salvar Fila.';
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
          ? `Fila ${fila.prefixo} desativada em drenagem suave.`
          : `Fila ${fila.prefixo} reativada.`,
      );
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao alterar Fila.',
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
      onFeedback('Preencha nome, ordem e rótulo da Mesa da Etapa.', true);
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
        onFeedback('Etapa atualizada.');
      } else {
        await adminApi.criarEtapa(unidade.id, {
          nome: etapaNome.trim(),
          ordem,
          rotulo_mesa: etapaRotuloMesa.trim(),
          meta_tma_minutos: metaTma,
        });
        onFeedback('Etapa criada.');
      }
      setEtapaModalOpen(false);
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao salvar Etapa.',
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
          ? `Etapa ${etapa.nome} desativada em drenagem suave.`
          : `Etapa ${etapa.nome} reativada.`,
      );
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao atualizar Etapa.',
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
      onFeedback('Informe o nome e a Etapa do Destino.', true);
      return;
    }
    setBusy(true);
    try {
      if (editingDestino) {
        await adminApi.atualizarDestino(unidade.id, editingDestino.id, {
          nome: destinoNome.trim(),
          sla_minutos: sla,
        });
        onFeedback('Destino atualizado.');
      } else {
        await adminApi.criarDestino(unidade.id, {
          etapa_id: destinoEtapaId,
          nome: destinoNome.trim(),
          sla_minutos: sla,
        });
        onFeedback('Destino criado.');
      }
      setDestinoModalOpen(false);
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao salvar Destino.',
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
          ? `Destino ${destino.nome} desativado em drenagem suave.`
          : `Destino ${destino.nome} reativado.`,
      );
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao atualizar Destino.',
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRotulos(e: FormEvent) {
    e.preventDefault();
    if (!rotuloPessoa.trim()) {
      onFeedback('Informe o rótulo da pessoa atendida.', true);
      return;
    }
    setBusy(true);
    try {
      const res = await adminApi.atualizarConfiguracoes(unidade.id, {
        dicionario_rotulos: { rotulo_pessoa: rotuloPessoa.trim() },
        modo_multi_etapa: modoMultiEtapa,
      });
      onUnidadeUpdated(res.unidade);
      onFeedback('Rótulos de interface e modo de fluxo atualizados.');
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao salvar rótulos.',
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
        `Template ${TEMPLATE_NICHO_DESCRIPTIONS[selectedTemplate].titulo} aplicado com sucesso.`,
      );
      await onRefreshAll();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : 'Falha ao reaplicar template.',
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Filas de atendimento */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              Filas de atendimento
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              As Filas obrigatórias E e P são protegidas por lei. Filas opcionais usam drenagem suave ao desativar.
            </p>
          </div>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={openNewFilaDrawer}
          >
            Nova fila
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
                          Drenando (inativa)
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
                      Peso {fila.peso} ·{' '}
                      {fila.sla_minutos !== null ? `SLA ${fila.sla_minutos} min` : 'Sem SLA'}
                      {fila.encaminha_por_padrao ? ' · Encaminha por padrão' : ''}
                      {fila.obrigatoria ? ' · Obrigatória por lei' : ''}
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
                    Testar
                  </PillButton>
                  <PillButton
                    variant="secondary"
                    icon={<Pencil size={15} strokeWidth={2.25} />}
                    onClick={() => openEditFilaDrawer(fila)}
                  >
                    Editar
                  </PillButton>
                  {!fila.obrigatoria ? (
                    <PillButton
                      variant="secondary"
                      onClick={() => void handleToggleFilaAtivo(fila)}
                      disabled={busy}
                    >
                      {fila.ativo ? 'Desativar' : 'Reativar'}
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
                  Sandbox local do Totem
                </h3>
                <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                  Simulação visual e sonora local sem emissão de senha ou escrita no banco.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <PillButton
                  variant="secondary"
                  icon={<Volume2 size={15} strokeWidth={2.25} />}
                  onClick={() => playTotemConfirmBeep()}
                >
                  Ouvir bipe
                </PillButton>
                <PillButton
                  variant="secondary"
                  onClick={() => setSandboxPreview(null)}
                >
                  Fechar sandbox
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
                  Exemplo gerado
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
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 lg:col-span-5">
        <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
          Rótulos e Template de Nicho
        </h2>
        <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
          Adapte os termos exibidos para o público e a equipe sem alterar o motor de filas.
        </p>

        <form onSubmit={handleSaveRotulos} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="rotulo-pessoa-input"
              className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
            >
              Rótulo da pessoa atendida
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

          <EditorialSwitch
            id="switch-modo-multi-etapa"
            checked={modoMultiEtapa}
            onChange={setModoMultiEtapa}
            label="Fluxo multi-etapa ativo"
            description="Habilita encaminhamento entre Etapas e Destinos após o atendimento inicial."
          />

          <PillButton type="submit" variant="primary" disabled={busy}>
            Salvar rótulos
          </PillButton>
        </form>

        <div className="mt-6 border-t border-[var(--qf-border)] pt-5">
          <h3 className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
            Reaplicar Template de Nicho
          </h3>
          <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            Substitui Etapas, Destinos, Mesas e Filas iniciais pelo modelo selecionado.
          </p>

          <div className="mt-3 space-y-3">
            <div>
              <label
                htmlFor="reapply-template-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Template de Nicho
              </label>
              <select
                id="reapply-template-select"
                value={selectedTemplate}
                onChange={(e) => setSelectedTemplate(e.target.value as TemplateNichoKey)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {TEMPLATE_NICHO_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {TEMPLATE_NICHO_DESCRIPTIONS[key].titulo}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                {TEMPLATE_NICHO_DESCRIPTIONS[selectedTemplate].resumo}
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
              Reaplicar template
            </PillButton>
          </div>
        </div>
      </section>

      {/* Etapas e Destinos */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 lg:col-span-12">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              Etapas e Destinos
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              Configure a sequência lógica do atendimento e metas opcionais de TMA e SLA.
            </p>
          </div>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={openNewEtapaModal}
          >
            Nova etapa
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
                        Etapa {etapa.ordem}: {etapa.nome}
                      </span>
                      {!etapa.ativo ? (
                        <span className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
                          Drenando (inativa)
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
                      Rótulo das mesas: {etapa.rotulo_mesa} ·{' '}
                      {etapa.meta_tma_minutos !== null
                        ? `Meta TMA: ${etapa.meta_tma_minutos} min`
                        : 'Sem meta de TMA'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <PillButton
                      variant="secondary"
                      icon={<Plus size={15} strokeWidth={2.25} />}
                      onClick={() => openNewDestinoModal(etapa.id)}
                    >
                      Novo destino
                    </PillButton>
                    <PillButton
                      variant="secondary"
                      icon={<Pencil size={15} strokeWidth={2.25} />}
                      onClick={() => openEditEtapaModal(etapa)}
                    >
                      Editar etapa
                    </PillButton>
                    <PillButton
                      variant="secondary"
                      onClick={() => void handleToggleEtapaAtiva(etapa)}
                      disabled={busy}
                    >
                      {etapa.ativo ? 'Desativar etapa' : 'Reativar etapa'}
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
                              ? `SLA ${dest.sla_minutos} min`
                              : 'Sem SLA'}
                            {!dest.ativo ? ' · Inativo (drenando)' : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <PillButton
                            variant="secondary"
                            icon={<Pencil size={14} strokeWidth={2.25} />}
                            onClick={() => openEditDestinoModal(dest)}
                          >
                            Editar
                          </PillButton>
                          <PillButton
                            variant="secondary"
                            onClick={() => void handleToggleDestinoAtivo(dest)}
                            disabled={busy}
                          >
                            {dest.ativo ? 'Desativar' : 'Reativar'}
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
          title={editingFila ? `Editar fila ${editingFila.prefixo}` : 'Nova fila'}
          description="Defina prioridade, SLA opcional e escolha uma das 8 cores curadas WCAG AAA."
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
                Nome da fila
              </label>
              <input
                id="fila-nome-input"
                type="text"
                required
                value={filaNome}
                onChange={(e) => setFilaNome(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                placeholder="Ex.: Coleta Infantil"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="fila-prefixo-input"
                  className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                >
                  Prefixo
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
                  placeholder="EX"
                />
                {editingFila ? (
                  <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                    Prefixo imutável após criação.
                  </p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="fila-peso-input"
                  className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                >
                  Peso de prioridade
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
                SLA de espera em minutos (opcional)
              </label>
              <input
                id="fila-sla-input"
                type="number"
                min={1}
                max={1440}
                value={filaSla}
                onChange={(e) => setFilaSla(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)] qf-tabular-nums"
                placeholder="Deixe vazio para não usar SLA"
              />
            </div>

            <div>
              <label
                htmlFor="fila-descricao-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Descrição curta (opcional)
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
                Ícone do Totem
              </label>
              <select
                id="fila-icone-select"
                value={filaIcone}
                onChange={(e) => setFilaIcone(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {QUEUE_ICON_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="mb-2 block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
                Cor da fila (paleta WCAG AAA)
              </span>
              <SwatchSelector value={filaSwatch} onChange={setFilaSwatch} />
            </div>

            <EditorialSwitch
              id="fila-encaminha-switch"
              checked={filaEncaminha}
              onChange={setFilaEncaminha}
              label="Encaminhar por padrão"
              description="Quando ativo em Multi-Etapa, Concluir e encaminhar aparece como ação principal na Etapa 1."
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
                Testar no sandbox
              </PillButton>

              <div className="flex items-center gap-2">
                <PillButton
                  variant="secondary"
                  onClick={() => setDrawerOpen(false)}
                >
                  Cancelar
                </PillButton>
                <PillButton type="submit" variant="primary" disabled={busy}>
                  {editingFila ? 'Salvar alterações' : 'Criar fila'}
                </PillButton>
              </div>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Etapa */}
      {etapaModalOpen ? (
        <ModalDialog
          title={editingEtapa ? `Editar etapa: ${editingEtapa.nome}` : 'Nova etapa'}
          onClose={() => setEtapaModalOpen(false)}
        >
          <form onSubmit={handleSubmitEtapa} className="space-y-4">
            <div>
              <label
                htmlFor="etapa-nome-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Nome da etapa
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
                  Ordem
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
                  Rótulo da mesa
                </label>
                <input
                  id="etapa-rotulo-mesa-input"
                  type="text"
                  required
                  value={etapaRotuloMesa}
                  onChange={(e) => setEtapaRotuloMesa(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                  placeholder="Consultório, Guichê, Balcão"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="etapa-meta-tma-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Meta de TMA em minutos (opcional)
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
                Cancelar
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                Salvar etapa
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Destino */}
      {destinoModalOpen ? (
        <ModalDialog
          title={editingDestino ? `Editar destino: ${editingDestino.nome}` : 'Novo destino'}
          onClose={() => setDestinoModalOpen(false)}
        >
          <form onSubmit={handleSubmitDestino} className="space-y-4">
            <div>
              <label
                htmlFor="destino-nome-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Nome do destino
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
                SLA de espera em minutos (opcional)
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
                Cancelar
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                Salvar destino
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Confirmação Reaplicar Template */}
      {confirmReapplyOpen ? (
        <ModalDialog
          title="Confirmar reaplicação de Template de Nicho"
          description={`Etapas, Destinos e Mesas atuais serão desativados e substituídos pelo template ${NICHE_TEMPLATES[selectedTemplate].nome}.`}
          onClose={() => setConfirmReapplyOpen(false)}
        >
          <div className="flex justify-end gap-2 pt-2">
            <PillButton
              variant="secondary"
              onClick={() => setConfirmReapplyOpen(false)}
            >
              Cancelar
            </PillButton>
            <PillButton
              variant="primary"
              onClick={() => void handleReapplyTemplate()}
              disabled={busy}
            >
              Confirmar reaplicação
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}
    </div>
  );
}
