import type { QFlowLocale } from '@qflow/domain';
import {
  ALERT_VIBRATION_PATTERN,
  SPEECH_WATCHDOG_MS,
  VOICES_LOAD_TIMEOUT_MS,
  buildTurnSpeechText,
  createSpeechSpeaker,
  formatTicketCodeForSpeech,
  playTurnAlertChime,
  resetAlertAudioContextForTests,
  resolveTurnDestination,
  selectVoiceForLocale,
  triggerTurnVibration,
  unlockAlertAudioContext,
  type CreateSpeechSpeakerOptions,
  type CreatedSpeechSpeaker,
  type NavigatorVibrateLike,
  type SpeechErrorInfo,
  type SpeechOutcome,
  type SpeechSpeaker,
  type SpeechWindowLike,
  type TurnSpeechDestinationParams,
  type TurnSpeechTextParams,
} from './speech.js';

export {
  ALERT_VIBRATION_PATTERN,
  SPEECH_WATCHDOG_MS,
  VOICES_LOAD_TIMEOUT_MS,
  buildTurnSpeechText,
  createSpeechSpeaker,
  formatTicketCodeForSpeech,
  playTurnAlertChime,
  resetAlertAudioContextForTests,
  resolveTurnDestination,
  selectVoiceForLocale,
  triggerTurnVibration,
  unlockAlertAudioContext,
  type CreateSpeechSpeakerOptions,
  type CreatedSpeechSpeaker,
  type NavigatorVibrateLike,
  type SpeechErrorInfo,
  type SpeechOutcome,
  type SpeechSpeaker,
  type SpeechWindowLike,
  type TurnSpeechDestinationParams,
  type TurnSpeechTextParams,
};

export type PtBrSpeechSpeaker = SpeechSpeaker;

/**
 * Ranks available voices prioritizing `pt-BR` with `localService: true`,
 * falling back to any `pt-BR` and then generic `pt`.
 */
export function selectPtBrVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  return selectVoiceForLocale(voices, 'pt-BR');
}

/**
 * Formats ticket codes like `P-042` -> `P zero 42` so pt-BR TTS pronounces
 * leading zeros clearly without speaking the hyphen.
 */
export function formatCodigoParaFalaPtBr(codigo: string): string {
  return formatTicketCodeForSpeech(codigo, 'pt-BR');
}

/**
 * Backwards-compatible factory defaulting to `pt-BR`.
 * New consumers should prefer `createSpeechSpeaker({ locale })`.
 */
export function createPtBrSpeechSpeaker(
  options?: Omit<CreateSpeechSpeakerOptions, 'locale'> & { locale?: QFlowLocale },
): CreatedSpeechSpeaker {
  return createSpeechSpeaker({
    ...options,
    locale: options?.locale ?? 'pt-BR',
  });
}
