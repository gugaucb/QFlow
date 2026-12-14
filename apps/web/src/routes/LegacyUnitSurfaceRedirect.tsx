import { useEffect, useState } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import type { DispositivoPareadoDto } from '@qflow/contracts';
import { SurfaceFrame } from '../components/ui/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { initHumanSessionSync } from '../transports/human-session-manager.js';
import {
  DeviceIncompatibleSurfaceScreen,
  UnitSelectorScreen,
  UnitUnavailableScreen,
} from './ScopeFallbackScreens.js';
import {
  DEVICE_TYPE_BY_SURFACE,
  SURFACE_ALLOWED_HUMAN_ROLES,
  SURFACE_LABELS,
  buildCanonicalUnitPath,
  buildDeviceCanonicalPath,
  computeSafeHumanHome,
  isValidCanonicalSlug,
  type UnitSurfaceKey,
} from './canonical-paths.js';
import {
  hydrateHumanSessionIfNeeded,
  hydratePairedDeviceIfNeeded,
} from './session-hydration.js';

type LegacyOutcome =
  | { readonly kind: 'loading' }
  | { readonly kind: 'redirect'; readonly to: string }
  | { readonly kind: 'select_unit' }
  | { readonly kind: 'incompatible_device'; readonly dispositivo: DispositivoPareadoDto }
  | {
      readonly kind: 'unavailable';
      readonly safeDestination?: { readonly to: string; readonly label: string };
    };

export interface LegacyUnitSurfaceRedirectProps {
  readonly surface: UnitSurfaceKey;
  readonly unauthenticatedRedirect: '/parear' | '/login';
  readonly preserveSearchParams?: readonly string[];
}

function buildPreservedSearchSuffix(
  searchParams: URLSearchParams,
  keys?: readonly string[],
): string {
  if (!keys || keys.length === 0) {
    return '';
  }
  const preserved = new URLSearchParams();
  for (const key of keys) {
    const val = searchParams.get(key);
    if (val !== null && val.length > 0) {
      preserved.set(key, val);
    }
  }
  const str = preserved.toString();
  return str.length > 0 ? `?${str}` : '';
}

/**
 * Smart canonical redirector for legacy unit routes (`/tv`, `/totem`, `/mesa`, `/noc`).
 * Never connects directly to SSE streams, never lets an old paired device hijack
 * an explicit `?unidade=` request, and never falls back silently to `unidades[0]`
 * when the human user belongs to multiple Units.
 */
export function LegacyUnitSurfaceRedirect({
  surface,
  unauthenticatedRedirect,
  preserveSearchParams,
}: LegacyUnitSurfaceRedirectProps) {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const dispositivo = useAuthStore((s) => s.dispositivo);
  const usuario = useAuthStore((s) => s.usuario);
  const accessToken = useAuthStore((s) => s.accessToken);
  const organizacao = useAuthStore((s) => s.organizacao);
  const unidades = useAuthStore((s) => s.unidades);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const expectedDeviceType =
    surface === 'admin' ? null : DEVICE_TYPE_BY_SURFACE[surface];
  const requestedUnidadeId = searchParams.get('unidade')?.trim() ?? '';
  const hasExplicitUnitRequest = requestedUnidadeId.length > 0;
  const preservedSuffix = buildPreservedSearchSuffix(
    searchParams,
    preserveSearchParams,
  );

  const rawDevicePath =
    expectedDeviceType !== null &&
    !hasExplicitUnitRequest &&
    dispositivo?.tipo === expectedDeviceType
      ? buildDeviceCanonicalPath(dispositivo)
      : null;
  const directDevicePath = rawDevicePath
    ? `${rawDevicePath}${preservedSuffix}`
    : null;

  const [outcome, setOutcome] = useState<LegacyOutcome>({ kind: 'loading' });

  useEffect(() => {
    initHumanSessionSync();
  }, []);

  useEffect(() => {
    if (directDevicePath) {
      return;
    }

    let cancelled = false;
    const isCancelled = () => cancelled;

    void (async () => {
      let effectiveDevice: DispositivoPareadoDto | null = null;
      let deviceWasRevoked = false;

      if (expectedDeviceType !== null && !hasExplicitUnitRequest) {
        const deviceResult = await hydratePairedDeviceIfNeeded({
          syncFromServerNow,
          isCancelled,
        });
        if (cancelled) {
          return;
        }
        effectiveDevice = deviceResult.dispositivo;
        deviceWasRevoked = deviceResult.revoked;

        if (effectiveDevice?.tipo === expectedDeviceType) {
          const path = buildDeviceCanonicalPath(effectiveDevice);
          if (path) {
            setOutcome({
              kind: 'redirect',
              to: `${path}${preservedSuffix}`,
            });
            return;
          }
        }
      }

      const humanState = await hydrateHumanSessionIfNeeded({
        syncFromServerNow,
        isCancelled,
      });
      if (cancelled) {
        return;
      }

      if (humanState.usuario && humanState.accessToken) {
        const isRoleAllowed = SURFACE_ALLOWED_HUMAN_ROLES[surface].includes(
          humanState.usuario.papel,
        );
        const orgSlug = humanState.organizacao?.slug;

        if (isRoleAllowed && isValidCanonicalSlug(orgSlug)) {
          if (hasExplicitUnitRequest) {
            const matchedRequested = humanState.unidades.find(
              (u) => u.id === requestedUnidadeId,
            );
            if (matchedRequested && isValidCanonicalSlug(matchedRequested.slug)) {
              setOutcome({
                kind: 'redirect',
                to: `${buildCanonicalUnitPath(
                  orgSlug,
                  matchedRequested.slug,
                  surface,
                )}${preservedSuffix}`,
              });
              return;
            }
            setOutcome({
              kind: 'unavailable',
              safeDestination: computeSafeHumanHome(
                humanState.usuario,
                humanState.organizacao,
                humanState.unidades,
              ),
            });
            return;
          }

          if (humanState.unidades.length === 1) {
            const onlyUnit = humanState.unidades[0]!;
            if (isValidCanonicalSlug(onlyUnit.slug)) {
              setOutcome({
                kind: 'redirect',
                to: `${buildCanonicalUnitPath(
                  orgSlug,
                  onlyUnit.slug,
                  surface,
                )}${preservedSuffix}`,
              });
              return;
            }
          }

          if (humanState.unidades.length > 1) {
            setOutcome({ kind: 'select_unit' });
            return;
          }
        }

        setOutcome({
          kind: 'unavailable',
          safeDestination: computeSafeHumanHome(
            humanState.usuario,
            humanState.organizacao,
            humanState.unidades,
          ),
        });
        return;
      }

      if (
        expectedDeviceType !== null &&
        effectiveDevice &&
        effectiveDevice.tipo !== expectedDeviceType
      ) {
        setOutcome({
          kind: 'incompatible_device',
          dispositivo: effectiveDevice,
        });
        return;
      }

      if (deviceWasRevoked) {
        setOutcome({
          kind: 'redirect',
          to: '/parear?revoked=1',
        });
        return;
      }

      const nextTarget = encodeURIComponent(
        `${location.pathname}${location.search}`,
      );
      setOutcome({
        kind: 'redirect',
        to:
          unauthenticatedRedirect === '/login'
            ? `/login?next=${nextTarget}`
            : '/parear',
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [
    surface,
    expectedDeviceType,
    directDevicePath,
    hasExplicitUnitRequest,
    requestedUnidadeId,
    preservedSuffix,
    unauthenticatedRedirect,
    location.pathname,
    location.search,
    syncFromServerNow,
  ]);

  if (directDevicePath) {
    return <Navigate to={directDevicePath} replace />;
  }

  switch (outcome.kind) {
    case 'redirect':
      return <Navigate to={outcome.to} replace />;
    case 'select_unit':
      if (usuario && accessToken && organizacao && unidades.length > 1) {
        return (
          <UnitSelectorScreen
            surface={surface}
            organizacao={organizacao}
            unidades={unidades}
            searchSuffix={preservedSuffix}
          />
        );
      }
      return <UnitUnavailableScreen />;
    case 'incompatible_device':
      return (
        <DeviceIncompatibleSurfaceScreen
          dispositivo={outcome.dispositivo}
          requestedSurface={surface}
          pairedPath={buildDeviceCanonicalPath(outcome.dispositivo)}
        />
      );
    case 'unavailable':
      return (
        <UnitUnavailableScreen
          {...(outcome.safeDestination
            ? { safeDestination: outcome.safeDestination }
            : {})}
        />
      );
    case 'loading':
      return (
        <SurfaceFrame
          surface={surface}
          root
          className="flex items-center justify-center p-6"
        >
          <h1 className="text-[length:var(--qf-text-page-title)] font-bold">
            {SURFACE_LABELS[surface]}
          </h1>
        </SurfaceFrame>
      );
  }
}
