import { Moon, Sun, Volume1, Volume2, VolumeX } from 'lucide-react';
import { SegmentedControl } from '../../components/ui/index.js';
import type { ThemePolarity } from '../../styles/polarity.js';
import type { TvStageMode } from './tv-state.js';

export interface TvControlBarProps {
  visible: boolean;
  stageMode: TvStageMode;
  canUseMedia: boolean;
  theme: ThemePolarity;
  muted: boolean;
  onChangeStageMode: (mode: TvStageMode) => void;
  onToggleTheme: () => void;
  onTestAudio: () => void;
  onToggleMute: () => void;
  onInteract: () => void;
}

/**
 * Top-right TV control bar that auto-hides smoothly after 5 seconds of inactivity.
 * Sits cleanly inside the header flow so it never occludes the logo, clock, or cards.
 */
export function TvControlBar({
  visible,
  stageMode,
  canUseMedia,
  theme,
  muted,
  onChangeStageMode,
  onToggleTheme,
  onTestAudio,
  onToggleMute,
  onInteract,
}: TvControlBarProps) {
  const stageOptions = canUseMedia
    ? ([
        { value: 'media', label: 'Modo mídia' },
        { value: 'fullscreen', label: 'Tela cheia' },
      ] as const)
    : ([{ value: 'fullscreen', label: 'Tela cheia' }] as const);

  const mutedClasses = muted
    ? theme === 'dark'
      ? 'border-[#fca5a5]/50 bg-[var(--qf-surface-recessed)] text-[#fca5a5]'
      : 'border-[var(--qf-error)] bg-[var(--qf-error-container)] text-[var(--qf-error)]'
    : 'border-[var(--qf-border)] bg-[var(--qf-surface-recessed)] text-[var(--qf-ink)] hover:bg-[var(--qf-surface-hover)]';

  return (
    <div
      data-testid="tv-control-bar"
      data-visible={visible ? 'true' : 'false'}
      onPointerMove={onInteract}
      onFocus={onInteract}
      className={`order-3 flex w-full flex-wrap items-center justify-end gap-2 rounded-2xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-2.5 py-1.5 transition-[opacity,transform] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] lg:order-none lg:ml-auto lg:w-auto ${
        visible
          ? 'translate-y-0 opacity-100 pointer-events-auto'
          : '-translate-y-1 opacity-0 pointer-events-none focus-within:translate-y-0 focus-within:opacity-100 focus-within:pointer-events-auto'
      }`}
    >
      <SegmentedControl
        ariaLabel="Modo de exibição da TV"
        value={stageMode}
        options={stageOptions}
        onChange={(next) => {
          onInteract();
          onChangeStageMode(next);
        }}
      />

      <button
        type="button"
        onClick={() => {
          onInteract();
          onToggleTheme();
        }}
        className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[var(--qf-border)] bg-[var(--qf-surface-recessed)] px-3 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] transition-colors duration-[140ms] hover:bg-[var(--qf-surface-hover)]"
      >
        {theme === 'dark' ? (
          <>
            <Sun size={16} strokeWidth={2.25} aria-hidden="true" />
            <span>Modo claro</span>
          </>
        ) : (
          <>
            <Moon size={16} strokeWidth={2.25} aria-hidden="true" />
            <span>Modo escuro</span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={() => {
          onInteract();
          onTestAudio();
        }}
        className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[var(--qf-border)] bg-[var(--qf-surface-recessed)] px-3 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] transition-colors duration-[140ms] hover:bg-[var(--qf-surface-hover)]"
      >
        <Volume2 size={16} strokeWidth={2.25} aria-hidden="true" />
        <span>Testar áudio</span>
      </button>

      <button
        type="button"
        aria-pressed={muted}
        onClick={() => {
          onInteract();
          onToggleMute();
        }}
        className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold transition-colors duration-[140ms] ${mutedClasses}`}
      >
        {muted ? (
          <>
            <VolumeX size={16} strokeWidth={2.25} aria-hidden="true" />
            <span>Ativar som</span>
          </>
        ) : (
          <>
            <Volume1 size={16} strokeWidth={2.25} aria-hidden="true" />
            <span>Silenciar</span>
          </>
        )}
      </button>
    </div>
  );
}
