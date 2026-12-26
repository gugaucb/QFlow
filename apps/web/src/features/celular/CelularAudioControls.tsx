import { Volume2, VolumeX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PillButton, TactileButton } from '../../components/ui/index.js';

export interface CelularAudioControlsProps {
  audioUnlocked: boolean;
  muted: boolean;
  wakeLockActive?: boolean;
  voiceUnavailable?: boolean;
  variant: 'waiting' | 'turn-alert';
  onActivateAudio: () => void;
  onToggleMute: () => void;
}

/**
 * Single audio/speech/wake-lock activation button and post-activation mute
 * toggle shared across the waiting card and the turn alert screen.
 */
export function CelularAudioControls({
  audioUnlocked,
  muted,
  wakeLockActive = false,
  voiceUnavailable = false,
  variant,
  onActivateAudio,
  onToggleMute,
}: CelularAudioControlsProps) {
  const { t } = useTranslation('celular');

  if (!audioUnlocked) {
    return (
      <div className="space-y-2.5">
        <TactileButton
          variant="next"
          className="w-full"
          icon={<Volume2 size={28} strokeWidth={2.25} />}
          onClick={onActivateAudio}
        >
          {t('audio.activateButton')}
        </TactileButton>
        {variant === 'waiting' ? (
          <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            {t('audio.activateHint')}
          </p>
        ) : null}
      </div>
    );
  }

  if (variant === 'turn-alert') {
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-alert-turn-ink)]">
            {muted ? t('audio.mutedInAlert') : t('audio.keepVisibleInAlert')}
          </p>
          <PillButton
            variant="secondary"
            icon={
              muted ? (
                <Volume2 size={18} strokeWidth={2.25} />
              ) : (
                <VolumeX size={18} strokeWidth={2.25} />
              )
            }
            onClick={onToggleMute}
          >
            {muted ? t('audio.unmuteButton') : t('audio.muteButton')}
          </PillButton>
        </div>
        {voiceUnavailable ? (
          <p
            role="status"
            data-testid="celular-voice-unavailable"
            className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-alert-turn-ink)]"
          >
            {t('audio.voiceUnavailableNotice')}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
            {muted ? t('audio.mutedTitle') : t('audio.activeTitle')}
          </p>
          <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            {wakeLockActive ? t('audio.wakeLockOn') : t('audio.wakeLockOff')}
          </p>
        </div>
        <PillButton
          variant="secondary"
          icon={
            muted ? (
              <Volume2 size={18} strokeWidth={2.25} />
            ) : (
              <VolumeX size={18} strokeWidth={2.25} />
            )
          }
          onClick={onToggleMute}
        >
          {muted ? t('audio.unmuteButton') : t('audio.muteButton')}
        </PillButton>
      </div>
      {voiceUnavailable ? (
        <p
          role="status"
          data-testid="celular-voice-unavailable"
          className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]"
        >
          {t('audio.voiceUnavailableNotice')}
        </p>
      ) : null}
    </div>
  );
}
