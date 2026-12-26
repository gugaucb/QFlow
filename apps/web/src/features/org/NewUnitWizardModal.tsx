import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { slugSchema, type UnidadeDto } from '@qflow/contracts';
import {
  DEFAULT_QFLOW_LOCALE,
  NICHE_TEMPLATES,
  QFLOW_LOCALES,
  QFLOW_LOCALE_LABELS,
  TEMPLATE_NICHO_KEYS,
  createDefaultHorariosFuncionamento,
  formatHorariosFuncionamentoResumo,
  validateHorariosFuncionamento,
  type HorariosFuncionamentoPorDia,
  type QFlowLocale,
  type TemplateNichoKey,
} from '@qflow/domain';
import { PillButton } from '../../components/ui/index.js';
import { translateApiError } from '../../i18n/index.js';
import { isValidCanonicalSlug } from '../../routes/canonical-paths.js';
import type { OrgApi } from '../../transports/org-api.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { ModalDialog } from '../admin/AdminPrimitives.js';
import { OperatingHoursEditor } from '../admin/OperatingHoursEditor.js';
import { TIMEZONE_OPTIONS_BR, slugifyName } from '../admin/admin-state.js';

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
  const { t } = useTranslation(['org', 'errors']);
  const [step, setStep] = useState<1 | 2>(1);
  const [nome, setNome] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [locale, setLocale] = useState<QFlowLocale>(DEFAULT_QFLOW_LOCALE);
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
      setErrorMessage(t('org:wizard.validation.nameMin'));
      return;
    }
    const parsedSlug = slugSchema.safeParse(slug);
    if (!parsedSlug.success) {
      setErrorMessage(t('org:wizard.validation.slugInvalid'));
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
        locale,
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
        err instanceof ApiTransportError
          ? translateApiError(t, err)
          : t('org:wizard.validation.createFailed'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  const slugPattern = isValidCanonicalSlug(organizacaoSlug ?? undefined)
    ? `/o/${organizacaoSlug}/u/slug`
    : '/u/slug';

  return (
    <ModalDialog
      title={step === 1 ? t('org:wizard.step1Title') : t('org:wizard.step2Title')}
      description={t('org:wizard.stepDescription', { step })}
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
              {t('org:wizard.nameLabel')}
            </label>
            <input
              id="wizard-unit-nome"
              type="text"
              required
              value={nome}
              onChange={(e) => handleNameChange(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              placeholder={t('org:wizard.namePlaceholder')}
            />
          </div>

          <div>
            <label
              htmlFor="wizard-unit-slug"
              className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
            >
              {t('org:wizard.slugLabel', { pattern: slugPattern })}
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
              placeholder={t('org:wizard.slugPlaceholder')}
            />
          </div>

          <div>
            <label
              htmlFor="wizard-unit-locale"
              className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
            >
              {t('org:wizard.localeLabel')}
            </label>
            <select
              id="wizard-unit-locale"
              data-testid="wizard-unit-locale"
              value={locale}
              onChange={(e) => setLocale(e.target.value as QFlowLocale)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
            >
              {QFLOW_LOCALES.map((loc) => (
                <option key={loc} value={loc}>
                  {QFLOW_LOCALE_LABELS[loc]}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('org:wizard.localeHint')}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="wizard-unit-timezone"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('org:wizard.timezoneLabel')}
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
                {t('org:wizard.rolloverLabel')}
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
              {t('org:actions.cancel')}
            </PillButton>
            <PillButton
              type="submit"
              variant="primary"
              icon={<ArrowRight size={16} strokeWidth={2.25} />}
            >
              {t('org:wizard.nextStep')}
            </PillButton>
          </div>
        </form>
      ) : (
        <form onSubmit={handleCreateUnit} className="space-y-4">
          <div
            role="radiogroup"
            aria-label={t('org:wizard.chooseTemplateAriaLabel')}
            className="space-y-3"
          >
            {TEMPLATE_NICHO_KEYS.map((key) => {
              const tpl = NICHE_TEMPLATES[key];
              const selected = templateKey === key;
              const privacy = tpl.modo_privacidade_lgpd
                ? t('org:wizard.privacyActive')
                : t('org:wizard.privacyStandard');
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
                      {t(`org:templates.${key}.title`)}
                    </p>
                    <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      {t(`org:templates.${key}.summary`)}
                    </p>
                    <p className="mt-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] qf-tabular-nums">
                      {t('org:wizard.templateMeta', {
                        stages: tpl.etapas.length,
                        count: tpl.filas_iniciais.length,
                        privacy,
                      })}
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
              {t('org:actions.back')}
            </PillButton>
            <PillButton type="submit" variant="primary" disabled={submitting}>
              {submitting
                ? t('org:wizard.creatingUnit')
                : t('org:wizard.createUnit')}
            </PillButton>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
