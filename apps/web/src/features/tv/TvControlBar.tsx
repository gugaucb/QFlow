import { Moon, Sun, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SegmentedControl } from '../../components/ui/index.js';
import type { ThemePolarity } from '../../styles/polarity.js';
import type { TvStageMode } from './tv-state.js';

export interface TvControlBarProps {
  visible: boolean;
  stageMode: TvStageMode;
  canUseMedia: boolean;
  theme: ThemePolarity;
  muted: boolean;
  voiceUnavailable?: boolean;
  onChangeStageMode: (mode: TvStageMode) => void;
  onToggleTheme: () => void;
  onTestAudio: () => void;
  onToggleMute: () => void;
  onInteract: () => void;
}

/**
 * Top-right TV control bar that auto-hides smoothly after 5 seconds of inactivity.
 * Uses borderless recessed controls inside a single toolbar group (zero nested card cages
 * or button walls) and reduced-motion-aware `.qf-transition-*` utilities.
 */
export function TvControlBar({
  visible,
  stageMode,
  canUseMedia,
  theme,
  muted,
  voiceUnavailable = false,
  onChangeStageMode,
  onToggleTheme,
  onTestAudio,
  onToggleMute,
  onInteract,
}: TvControlBarProps) {
  const { t } = useTranslation('tv');
  const stageOptions = [
    {
      value: 'media' as const,
      label: t('controls.mediaMode'),
      disabled: !canUseMedia,
    },
    { value: 'fullscreen' as const, label: t('controls.fullscreenMode') },
  ];

  const mutedClasses = muted
    ? theme === 'dark'
      ? 'bg-[#3f1d24] text-[#fca5a5]'
      : 'bg-[var(--qf-error-container)] text-[var(--qf-error)]'
    : 'text-[var(--qf-ink)] hover:bg-[var(--qf-surface)]';

  return (
    <div
      data-testid="tv-control-bar"
      data-visible={visible ? 'true' : 'false'}
      onPointerMove={onInteract}
      onFocus={onInteract}
      className={`qf-transition-slow order-3 flex w-full flex-wrap items-center justify-end gap-2 lg:order-none lg:w-auto ${
        visible
          ? 'translate-y-0 opacity-100 pointer-events-auto'
          : '-translate-y-1 opacity-0 pointer-events-none focus-within:translate-y-0 focus-within:opacity-100 focus-within:pointer-events-auto'
      }`}
    >
      {voiceUnavailable ? (
        <span
          data-testid="tv-voice-unavailable"
          role="status"
          title={t('controls.voiceUnavailable')}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[var(--qf-surface-recessed)] px-3 py-1.5 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]"
        >
          <VolumeX size={15} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
          <span>{t('controls.voiceUnavailableShort')}</span>
        </span>
      ) : null}

      <SegmentedControl
        ariaLabel={t('controls.stageModeAriaLabel')}
        value={stageMode}
        options={stageOptions}
        onChange={(next) => {
          onInteract();
          onChangeStageMode(next);
        }}
      />

      <div
        role="group"
        aria-label={t('controls.preferencesAriaLabel')}
        className="inline-flex flex-wrap items-center gap-1 rounded-full bg-[var(--qf-surface-recessed)] p-1"
      >
        <button
          type="button"
          onClick={() => {
            onInteract();
            onToggleTheme();
          }}
          className="qf-transition-colors inline-flex min-h-[38px] items-center gap-2 rounded-full px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] hover:bg-[var(--qf-surface)]"
        >
          {theme === 'dark' ? (
            <>
              <Sun size={16} strokeWidth={2.25} aria-hidden="true" />
              <span>{t('controls.lightMode')}</span>
            </>
          ) : (
            <>
              <Moon size={16} strokeWidth={2.25} aria-hidden="true" />
              <span>{t('controls.darkMode')}</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            onInteract();
            onTestAudio();
          }}
          className="qf-transition-colors inline-flex min-h-[38px] items-center gap-2 rounded-full px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] hover:bg-[var(--qf-surface)]"
        >
          <Volume2 size={16} strokeWidth={2.25} aria-hidden="true" />
          <span>{t('controls.testAudio')}</span>
        </button>

        <button
          type="button"
          aria-pressed={muted}
          onClick={() => {
            onInteract();
            onToggleMute();
          }}
          className={`qf-transition-colors inline-flex min-h-[38px] items-center gap-2 rounded-full px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold ${mutedClasses}`}
        >
          {muted ? (
            <>
              <VolumeX size={16} strokeWidth={2.25} aria-hidden="true" />
              <span>{t('controls.unmute')}</span>
            </>
          ) : (
            <>
              <Volume1 size={16} strokeWidth={2.25} aria-hidden="true" />
              <span>{t('controls.mute')}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
