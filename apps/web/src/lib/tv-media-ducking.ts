export const TV_DUCK_VOLUME = 0.15;
export const TV_FULL_VOLUME = 1.0;
export const TV_DUCK_DOWN_MS = 200;
export const TV_DUCK_UP_MS = 300;
const TV_CHIME_DURATION_MS = 420;

export type TvMediaSource =
  | {
      kind: 'video';
      src: string;
      originalUrl: string;
    }
  | {
      kind: 'youtube';
      videoId: string;
      embedUrl: string;
      originalUrl: string;
    };

export interface YouTubePlayerLike {
  setVolume?: (volume: number) => void;
  getVolume?: () => number;
  mute?: () => void;
  unMute?: () => void;
  destroy?: () => void;
}

const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

function extractYouTubeVideoId(url: URL): string | null {
  const host = url.hostname.replace(/^www\./i, '').toLowerCase();

  if (host === 'youtu.be') {
    const candidate = url.pathname.split('/').filter(Boolean)[0] ?? '';
    return YOUTUBE_ID_REGEX.test(candidate) ? candidate : null;
  }

  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    const vParam = url.searchParams.get('v') ?? '';
    if (YOUTUBE_ID_REGEX.test(vParam)) {
      return vParam;
    }
    const segments = url.pathname.split('/').filter(Boolean);
    if (
      segments.length >= 2 &&
      (segments[0] === 'embed' ||
        segments[0] === 'shorts' ||
        segments[0] === 'live')
    ) {
      const candidate = segments[1] ?? '';
      return YOUTUBE_ID_REGEX.test(candidate) ? candidate : null;
    }
  }

  return null;
}

/**
 * Classifies an institutional TV media URL into MP4/WebM `<video>` or
 * `youtube-nocookie` embed, rejecting empty or unsafe schemes.
 */
export function parseTvMediaSource(
  rawUrl: string | null | undefined,
): TvMediaSource | null {
  if (!rawUrl) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== 'http:' &&
    parsed.protocol !== 'https:' &&
    parsed.protocol !== 'blob:'
  ) {
    return null;
  }

  const videoId = extractYouTubeVideoId(parsed);
  if (videoId) {
    return {
      kind: 'youtube',
      videoId,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&controls=0&loop=1&playlist=${videoId}&rel=0&modestbranding=1&enablejsapi=1&playsinline=1`,
      originalUrl: trimmed,
    };
  }

  return {
    kind: 'video',
    src: trimmed,
    originalUrl: trimmed,
  };
}

interface WindowWithWebkitAudio {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

function resolveAudioContextCtor(
  override?: typeof AudioContext,
): typeof AudioContext | null {
  if (override) {
    return override;
  }
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as WindowWithWebkitAudio;
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function clampVolume(value: number): number {
  if (Number.isNaN(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

function postYouTubeCommand(
  iframe: HTMLIFrameElement | null,
  func: string,
  args: unknown[] = [],
): void {
  if (!iframe?.contentWindow) {
    return;
  }
  try {
    iframe.contentWindow.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      'https://www.youtube-nocookie.com',
    );
  } catch {
    // Best-effort postMessage fallback
  }
}

export interface TvMediaDuckingController {
  probeAutoplay: () => Promise<boolean>;
  unlockAudio: () => Promise<boolean>;
  attachVideoElement: (video: HTMLVideoElement | null) => void;
  attachYouTubePlayer: (player: YouTubePlayerLike | null) => void;
  attachYouTubeIframe?: (iframe: HTMLIFrameElement | null) => void;
  setMuted: (muted: boolean) => void;
  duck: (targetVolume?: number, durationMs?: number) => Promise<void>;
  restore: (targetVolume?: number, durationMs?: number) => Promise<void>;
  playTwoToneChime: () => Promise<void>;
  dispose: () => void;
}

export interface TvMediaDuckingOptions {
  AudioContextCtor?: typeof AudioContext;
}

/**
 * Coordinates TV audio autoplay probing/unlocking, Web Audio 2-tone chimes,
 * and smooth media ducking (15% over 200ms -> chime + speech -> 100% over 300ms)
 * across `<video crossorigin="anonymous">` (`GainNode` or `.volume` fallback)
 * and best-effort `YT.Player` / IFrame `postMessage`.
 */
export function createTvMediaDuckingController(
  options?: TvMediaDuckingOptions,
): TvMediaDuckingController {
  let audioCtx: AudioContext | null = null;
  let currentVideo: HTMLVideoElement | null = null;
  let currentYtPlayer: YouTubePlayerLike | null = null;
  let currentYtIframe: HTMLIFrameElement | null = null;
  let muted = false;
  let currentTargetVolume = TV_FULL_VOLUME;
  let disposed = false;

  const videoGainMap = new WeakMap<HTMLVideoElement, GainNode>();
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

  const getOrCreateAudioContext = (): AudioContext | null => {
    if (disposed) {
      return null;
    }
    if (audioCtx) {
      return audioCtx;
    }
    const Ctor = resolveAudioContextCtor(options?.AudioContextCtor);
    if (!Ctor) {
      return null;
    }
    try {
      audioCtx = new Ctor();
      return audioCtx;
    } catch {
      return null;
    }
  };

  const waitMs = (ms: number): Promise<void> => {
    if (ms <= 0 || disposed) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        resolve();
      }, ms);
      pendingTimers.add(timer);
    });
  };

  const syncYouTubeMuteAndVolume = () => {
    const pct = Math.round(currentTargetVolume * 100);
    if (currentYtPlayer) {
      try {
        if (muted) {
          currentYtPlayer.mute?.();
        } else {
          currentYtPlayer.unMute?.();
          currentYtPlayer.setVolume?.(pct);
        }
      } catch {
        // Best-effort YT.Player control
      }
    }
    if (currentYtIframe) {
      postYouTubeCommand(currentYtIframe, muted ? 'mute' : 'unMute');
      if (!muted) {
        postYouTubeCommand(currentYtIframe, 'setVolume', [pct]);
      }
    }
  };

  const applyVolumeRamp = (target: number, durationMs: number) => {
    const clamped = clampVolume(target);
    currentTargetVolume = clamped;
    const effectiveVolume = muted ? 0 : clamped;

    if (currentVideo) {
      const gainNode = videoGainMap.get(currentVideo);
      if (gainNode && audioCtx) {
        try {
          const now = audioCtx.currentTime;
          if (typeof gainNode.gain.cancelScheduledValues === 'function') {
            gainNode.gain.cancelScheduledValues(now);
          }
          if (typeof gainNode.gain.setValueAtTime === 'function') {
            gainNode.gain.setValueAtTime(gainNode.gain.value, now);
          }
          if (typeof gainNode.gain.linearRampToValueAtTime === 'function') {
            gainNode.gain.linearRampToValueAtTime(
              effectiveVolume,
              now + durationMs / 1000,
            );
          } else {
            gainNode.gain.value = effectiveVolume;
          }
        } catch {
          currentVideo.volume = effectiveVolume;
        }
      } else {
        try {
          currentVideo.volume = effectiveVolume;
        } catch {
          // Ignore readonly media volume in headless environments
        }
      }
    }

    const pct = Math.round(effectiveVolume * 100);
    if (currentYtPlayer) {
      try {
        currentYtPlayer.setVolume?.(pct);
      } catch {
        // Best-effort YT.Player volume control
      }
    }
    if (currentYtIframe && !muted) {
      postYouTubeCommand(currentYtIframe, 'setVolume', [pct]);
    }
  };

  const ensureAudioContextRunning = async (): Promise<boolean> => {
    const ctx = getOrCreateAudioContext();
    if (!ctx) {
      return true;
    }
    try {
      if (ctx.state !== 'running') {
        await ctx.resume();
      }
      const afterResumeState = ctx.state as AudioContextState;
      return afterResumeState === 'running';
    } catch {
      return false;
    }
  };

  const probeAutoplay = (): Promise<boolean> => ensureAudioContextRunning();

  const unlockAudio = async (): Promise<boolean> => {
    const ok = await ensureAudioContextRunning();
    if (currentVideo && currentVideo.paused && typeof currentVideo.play === 'function') {
      void currentVideo.play().catch(() => {});
    }
    if (currentYtPlayer || currentYtIframe) {
      syncYouTubeMuteAndVolume();
      if (!muted && currentYtIframe) {
        postYouTubeCommand(currentYtIframe, 'playVideo');
      }
    }
    return ok;
  };

  const attachVideoElement = (video: HTMLVideoElement | null) => {
    currentVideo = video;
    if (!video) {
      return;
    }
    video.muted = muted;

    if (!videoGainMap.has(video)) {
      const ctx = getOrCreateAudioContext();
      if (
        ctx &&
        typeof ctx.createMediaElementSource === 'function' &&
        typeof ctx.createGain === 'function'
      ) {
        try {
          const source = ctx.createMediaElementSource(video);
          const gainNode = ctx.createGain();
          gainNode.gain.value = muted ? 0 : currentTargetVolume;
          source.connect(gainNode);
          gainNode.connect(ctx.destination);
          videoGainMap.set(video, gainNode);
          return;
        } catch {
          // Cross-origin restriction or already connected -> fall back to .volume
        }
      }
    }

    try {
      video.volume = muted ? 0 : currentTargetVolume;
    } catch {
      // Ignore
    }
  };

  const attachYouTubePlayer = (player: YouTubePlayerLike | null) => {
    currentYtPlayer = player;
    if (player) {
      syncYouTubeMuteAndVolume();
    }
  };

  const attachYouTubeIframe = (iframe: HTMLIFrameElement | null) => {
    currentYtIframe = iframe;
  };

  const setMuted = (nextMuted: boolean) => {
    muted = nextMuted;
    if (currentVideo) {
      currentVideo.muted = nextMuted;
      const gainNode = videoGainMap.get(currentVideo);
      if (gainNode) {
        gainNode.gain.value = nextMuted ? 0 : currentTargetVolume;
      }
    }
    syncYouTubeMuteAndVolume();
  };

  const duck = async (
    targetVolume = TV_DUCK_VOLUME,
    durationMs = TV_DUCK_DOWN_MS,
  ): Promise<void> => {
    applyVolumeRamp(targetVolume, durationMs);
    await waitMs(durationMs);
  };

  const restore = async (
    targetVolume = TV_FULL_VOLUME,
    durationMs = TV_DUCK_UP_MS,
  ): Promise<void> => {
    applyVolumeRamp(targetVolume, durationMs);
    await waitMs(durationMs);
  };

  const playTwoToneChime = async (): Promise<void> => {
    if (muted || disposed) {
      return;
    }
    const ctx = getOrCreateAudioContext();
    if (
      !ctx ||
      typeof ctx.createOscillator !== 'function' ||
      typeof ctx.createGain !== 'function'
    ) {
      return;
    }

    try {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime;
      const notes = [
        { freq: 659.25, start: 0, duration: 0.16 }, // E5
        { freq: 880.0, start: 0.14, duration: 0.26 }, // A5
      ];

      for (const note of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.freq, now + note.start);

        if (typeof gain.gain.setValueAtTime === 'function') {
          gain.gain.setValueAtTime(0.001, now + note.start);
        }
        if (typeof gain.gain.exponentialRampToValueAtTime === 'function') {
          gain.gain.exponentialRampToValueAtTime(0.22, now + note.start + 0.02);
          gain.gain.exponentialRampToValueAtTime(
            0.001,
            now + note.start + note.duration,
          );
        }

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + note.start);
        osc.stop(now + note.start + note.duration + 0.01);
      }

      await waitMs(TV_CHIME_DURATION_MS);
    } catch {
      // Safe fallback in headless environments
    }
  };

  const dispose = () => {
    disposed = true;
    for (const timer of pendingTimers) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
    currentVideo = null;
    currentYtPlayer = null;
    currentYtIframe = null;
  };

  return {
    probeAutoplay,
    unlockAudio,
    attachVideoElement,
    attachYouTubePlayer,
    attachYouTubeIframe,
    setMuted,
    duck,
    restore,
    playTwoToneChime,
    dispose,
  };
}
