import { TvView } from '../features/tv/index.js';
import { LegacyUnitSurfaceRedirect } from './LegacyUnitSurfaceRedirect.js';
import { ScopedAuthErrorScreen } from './ScopeFallbackScreens.js';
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
      <ScopedAuthErrorScreen
        surface="tv"
        title="TV de salão"
        message={authError}
        primaryTo={isDeviceMode ? '/parear' : '/login'}
        primaryLabel={isDeviceMode ? 'Parear TV' : 'Ir para o login'}
      />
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
