import { Type } from 'lucide-react';
import { canUseTextScaleXl, type SurfaceId } from '../../styles/polarity.js';
import { useUiStore, type AssistiveSurfaceId } from '../../stores/ui-store.js';

export interface TextScaleToggleProps {
  surface: SurfaceId;
  className?: string;
  label?: string;
}

/**
 * Local `Fonte Extra Grande` toggle restricted strictly to assistive surfaces
 * (Totem, Celular, Painel da Mesa). Renders nothing on TV, NOC, Admin, or Auth.
 */
export function TextScaleToggle({
  surface,
  className = '',
  label = 'Fonte extra grande',
}: TextScaleToggleProps) {
  const textScaleXl = useUiStore((s) => s.textScaleXl);
  const toggleSurfaceTextScaleXl = useUiStore((s) => s.toggleSurfaceTextScaleXl);

  if (!canUseTextScaleXl(surface)) {
    return null;
  }

  const assistiveSurface = surface as AssistiveSurfaceId;
  const active = textScaleXl[assistiveSurface];

  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => toggleSurfaceTextScaleXl(assistiveSurface)}
      className={`qf-transition-transform inline-flex items-center gap-2.5 rounded-full px-4 py-2.5 min-h-[44px] border-2 text-[length:var(--qf-text-body-base)] font-semibold cursor-pointer ${
        active
          ? 'bg-[var(--qf-primary)] text-[var(--qf-on-primary)] border-[var(--qf-primary)]'
          : 'bg-[var(--qf-surface)] text-[var(--qf-ink)] border-[var(--qf-border-assistive)] hover:bg-[var(--qf-surface-hover)]'
      } ${className}`}
    >
      <Type size={18} strokeWidth={2.25} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
