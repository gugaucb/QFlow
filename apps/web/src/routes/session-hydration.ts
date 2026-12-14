import type { DispositivoPareadoDto } from '@qflow/contracts';
import { useAuthStore, type AuthStoreState } from '../stores/auth-store.js';
import { ApiTransportError } from '../transports/api-realtime-transport.js';
import {
  buscarMe,
  renovarSessaoDispositivo,
} from '../transports/auth-api.js';
import { ensureFreshHumanAccessToken } from '../transports/human-session-manager.js';
import { isValidCanonicalSlug } from './canonical-paths.js';

export function hasValidDeviceSlugs(
  dispositivo: DispositivoPareadoDto | null,
): dispositivo is DispositivoPareadoDto {
  return Boolean(
    dispositivo &&
      isValidCanonicalSlug(dispositivo.organizacao_slug) &&
      isValidCanonicalSlug(dispositivo.unidade_slug),
  );
}

/**
 * Hydrates paired-device metadata from `/api/v1/dispositivos/sessao/refresh`
 * only when absent or missing canonical slugs. Cleans up stale or revoked device
 * state on failure.
 */
export async function hydratePairedDeviceIfNeeded(params: {
  syncFromServerNow: (serverNow: string) => void;
  isCancelled: () => boolean;
}): Promise<{
  dispositivo: DispositivoPareadoDto | null;
  revoked: boolean;
}> {
  const { syncFromServerNow, isCancelled } = params;
  const store = useAuthStore.getState();
  let effectiveDevice = store.dispositivo;

  if (hasValidDeviceSlugs(effectiveDevice)) {
    return { dispositivo: effectiveDevice, revoked: false };
  }

  try {
    const res = await renovarSessaoDispositivo({
      onClockSync: syncFromServerNow,
    });
    if (isCancelled()) {
      return { dispositivo: effectiveDevice, revoked: false };
    }
    store.setPairedDevice(res.dispositivo);
    return { dispositivo: res.dispositivo, revoked: false };
  } catch (err) {
    if (isCancelled()) {
      return { dispositivo: effectiveDevice, revoked: false };
    }
    if (err instanceof ApiTransportError && err.code === 'DEVICE_REVOKED') {
      store.clearPairedDevice();
      return { dispositivo: null, revoked: true };
    }
    if (effectiveDevice && !hasValidDeviceSlugs(effectiveDevice)) {
      store.clearPairedDevice();
      effectiveDevice = null;
    }
    return { dispositivo: effectiveDevice, revoked: false };
  }
}

/**
 * Hydrates human session (`accessToken`, `usuario`, `organizacao`, `unidades`)
 * via refresh cookie + `/auth/me` if not already complete in store.
 */
export async function hydrateHumanSessionIfNeeded(params: {
  syncFromServerNow: (serverNow: string) => void;
  isCancelled: () => boolean;
}): Promise<AuthStoreState> {
  const { syncFromServerNow, isCancelled } = params;
  const current = useAuthStore.getState();
  if (
    current.usuario &&
    current.accessToken &&
    (current.organizacao || current.usuario.papel === 'super_admin')
  ) {
    return current;
  }

  try {
    const freshToken = await ensureFreshHumanAccessToken(null, {
      onClockSync: syncFromServerNow,
    });
    if (isCancelled() || !freshToken) {
      return useAuthStore.getState();
    }
    const me = await buscarMe(freshToken, {
      onClockSync: syncFromServerNow,
    });
    if (isCancelled()) {
      return useAuthStore.getState();
    }
    current.setHumanSession({
      accessToken: freshToken,
      usuario: me.usuario,
      organizacao: me.organizacao ?? null,
      unidades: me.unidades,
    });
  } catch {
    // Caller inspects resulting store state fail-closed.
  }

  return useAuthStore.getState();
}
