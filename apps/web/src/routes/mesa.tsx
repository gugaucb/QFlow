import { Link, useSearchParams } from 'react-router-dom';
import {
  SurfaceFrame,
  type SurfaceSessionMode,
} from '../components/ui/index.js';
import { MesaView, type MesaEntryMode } from '../features/mesa/index.js';
import { LegacyUnitSurfaceRedirect } from './LegacyUnitSurfaceRedirect.js';
import { useUnitScope } from './UnitScopeLayout.js';
import { useScopedRealtimeTransport } from './use-scoped-realtime-transport.js';

/**
 * Canonical Painel da Mesa route (`/o/:orgSlug/u/:unitSlug/mesa`), preserving `?mesa=<id>`.
 * Assumes `UnitScopeLayout` has already resolved `actorMode` (`device` or `human`)
 * fail-closed for the exact target Organization & Unit.
 */
export function CanonicalMesaRoute() {
  const scope = useUnitScope();
  const [searchParams] = useSearchParams();
  const { transport, isDeviceMode, authError, handleDeviceRevoked } =
    useScopedRealtimeTransport(scope);

  const requestedMesaId = searchParams.get('mesa');
  const entryMode: MesaEntryMode = isDeviceMode ? 'station' : 'individual';
  const sessionMode: SurfaceSessionMode = isDeviceMode
    ? {
        kind: 'device',
        apelido: scope.dispositivo?.apelido ?? 'Estação pareada',
      }
    : {
        kind: 'human',
        nome: scope.usuario?.nome ?? null,
      };

  if (authError) {
    return (
      <SurfaceFrame
        surface="mesa"
        root
        className="flex flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
          Painel da mesa
        </h1>
        <p
          role="alert"
          className="max-w-md text-[length:var(--qf-text-body-base)] text-[var(--qf-error)]"
        >
          {authError}
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            to="/login"
            className="inline-flex min-h-[44px] items-center rounded-full bg-[var(--qf-primary)] px-5 py-2 font-semibold text-[var(--qf-on-primary)]"
          >
            Entrar com conta
          </Link>
          <Link
            to="/parear"
            className="inline-flex min-h-[44px] items-center rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-5 py-2 font-semibold text-[var(--qf-ink)]"
          >
            Parear estação
          </Link>
        </div>
      </SurfaceFrame>
    );
  }

  return (
    <MesaView
      transport={transport}
      unidadeId={scope.unidade.id}
      entryMode={entryMode}
      organizacaoNome={scope.organizacao.nome}
      unidadeNome={scope.unidade.nome}
      sessionMode={sessionMode}
      mesaPadraoId={isDeviceMode ? (scope.dispositivo?.mesa_padrao_id ?? null) : null}
      initialTargetMesaId={requestedMesaId}
      isRoot
      onDeviceRevoked={handleDeviceRevoked}
    />
  );
}

/**
 * Legacy `/mesa` smart canonical redirector (preserves `?mesa=<id>`).
 */
export function MesaRoute() {
  return (
    <LegacyUnitSurfaceRedirect
      surface="mesa"
      unauthenticatedRedirect="/login"
      preserveSearchParams={['mesa']}
    />
  );
}
