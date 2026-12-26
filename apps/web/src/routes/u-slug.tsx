import { useCallback } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { UnitLookupForm } from '../features/celular/UnitLookupForm.js';
import { useConnectionStore } from '../stores/connection-store.js';
import {
  consultarSenhaPorCodigo,
  consultarSenhaPorCodigoEscopado,
} from '../transports/publico-api.js';
import { UnitUnavailableScreen } from './ScopeFallbackScreens.js';
import { isValidCanonicalSlug } from './canonical-paths.js';

interface CanonicalLookupLocationState {
  organizacaoNome?: string;
  unidadeNome?: string;
}

export function CanonicalPublicLookupRoute() {
  const { orgSlug = '', unitSlug = '' } = useParams<{
    orgSlug: string;
    unitSlug: string;
  }>();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const urlLangHint = searchParams.get('lang');

  const normalizedOrgSlug = orgSlug.trim().toLowerCase();
  const normalizedUnitSlug = unitSlug.trim().toLowerCase();
  const validSlugs =
    isValidCanonicalSlug(orgSlug) && isValidCanonicalSlug(unitSlug);

  const routeState = (location.state as CanonicalLookupLocationState | null) ?? null;

  const handleLookup = useCallback(
    async (input: { codigo: string; codigo_verificador: string }) => {
      const res = await consultarSenhaPorCodigoEscopado(
        normalizedOrgSlug,
        normalizedUnitSlug,
        input,
        { onClockSync: syncFromServerNow },
      );
      navigate(`/s/${encodeURIComponent(res.token_publico)}`, {
        replace: true,
        state: {
          organizacaoSlug: normalizedOrgSlug,
          unidadeSlug: normalizedUnitSlug,
          ...(routeState?.organizacaoNome
            ? { organizacaoNome: routeState.organizacaoNome }
            : {}),
          ...(routeState?.unidadeNome ? { unidadeNome: routeState.unidadeNome } : {}),
        },
      });
    },
    [
      normalizedOrgSlug,
      normalizedUnitSlug,
      navigate,
      syncFromServerNow,
      routeState?.organizacaoNome,
      routeState?.unidadeNome,
    ],
  );

  if (!validSlugs) {
    return <UnitUnavailableScreen />;
  }

  return (
    <UnitLookupForm
      organizacaoNome={routeState?.organizacaoNome ?? normalizedOrgSlug}
      unidadeNome={routeState?.unidadeNome ?? normalizedUnitSlug}
      urlLangHint={urlLangHint}
      onLookup={handleLookup}
    />
  );
}

export function USlugRoute() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);
  const urlLangHint = searchParams.get('lang');

  const handleLookup = useCallback(
    async (input: { codigo: string; codigo_verificador: string }) => {
      const normalizedSlug = slug.trim().toLowerCase();
      const res = await consultarSenhaPorCodigo(normalizedSlug, input, {
        onClockSync: syncFromServerNow,
      });
      navigate(`/s/${encodeURIComponent(res.token_publico)}`, {
        replace: true,
        state: { unidadeSlug: normalizedSlug },
      });
    },
    [slug, navigate, syncFromServerNow],
  );

  return (
    <UnitLookupForm
      slug={slug}
      urlLangHint={urlLangHint}
      onLookup={handleLookup}
    />
  );
}
