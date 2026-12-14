import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { slugSchema, type UnidadeDto } from '@qflow/contracts';
import {
  NICHE_TEMPLATES,
  TEMPLATE_NICHO_KEYS,
  createDefaultHorariosFuncionamento,
  formatHorariosFuncionamentoResumo,
  validateHorariosFuncionamento,
  type HorariosFuncionamentoPorDia,
  type TemplateNichoKey,
} from '@qflow/domain';
import { PillButton } from '../../components/ui/index.js';
import { isValidCanonicalSlug } from '../../routes/canonical-paths.js';
import type { OrgApi } from '../../transports/org-api.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { ModalDialog } from '../admin/AdminPrimitives.js';
import { OperatingHoursEditor } from '../admin/OperatingHoursEditor.js';
import {
  TEMPLATE_NICHO_DESCRIPTIONS,
  TIMEZONE_OPTIONS_BR,
  slugifyName,
} from '../admin/admin-state.js';

export interface NewUnitWizardModalProps {
  orgApi: OrgApi;
  organizacaoSlug?: string | null;
  onClose: () => void;
  onCreated: (unidade: UnidadeDto) => void;
}

export function NewUnitWizardModal({
  orgApi,
  organizacaoSlug,
  onClose,
  onCreated,
}: NewUnitWizardModalProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [nome, setNome] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [timezone, setTimezone] = useState('America/Sao_Paulo');
  const [horaVirada, setHoraVirada] = useState('00:00');
  const [horariosFuncionamento, setHorariosFuncionamento] =
    useState<HorariosFuncionamentoPorDia | null>(() =>
      createDefaultHorariosFuncionamento(),
    );
  const [templateKey, setTemplateKey] = useState<TemplateNichoKey>('saude');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function handleNameChange(value: string) {
    setNome(value);
    if (!slugTouched) {
      setSlug(slugifyName(value));
    }
  }

  function handleNextStep(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    if (nome.trim().length < 2) {
      setErrorMessage('Informe o nome da Unidade (mínimo 2 caracteres).');
      return;
    }
    const parsedSlug = slugSchema.safeParse(slug);
    if (!parsedSlug.success) {
      setErrorMessage(
        'O slug deve ter entre 2 e 63 caracteres usando letras minúsculas, números e hífens simples.',
      );
      return;
    }
    const cleanSlug = parsedSlug.data;
    if (horariosFuncionamento !== null) {
      const validation = validateHorariosFuncionamento(horariosFuncionamento);
      if (!validation.ok) {
        setErrorMessage(validation.error);
        return;
      }
      setHorariosFuncionamento(validation.normalized);
    }
    setSlug(cleanSlug);
    setStep(2);
  }

  async function handleCreateUnit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const res = await orgApi.criarUnidade({
        nome: nome.trim(),
        slug: slug.trim().toLowerCase(),
        template_nicho: templateKey,
        timezone,
        hora_virada_expediente: horaVirada,
        horarios_funcionamento: horariosFuncionamento,
        horario_funcionamento: horariosFuncionamento
          ? formatHorariosFuncionamentoResumo(horariosFuncionamento)
          : '',
      });
      onCreated(res.unidade);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiTransportError ? err.message : 'Falha ao criar Unidade.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalDialog
      title={step === 1 ? 'Nova unidade: dados básicos' : 'Nova unidade: Template de Nicho'}
      description={`Passo ${step} de 2`}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
    >
      {errorMessage ? (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
        >
          {errorMessage}
        </div>
      ) : null}

      {step === 1 ? (
        <form onSubmit={handleNextStep} className="space-y-4">
          <div>
            <label
              htmlFor="wizard-unit-nome"
              className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
            >
              Nome da unidade
            </label>
            <input
              id="wizard-unit-nome"
              type="text"
              required
              value={nome}
              onChange={(e) => handleNameChange(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              placeholder="Ex.: Unidade Paulista"
            />
          </div>

          <div>
            <label
              htmlFor="wizard-unit-slug"
              className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
            >
              Slug de acesso (
              {isValidCanonicalSlug(organizacaoSlug ?? undefined)
                ? `/o/${organizacaoSlug}/u/slug`
                : '/u/slug'}
              )
            </label>
            <input
              id="wizard-unit-slug"
              type="text"
              required
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value.toLowerCase());
              }}
              className="qf-mono mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              placeholder="unidade-paulista"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="wizard-unit-timezone"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Fuso horário
              </label>
              <select
                id="wizard-unit-timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {TIMEZONE_OPTIONS_BR.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="wizard-unit-virada"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Hora de virada do expediente
              </label>
              <input
                id="wizard-unit-virada"
                type="time"
                value={horaVirada}
                onChange={(e) => setHoraVirada(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)] qf-tabular-nums"
              />
            </div>
          </div>

          <OperatingHoursEditor
            idPrefix="wizard-operating-hours"
            value={horariosFuncionamento}
            onChange={setHorariosFuncionamento}
            disabled={submitting}
          />

          <div className="flex justify-end gap-2 pt-2">
            <PillButton variant="secondary" onClick={onClose}>
              Cancelar
            </PillButton>
            <PillButton
              type="submit"
              variant="primary"
              icon={<ArrowRight size={16} strokeWidth={2.25} />}
            >
              Avançar para template
            </PillButton>
          </div>
        </form>
      ) : (
        <form onSubmit={handleCreateUnit} className="space-y-4">
          <div
            role="radiogroup"
            aria-label="Escolha o Template de Nicho"
            className="space-y-3"
          >
            {TEMPLATE_NICHO_KEYS.map((key) => {
              const tpl = NICHE_TEMPLATES[key];
              const info = TEMPLATE_NICHO_DESCRIPTIONS[key];
              const selected = templateKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setTemplateKey(key)}
                  className={`qf-transition-colors flex w-full items-start justify-between gap-4 rounded-2xl border-2 p-4 text-left cursor-pointer ${
                    selected
                      ? 'border-[var(--qf-primary)] bg-[var(--qf-surface-recessed)]'
                      : 'border-[var(--qf-border-strong)] bg-[var(--qf-surface)] hover:bg-[var(--qf-surface-hover)]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                      {info.titulo}
                    </p>
                    <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      {info.resumo}
                    </p>
                    <p className="mt-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] qf-tabular-nums">
                      {tpl.etapas.length} etapa(s) · {tpl.filas_iniciais.length} filas iniciais ·{' '}
                      {tpl.modo_privacidade_lgpd ? 'Privacidade LGPD ativa' : 'Exibição padrão na TV'}
                    </p>
                  </div>
                  {selected ? (
                    <Check
                      size={20}
                      strokeWidth={2.5}
                      className="mt-1 shrink-0 text-[var(--qf-ink)]"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            <PillButton
              variant="secondary"
              icon={<ArrowLeft size={16} strokeWidth={2.25} />}
              onClick={() => setStep(1)}
            >
              Voltar
            </PillButton>
            <PillButton type="submit" variant="primary" disabled={submitting}>
              {submitting ? 'Criando unidade...' : 'Criar unidade'}
            </PillButton>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
