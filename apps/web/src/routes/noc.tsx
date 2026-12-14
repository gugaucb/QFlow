import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { NocView } from '../features/noc/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { LegacyUnitSurfaceRedirect } from './LegacyUnitSurfaceRedirect.js';
import { ScopedAuthErrorScreen } from './ScopeFallbackScreens.js';
import { useUnitScope } from './UnitScopeLayout.js';
import { buildCanonicalUnitPath, isValidCanonicalSlug } from './canonical-paths.js';
import {
  resolveScopeSessionMode,
  useScopedRealtimeTransport,
} from './use-scoped-realtime-transport.js';

/**
 * Canonical isolated NOC Gerencial route (`/o/:orgSlug/u/:unitSlug/noc`).
 * Accessible strictly to `org_admin` / `unit_admin` or paired read-only `noc` devices.
 */
export function CanonicalNocRoute() {
  const navigate = useNavigate();
  const scope = useUnitScope();
  const unidades = useAuthStore((s) => s.unidades);
  const setSelectedUnidadeId = useAuthStore((s) => s.setSelectedUnidadeId);
  const { transport, isDeviceMode, authError, handleDeviceRevoked } =
    useScopedRealtimeTransport(scope);

  const handleSelectUnidade = useCallback(
    (nextUnidadeId: string) => {
      const target = unidades.find((u) => u.id === nextUnidadeId);
      if (!target || !isValidCanonicalSlug(target.slug)) {
        return;
      }
      setSelectedUnidadeId(target.id);
      navigate(
        buildCanonicalUnitPath(scope.organizacao.slug, target.slug, 'noc'),
      );
    },
    [unidades, setSelectedUnidadeId, navigate, scope.organizacao.slug],
  );

  const sessionMode = resolveScopeSessionMode(scope, 'Painel NOC pareado');

  if (authError) {
    return (
      <ScopedAuthErrorScreen
        surface="noc"
        title="NOC gerencial"
        message={authError}
        primaryTo={isDeviceMode ? '/parear' : '/login'}
        primaryLabel={isDeviceMode ? 'Parear dispositivo' : 'Ir para o login'}
      />
    );
  }

  return (
    <NocView
      transport={transport}
      unidadeId={scope.unidade.id}
      organizacaoNome={scope.organizacao.nome}
      unidadeNome={scope.unidade.nome}
      sessionMode={sessionMode}
      unidades={isDeviceMode ? undefined : unidades}
      onSelectUnidade={isDeviceMode ? undefined : handleSelectUnidade}
      isReadOnlyDevice={isDeviceMode}
      isRoot
      onDeviceRevoked={handleDeviceRevoked}
    />
  );
}

/**
 * Legacy `/noc` smart canonical redirector.
 */
export function NocRoute() {
  return (
    <LegacyUnitSurfaceRedirect
      surface="noc"
      unauthenticatedRedirect="/login"
    />
  );
}
