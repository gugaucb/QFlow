import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import type { UnidadeDto, UnidadeResumoDto } from '@qflow/contracts';
import { SurfaceFrame } from '../components/ui/index.js';
import { OrgView } from '../features/org/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ensureFreshHumanAccessToken, initHumanSessionSync } from '../transports/human-session-manager.js';
import { createOrgApi } from '../transports/org-api.js';
import { useOrgScope } from './OrgScopeLayout.js';
import { UnitUnavailableScreen } from './ScopeFallbackScreens.js';
import {
  buildCanonicalOrgPath,
  buildCanonicalUnitPath,
  computeSafeHumanHome,
  isValidCanonicalSlug,
} from './canonical-paths.js';
import { hydrateHumanSessionIfNeeded } from './session-hydration.js';
import { useHumanLogout } from './use-human-route-guard.js';

const ORG_UNAVAILABLE_TITLE = 'Organização indisponível ou sem permissão';
const ORG_UNAVAILABLE_MESSAGE =
  'Não foi possível abrir o endereço solicitado com a sua sessão atual. Confira o endereço ou acesse um destino autorizado.';

/**
 * Canonical Organization management route (`/o/:orgSlug/org`) for `org_admin`.
 */
export function CanonicalOrgRoute() {
  const navigate = useNavigate();
  const orgScope = useOrgScope();
  const unidades = useAuthStore((s) => s.unidades);
  const selectedUnidadeId = useAuthStore((s) => s.selectedUnidadeId);
  const setSelectedUnidadeId = useAuthStore((s) => s.setSelectedUnidadeId);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const handleLogout = useHumanLogout();

  const unitSlugByIdRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    for (const u of unidades) {
      unitSlugByIdRef.current.set(u.id, u.slug);
    }
  }, [unidades]);

  const orgApi = useMemo(
    () =>
      createOrgApi({
        getAccessToken: () => useAuthStore.getState().accessToken,
        onUnauthorized: (failedToken) =>
          ensureFreshHumanAccessToken(failedToken, { onClockSync: syncFromServerNow }),
        onClockSync: syncFromServerNow,
      }),
    [syncFromServerNow],
  );

  const handleSelectUnidadeForAdmin = useCallback(
    (unidadeId: string) => {
      const storeUnit = useAuthStore
        .getState()
        .unidades.find((u) => u.id === unidadeId);
      const targetSlug = storeUnit?.slug ?? unitSlugByIdRef.current.get(unidadeId);
      if (!targetSlug || !isValidCanonicalSlug(targetSlug)) {
        return;
      }
      setSelectedUnidadeId(unidadeId);
      navigate(buildCanonicalUnitPath(orgScope.orgSlug, targetSlug, 'admin'));
    },
    [setSelectedUnidadeId, navigate, orgScope.orgSlug],
  );

  const handleUnidadesLoaded = useCallback((loaded: readonly UnidadeResumoDto[]) => {
    for (const u of loaded) {
      unitSlugByIdRef.current.set(u.id, u.slug);
    }
  }, []);

  const handleUnidadeCreated = useCallback((created: UnidadeDto) => {
    unitSlugByIdRef.current.set(created.id, created.slug);
    useAuthStore.setState((state) => ({
      unidades: [...state.unidades, created],
      selectedUnidadeId: state.selectedUnidadeId ?? created.id,
    }));
  }, []);

  if (
    !orgScope.organizacao ||
    !orgScope.usuario ||
    orgScope.usuario.papel !== 'org_admin'
  ) {
    return (
      <UnitUnavailableScreen
        title={ORG_UNAVAILABLE_TITLE}
        message={ORG_UNAVAILABLE_MESSAGE}
      />
    );
  }

  return (
    <OrgView
      orgApi={orgApi}
      organizacaoNome={orgScope.organizacao.nome}
      organizacaoSlug={orgScope.organizacao.slug}
      selectedUnidadeId={selectedUnidadeId}
      onSelectUnidadeForAdmin={handleSelectUnidadeForAdmin}
      onUnidadesLoaded={handleUnidadesLoaded}
      onUnidadeCreated={handleUnidadeCreated}
      onLogout={handleLogout}
      isRoot
    />
  );
}

type LegacyOrgOutcome =
  | { readonly kind: 'loading' }
  | { readonly kind: 'redirect'; readonly to: string }
  | {
      readonly kind: 'unavailable';
      readonly safeDestination?: { readonly to: string; readonly label: string };
    };

/**
 * Legacy `/org` smart canonical redirector.
 * Never fetches organization operational data; redirects `org_admin` to `/o/:orgSlug/org`
 * or `/login?next=/org` when unauthenticated.
 */
export function OrgRoute() {
  const location = useLocation();
  const usuario = useAuthStore((s) => s.usuario);
  const accessToken = useAuthStore((s) => s.accessToken);
  const organizacao = useAuthStore((s) => s.organizacao);
  const unidades = useAuthStore((s) => s.unidades);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const syncOutcome: LegacyOrgOutcome | null = useMemo(() => {
    if (!usuario || !accessToken) {
      return null;
    }
    if (usuario.papel === 'org_admin' && isValidCanonicalSlug(organizacao?.slug)) {
      return { kind: 'redirect', to: buildCanonicalOrgPath(organizacao.slug) };
    }
    if (organizacao || usuario.papel === 'super_admin') {
      return {
        kind: 'unavailable',
        safeDestination: computeSafeHumanHome(usuario, organizacao, unidades),
      };
    }
    return null;
  }, [usuario, accessToken, organizacao, unidades]);

  const [asyncOutcome, setAsyncOutcome] = useState<LegacyOrgOutcome>({
    kind: 'loading',
  });

  useEffect(() => {
    initHumanSessionSync();
  }, []);

  useEffect(() => {
    if (syncOutcome) {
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
        if (
          humanState.usuario.papel === 'org_admin' &&
          isValidCanonicalSlug(humanState.organizacao?.slug)
        ) {
          setAsyncOutcome({
            kind: 'redirect',
            to: buildCanonicalOrgPath(humanState.organizacao.slug),
          });
          return;
        }
        setAsyncOutcome({
          kind: 'unavailable',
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
        to: `/login?next=${nextTarget}`,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [syncOutcome, location.pathname, location.search, syncFromServerNow]);

  const activeOutcome = syncOutcome ?? asyncOutcome;

  switch (activeOutcome.kind) {
    case 'redirect':
      return <Navigate to={activeOutcome.to} replace />;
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
    case 'loading':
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
}
