import { normalizeLocaleTag, resolveQFlowLocale, type QFlowLocale } from '@qflow/domain';

export const SPEECH_WATCHDOG_MS = 8_000;
export const VOICES_LOAD_TIMEOUT_MS = 500;
export const ALERT_VIBRATION_PATTERN = [250, 120, 250] as const;

export const SPEECH_RATE_BY_LOCALE: Record<QFlowLocale, number> = {
  en: 0.92,
  'pt-BR': 0.95,
  es: 0.92,
  'zh-CN': 0.88,
};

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

const PREFERRED_VOICE_TAGS: Record<QFlowLocale, readonly string[]> = {
  en: ['en-US', 'en-GB', 'en'],
  'pt-BR': ['pt-BR'],
  es: ['es-419', 'es-ES', 'es'],
  'zh-CN': ['zh-CN', 'zh-Hans-CN', 'zh-Hans', 'zh-SG'],
};

const TRADITIONAL_CHINESE_SUBTAGS = new Set(['tw', 'hk', 'mo', 'hant']);

function isVoiceInFamily(normalizedLang: string, locale: QFlowLocale): boolean {
  if (!normalizedLang) {
    return false;
  }
  const lower = normalizedLang.toLowerCase();
  const segments = lower.split('-');
  const base = segments[0];

  switch (locale) {
    case 'en':
      return base === 'en';
    case 'pt-BR':
      return base === 'pt';
    case 'es':
      return base === 'es';
    case 'zh-CN': {
      if (base !== 'zh') {
        return false;
      }
      // Never silently match Traditional Chinese voices for Simplified Chinese (`zh-CN`).
      return !segments.slice(1).some((seg) => TRADITIONAL_CHINESE_SUBTAGS.has(seg));
    }
  }
}

/**
 * Ranks available voices for `locale`, normalizing `_`/`-` separators (Android Chrome),
 * prioritizing `localService: true`, preferring canonical regional tags, and falling back
 * only within the same language family. Returns `null` when no compatible voice exists.
 */
export function selectVoiceForLocale(
  voices: readonly SpeechSynthesisVoice[],
  locale: QFlowLocale,
): SpeechSynthesisVoice | null {
  if (voices.length === 0) {
    return null;
  }

  const normalized = voices.map((voice) => ({
    voice,
    lang: normalizeLocaleTag(voice.lang),
  }));

  const preferredTags = PREFERRED_VOICE_TAGS[locale].map((tag) => tag.toLowerCase());
  const isPreferred = (lang: string) => preferredTags.includes(lang.toLowerCase());
  const isFamily = (lang: string) => isVoiceInFamily(lang, locale);

  return (
    normalized.find((item) => isPreferred(item.lang) && item.voice.localService)?.voice ??
    normalized.find((item) => isPreferred(item.lang))?.voice ??
    normalized.find((item) => isFamily(item.lang) && item.voice.localService)?.voice ??
    normalized.find((item) => isFamily(item.lang))?.voice ??
    null
  );
}

const ZH_CN_DIGITS: Record<string, string> = {
  '0': '零', // Always U+96F6 (never U+3007 〇) so TTS never reads it as Latin letter "O".
  '1': '一',
  '2': '二',
  '3': '三',
  '4': '四',
  '5': '五',
  '6': '六',
  '7': '七',
  '8': '八',
  '9': '九',
};

function formatDigitsWithLeadingZeroWord(digits: string, zeroWord: string): string {
  const leadingZerosMatch = digits.match(/^(0+)(.*)$/);
  if (!leadingZerosMatch) {
    return digits;
  }
  const zeros = Array.from({ length: leadingZerosMatch[1]!.length }, () => zeroWord);
  const rest = leadingZerosMatch[2];
  return rest ? `${zeros.join(' ')} ${rest}` : zeros.join(' ');
}

/**
 * Formats ticket codes (without SSML and always stripping `-`) so Web Speech API pronounces
 * leading zeros clearly across all 4 supported languages:
 * - `pt-BR`: `P-042` -> `P zero 42`, `E-001` -> `E zero zero 1`
 * - `en`: `P-042` -> `P, zero 42`, `E-001` -> `E, zero zero 1`
 * - `es`: `P-042` -> `P, cero 42`, `E-001` -> `E, cero cero 1`
 * - `zh-CN`: `P-042` -> `P, 零 四 二`, `E-001` -> `E, 零 零 一` (always `零`, never `〇`)
 */
export function formatTicketCodeForSpeech(
  codigo: string,
  locale: QFlowLocale,
): string {
  const trimmed = codigo.trim().toUpperCase();
  const match = trimmed.match(/^([A-Z]+)-(\d+)$/);
  if (!match) {
    return trimmed.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const prefix = match[1]!;
  const digits = match[2]!;

  switch (locale) {
    case 'pt-BR':
      return `${prefix} ${formatDigitsWithLeadingZeroWord(digits, 'zero')}`;
    case 'en':
      return `${prefix}, ${formatDigitsWithLeadingZeroWord(digits, 'zero')}`;
    case 'es':
      return `${prefix}, ${formatDigitsWithLeadingZeroWord(digits, 'cero')}`;
    case 'zh-CN': {
      // Digit-by-digit spacing prevents cardinal readings (e.g. "四十二") on `042`.
      // Using `一` for cross-engine clarity (including espeak-ng and macOS/iOS voices).
      const spokenDigits = Array.from(digits, (ch) => ZH_CN_DIGITS[ch] ?? ch).join(' ');
      return `${prefix}, ${spokenDigits}`;
    }
  }
}

export interface TurnSpeechDestinationParams {
  mesaAtual: string | null;
  destinoAtual: string;
  etapaAtual: string;
}

export function resolveTurnDestination(params: TurnSpeechDestinationParams): string {
  return (
    params.mesaAtual?.trim() ||
    params.destinoAtual.trim() ||
    params.etapaAtual.trim()
  );
}

export interface TurnSpeechTextParams extends TurnSpeechDestinationParams {
  codigo: string;
}

/**
 * Builds the plain-text turn announcement utterance in the requested locale (no SSML).
 * Defaults to `pt-BR` for backwards compatibility with existing callers.
 */
export function buildTurnSpeechText(
  params: TurnSpeechTextParams,
  locale: QFlowLocale = 'pt-BR',
): string {
  const codigoFalado = formatTicketCodeForSpeech(params.codigo, locale);
  const localDestino = resolveTurnDestination(params);

  switch (locale) {
    case 'en':
      return localDestino
        ? `It is your turn. Ticket ${codigoFalado}. Please go to ${localDestino}.`
        : `It is your turn. Ticket ${codigoFalado}.`;
    case 'es':
      return localDestino
        ? `Es su turno. Turno ${codigoFalado}. Diríjase a ${localDestino}.`
        : `Es su turno. Turno ${codigoFalado}.`;
    case 'zh-CN':
      return localDestino
        ? `已轮到您。号码 ${codigoFalado}。请前往 ${localDestino}。`
        : `已轮到您。号码 ${codigoFalado}。`;
    case 'pt-BR':
    default:
      return localDestino
        ? `Chegou a sua vez. Senha ${codigoFalado}. Dirija-se para ${localDestino}.`
        : `Chegou a sua vez. Senha ${codigoFalado}.`;
  }
}

export type SpeechOutcome =
  | 'completed'
  | 'error'
  | 'watchdog_timeout'
  | 'unsupported'
  | 'language-unavailable'
  | 'voice-unavailable'
  | 'cancelled';

export interface SpeechErrorInfo {
  readonly code: string;
  readonly locale: QFlowLocale;
}

export interface SpeechWindowLike {
  speechSynthesis?: SpeechSynthesis;
  SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
}

export interface SpeechSpeaker {
  isSupported: () => boolean;
  warmup: (locale?: QFlowLocale) => void;
  speak: (text: string, speakOptions?: { locale?: QFlowLocale }) => Promise<SpeechOutcome>;
  stop: () => void;
  dispose: () => void;
  setLocale?: (locale: QFlowLocale) => void;
  hasCompatibleVoice?: (locale?: QFlowLocale) => boolean;
  getVoiceForLocale?: (locale?: QFlowLocale) => SpeechSynthesisVoice | null;
  getLastError?: () => SpeechErrorInfo | null;
}

export interface CreatedSpeechSpeaker extends SpeechSpeaker {
  setLocale: (locale: QFlowLocale) => void;
  hasCompatibleVoice: (locale?: QFlowLocale) => boolean;
  getVoiceForLocale: (locale?: QFlowLocale) => SpeechSynthesisVoice | null;
  getLastError: () => SpeechErrorInfo | null;
}

export interface CreateSpeechSpeakerOptions {
  locale?: QFlowLocale;
  windowObj?: SpeechWindowLike;
  watchdogMs?: number;
  voicesLoadTimeoutMs?: number;
  onError?: (error: SpeechErrorInfo) => void;
  onVoiceAvailabilityChange?: (available: boolean, locale: QFlowLocale) => void;
}

function mapErrorCodeToOutcome(code: string | undefined): SpeechOutcome {
  if (code === 'language-unavailable') {
    return 'language-unavailable';
  }
  if (code === 'voice-unavailable') {
    return 'voice-unavailable';
  }
  return 'error';
}

/**
 * Multi-locale wrapper for the browser `Web Speech API`:
 * - Normalizes `_`/`-` BCP 47 tags and prioritizes `localService: true` voices
 * - Never forces a voice from the wrong language family (returns `'language-unavailable'`)
 * - Adds a `500 ms` safety timeout alongside `voiceschanged` for Safari iOS reliability
 * - Keeps an `8 s` stall watchdog and preserves `event.error` codes for diagnostics
 */
export function createSpeechSpeaker(
  options?: CreateSpeechSpeakerOptions,
): CreatedSpeechSpeaker {
  const watchdogMs = options?.watchdogMs ?? SPEECH_WATCHDOG_MS;
  const voicesLoadTimeoutMs = options?.voicesLoadTimeoutMs ?? VOICES_LOAD_TIMEOUT_MS;

  const getWin = (): SpeechWindowLike | undefined =>
    options?.windowObj ??
    (typeof window !== 'undefined'
      ? (window as unknown as SpeechWindowLike)
      : undefined);

  let activeLocale: QFlowLocale = resolveQFlowLocale(options?.locale ?? 'pt-BR');
  let cachedVoices: readonly SpeechSynthesisVoice[] = [];
  let cachedVoice: SpeechSynthesisVoice | null = null;
  let lastError: SpeechErrorInfo | null = null;
  let lastNotifiedAvailable: boolean | null = null;
  let listenerAttached = false;
  let voicesTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  let activeTimer: ReturnType<typeof setTimeout> | null = null;
  let settleActive: ((outcome: SpeechOutcome) => void) | null = null;

  const clearVoicesTimeout = () => {
    if (voicesTimeoutTimer !== null) {
      clearTimeout(voicesTimeoutTimer);
      voicesTimeoutTimer = null;
    }
  };

  const notifyAvailability = (available: boolean, locale: QFlowLocale) => {
    if (lastNotifiedAvailable === available) {
      return;
    }
    lastNotifiedAvailable = available;
    options?.onVoiceAvailabilityChange?.(available, locale);
  };

  const recordError = (code: string, locale: QFlowLocale) => {
    lastError = { code, locale };
    options?.onError?.(lastError);
  };

  const readVoices = (): readonly SpeechSynthesisVoice[] => {
    const synth = getWin()?.speechSynthesis;
    if (!synth || typeof synth.getVoices !== 'function') {
      return [];
    }
    const list = synth.getVoices();
    return Array.isArray(list) ? list : [];
  };

  const refreshVoice = (targetLocale = activeLocale): SpeechSynthesisVoice | null => {
    cachedVoices = readVoices();
    if (cachedVoices.length > 0) {
      clearVoicesTimeout();
    }
    const selected = selectVoiceForLocale(cachedVoices, targetLocale);
    if (targetLocale === activeLocale) {
      cachedVoice = selected;
    }
    return selected;
  };

  const handleVoicesChanged = () => {
    const selected = refreshVoice(activeLocale);
    notifyAvailability(Boolean(selected), activeLocale);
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

  const setLocale = (nextLocale: QFlowLocale): void => {
    const resolved = resolveQFlowLocale(nextLocale);
    if (resolved !== activeLocale) {
      activeLocale = resolved;
      lastNotifiedAvailable = null;
    }
    const selected = refreshVoice(activeLocale);
    if (cachedVoices.length > 0) {
      notifyAvailability(Boolean(selected), activeLocale);
    }
  };

  const getVoiceForLocale = (locale = activeLocale): SpeechSynthesisVoice | null =>
    selectVoiceForLocale(readVoices(), resolveQFlowLocale(locale));

  const hasCompatibleVoice = (locale = activeLocale): boolean =>
    Boolean(getVoiceForLocale(locale));

  const getLastError = (): SpeechErrorInfo | null => lastError;

  const warmup = (locale?: QFlowLocale): void => {
    if (locale) {
      activeLocale = resolveQFlowLocale(locale);
      lastNotifiedAvailable = null;
    }

    const synth = getWin()?.speechSynthesis;
    if (!synth) {
      return;
    }

    const selected = refreshVoice(activeLocale);

    if (!listenerAttached) {
      listenerAttached = true;
      if (typeof synth.addEventListener === 'function') {
        synth.addEventListener('voiceschanged', handleVoicesChanged);
      } else {
        synth.onvoiceschanged = handleVoicesChanged;
      }
    }

    if (cachedVoices.length > 0) {
      notifyAvailability(Boolean(selected), activeLocale);
    } else if (voicesTimeoutTimer === null) {
      // Safari iOS may never fire `voiceschanged`; poll again after 500 ms.
      voicesTimeoutTimer = setTimeout(() => {
        voicesTimeoutTimer = null;
        const retryVoice = refreshVoice(activeLocale);
        notifyAvailability(Boolean(retryVoice), activeLocale);
      }, voicesLoadTimeoutMs);
    }
  };

  const stop = (): void => {
    const synth = getWin()?.speechSynthesis;
    finishActive('cancelled');
    if (synth && typeof synth.cancel === 'function') {
      synth.cancel();
    }
  };

  const speak = (
    text: string,
    speakOptions?: { locale?: QFlowLocale },
  ): Promise<SpeechOutcome> => {
    const targetLocale = resolveQFlowLocale(speakOptions?.locale ?? activeLocale);
    const win = getWin();
    const synth = win?.speechSynthesis;
    const UtteranceCtor = win?.SpeechSynthesisUtterance;
    if (!synth || typeof synth.speak !== 'function' || !UtteranceCtor) {
      recordError('unsupported', targetLocale);
      return Promise.resolve('unsupported');
    }

    // Keep synchronous within user gestures (Safari iOS requirement): zero `await` before speak().
    warmup(targetLocale);
    finishActive('cancelled');

    const selectedVoice = refreshVoice(targetLocale);
    if (!selectedVoice) {
      recordError('language-unavailable', targetLocale);
      notifyAvailability(false, targetLocale);
      return Promise.resolve('language-unavailable');
    }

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
        utterance.lang = targetLocale;
        utterance.rate = SPEECH_RATE_BY_LOCALE[targetLocale];
        utterance.pitch = 1;
        utterance.voice = selectedVoice;

        utterance.onend = () => done('completed');
        utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
          const errorCode =
            event && typeof event.error === 'string' && event.error
              ? event.error
              : 'error';
          recordError(errorCode, targetLocale);
          done(mapErrorCodeToOutcome(errorCode));
        };

        activeTimer = setTimeout(() => {
          if (typeof synth.cancel === 'function') {
            synth.cancel();
          }
          recordError('watchdog_timeout', targetLocale);
          done('watchdog_timeout');
        }, watchdogMs);

        synth.speak(utterance);
      } catch {
        recordError('error', targetLocale);
        done('error');
      }
    });
  };

  const dispose = (): void => {
    clearVoicesTimeout();
    stop();
    const synth = getWin()?.speechSynthesis;
    if (synth && listenerAttached) {
      listenerAttached = false;
      if (typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', handleVoicesChanged);
      } else if (synth.onvoiceschanged === handleVoicesChanged) {
        synth.onvoiceschanged = null;
      }
    }
  };

  return {
    isSupported,
    setLocale,
    hasCompatibleVoice,
    getVoiceForLocale,
    getLastError,
    warmup,
    speak,
    stop,
    dispose,
  };
}
