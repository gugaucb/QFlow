import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router-dom';
import type {
  DispositivoPareadoDto,
  OrganizacaoResumoDto,
  UnidadeDto,
  UsuarioDto,
} from '@qflow/contracts';
import { SurfaceFrame } from '../components/ui/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { initHumanSessionSync } from '../transports/human-session-manager.js';
import {
  DeviceContextMismatchScreen,
  DeviceIncompatibleSurfaceScreen,
  UnitUnavailableScreen,
} from './ScopeFallbackScreens.js';
import {
  DEVICE_SURFACE_BY_TYPE,
  SURFACE_ALLOWED_HUMAN_ROLES,
  SURFACE_LABELS,
  buildDeviceCanonicalPath,
  computeSafeHumanHome,
  isValidCanonicalSlug,
  resolveUnitSurfaceFromPath,
  type UnitSurfaceKey,
} from './canonical-paths.js';
import {
  hasValidDeviceSlugs,
  hydrateHumanSessionIfNeeded,
  hydratePairedDeviceIfNeeded,
} from './session-hydration.js';

export interface UnitScopeOutletContext {
  readonly surface: UnitSurfaceKey;
  readonly actorMode: 'device' | 'human';
  readonly organizacao: {
    readonly id: string;
    readonly nome: string;
    readonly slug: string;
  };
  readonly unidade: {
    readonly id: string;
    readonly nome: string;
    readonly slug: string;
  };
  readonly dispositivo: DispositivoPareadoDto | null;
  readonly usuario: UsuarioDto | null;
  readonly unidadeDto: UnidadeDto | null;
  readonly holdOnDeviceAuthError?: () => void;
}

export function useUnitScope(): UnitScopeOutletContext {
  return useOutletContext<UnitScopeOutletContext>();
}

type ResolutionOutcome =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'resolved';
      readonly targetKey: string;
      readonly context: UnitScopeOutletContext;
    }
  | {
      readonly kind: 'device_mismatch';
      readonly targetKey: string;
      readonly dispositivo: DispositivoPareadoDto;
    }
  | {
      readonly kind: 'incompatible_device';
      readonly targetKey: string;
      readonly dispositivo: DispositivoPareadoDto;
      readonly requestedSurface: UnitSurfaceKey;
    }
  | {
      readonly kind: 'unit_unavailable';
      readonly targetKey: string;
      readonly safeDestination?: { readonly to: string; readonly label: string };
    }
  | { readonly kind: 'redirect'; readonly targetKey: string; readonly to: string };

function deviceMatchesTarget(
  dispositivo: DispositivoPareadoDto | null,
  orgSlug: string,
  unitSlug: string,
  surface: UnitSurfaceKey,
): boolean {
  if (!dispositivo || surface === 'admin') {
    return false;
  }
  return (
    dispositivo.organizacao_slug === orgSlug &&
    dispositivo.unidade_slug === unitSlug &&
    DEVICE_SURFACE_BY_TYPE[dispositivo.tipo] === surface
  );
}

function findAuthorizedHumanUnit(
  usuario: UsuarioDto | null,
  organizacao: OrganizacaoResumoDto | null,
  unidades: readonly UnidadeDto[],
  orgSlug: string,
  unitSlug: string,
  surface: UnitSurfaceKey,
): UnidadeDto | null {
  if (!usuario || !organizacao || organizacao.slug !== orgSlug) {
    return null;
  }
  if (!SURFACE_ALLOWED_HUMAN_ROLES[surface].includes(usuario.papel)) {
    return null;
  }
  return unidades.find((u) => u.slug === unitSlug) ?? null;
}

function buildDeviceScopeContext(params: {
  surface: UnitSurfaceKey;
  orgSlug: string;
  unitSlug: string;
  dispositivo: DispositivoPareadoDto;
}): UnitScopeOutletContext {
  const { surface, orgSlug, unitSlug, dispositivo } = params;
  return {
    surface,
    actorMode: 'device',
    organizacao: {
      id: dispositivo.organizacao_id,
      nome: dispositivo.organizacao_nome ?? orgSlug,
      slug: orgSlug,
    },
    unidade: {
      id: dispositivo.unidade_id,
      nome: dispositivo.unidade_nome ?? unitSlug,
      slug: unitSlug,
    },
    dispositivo,
    usuario: null,
    unidadeDto: null,
  };
}

function buildHumanScopeContext(params: {
  surface: UnitSurfaceKey;
  organizacao: OrganizacaoResumoDto;
  usuario: UsuarioDto;
  unidade: UnidadeDto;
}): UnitScopeOutletContext {
  const { surface, organizacao, usuario, unidade } = params;
  return {
    surface,
    actorMode: 'human',
    organizacao: {
      id: organizacao.id,
      nome: organizacao.nome,
      slug: organizacao.slug,
    },
    unidade: {
      id: unidade.id,
      nome: unidade.nome,
      slug: unidade.slug,
    },
    dispositivo: null,
    usuario,
    unidadeDto: unidade,
  };
}

function tryResolveSynchronously(params: {
  targetKey: string;
  orgSlug: string;
  unitSlug: string;
  surface: UnitSurfaceKey;
  dispositivo: DispositivoPareadoDto | null;
  accessToken: string | null;
  usuario: UsuarioDto | null;
  organizacao: OrganizacaoResumoDto | null;
  unidades: readonly UnidadeDto[];
}): ResolutionOutcome | null {
  const {
    targetKey,
    orgSlug,
    unitSlug,
    surface,
    dispositivo,
    accessToken,
    usuario,
    organizacao,
    unidades,
  } = params;

  if (
    dispositivo &&
    deviceMatchesTarget(dispositivo, orgSlug, unitSlug, surface)
  ) {
    return {
      kind: 'resolved',
      targetKey,
      context: buildDeviceScopeContext({
        surface,
        orgSlug,
        unitSlug,
        dispositivo,
      }),
    };
  }

  if (usuario && accessToken && (organizacao || usuario.papel === 'super_admin')) {
    const matchedUnit = findAuthorizedHumanUnit(
      usuario,
      organizacao,
      unidades,
      orgSlug,
      unitSlug,
      surface,
    );
    if (matchedUnit && organizacao) {
      return {
        kind: 'resolved',
        targetKey,
        context: buildHumanScopeContext({
          surface,
          organizacao,
          usuario,
          unidade: matchedUnit,
        }),
      };
    }

    if (!dispositivo || hasValidDeviceSlugs(dispositivo)) {
      return {
        kind: 'unit_unavailable',
        targetKey,
        safeDestination: computeSafeHumanHome(usuario, organizacao, unidades),
      };
    }
  }

  return null;
}

export interface UnitScopeLayoutProps {
  surface?: UnitSurfaceKey;
}

/**
 * Centralized fail-closed unit-scope layout (`/o/:orgSlug/u/:unitSlug/*`).
 * Resolves paired-device, human, and mixed sessions strictly against `:orgSlug`,
 * `:unitSlug`, and the target surface without silent cross-unit fallbacks.
 */
export function UnitScopeLayout({ surface: explicitSurface }: UnitScopeLayoutProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { orgSlug, unitSlug } = useParams<{ orgSlug: string; unitSlug: string }>();

  const dispositivo = useAuthStore((s) => s.dispositivo);
  const accessToken = useAuthStore((s) => s.accessToken);
  const usuario = useAuthStore((s) => s.usuario);
  const organizacao = useAuthStore((s) => s.organizacao);
  const unidades = useAuthStore((s) => s.unidades);
  const clearPairedDevice = useAuthStore((s) => s.clearPairedDevice);

  const connectionStatus = useConnectionStore((s) => s.status);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const validSlugs =
    isValidCanonicalSlug(orgSlug) && isValidCanonicalSlug(unitSlug);

  const derivedSurface = validSlugs
    ? (explicitSurface ??
      resolveUnitSurfaceFromPath(location.pathname, orgSlug, unitSlug))
    : 'unknown';

  const targetKey =
    validSlugs && derivedSurface && derivedSurface !== 'unknown'
      ? `${orgSlug}:${unitSlug}:${derivedSurface}`
      : 'invalid';

  const syncOutcome =
    validSlugs && derivedSurface && derivedSurface !== 'unknown'
      ? tryResolveSynchronously({
          targetKey,
          orgSlug,
          unitSlug,
          surface: derivedSurface,
          dispositivo,
          accessToken,
          usuario,
          organizacao,
          unidades,
        })
      : null;

  const [asyncOutcome, setAsyncOutcome] = useState<ResolutionOutcome>({
    kind: 'loading',
  });
  const [heldDeviceOutcome, setHeldDeviceOutcome] = useState<{
    readonly targetKey: string;
    readonly context: UnitScopeOutletContext;
  } | null>(null);
  const resolvedDeviceRef = useRef<{
    readonly targetKey: string;
    readonly context: UnitScopeOutletContext;
  } | null>(null);

  const holdOnDeviceAuthError = useCallback(() => {
    if (resolvedDeviceRef.current) {
      setHeldDeviceOutcome(resolvedDeviceRef.current);
    }
  }, []);

  useEffect(() => {
    initHumanSessionSync();
  }, []);

  const heldOutcome: ResolutionOutcome | null =
    heldDeviceOutcome && heldDeviceOutcome.targetKey === targetKey
      ? {
          kind: 'resolved',
          targetKey,
          context: heldDeviceOutcome.context,
        }
      : null;

  const activeOutcome =
    syncOutcome ??
    heldOutcome ??
    (asyncOutcome.kind !== 'loading' && asyncOutcome.targetKey === targetKey
      ? asyncOutcome
      : { kind: 'loading' as const });

  resolvedDeviceRef.current =
    activeOutcome.kind === 'resolved' &&
    activeOutcome.context.actorMode === 'device'
      ? { targetKey: activeOutcome.targetKey, context: activeOutcome.context }
      : null;

  useEffect(() => {
    if (
      activeOutcome.kind === 'resolved' &&
      activeOutcome.context.actorMode === 'device' &&
      connectionStatus === 'revoked'
    ) {
      clearPairedDevice();
      navigate('/parear?revoked=1', { replace: true });
    }
  }, [activeOutcome, connectionStatus, clearPairedDevice, navigate]);

  useEffect(() => {
    if (
      !validSlugs ||
      !derivedSurface ||
      derivedSurface === 'unknown' ||
      syncOutcome ||
      heldOutcome
    ) {
      return;
    }

    let cancelled = false;
    const isCancelled = () => cancelled;

    void (async () => {
      let effectiveDevice = useAuthStore.getState().dispositivo;
      let deviceWasRevoked = false;

      if (derivedSurface !== 'admin') {
        const deviceResult = await hydratePairedDeviceIfNeeded({
          syncFromServerNow,
          isCancelled,
        });
        if (cancelled) {
          return;
        }
        effectiveDevice = deviceResult.dispositivo;
        deviceWasRevoked = deviceResult.revoked;

        if (
          effectiveDevice &&
          deviceMatchesTarget(
            effectiveDevice,
            orgSlug,
            unitSlug,
            derivedSurface,
          )
        ) {
          setAsyncOutcome({
            kind: 'resolved',
            targetKey,
            context: buildDeviceScopeContext({
              surface: derivedSurface,
              orgSlug,
              unitSlug,
              dispositivo: effectiveDevice,
            }),
          });
          return;
        }
      }

      const humanState = await hydrateHumanSessionIfNeeded({
        syncFromServerNow,
        isCancelled,
      });
      if (cancelled) {
        return;
      }

      if (humanState.usuario && humanState.accessToken && humanState.organizacao) {
        const matchedUnit = findAuthorizedHumanUnit(
          humanState.usuario,
          humanState.organizacao,
          humanState.unidades,
          orgSlug,
          unitSlug,
          derivedSurface,
        );
        if (matchedUnit) {
          setAsyncOutcome({
            kind: 'resolved',
            targetKey,
            context: buildHumanScopeContext({
              surface: derivedSurface,
              organizacao: humanState.organizacao,
              usuario: humanState.usuario,
              unidade: matchedUnit,
            }),
          });
          return;
        }
      }

      if (humanState.usuario) {
        setAsyncOutcome({
          kind: 'unit_unavailable',
          targetKey,
          safeDestination: computeSafeHumanHome(
            humanState.usuario,
            humanState.organizacao,
            humanState.unidades,
          ),
        });
        return;
      }

      if (effectiveDevice) {
        if (DEVICE_SURFACE_BY_TYPE[effectiveDevice.tipo] !== derivedSurface) {
          setAsyncOutcome({
            kind: 'incompatible_device',
            targetKey,
            dispositivo: effectiveDevice,
            requestedSurface: derivedSurface,
          });
        } else {
          setAsyncOutcome({
            kind: 'device_mismatch',
            targetKey,
            dispositivo: effectiveDevice,
          });
        }
        return;
      }

      if (deviceWasRevoked) {
        setAsyncOutcome({
          kind: 'redirect',
          targetKey,
          to: '/parear?revoked=1',
        });
        return;
      }

      const nextTarget = encodeURIComponent(
        `${location.pathname}${location.search}`,
      );
      setAsyncOutcome({
        kind: 'redirect',
        targetKey,
        to:
          derivedSurface === 'admin' || derivedSurface === 'mesa'
            ? `/login?next=${nextTarget}`
            : '/parear',
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [
    validSlugs,
    derivedSurface,
    syncOutcome,
    heldOutcome,
    targetKey,
    orgSlug,
    unitSlug,
    location.pathname,
    location.search,
    syncFromServerNow,
  ]);

  if (!validSlugs || derivedSurface === 'unknown') {
    return <UnitUnavailableScreen />;
  }

  if (derivedSurface === null) {
    return <Outlet />;
  }

  switch (activeOutcome.kind) {
    case 'resolved': {
      const outletContext: UnitScopeOutletContext =
        activeOutcome.context.actorMode === 'device'
          ? {
              ...activeOutcome.context,
              holdOnDeviceAuthError,
            }
          : activeOutcome.context;
      return <Outlet context={outletContext} />;
    }
    case 'device_mismatch':
      return (
        <DeviceContextMismatchScreen
          dispositivo={activeOutcome.dispositivo}
          pairedPath={buildDeviceCanonicalPath(activeOutcome.dispositivo)}
        />
      );
    case 'incompatible_device':
      return (
        <DeviceIncompatibleSurfaceScreen
          dispositivo={activeOutcome.dispositivo}
          requestedSurface={activeOutcome.requestedSurface}
          pairedPath={buildDeviceCanonicalPath(activeOutcome.dispositivo)}
        />
      );
    case 'unit_unavailable':
      return (
        <UnitUnavailableScreen
          {...(activeOutcome.safeDestination
            ? { safeDestination: activeOutcome.safeDestination }
            : {})}
        />
      );
    case 'redirect':
      return <Navigate to={activeOutcome.to} replace />;
    case 'loading':
      return (
        <SurfaceFrame
          surface={derivedSurface}
          root
          className="flex items-center justify-center p-6"
        >
          <h1 className="text-[length:var(--qf-text-page-title)] font-bold">
            {SURFACE_LABELS[derivedSurface]}
          </h1>
        </SurfaceFrame>
      );
  }
}
