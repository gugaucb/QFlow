import { Link } from 'react-router-dom';
import { SurfaceFrame } from '../components/ui/index.js';
import { TotemView } from '../features/totem/TotemView.js';
import { LegacyUnitSurfaceRedirect } from './LegacyUnitSurfaceRedirect.js';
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
      <SurfaceFrame
        surface="totem"
        root
        className="flex flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold">
          Totem de autoatendimento
        </h1>
        <p
          role="alert"
          className="max-w-md text-[length:var(--qf-text-body-base)] text-[var(--qf-error)]"
        >
          {authError}
        </p>
        <Link
          to={isDeviceMode ? '/parear' : '/login'}
          className="inline-flex min-h-[44px] items-center rounded-full bg-[var(--qf-primary)] px-5 py-2 font-semibold text-[var(--qf-on-primary)]"
        >
          {isDeviceMode ? 'Parear Totem' : 'Ir para o login'}
        </Link>
      </SurfaceFrame>
    );
  }

  return (
    <TotemView
      transport={transport}
      unidadeId={scope.unidade.id}
      organizacaoNome={scope.organizacao.nome}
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
