import { useId, useState, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import { TactileButton } from '../../components/ui/index.js';
import { CelularShell } from './CelularShell.js';
import {
  normalizeCodigoSenhaInput,
  validateCodigoVerificador,
} from './celular-state.js';

export interface UnitLookupFormProps {
  slug?: string;
  organizacaoNome?: string | null;
  unidadeNome?: string | null;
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
  onLookup,
}: UnitLookupFormProps) {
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
      setErrorMessage('Informe o número da senha no formato correto (ex.: P-042).');
      return;
    }

    const verifierCheck = validateCodigoVerificador(verificador);
    if (!verifierCheck.valid) {
      setErrorMessage(verifierCheck.error);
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
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Senha ou código verificador não encontrado.',
      );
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
          Consultar minha senha
        </h1>
        <p className="mt-2 max-w-[60ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
          Digite o número da sua senha e o código verificador de 4 caracteres exibido no comprovante.
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-5">
          <div>
            <label
              htmlFor={codigoId}
              className="block text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
            >
              Número da senha
            </label>
            <input
              id={codigoId}
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="characters"
              placeholder="Ex.: P-042"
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
              Código verificador
            </label>
            <input
              id={verificadorId}
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="characters"
              maxLength={4}
              placeholder="Ex.: 7K9M"
              value={verificador}
              onChange={(e) => setVerificador(e.target.value)}
              className="qf-mono mt-2 w-full rounded-xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-4 py-3.5 text-[length:var(--qf-text-body-lg)] font-bold tracking-[0.18em] uppercase text-[var(--qf-ink)] placeholder:font-normal placeholder:tracking-normal placeholder:normal-case placeholder:text-[var(--qf-ink-muted)]"
            />
            <p className="mt-1.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              4 caracteres do comprovante (não usa 0, O, 1, I nem L).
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
            {submitting ? 'Consultando...' : 'Acompanhar minha senha'}
          </TactileButton>
        </form>
      </section>
    </CelularShell>
  );
}
