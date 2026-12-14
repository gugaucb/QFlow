import { useEffect, useState } from 'react';
import {
  Navigate,
  Outlet,
  useLocation,
  useOutletContext,
  useParams,
} from 'react-router-dom';
import type { OrganizacaoResumoDto, UsuarioDto } from '@qflow/contracts';
import { SurfaceFrame } from '../components/ui/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { initHumanSessionSync } from '../transports/human-session-manager.js';
import { UnitUnavailableScreen } from './ScopeFallbackScreens.js';
import {
  computeSafeHumanHome,
  isCanonicalOrgManagementPath,
  isValidCanonicalSlug,
} from './canonical-paths.js';
import { hydrateHumanSessionIfNeeded } from './session-hydration.js';

export interface OrgScopeOutletContext {
  readonly orgSlug: string;
  readonly organizacao: OrganizacaoResumoDto | null;
  readonly usuario: UsuarioDto | null;
}

export function useOrgScope(): OrgScopeOutletContext {
  return useOutletContext<OrgScopeOutletContext>();
}

export const ORG_UNAVAILABLE_TITLE = 'Organização indisponível ou sem permissão';
export const ORG_UNAVAILABLE_MESSAGE =
  'Não foi possível abrir o endereço solicitado com a sua sessão atual. Confira o endereço ou acesse um destino autorizado.';

export function isAuthorizedOrgAdmin(
  usuario: UsuarioDto | null,
  organizacao: OrganizacaoResumoDto | null,
  expectedOrgSlug?: string,
): organizacao is OrganizacaoResumoDto {
  if (!usuario || usuario.papel !== 'org_admin' || !organizacao) {
    return false;
  }
  if (!isValidCanonicalSlug(organizacao.slug)) {
    return false;
  }
  return expectedOrgSlug ? organizacao.slug === expectedOrgSlug : true;
}

export function OrgRouteLoadingShell() {
  return (
    <SurfaceFrame
      surface="admin"
      root
      className="flex items-center justify-center p-6"
    >
      <h1 className="text-[length:var(--qf-text-page-title)] font-bold">
        Organização
      </h1>
    </SurfaceFrame>
  );
}

type OrgResolutionOutcome =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'resolved';
      readonly targetKey: string;
      readonly context: OrgScopeOutletContext;
    }
  | {
      readonly kind: 'unavailable';
      readonly targetKey: string;
      readonly safeDestination?: { readonly to: string; readonly label: string };
    }
  | { readonly kind: 'redirect'; readonly targetKey: string; readonly to: string };

/**
 * Centralized organization-level scope layout (`/o/:orgSlug/*`).
 * Validates `:orgSlug` fail-closed before rendering child routes, and enforces
 * strict `org_admin` human-session isolation on `/o/:orgSlug/org`.
 */
export function OrgScopeLayout() {
  const location = useLocation();
  const { orgSlug } = useParams<{ orgSlug: string }>();

  const accessToken = useAuthStore((s) => s.accessToken);
  const usuario = useAuthStore((s) => s.usuario);
  const organizacao = useAuthStore((s) => s.organizacao);
  const unidades = useAuthStore((s) => s.unidades);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const validOrgSlug = isValidCanonicalSlug(orgSlug);
  const isOrgManagementRoute = validOrgSlug
    ? isCanonicalOrgManagementPath(location.pathname, orgSlug)
    : false;

  const targetKey =
    validOrgSlug && isOrgManagementRoute ? `org:${orgSlug}` : 'passthrough';

  let syncOutcome: OrgResolutionOutcome | null = null;
  if (
    validOrgSlug &&
    isOrgManagementRoute &&
    usuario &&
    accessToken &&
    (organizacao || usuario.papel === 'super_admin')
  ) {
    if (isAuthorizedOrgAdmin(usuario, organizacao, orgSlug)) {
      syncOutcome = {
        kind: 'resolved',
        targetKey,
        context: {
          orgSlug,
          organizacao,
          usuario,
        },
      };
    } else {
      syncOutcome = {
        kind: 'unavailable',
        targetKey,
        safeDestination: computeSafeHumanHome(usuario, organizacao, unidades),
      };
    }
  }

  const [asyncOutcome, setAsyncOutcome] = useState<OrgResolutionOutcome>({
    kind: 'loading',
  });

  useEffect(() => {
    initHumanSessionSync();
  }, []);

  useEffect(() => {
    if (!validOrgSlug || !isOrgManagementRoute || syncOutcome) {
      return;
    }

    let cancelled = false;
    const isCancelled = () => cancelled;

    void (async () => {
      const humanState = await hydrateHumanSessionIfNeeded({
        syncFromServerNow,
        isCancelled,
      });
      if (cancelled) {
        return;
      }

      if (humanState.usuario && humanState.accessToken) {
        if (isAuthorizedOrgAdmin(humanState.usuario, humanState.organizacao, orgSlug)) {
          setAsyncOutcome({
            kind: 'resolved',
            targetKey,
            context: {
              orgSlug,
              organizacao: humanState.organizacao,
              usuario: humanState.usuario,
            },
          });
          return;
        }

        setAsyncOutcome({
          kind: 'unavailable',
          targetKey,
          safeDestination: computeSafeHumanHome(
            humanState.usuario,
            humanState.organizacao,
            humanState.unidades,
          ),
        });
        return;
      }

      const nextTarget = encodeURIComponent(
        `${location.pathname}${location.search}`,
      );
      setAsyncOutcome({
        kind: 'redirect',
        targetKey,
        to: `/login?next=${nextTarget}`,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [
    validOrgSlug,
    isOrgManagementRoute,
    syncOutcome,
    targetKey,
    orgSlug,
    location.pathname,
    location.search,
    syncFromServerNow,
  ]);

  if (!validOrgSlug) {
    return <UnitUnavailableScreen />;
  }

  if (!isOrgManagementRoute) {
    return (
      <Outlet
        context={
          {
            orgSlug,
            organizacao: null,
            usuario: null,
          } satisfies OrgScopeOutletContext
        }
      />
    );
  }

  const activeOutcome =
    syncOutcome ??
    (asyncOutcome.kind !== 'loading' && asyncOutcome.targetKey === targetKey
      ? asyncOutcome
      : { kind: 'loading' as const });

  switch (activeOutcome.kind) {
    case 'resolved':
      return <Outlet context={activeOutcome.context} />;
    case 'unavailable':
      return (
        <UnitUnavailableScreen
          title={ORG_UNAVAILABLE_TITLE}
          message={ORG_UNAVAILABLE_MESSAGE}
          {...(activeOutcome.safeDestination
            ? { safeDestination: activeOutcome.safeDestination }
            : {})}
        />
      );
    case 'redirect':
      return <Navigate to={activeOutcome.to} replace />;
    case 'loading':
      return <OrgRouteLoadingShell />;
  }
}
