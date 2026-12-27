import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import type { UnidadeDto, UnidadeResumoDto } from '@qflow/contracts';
import { OrgView } from '../features/org/index.js';
import { isBrowserDetectionEnabled } from '../i18n/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ensureFreshHumanAccessToken, initHumanSessionSync } from '../transports/human-session-manager.js';
import { createOrgApi } from '../transports/org-api.js';
import {
  ORG_UNAVAILABLE_MESSAGE,
  ORG_UNAVAILABLE_TITLE,
  OrgRouteLoadingShell,
  isAuthorizedOrgAdmin,
  useOrgScope,
} from './OrgScopeLayout.js';
import { UnitUnavailableScreen } from './ScopeFallbackScreens.js';
import {
  buildCanonicalOrgPath,
  buildCanonicalUnitPath,
  computeSafeHumanHome,
  isValidCanonicalSlug,
} from './canonical-paths.js';
import { hydrateHumanSessionIfNeeded } from './session-hydration.js';
import { useHumanLogout } from './use-human-route-guard.js';

/**
 * Canonical Organization management route (`/o/:orgSlug/org`) for `org_admin`.
 */
export function CanonicalOrgRoute() {
  const { t } = useTranslation('org');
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
        title={t('unavailable.title')}
        message={t('unavailable.message')}
      />
    );
  }

  return (
    <OrgView
      orgApi={orgApi}
      organizacaoNome={orgScope.organizacao.nome}
      organizacaoSlug={orgScope.organizacao.slug}
      usuarioLocale={orgScope.usuario.locale ?? null}
      autoResolveLocale={
        isBrowserDetectionEnabled() || orgScope.usuario.locale != null
      }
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
    if (isAuthorizedOrgAdmin(usuario, organizacao)) {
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
        if (isAuthorizedOrgAdmin(humanState.usuario, humanState.organizacao)) {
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
      return <OrgRouteLoadingShell />;
  }
}
