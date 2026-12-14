import { TotemView } from '../features/totem/TotemView.js';
import { LegacyUnitSurfaceRedirect } from './LegacyUnitSurfaceRedirect.js';
import { ScopedAuthErrorScreen } from './ScopeFallbackScreens.js';
import { useUnitScope } from './UnitScopeLayout.js';
import { useScopedRealtimeTransport } from './use-scoped-realtime-transport.js';

/**
 * Canonical Totem route (`/o/:orgSlug/u/:unitSlug/totem`).
 * Assumes `UnitScopeLayout` has already resolved `actorMode` (`device` or `human`)
 * fail-closed for the exact target Organization & Unit.
 */
export function CanonicalTotemRoute() {
  const scope = useUnitScope();
  const { transport, isDeviceMode, authError, handleDeviceRevoked } =
    useScopedRealtimeTransport(scope);

  if (authError) {
    return (
      <ScopedAuthErrorScreen
        surface="totem"
        title="Totem de autoatendimento"
        message={authError}
        primaryTo={isDeviceMode ? '/parear' : '/login'}
        primaryLabel={isDeviceMode ? 'Parear Totem' : 'Ir para o login'}
      />
    );
  }

  return (
    <TotemView
      transport={transport}
      unidadeId={scope.unidade.id}
      organizacaoNome={scope.organizacao.nome}
      organizacaoSlug={scope.organizacao.slug}
      unidadeNome={scope.unidade.nome}
      isRoot
      onDeviceRevoked={handleDeviceRevoked}
    />
  );
}

/**
 * Legacy `/totem` smart canonical redirector.
 */
export function TotemRoute() {
  return (
    <LegacyUnitSurfaceRedirect
      surface="totem"
      unauthenticatedRedirect="/parear"
    />
  );
}
