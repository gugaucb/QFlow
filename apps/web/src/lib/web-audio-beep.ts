let sharedAudioContext: AudioContext | null = null;

interface WindowWithWebkitAudio {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as WindowWithWebkitAudio;
  const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
  if (!AudioCtx) {
    return null;
  }
  if (!sharedAudioContext) {
    sharedAudioContext = new AudioCtx();
  }
  return sharedAudioContext;
}

/**
 * Synthesizes a gentle two-tone confirmation chime via the Web Audio API
 * when a Totem queue card is tapped. Safely no-ops in headless/JSDOM
 * environments without throwing.
 */
export function playTotemConfirmBeep(): boolean {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) {
      return false;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const notes = [
      { freq: 523.25, start: 0, duration: 0.09 }, // C5
      { freq: 659.25, start: 0.075, duration: 0.13 }, // E5
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.14, now + note.start + 0.015);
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

export function resetTotemAudioContextForTests(): void {
  sharedAudioContext = null;
}
