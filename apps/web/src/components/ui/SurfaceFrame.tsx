import { useEffect, type HTMLAttributes, type ReactNode } from 'react';
import {
  SURFACE_POLICIES,
  resolveSurfaceTheme,
  resolveTextScale,
  type SurfaceId,
} from '../../styles/polarity.js';
import { useUiStore } from '../../stores/ui-store.js';

export interface SurfaceFrameProps extends HTMLAttributes<HTMLDivElement> {
  surface: SurfaceId;
  root?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Enforces per-route operational polarity lock and restricts `Fonte Extra Grande`
 * (`[data-text-scale="xl"]`) exclusively to assistive surfaces (Totem, Celular, Mesa).
 */
export function SurfaceFrame({
  surface,
  root = false,
  className = '',
  children,
  ...rest
}: SurfaceFrameProps) {
  const tvThemePreference = useUiStore((s) => s.tvThemePreference);
  const adminThemePreference = useUiStore((s) => s.adminThemePreference);
  const textScaleXl = useUiStore((s) => s.textScaleXl);
  const reducedMotion = useUiStore((s) => s.reducedMotion);

  const policy = SURFACE_POLICIES[surface];
  const preferred =
    surface === 'tv'
      ? tvThemePreference
      : surface === 'admin' || surface === 'demo'
        ? adminThemePreference
        : undefined;

  const theme = resolveSurfaceTheme(surface, preferred);
  const xlEnabled =
    surface === 'totem' || surface === 'celular' || surface === 'mesa'
      ? textScaleXl[surface]
      : false;
  const textScale = resolveTextScale(surface, xlEnabled);

  useEffect(() => {
    if (!root || typeof document === 'undefined') {
      return;
    }
    const html = document.documentElement;
    html.setAttribute('data-theme', theme);
    html.setAttribute('data-assistive-surface', String(policy.assistiveSurface));
    html.setAttribute('data-text-scale', textScale);
    html.setAttribute('data-reduced-motion', String(reducedMotion));
  }, [root, theme, policy.assistiveSurface, textScale, reducedMotion]);

  return (
    <div
      {...rest}
      data-surface={surface}
      data-theme={theme}
      data-assistive-surface={String(policy.assistiveSurface)}
      data-text-scale={textScale}
      data-reduced-motion={String(reducedMotion)}
      className={`${root ? 'min-h-screen' : 'flex-1'} bg-[var(--qf-bg)] text-[var(--qf-ink)] ${className}`}
    >
      {children}
    </div>
  );
}
