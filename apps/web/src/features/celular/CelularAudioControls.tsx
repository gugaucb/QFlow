import { Volume2, VolumeX } from 'lucide-react';
import { PillButton, TactileButton } from '../../components/ui/index.js';

export interface CelularAudioControlsProps {
  audioUnlocked: boolean;
  muted: boolean;
  wakeLockActive?: boolean;
  variant: 'waiting' | 'turn-alert';
  onActivateAudio: () => void;
  onToggleMute: () => void;
}

/**
 * Single audio/speech/wake-lock activation button and post-activation mute
 * toggle shared across the waiting card and the `"Chegou a sua vez"` alert.
 */
export function CelularAudioControls({
  audioUnlocked,
  muted,
  wakeLockActive = false,
  variant,
  onActivateAudio,
  onToggleMute,
}: CelularAudioControlsProps) {
  if (!audioUnlocked) {
    return (
      <div className="space-y-2.5">
        <TactileButton
          variant="next"
          className="w-full"
          icon={<Volume2 size={28} strokeWidth={2.25} />}
          onClick={onActivateAudio}
        >
          Ativar aviso de voz e som
        </TactileButton>
        {variant === 'waiting' ? (
          <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            Avise por voz em português e mantenha a tela acesa até chegar a sua vez.
          </p>
        ) : null}
      </div>
    );
  }

  if (variant === 'turn-alert') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-alert-turn-ink)]">
          {muted
            ? 'Aviso sonoro silenciado nesta tela.'
            : 'Mantenha esta tela visível até chegar ao atendimento.'}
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
          {muted ? 'Reativar som' : 'Silenciar som'}
        </PillButton>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
          {muted ? 'Aviso sonoro silenciado' : 'Aviso de voz e som ativo'}
        </p>
        <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
          {wakeLockActive
            ? 'Tela mantida acesa enquanto aguarda.'
            : 'Mantenha esta aba aberta para ouvir o chamado.'}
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
        {muted ? 'Reativar som' : 'Silenciar som'}
      </PillButton>
    </div>
  );
}
