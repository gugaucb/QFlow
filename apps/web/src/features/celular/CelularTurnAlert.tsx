import { BellRing, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TicketPublicProjection } from '@qflow/contracts';
import { resolveTurnDestination } from '../../lib/speech.js';
import { CelularAudioControls } from './CelularAudioControls.js';

export interface CelularTurnAlertProps {
  projection: TicketPublicProjection;
  audioUnlocked: boolean;
  muted: boolean;
  voiceUnavailable?: boolean;
  onActivateAudio: () => void;
  onToggleMute: () => void;
}

/**
 * Static WCAG AAA `#ecfdf5` / `#065f46` turn alert (`240ms` single entry,
 * zero blinking `<= 3Hz`). Never offers a close/dismiss button while the
 * Passagem remains `em_atendimento` — only sound mute/unmute control.
 */
export function CelularTurnAlert({
  projection,
  audioUnlocked,
  muted,
  voiceUnavailable = false,
  onActivateAudio,
  onToggleMute,
}: CelularTurnAlertProps) {
  const { t } = useTranslation('celular');
  const localDestino = resolveTurnDestination({
    mesaAtual: projection.mesa_atual,
    destinoAtual: projection.destino_atual,
    etapaAtual: projection.etapa_atual,
  });

  const showEtapaContext =
    Boolean(projection.etapa_atual.trim()) &&
    projection.etapa_atual.trim().toLowerCase() !== localDestino.toLowerCase();

  return (
    <section
      data-testid="celular-turn-alert"
      role="alert"
      aria-live="assertive"
      className="qf-transition-enter rounded-[24px] border-4 border-[var(--qf-alert-turn-border)] bg-[var(--qf-alert-turn-bg)] p-6 text-[var(--qf-alert-turn-ink)] sm:p-8"
    >
      <div className="flex items-start justify-between gap-4">
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold leading-tight tracking-[-0.02em] text-[var(--qf-alert-turn-accent)]">
          {t('turnAlert.title')}
        </h1>
        <BellRing
          size={32}
          strokeWidth={2.25}
          className="shrink-0 text-[var(--qf-alert-turn-accent)]"
          aria-hidden="true"
        />
      </div>

      <div className="mt-5">
        <p className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-alert-turn-ink)]">
          {t('turnAlert.ticketLabel')}
        </p>
        <div
          data-testid="celular-senha-code"
          className="qf-mono mt-1 text-[clamp(3.75rem,14vw,5.25rem)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-alert-turn-accent)]"
        >
          {projection.codigo}
        </div>
      </div>

      <div className="mt-6 border-t-2 border-[var(--qf-alert-turn-border)]/25 pt-5">
        <div className="flex items-start gap-3">
          <MapPin
            size={28}
            strokeWidth={2.25}
            className="mt-0.5 shrink-0 text-[var(--qf-alert-turn-accent)]"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-alert-turn-ink)]">
              {t('turnAlert.goToLabel')}
            </p>
            <p className="mt-0.5 text-[clamp(1.625rem,5vw,2rem)] font-bold leading-tight tracking-[-0.02em] text-[var(--qf-alert-turn-ink)]">
              {localDestino || t('turnAlert.destinationFallback')}
            </p>
            {showEtapaContext ? (
              <p className="mt-1 text-[length:var(--qf-text-body-base)] font-medium text-[var(--qf-alert-turn-accent)]">
                {projection.etapa_atual}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-6 border-t-2 border-[var(--qf-alert-turn-border)]/25 pt-5">
        <CelularAudioControls
          variant="turn-alert"
          audioUnlocked={audioUnlocked}
          muted={muted}
          voiceUnavailable={voiceUnavailable}
          onActivateAudio={onActivateAudio}
          onToggleMute={onToggleMute}
        />
      </div>
    </section>
  );
}
