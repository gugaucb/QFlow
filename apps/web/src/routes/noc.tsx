import { useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  SurfaceFrame,
  type SurfaceSessionMode,
} from '../components/ui/index.js';
import { NocView } from '../features/noc/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { LegacyUnitSurfaceRedirect } from './LegacyUnitSurfaceRedirect.js';
import { useUnitScope } from './UnitScopeLayout.js';
import { buildCanonicalUnitPath, isValidCanonicalSlug } from './canonical-paths.js';
import { useScopedRealtimeTransport } from './use-scoped-realtime-transport.js';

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

  const sessionMode: SurfaceSessionMode = isDeviceMode
    ? {
        kind: 'device',
        apelido: scope.dispositivo?.apelido ?? 'Painel NOC pareado',
      }
    : {
        kind: 'human',
        nome: scope.usuario?.nome ?? null,
      };

  if (authError) {
    return (
      <SurfaceFrame
        surface="noc"
        root
        className="flex flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
          NOC gerencial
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
          {isDeviceMode ? 'Parear dispositivo' : 'Ir para o login'}
        </Link>
      </SurfaceFrame>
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
