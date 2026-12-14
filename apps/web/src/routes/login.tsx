import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { LogIn } from 'lucide-react';
import { AuthPageLayout, PillButton } from '../components/ui/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ApiTransportError } from '../transports/api-realtime-transport.js';
import { buscarMe, loginHumano } from '../transports/auth-api.js';
import { initHumanSessionSync } from '../transports/human-session-manager.js';
import {
  resolveHumanLandingRoute,
  sanitizeNextPath,
} from './canonical-paths.js';

export function LoginRoute() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const setHumanSession = useAuthStore((s) => s.setHumanSession);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  useEffect(() => {
    initHumanSessionSync();
  }, []);

  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const loginRes = await loginHumano(
        { email: email.trim(), senha },
        { onClockSync: syncFromServerNow },
      );
      const meRes = await buscarMe(loginRes.access_token, {
        onClockSync: syncFromServerNow,
      });
      setHumanSession({
        accessToken: loginRes.access_token,
        usuario: meRes.usuario,
        organizacao: meRes.organizacao ?? null,
        unidades: meRes.unidades,
      });
      const safeNext = sanitizeNextPath(searchParams.get('next'));
      navigate(
        safeNext ??
          resolveHumanLandingRoute({
            papel: meRes.usuario.papel,
            organizacao: meRes.organizacao ?? null,
            unidades: meRes.unidades,
          }),
        { replace: true },
      );
    } catch (err) {
      if (err instanceof ApiTransportError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Sem conexão com o servidor. Tente novamente.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthPageLayout
      headerLinkTo="/parear"
      headerLinkLabel="Parear dispositivo"
      maxWidthClass="max-w-md"
    >
      <h1 className="text-[clamp(1.75rem,3vw,2.125rem)] font-bold leading-tight tracking-[-0.025em] text-[var(--qf-ink)]">
        Entrar no QFlow
      </h1>
      <p className="mt-2 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        Acesse a operação da sua Unidade, Organização ou Painel da Mesa.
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
            htmlFor="login-email"
            className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
          >
            E-mail
          </label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1.5 min-h-[46px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-2.5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
            placeholder="nome@organizacao.com.br"
          />
        </div>

        <div>
          <label
            htmlFor="login-senha"
            className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
          >
            Senha
          </label>
          <input
            id="login-senha"
            type="password"
            required
            minLength={8}
            autoComplete="current-password"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className="mt-1.5 min-h-[46px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-2.5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
          />
        </div>

        <div className="pt-2">
          <PillButton
            type="submit"
            disabled={submitting}
            className="w-full"
            icon={<LogIn size={18} strokeWidth={2.25} />}
          >
            {submitting ? 'Entrando...' : 'Entrar'}
          </PillButton>
        </div>
      </form>
    </AuthPageLayout>
  );
}
