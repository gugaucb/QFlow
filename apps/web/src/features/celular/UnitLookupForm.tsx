import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { TactileButton } from '../../components/ui/index.js';
import { translateApiError } from '../../i18n/index.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { CelularShell } from './CelularShell.js';
import {
  normalizeCodigoSenhaInput,
  validateCodigoVerificador,
} from './celular-state.js';
import { useCelularLocale } from './useCelularLocale.js';

export interface UnitLookupFormProps {
  slug?: string;
  organizacaoNome?: string | null;
  unidadeNome?: string | null;
  unidadeLocale?: string | null;
  urlLangHint?: string | null;
  onLookup: (input: {
    codigo: string;
    codigo_verificador: string;
  }) => Promise<void>;
}

/**
 * Accessible lookup form (`/o/:orgSlug/u/:unitSlug` and legacy `/u/:slug`) locked to Light
 * Assistive mode, letting patients without a camera track their ticket using `Senha` +
 * 4-character verifier code (excluding `0/O/1/I/L`).
 */
export function UnitLookupForm({
  slug,
  organizacaoNome,
  unidadeNome,
  unidadeLocale = null,
  urlLangHint,
  onLookup,
}: UnitLookupFormProps) {
  const { t } = useTranslation(['celular', 'errors']);
  useCelularLocale({
    ...(urlLangHint !== undefined ? { urlLangHint } : {}),
    unidadeLocale,
    documentTitle: t('celular:lookupPageTitle'),
  });

  const codigoId = useId();
  const verificadorId = useId();

  const [codigo, setCodigo] = useState('');
  const [verificador, setVerificador] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const normalizedCodigo = normalizeCodigoSenhaInput(codigo);
    if (!/^[A-Z]{1,2}-\d{1,5}$/.test(normalizedCodigo)) {
      setErrorMessage(t('celular:lookup.invalidTicketFormat'));
      return;
    }

    const verifierCheck = validateCodigoVerificador(verificador);
    if (!verifierCheck.valid) {
      setErrorMessage(
        verifierCheck.errorKey === 'length'
          ? t('celular:lookup.invalidVerifierLength')
          : t('celular:lookup.invalidVerifierChars'),
      );
      return;
    }

    setErrorMessage(null);
    setSubmitting(true);
    try {
      await onLookup({
        codigo: normalizedCodigo,
        codigo_verificador: verifierCheck.normalized,
      });
    } catch (err) {
      if (err instanceof ApiTransportError) {
        if (err.code === 'NOT_FOUND') {
          setErrorMessage(t('celular:lookup.notFoundError'));
        } else {
          setErrorMessage(translateApiError(t, err));
        }
      } else {
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : t('celular:lookup.notFoundError'),
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CelularShell
      isRoot
      {...(organizacaoNome !== undefined ? { organizacaoNome } : {})}
      {...(unidadeNome !== undefined ? { unidadeNome } : {})}
      headerRight={slug}
      headerRightMuted
    >
      <section className="rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-6 sm:p-8">
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold leading-tight tracking-[-0.02em] text-[var(--qf-ink)]">
          {t('celular:lookup.title')}
        </h1>
        <p className="mt-2 max-w-[60ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
          {t('celular:lookup.subtitle')}
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-5">
          <div>
            <label
              htmlFor={codigoId}
              className="block text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
            >
              {t('celular:lookup.ticketLabel')}
            </label>
            <input
              id={codigoId}
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="characters"
              placeholder={t('celular:lookup.ticketPlaceholder')}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              className="qf-mono mt-2 w-full rounded-xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-4 py-3.5 text-[length:var(--qf-text-body-lg)] font-bold tracking-[0.06em] uppercase text-[var(--qf-ink)] placeholder:font-normal placeholder:tracking-normal placeholder:normal-case placeholder:text-[var(--qf-ink-muted)]"
            />
          </div>

          <div>
            <label
              htmlFor={verificadorId}
              className="block text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
            >
              {t('celular:lookup.verifierLabel')}
            </label>
            <input
              id={verificadorId}
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="characters"
              maxLength={4}
              placeholder={t('celular:lookup.verifierPlaceholder')}
              value={verificador}
              onChange={(e) => setVerificador(e.target.value)}
              className="qf-mono mt-2 w-full rounded-xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-4 py-3.5 text-[length:var(--qf-text-body-lg)] font-bold tracking-[0.18em] uppercase text-[var(--qf-ink)] placeholder:font-normal placeholder:tracking-normal placeholder:normal-case placeholder:text-[var(--qf-ink-muted)]"
            />
            <p className="mt-1.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('celular:lookup.verifierHint')}
            </p>
          </div>

          {errorMessage ? (
            <div
              role="alert"
              className="rounded-xl border-l-4 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-error)]"
            >
              {errorMessage}
            </div>
          ) : null}

          <TactileButton
            type="submit"
            variant="next"
            disabled={submitting}
            className="w-full"
            icon={<Search size={26} strokeWidth={2.25} />}
          >
            {submitting ? t('celular:lookup.submitting') : t('celular:lookup.submit')}
          </TactileButton>
        </form>
      </section>
    </CelularShell>
  );
}
