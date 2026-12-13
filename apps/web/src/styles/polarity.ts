export type SurfaceId =
  | 'totem'
  | 'celular'
  | 'mesa'
  | 'tv'
  | 'noc'
  | 'admin'
  | 'auth'
  | 'demo';

export type ThemePolarity = 'light' | 'dark';
export type TextScaleMode = 'default' | 'xl';
export type PolarityMode =
  | 'locked-light'
  | 'locked-dark'
  | 'default-light'
  | 'default-dark';

export interface SurfacePolicy {
  readonly surface: SurfaceId;
  readonly polarityMode: PolarityMode;
  readonly assistiveSurface: boolean;
}

export const SURFACE_POLICIES: Record<SurfaceId, SurfacePolicy> = {
  totem: { surface: 'totem', polarityMode: 'locked-light', assistiveSurface: true },
  celular: { surface: 'celular', polarityMode: 'locked-light', assistiveSurface: true },
  mesa: { surface: 'mesa', polarityMode: 'locked-light', assistiveSurface: true },
  tv: { surface: 'tv', polarityMode: 'default-dark', assistiveSurface: false },
  noc: { surface: 'noc', polarityMode: 'locked-dark', assistiveSurface: false },
  admin: { surface: 'admin', polarityMode: 'default-light', assistiveSurface: false },
  auth: { surface: 'auth', polarityMode: 'locked-light', assistiveSurface: false },
  demo: { surface: 'demo', polarityMode: 'default-light', assistiveSurface: false },
};

export function resolveSurfaceTheme(
  surface: SurfaceId,
  preferred?: ThemePolarity,
): ThemePolarity {
  const policy = SURFACE_POLICIES[surface];
  switch (policy.polarityMode) {
    case 'locked-light':
      return 'light';
    case 'locked-dark':
      return 'dark';
    case 'default-light':
      return preferred ?? 'light';
    case 'default-dark':
      return preferred ?? 'dark';
  }
}

export function canToggleTheme(surface: SurfaceId): boolean {
  const mode = SURFACE_POLICIES[surface].polarityMode;
  return mode === 'default-light' || mode === 'default-dark';
}

export function canUseTextScaleXl(surface: SurfaceId): boolean {
  return SURFACE_POLICIES[surface].assistiveSurface;
}

export function resolveTextScale(
  surface: SurfaceId,
  enabled: boolean,
): TextScaleMode {
  if (!canUseTextScaleXl(surface)) {
    return 'default';
  }
  return enabled ? 'xl' : 'default';
}
