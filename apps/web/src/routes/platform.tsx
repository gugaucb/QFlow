import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { PlatformView } from '../features/platform/index.js';
import { isBrowserDetectionEnabled } from '../i18n/index.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { createPlatformApi } from '../transports/platform-api.js';
import { ensureFreshHumanAccessToken } from '../transports/human-session-manager.js';
import {
  HumanRouteFallbackShell,
  useHumanRouteGuard,
} from './use-human-route-guard.js';

const ALLOWED_ROLES = ['super_admin'] as const;

/**
 * Super-admin platform provisioning route (`/platform`).
 */
export function PlatformRoute() {
  const { t } = useTranslation('platform');
  const { usuario, isAllowed, resolvingSession, handleLogout } =
    useHumanRouteGuard(ALLOWED_ROLES);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const platformApi = useMemo(
    () =>
      createPlatformApi({
        getAccessToken: () => useAuthStore.getState().accessToken,
        onUnauthorized: (failedToken) =>
          ensureFreshHumanAccessToken(failedToken, { onClockSync: syncFromServerNow }),
        onClockSync: syncFromServerNow,
      }),
    [syncFromServerNow],
  );

  if (resolvingSession || !usuario || !isAllowed) {
    return (
      <HumanRouteFallbackShell
        title={t('title')}
        message={t('loadingMessage')}
      />
    );
  }

  return (
    <PlatformView
      platformApi={platformApi}
      usuarioLocale={usuario.locale ?? null}
      autoResolveLocale={isBrowserDetectionEnabled() || usuario.locale != null}
      onLogout={handleLogout}
      isRoot
    />
  );
}
