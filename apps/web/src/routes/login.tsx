import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, LogIn } from 'lucide-react';
import type { UsuarioPapel } from '@qflow/domain';
import {
  PillButton,
  QFlowLogo,
  SurfaceFrame,
} from '../components/ui/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ApiTransportError } from '../transports/api-realtime-transport.js';
import { buscarMe, loginHumano } from '../transports/auth-api.js';

export function resolveHumanLandingRoute(
  papel: UsuarioPapel,
  unidadesCount: number,
): string {
  switch (papel) {
    case 'super_admin':
      return '/platform';
    case 'org_admin':
      return unidadesCount > 0 ? '/admin' : '/org';
    case 'unit_admin':
      return '/admin';
    case 'attendant':
      return '/mesa';
  }
}

export function LoginRoute() {
  const navigate = useNavigate();
  const setHumanSession = useAuthStore((s) => s.setHumanSession);
  const setServerOffsetMs = useConnectionStore((s) => s.setServerOffsetMs);

  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const syncClock = (serverNow: string) => {
    const serverMs = Date.parse(serverNow);
    if (!Number.isNaN(serverMs)) {
      setServerOffsetMs(serverMs - Date.now(), serverNow);
    }
  };

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const loginRes = await loginHumano(
        { email: email.trim(), senha },
        { onClockSync: syncClock },
      );
      const meRes = await buscarMe(loginRes.access_token, {
        onClockSync: syncClock,
      });
      setHumanSession({
        accessToken: loginRes.access_token,
        usuario: meRes.usuario,
        unidades: meRes.unidades,
      });
      navigate(
        resolveHumanLandingRoute(meRes.usuario.papel, meRes.unidades.length),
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
    <SurfaceFrame surface="auth" root className="flex flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4 px-6 py-4">
          <QFlowLogo size="md" />
          <Link
            to="/parear"
            className="inline-flex items-center gap-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] underline underline-offset-4 whitespace-nowrap"
          >
            <span>Parear dispositivo</span>
            <ArrowRight size={16} strokeWidth={2.25} aria-hidden="true" />
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-10">
        <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-8 sm:p-10">
          <h1 className="text-[clamp(1.75rem,3vw,2.125rem)] font-bold leading-tight tracking-[-0.025em] text-[var(--qf-ink)]">
            Entrar no QFlow
          </h1>
          <p className="mt-2 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
            Acesse a operação da sua Unidade, organização ou painel de mesa.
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
                placeholder="nome@clinica.com.br"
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
        </section>
      </main>
    </SurfaceFrame>
  );
}
