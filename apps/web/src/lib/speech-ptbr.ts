export const SPEECH_WATCHDOG_MS = 8_000;
export const ALERT_VIBRATION_PATTERN = [250, 120, 250] as const;

let sharedAlertAudioContext: AudioContext | null = null;

interface WindowWithWebkitAudio {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

function getOrCreateAlertAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as WindowWithWebkitAudio;
  const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
  if (!AudioCtx) {
    return null;
  }
  if (!sharedAlertAudioContext) {
    sharedAlertAudioContext = new AudioCtx();
  }
  return sharedAlertAudioContext;
}

/**
 * Creates/resumes the shared `AudioContext` inside a user gesture so
 * subsequent turn-alert chimes are never blocked by browser autoplay rules.
 */
export function unlockAlertAudioContext(): boolean {
  try {
    const ctx = getOrCreateAlertAudioContext();
    if (!ctx) {
      return false;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Plays a calm 3-note ascending chime (`C5 -> E5 -> G5`) on turn alerts.
 * Safely no-ops in headless/JSDOM environments without throwing.
 */
export function playTurnAlertChime(): boolean {
  try {
    const ctx = getOrCreateAlertAudioContext();
    if (!ctx) {
      return false;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const notes = [
      { freq: 523.25, start: 0, duration: 0.11 }, // C5
      { freq: 659.25, start: 0.1, duration: 0.11 }, // E5
      { freq: 783.99, start: 0.2, duration: 0.18 }, // G5
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.18, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.01);
    }

    return true;
  } catch {
    return false;
  }
}

export function resetAlertAudioContextForTests(): void {
  sharedAlertAudioContext = null;
}

export interface NavigatorVibrateLike {
  vibrate?: (pattern: number | number[]) => boolean;
}

/**
 * Triggers `[250, 120, 250]` ms haptic feedback when `navigator.vibrate` is supported.
 */
export function triggerTurnVibration(navigatorObj?: NavigatorVibrateLike): boolean {
  try {
    const nav =
      navigatorObj ??
      (typeof navigator !== 'undefined'
        ? (navigator as unknown as NavigatorVibrateLike)
        : undefined);
    if (!nav || typeof nav.vibrate !== 'function') {
      return false;
    }
    return nav.vibrate([...ALERT_VIBRATION_PATTERN]);
  } catch {
    return false;
  }
}

/**
 * Ranks available voices prioritizing `pt-BR` with `localService: true`,
 * falling back to any `pt-BR` and then generic `pt`.
 */
export function selectPtBrVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  if (voices.length === 0) {
    return null;
  }
  const isPtBr = (v: SpeechSynthesisVoice) => /^pt[-_]BR$/i.test(v.lang);
  const isPt = (v: SpeechSynthesisVoice) => /^pt\b/i.test(v.lang);

  return (
    voices.find((v) => isPtBr(v) && v.localService) ??
    voices.find((v) => isPtBr(v)) ??
    voices.find((v) => isPt(v) && v.localService) ??
    voices.find((v) => isPt(v)) ??
    null
  );
}

/**
 * Formats ticket codes like `P-042` -> `P zero 42` so pt-BR TTS pronounces
 * leading zeros clearly without speaking the hyphen.
 */
export function formatCodigoParaFalaPtBr(codigo: string): string {
  const trimmed = codigo.trim().toUpperCase();
  const match = trimmed.match(/^([A-Z]+)-(\d+)$/);
  if (!match) {
    return trimmed;
  }
  const prefix = match[1]!;
  const digits = match[2]!;
  const leadingZerosMatch = digits.match(/^(0+)(.*)$/);
  if (!leadingZerosMatch) {
    return `${prefix} ${digits}`;
  }
  const zeros = Array.from({ length: leadingZerosMatch[1]!.length }, () => 'zero');
  const rest = leadingZerosMatch[2];
  return rest ? `${prefix} ${zeros.join(' ')} ${rest}` : `${prefix} ${zeros.join(' ')}`;
}

export function resolveTurnDestination(params: {
  mesaAtual: string | null;
  destinoAtual: string;
  etapaAtual: string;
}): string {
  return (
    params.mesaAtual?.trim() ||
    params.destinoAtual.trim() ||
    params.etapaAtual.trim()
  );
}

export function buildTurnSpeechText(params: {
  codigo: string;
  mesaAtual: string | null;
  destinoAtual: string;
  etapaAtual: string;
}): string {
  const codigoFalado = formatCodigoParaFalaPtBr(params.codigo);
  const localDestino = resolveTurnDestination(params);
  if (localDestino) {
    return `Chegou a sua vez. Senha ${codigoFalado}. Dirija-se para ${localDestino}.`;
  }
  return `Chegou a sua vez. Senha ${codigoFalado}.`;
}

export type SpeechOutcome =
  | 'completed'
  | 'error'
  | 'watchdog_timeout'
  | 'unsupported'
  | 'cancelled';

export interface SpeechWindowLike {
  speechSynthesis?: SpeechSynthesis;
  SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
}

export interface PtBrSpeechSpeaker {
  isSupported: () => boolean;
  warmup: () => void;
  speak: (text: string) => Promise<SpeechOutcome>;
  stop: () => void;
  dispose: () => void;
}

/**
 * Wraps the browser `Web Speech API` in `pt-BR` with `localService: true`
 * preference, `voiceschanged` caching, and an 8-second stall watchdog.
 */
export function createPtBrSpeechSpeaker(options?: {
  windowObj?: SpeechWindowLike;
  watchdogMs?: number;
}): PtBrSpeechSpeaker {
  const watchdogMs = options?.watchdogMs ?? SPEECH_WATCHDOG_MS;

  const getWin = (): SpeechWindowLike | undefined =>
    options?.windowObj ??
    (typeof window !== 'undefined'
      ? (window as unknown as SpeechWindowLike)
      : undefined);

  let cachedVoice: SpeechSynthesisVoice | null = null;
  let listenerAttached = false;
  let activeTimer: ReturnType<typeof setTimeout> | null = null;
  let settleActive: ((outcome: SpeechOutcome) => void) | null = null;

  const refreshVoice = () => {
    const synth = getWin()?.speechSynthesis;
    if (!synth || typeof synth.getVoices !== 'function') {
      return;
    }
    cachedVoice = selectPtBrVoice(synth.getVoices());
  };

  const clearPendingWatchdog = () => {
    if (activeTimer !== null) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
  };

  const finishActive = (outcome: SpeechOutcome) => {
    clearPendingWatchdog();
    const resolveFn = settleActive;
    settleActive = null;
    resolveFn?.(outcome);
  };

  const isSupported = (): boolean => {
    const win = getWin();
    return Boolean(
      win?.speechSynthesis &&
        typeof win.speechSynthesis.speak === 'function' &&
        typeof win.SpeechSynthesisUtterance === 'function',
    );
  };

  const warmup = (): void => {
    const synth = getWin()?.speechSynthesis;
    if (!synth) {
      return;
    }
    refreshVoice();
    if (!listenerAttached) {
      listenerAttached = true;
      if (typeof synth.addEventListener === 'function') {
        synth.addEventListener('voiceschanged', refreshVoice);
      } else {
        synth.onvoiceschanged = refreshVoice;
      }
    }
  };

  const stop = (): void => {
    const synth = getWin()?.speechSynthesis;
    finishActive('cancelled');
    if (synth && typeof synth.cancel === 'function') {
      synth.cancel();
    }
  };

  const speak = (text: string): Promise<SpeechOutcome> => {
    const win = getWin();
    const synth = win?.speechSynthesis;
    const UtteranceCtor = win?.SpeechSynthesisUtterance;
    if (!synth || typeof synth.speak !== 'function' || !UtteranceCtor) {
      return Promise.resolve('unsupported');
    }

    warmup();
    finishActive('cancelled');
    if (typeof synth.cancel === 'function') {
      synth.cancel();
    }

    return new Promise<SpeechOutcome>((resolve) => {
      let settled = false;
      const done = (outcome: SpeechOutcome) => {
        if (settled) {
          return;
        }
        settled = true;
        if (settleActive === done) {
          settleActive = null;
        }
        clearPendingWatchdog();
        resolve(outcome);
      };

      settleActive = done;

      try {
        const utterance = new UtteranceCtor(text);
        utterance.lang = 'pt-BR';
        utterance.rate = 0.95;
        utterance.pitch = 1;
        if (cachedVoice) {
          utterance.voice = cachedVoice;
        }

        utterance.onend = () => done('completed');
        utterance.onerror = () => done('error');

        activeTimer = setTimeout(() => {
          if (typeof synth.cancel === 'function') {
            synth.cancel();
          }
          done('watchdog_timeout');
        }, watchdogMs);

        synth.speak(utterance);
      } catch {
        done('error');
      }
    });
  };

  const dispose = (): void => {
    stop();
    const synth = getWin()?.speechSynthesis;
    if (synth && listenerAttached) {
      listenerAttached = false;
      if (typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', refreshVoice);
      } else if (synth.onvoiceschanged === refreshVoice) {
        synth.onvoiceschanged = null;
      }
    }
  };

  return {
    isSupported,
    warmup,
    speak,
    stop,
    dispose,
  };
}
