import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { MesaView, type MesaEntryMode } from '../features/mesa/index.js';
import { isBrowserDetectionEnabled } from '../i18n/index.js';
import { LegacyUnitSurfaceRedirect } from './LegacyUnitSurfaceRedirect.js';
import { ScopedAuthErrorScreen } from './ScopeFallbackScreens.js';
import { useUnitScope } from './UnitScopeLayout.js';
import {
  resolveScopeSessionMode,
  useScopedRealtimeTransport,
} from './use-scoped-realtime-transport.js';

/**
 * Canonical Painel da Mesa route (`/o/:orgSlug/u/:unitSlug/mesa`), preserving `?mesa=<id>`.
 * Assumes `UnitScopeLayout` has already resolved `actorMode` (`device` or `human`)
 * fail-closed for the exact target Organization & Unit.
 */
export function CanonicalMesaRoute() {
  const { t } = useTranslation('mesa');
  const scope = useUnitScope();
  const [searchParams] = useSearchParams();
  const { transport, isDeviceMode, authError, handleDeviceRevoked } =
    useScopedRealtimeTransport(scope);

  const requestedMesaId = searchParams.get('mesa');
  const entryMode: MesaEntryMode = isDeviceMode ? 'station' : 'individual';
  const sessionMode = resolveScopeSessionMode(
    scope,
    t('session.defaultStationName'),
  );

  if (authError) {
    return (
      <ScopedAuthErrorScreen
        surface="mesa"
        title={t('pageTitle')}
        message={authError}
        primaryTo="/login"
        primaryLabel={t('authError.signInWithAccount')}
        secondaryTo="/parear"
        secondaryLabel={t('authError.pairStation')}
      />
    );
  }

  return (
    <MesaView
      transport={transport}
      unidadeId={scope.unidade.id}
      entryMode={entryMode}
      organizacaoNome={scope.organizacao.nome}
      unidadeNome={scope.unidade.nome}
      usuarioLocale={scope.usuario?.locale ?? null}
      unidadeLocale={scope.unidadeDto?.locale ?? scope.dispositivo?.locale ?? null}
      unidadeTimezone={scope.unidadeDto?.timezone ?? null}
      autoResolveLocale={
        isBrowserDetectionEnabled() ||
        scope.usuario?.locale != null ||
        scope.unidadeDto?.locale != null ||
        scope.dispositivo?.locale != null
      }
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
