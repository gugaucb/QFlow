import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { AuthPageLayout, PillButton } from '../components/ui/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ApiTransportError } from '../transports/api-realtime-transport.js';
import { aceitarConvite, buscarMe } from '../transports/auth-api.js';
import { resolveHumanLandingRoute } from './canonical-paths.js';

export function ConvitesRoute() {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const setHumanSession = useAuthStore((s) => s.setHumanSession);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const [nome, setNome] = useState('');
  const [senha, setSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (token.trim().length < 16) {
      setErrorMessage('Link de convite inválido ou incompleto.');
      return;
    }
    if (senha.length < 10) {
      setErrorMessage('A senha deve ter pelo menos 10 caracteres.');
      return;
    }
    if (senha !== confirmarSenha) {
      setErrorMessage('As senhas informadas não coincidem.');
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
      navigate(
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
      headerLinkTo="/login"
      headerLinkLabel="Entrar com conta"
      maxWidthClass="max-w-md"
    >
      <h1 className="text-[clamp(1.75rem,3vw,2.125rem)] font-bold leading-tight tracking-[-0.025em] text-[var(--qf-ink)]">
        Aceitar convite
      </h1>
      <p className="mt-2 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        Defina seu nome e senha de acesso para ativar sua conta de gestão no QFlow.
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
            Nome completo
          </label>
          <input
            id="convite-nome"
            type="text"
            required
            minLength={2}
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            className="mt-1.5 min-h-[46px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-2.5 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
            placeholder="Maria Clara Oliveira"
          />
        </div>

        <div>
          <label
            htmlFor="convite-senha"
            className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
          >
            Senha (mínimo 10 caracteres)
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
            Confirmar senha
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
            {submitting ? 'Ativando conta...' : 'Ativar conta e entrar'}
          </PillButton>
        </div>
      </form>
    </AuthPageLayout>
  );
}
