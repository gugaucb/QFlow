import { useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2 } from 'lucide-react';
import { AuthPageLayout, PillButton } from '../components/ui/index.js';
import { setQFlowLocale, translateApiError, useQFlowLocale } from '../i18n/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { aceitarConvite, buscarMe } from '../transports/auth-api.js';
import { resolveHumanLandingRoute } from './canonical-paths.js';

export function ConvitesRoute() {
  const { t } = useTranslation(['auth', 'common', 'errors']);
  const { token = '' } = useParams<{ token: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const setHumanSession = useAuthStore((s) => s.setHumanSession);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  useQFlowLocale({
    urlLangParam: searchParams.get('lang'),
    documentTitle: t('auth:invite.pageTitle'),
  });

  const [nome, setNome] = useState('');
  const [senha, setSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (token.trim().length < 16) {
      setErrorMessage(t('auth:invite.invalidToken'));
      return;
    }
    if (senha.length < 10) {
      setErrorMessage(t('auth:invite.passwordTooShort'));
      return;
    }
    if (senha !== confirmarSenha) {
      setErrorMessage(t('auth:invite.passwordMismatch'));
      return;
    }

    setSubmitting(true);
    try {
      const acceptRes = await aceitarConvite(
        { token: token.trim(), nome: nome.trim(), senha },
        { onClockSync: syncFromServerNow },
      );
      const meRes = await buscarMe(acceptRes.access_token, {
        onClockSync: syncFromServerNow,
      });
      setHumanSession({
        accessToken: acceptRes.access_token,
        usuario: meRes.usuario,
        organizacao: meRes.organizacao ?? null,
        unidades: meRes.unidades,
      });
      if (meRes.usuario.locale) {
        await setQFlowLocale(meRes.usuario.locale, { persist: true });
      }
      navigate(
        resolveHumanLandingRoute({
          papel: meRes.usuario.papel,
          organizacao: meRes.organizacao ?? null,
          unidades: meRes.unidades,
        }),
        { replace: true },
      );
    } catch (err) {
      setErrorMessage(translateApiError(t, err, 'auth:invite.networkError'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthPageLayout
      headerLinkTo="/login"
      headerLinkLabel={t('auth:invite.headerLink')}
      maxWidthClass="max-w-md"
    >
      <h1 className="text-[clamp(1.75rem,3vw,2.125rem)] font-bold leading-tight tracking-[-0.025em] text-[var(--qf-ink)]">
        {t('auth:invite.title')}
      </h1>
      <p className="mt-2 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        {t('auth:invite.subtitle')}
      </p>

      {errorMessage ? (
        <div
          role="alert"
          className="mt-5 rounded-xl border-2 border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
        >
          {errorMessage}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-6 space-y-5">
        <div>
          <label
            htmlFor="convite-nome"
            className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
          >
            {t('auth:invite.nameLabel')}
          </label>
          <input
            id="convite-nome"
            type="text"
            required
            minLength={2}
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            className="mt-1.5 min-h-[46px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-2.5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
            placeholder={t('auth:invite.namePlaceholder')}
          />
        </div>

        <div>
          <label
            htmlFor="convite-senha"
            className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
          >
            {t('auth:invite.passwordLabel')}
          </label>
          <input
            id="convite-senha"
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className="mt-1.5 min-h-[46px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-2.5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
          />
        </div>

        <div>
          <label
            htmlFor="convite-confirmar"
            className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
          >
            {t('auth:invite.confirmPasswordLabel')}
          </label>
          <input
            id="convite-confirmar"
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            value={confirmarSenha}
            onChange={(e) => setConfirmarSenha(e.target.value)}
            className="mt-1.5 min-h-[46px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-2.5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
          />
        </div>

        <div className="pt-2">
          <PillButton
            type="submit"
            disabled={submitting}
            className="w-full"
            icon={<CheckCircle2 size={18} strokeWidth={2.25} />}
          >
            {submitting ? t('auth:invite.submitting') : t('auth:invite.submit')}
          </PillButton>
        </div>
      </form>
    </AuthPageLayout>
  );
}
