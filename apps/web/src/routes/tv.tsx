import { Link } from 'react-router-dom';
import { SurfaceFrame } from '../components/ui/index.js';
import { TvView } from '../features/tv/index.js';
import { LegacyUnitSurfaceRedirect } from './LegacyUnitSurfaceRedirect.js';
import { useUnitScope } from './UnitScopeLayout.js';
import { useScopedRealtimeTransport } from './use-scoped-realtime-transport.js';

/**
 * Canonical isolated TV de Salão route (`/o/:orgSlug/u/:unitSlug/tv`).
 * Assumes `UnitScopeLayout` has already resolved `actorMode` (`device` or `human`)
 * fail-closed for the exact target Organization & Unit.
 */
export function CanonicalTvRoute() {
  const scope = useUnitScope();
  const { transport, isDeviceMode, authError, handleDeviceRevoked } =
    useScopedRealtimeTransport(scope);

  if (authError) {
    return (
      <SurfaceFrame
        surface="tv"
        root
        className="flex flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold">
          TV de Salão
        </h1>
        <p
          role="alert"
          className="max-w-md text-[length:var(--qf-text-body-base)] text-[var(--qf-status-error-ink)]"
        >
          {authError}
        </p>
        <Link
          to={isDeviceMode ? '/parear' : '/login'}
          className="inline-flex min-h-[44px] items-center rounded-full bg-[var(--qf-primary)] px-5 py-2 font-semibold text-[var(--qf-on-primary)]"
        >
          {isDeviceMode ? 'Parear TV' : 'Ir para o login'}
        </Link>
      </SurfaceFrame>
    );
  }

  return (
    <TvView
      transport={transport}
      unidadeId={scope.unidade.id}
      dispositivoId={isDeviceMode ? scope.dispositivo?.id : undefined}
      organizacaoNome={scope.organizacao.nome}
      unidadeNome={scope.unidade.nome}
      isRoot
      onDeviceRevoked={handleDeviceRevoked}
    />
  );
}

/**
 * Legacy `/tv` smart canonical redirector.
 */
export function TvRoute() {
  return (
    <LegacyUnitSurfaceRedirect
      surface="tv"
      unauthenticatedRedirect="/parear"
    />
  );
}
