import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { i18n } from '../src/i18n/index.js';
import type {
  QueueTransport,
  SseStreamName,
  StreamHandlers,
  StreamParamsMap,
  StreamSubscription,
  TvChamadaItem,
  TvStreamEvent,
  TvStreamSnapshot,
} from '@qflow/contracts';
import {
  TV_MIN_ANNOUNCEMENT_MS,
  TV_STAGE_EXPANSION_MS,
  buildTvSpeechText,
  createTvAnnouncementQueue,
  formatTvMesaLabel,
  promoteTvHistoryItem,
} from '../src/lib/tv-announcement-queue.js';
import {
  TV_DUCK_DOWN_MS,
  TV_DUCK_UP_MS,
  TV_DUCK_VOLUME,
  TV_FULL_VOLUME,
  createTvMediaDuckingController,
  parseTvMediaSource,
  type TvMediaDuckingController,
  type YouTubePlayerLike,
} from '../src/lib/tv-media-ducking.js';
import type { PtBrSpeechSpeaker } from '../src/lib/speech-ptbr.js';
import { TvView } from '../src/features/tv/TvView.js';
import { AppRoutes } from '../src/App.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';

function makeChamadaItem(overrides: Partial<TvChamadaItem> = {}): TvChamadaItem {
  return {
    passagem_id: '01950000-0000-7000-8000-000000000001',
    codigo: 'P-042',
    fila_nome: 'Prioridade Legal 60+',
    destino_nome: 'Cardiologia',
    mesa_nome: 'Consultório 04',
    rotulo_mesa: 'Consultório',
    cor_swatch: 'cobalt',
    chamada_em: '2026-12-13T17:00:00.000Z',
    total_chamadas: 1,
    ...overrides,
  };
}

describe('Seam 1: tv-announcement-queue (FIFO, LGPD Speech & History Promotion)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('builds strict LGPD speech text omitting queue and destination names', () => {
    const item = makeChamadaItem({
      codigo: 'P-042',
      fila_nome: 'Prioridade Legal 60+',
      destino_nome: 'Oncologia Pediátrica',
      mesa_nome: '04',
      rotulo_mesa: 'Consultório',
    });

    expect(formatTvMesaLabel(item)).toBe('Consultório 04');
    expect(
      formatTvMesaLabel(makeChamadaItem({ mesa_nome: 'Consultório 04', rotulo_mesa: 'Consultório' })),
    ).toBe('Consultório 04');
    expect(
      formatTvMesaLabel(makeChamadaItem({ mesa_nome: 'Consultorio 04', rotulo_mesa: 'Consultório' })),
    ).toBe('Consultorio 04');

    const lgpdSpeech = buildTvSpeechText(item, true);
    expect(lgpdSpeech).toBe('Senha P zero 42, Consultório 04.');
    expect(lgpdSpeech).not.toContain('Prioridade');
    expect(lgpdSpeech).not.toContain('Oncologia');
    expect(lgpdSpeech.toLowerCase()).not.toContain('sla');
    expect(lgpdSpeech.toLowerCase()).not.toContain('tma');
    expect(lgpdSpeech.toLowerCase()).not.toContain('pulada');

    const openSpeech = buildTvSpeechText(item, false);
    expect(openSpeech).toBe('Senha P zero 42, Consultório 04, Oncologia Pediátrica.');
  });

  it('promotes recalled items to top of history without duplicating passagem_id', () => {
    const a = makeChamadaItem({ passagem_id: 'p-1', codigo: 'G-001' });
    const b = makeChamadaItem({ passagem_id: 'p-2', codigo: 'P-002' });
    const c = makeChamadaItem({ passagem_id: 'p-3', codigo: 'E-003' });

    let history = promoteTvHistoryItem([], a, 5);
    history = promoteTvHistoryItem(history, b, 5);
    history = promoteTvHistoryItem(history, c, 5);
    expect(history.map((i) => i.codigo)).toEqual(['E-003', 'P-002', 'G-001']);

    // Recall a (now with total_chamadas: 2) -> promoted to index 0, no duplicate p-1
    const aRecalled = { ...a, total_chamadas: 2 };
    history = promoteTvHistoryItem(history, aRecalled, 5);
    expect(history.map((i) => i.passagem_id)).toEqual(['p-1', 'p-3', 'p-2']);
    expect(history[0]?.total_chamadas).toBe(2);
  });

  it('enforces minimum 4s display per call, FIFO order, and ~5s stage expansion tail', async () => {
    const activated: string[] = [];
    const expansionEvents: boolean[] = [];

    const queue = createTvAnnouncementQueue({
      minDisplayMs: TV_MIN_ANNOUNCEMENT_MS,
      expansionMs: TV_STAGE_EXPANSION_MS,
      onActivate: ({ item }) => activated.push(item.codigo),
      onExpansionChange: (expanded) => expansionEvents.push(expanded),
      runAudioSequence: async () => {},
    });

    const first = makeChamadaItem({
      passagem_id: 'p-1',
      codigo: 'P-001',
      mesa_nome: 'Guichê 01',
      rotulo_mesa: 'Guichê',
    });
    const second = makeChamadaItem({
      passagem_id: 'p-2',
      codigo: 'G-002',
      mesa_nome: 'Guichê 02',
      rotulo_mesa: 'Guichê',
    });

    queue.enqueue(first);
    queue.enqueue(second);

    expect(activated).toEqual(['P-001']);
    expect(expansionEvents).toEqual([true]);
    expect(queue.getPendingCount()).toBe(1);

    // Before 4s completes, second call must NOT trample first
    await vi.advanceTimersByTimeAsync(3_999);
    expect(activated).toEqual(['P-001']);

    // At 4s, second call activates smoothly while stage stays expanded
    await vi.advanceTimersByTimeAsync(1);
    expect(activated).toEqual(['P-001', 'G-002']);
    expect(queue.getPendingCount()).toBe(0);

    // Second call finishes 4s min slot, then 1s remaining of 5s expansion tail
    await vi.advanceTimersByTimeAsync(4_000);
    expect(expansionEvents[expansionEvents.length - 1]).toBe(true);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(expansionEvents[expansionEvents.length - 1]).toBe(false);

    queue.dispose();
  });

  it('caps pending announcements at 1 per Mesa and discards items leaving em_atendimento', async () => {
    const activated: string[] = [];

    const queue = createTvAnnouncementQueue({
      onActivate: ({ item }) => activated.push(item.codigo),
      runAudioSequence: async () => {},
    });

    // Active announcement on Mesa 01
    queue.enqueue(
      makeChamadaItem({
        passagem_id: 'p-active',
        codigo: 'E-001',
        mesa_nome: 'Guichê 01',
        rotulo_mesa: 'Guichê',
      }),
    );

    // Two pending calls on Mesa 02 -> superseded so only latest remains for Mesa 02
    queue.enqueue(
      makeChamadaItem({
        passagem_id: 'p-m2-old',
        codigo: 'G-010',
        mesa_nome: 'Guichê 02',
        rotulo_mesa: 'Guichê',
      }),
    );
    queue.enqueue(
      makeChamadaItem({
        passagem_id: 'p-m2-new',
        codigo: 'G-011',
        mesa_nome: 'Guichê 02',
        rotulo_mesa: 'Guichê',
      }),
    );

    // One pending call on Mesa 03 that gets concluded/skipped before its turn
    queue.enqueue(
      makeChamadaItem({
        passagem_id: 'p-m3-obsolete',
        codigo: 'P-020',
        mesa_nome: 'Guichê 03',
        rotulo_mesa: 'Guichê',
      }),
    );

    expect(queue.getPendingCount()).toBe(2);

    // Mesa 03 passagem leaves em_atendimento -> discarded from pending FIFO
    queue.markPassagemNotInService('p-m3-obsolete');
    expect(queue.getPendingCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(TV_MIN_ANNOUNCEMENT_MS);
    expect(activated).toEqual(['E-001', 'G-011']);

    await vi.advanceTimersByTimeAsync(TV_MIN_ANNOUNCEMENT_MS);
    expect(activated).toEqual(['E-001', 'G-011']);

    queue.dispose();
  });
});

describe('Seam 2: tv-media-ducking (Media Parser, Autoplay Probe & 15% Audio Ducking)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('parses MP4/WebM URLs, YouTube watch/short/embed URLs, and rejects unsafe or empty URLs', () => {
    expect(parseTvMediaSource(null)).toBeNull();
    expect(parseTvMediaSource('   ')).toBeNull();
    expect(parseTvMediaSource('javascript:alert(1)')).toBeNull();
    expect(parseTvMediaSource('data:text/html,<h1>x</h1>')).toBeNull();
    expect(parseTvMediaSource('not-a-url')).toBeNull();

    expect(parseTvMediaSource('https://cdn.example.com/lobby/promo.mp4')).toEqual({
      kind: 'video',
      src: 'https://cdn.example.com/lobby/promo.mp4',
      originalUrl: 'https://cdn.example.com/lobby/promo.mp4',
    });

    const ytWatch = parseTvMediaSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(ytWatch).toMatchObject({
      kind: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
    if (ytWatch?.kind === 'youtube') {
      expect(ytWatch.embedUrl).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ');
      expect(ytWatch.embedUrl).toContain('enablejsapi=1');
      expect(ytWatch.embedUrl).toContain('autoplay=1');
      expect(ytWatch.embedUrl).toContain('mute=1');
    }

    expect(parseTvMediaSource('https://youtu.be/dQw4w9WgXcQ?t=10')).toMatchObject({
      kind: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
    expect(parseTvMediaSource('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toMatchObject({
      kind: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
  });

  it('probes blocked autoplay and unlocks AudioContext on user gesture', async () => {
    let ctxState: AudioContextState = 'suspended';
    const resumeMock = vi.fn(async () => {
      // Simulate browser refusing resume outside user gesture on first call
      if (resumeMock.mock.calls.length >= 2) {
        ctxState = 'running';
      }
    });

    const FakeAudioContext = vi.fn(() => ({
      get state() {
        return ctxState;
      },
      currentTime: 0,
      destination: {},
      resume: resumeMock,
    })) as unknown as typeof AudioContext;

    const controller = createTvMediaDuckingController({
      AudioContextCtor: FakeAudioContext,
    });

    expect(await controller.probeAutoplay()).toBe(false);
    expect(await controller.unlockAudio()).toBe(true);
    controller.dispose();
  });

  it('ducks video GainNode and YT.Player to 15% over 200ms, plays 2-tone chime, and restores to 100% over 300ms', async () => {
    const linearRampSpy = vi.fn();
    const setValueSpy = vi.fn();
    const cancelSpy = vi.fn();
    const oscStarts: number[] = [];
    const oscFreqs: number[] = [];

    const gainNode = {
      gain: {
        value: 1,
        setValueAtTime: setValueSpy,
        linearRampToValueAtTime: linearRampSpy,
        cancelScheduledValues: cancelSpy,
      },
      connect: vi.fn(),
    };

    const FakeAudioContext = vi.fn(() => ({
      state: 'running' as AudioContextState,
      currentTime: 10,
      destination: {},
      resume: vi.fn(async () => {}),
      createGain: vi.fn(() => gainNode),
      createMediaElementSource: vi.fn(() => ({ connect: vi.fn() })),
      createOscillator: vi.fn(() => ({
        type: 'sine',
        frequency: {
          setValueAtTime: (freq: number) => oscFreqs.push(freq),
        },
        connect: vi.fn(),
        start: (t: number) => oscStarts.push(t),
        stop: vi.fn(),
      })),
    })) as unknown as typeof AudioContext;

    const controller = createTvMediaDuckingController({
      AudioContextCtor: FakeAudioContext,
    });

    const videoEl = document.createElement('video');
    controller.attachVideoElement(videoEl);

    const ytPlayer: YouTubePlayerLike = {
      setVolume: vi.fn(),
      mute: vi.fn(),
      unMute: vi.fn(),
    };
    controller.attachYouTubePlayer(ytPlayer);

    const duckPromise = controller.duck();
    expect(linearRampSpy).toHaveBeenCalledWith(TV_DUCK_VOLUME, 10 + TV_DUCK_DOWN_MS / 1000);
    expect(ytPlayer.setVolume).toHaveBeenCalledWith(15);

    await vi.advanceTimersByTimeAsync(TV_DUCK_DOWN_MS);
    await duckPromise;

    const chimePromise = controller.playTwoToneChime();
    expect(oscFreqs).toHaveLength(2);
    expect(oscStarts).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(500);
    await chimePromise;

    const restorePromise = controller.restore();
    expect(linearRampSpy).toHaveBeenCalledWith(TV_FULL_VOLUME, 10 + TV_DUCK_UP_MS / 1000);
    expect(ytPlayer.setVolume).toHaveBeenCalledWith(100);
    await vi.advanceTimersByTimeAsync(TV_DUCK_UP_MS);
    await restorePromise;

    controller.dispose();
  });

  it('syncs attached YouTube player and iframe on unlockAudio when unmuted', async () => {
    const FakeAudioContext = vi.fn(() => ({
      state: 'running' as AudioContextState,
      currentTime: 0,
      destination: {},
      resume: vi.fn(async () => {}),
    })) as unknown as typeof AudioContext;

    const controller = createTvMediaDuckingController({
      AudioContextCtor: FakeAudioContext,
    });

    const ytPlayer: YouTubePlayerLike = {
      setVolume: vi.fn(),
      mute: vi.fn(),
      unMute: vi.fn(),
    };
    const postMessage = vi.fn();
    const fakeIframe = {
      contentWindow: { postMessage },
    } as unknown as HTMLIFrameElement;

    controller.attachYouTubePlayer(ytPlayer);
    controller.attachYouTubeIframe?.(fakeIframe);
    vi.mocked(ytPlayer.unMute!).mockClear();
    vi.mocked(ytPlayer.setVolume!).mockClear();
    postMessage.mockClear();

    const ok = await controller.unlockAudio();
    expect(ok).toBe(true);
    expect(ytPlayer.unMute).toHaveBeenCalledTimes(1);
    expect(ytPlayer.setVolume).toHaveBeenCalledWith(100);

    const postedPayloads = postMessage.mock.calls.map(([raw, targetOrigin]) => ({
      payload: JSON.parse(raw as string) as { event: string; func: string; args: unknown[] },
      targetOrigin,
    }));
    expect(postedPayloads).toEqual([
      {
        payload: { event: 'command', func: 'unMute', args: [] },
        targetOrigin: 'https://www.youtube-nocookie.com',
      },
      {
        payload: { event: 'command', func: 'setVolume', args: [100] },
        targetOrigin: 'https://www.youtube-nocookie.com',
      },
      {
        payload: { event: 'command', func: 'playVideo', args: [] },
        targetOrigin: 'https://www.youtube-nocookie.com',
      },
    ]);

    controller.dispose();
  });

  it('does not eagerly postMessage mute/unMute when attaching a YouTube iframe before gesture or mute toggle', () => {
    const controller = createTvMediaDuckingController();
    const postMessage = vi.fn();
    const fakeIframe = {
      contentWindow: { postMessage },
    } as unknown as HTMLIFrameElement;

    controller.attachYouTubeIframe?.(fakeIframe);
    expect(postMessage).not.toHaveBeenCalled();

    controller.dispose();
  });
});

interface MockTvTransportHandle {
  transport: QueueTransport;
  emitSnapshot: (snapshot: TvStreamSnapshot) => void;
  emitEvent: (event: TvStreamEvent) => void;
}

function createMockTvTransport(): MockTvTransportHandle {
  let activeHandlers: StreamHandlers<'tv'> | null = null;

  const transport = {
    connect<K extends SseStreamName>(
      stream: K,
      _params: StreamParamsMap[K],
      handlers: StreamHandlers<K>,
    ): StreamSubscription {
      if (stream === 'tv') {
        activeHandlers = handlers as unknown as StreamHandlers<'tv'>;
      }
      return {
        close: () => {
          activeHandlers = null;
        },
      };
    },
  } as unknown as QueueTransport;

  return {
    transport,
    emitSnapshot: (snapshot) => activeHandlers?.onSnapshot(snapshot),
    emitEvent: (event) => activeHandlers?.onEvent(event),
  };
}

function makeTvSnapshot(overrides: Partial<TvStreamSnapshot> = {}): TvStreamSnapshot {
  return {
    ultimas_chamadas: [],
    midia_tv: false,
    video_propaganda_url: null,
    voz_sintetizada: true,
    modo_privacidade_lgpd: true,
    recepcao_aberta: true,
    last_seq: 1,
    server_now: '2026-12-13T17:30:00.000Z',
    ...overrides,
  };
}

function createMockSpeaker() {
  const spoken: string[] = [];
  const speaker: PtBrSpeechSpeaker = {
    isSupported: () => true,
    warmup: vi.fn(),
    speak: vi.fn(async (text: string) => {
      spoken.push(text);
      return 'completed' as const;
    }),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  return { speaker, spoken };
}

function createMockDucking(autoplayAllowed = true) {
  const events: string[] = [];
  const controller: TvMediaDuckingController = {
    probeAutoplay: vi.fn(async () => autoplayAllowed),
    unlockAudio: vi.fn(async () => true),
    attachVideoElement: vi.fn(),
    attachYouTubePlayer: vi.fn(),
    attachYouTubeIframe: vi.fn(),
    setMuted: vi.fn(),
    duck: vi.fn(async () => {
      events.push('duck');
    }),
    restore: vi.fn(async () => {
      events.push('restore');
    }),
    playTwoToneChime: vi.fn(async () => {
      events.push('chime');
    }),
    dispose: vi.fn(),
  };
  return { controller, events };
}

describe('Seam 3: TvView & TvRoute (LGPD, Media 65/35, Fallback, Controls & Isolation)', () => {
  beforeAll(async () => {
    await i18n.loadNamespaces(['tv']);
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T17:30:00.000Z'));
    useUiStore.setState({
      textScaleXl: { totem: false, celular: false, mesa: false },
      tvThemePreference: 'dark',
      adminThemePreference: 'light',
      reducedMotion: false,
    });
    useConnectionStore.getState().reset();
    useAuthStore.getState().clearHumanSession();
    useAuthStore.getState().clearPairedDevice();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('defaults to Sober Dark, toggles Light Mode, auto-hides control bar after 5s, and has zero /noc links or Fonte Extra Grande', async () => {
    const mock = createMockTvTransport();
    const { speaker } = createMockSpeaker();
    const { controller } = createMockDucking(true);

    const { container } = render(
      <TvView
        transport={mock.transport}
        unidadeId="unit-1"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    act(() => {
      mock.emitSnapshot(makeTvSnapshot());
    });

    const surfaceEl = container.querySelector('[data-surface="tv"]')!;
    expect(surfaceEl).toHaveAttribute('data-theme', 'dark');
    expect(surfaceEl).toHaveAttribute('data-assistive-surface', 'false');
    expect(screen.queryByRole('button', { name: /Fonte extra grande/i })).toBeNull();
    expect(container.querySelector('a[href*="/noc"], button[data-href*="/noc"]')).toBeNull();
    expect(screen.queryByText(/NOC/i)).toBeNull();

    // Calm pre-call state with server_now clock
    expect(
      screen.getByRole('heading', { name: /Aguardando a próxima chamada/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('tv-server-clock')).toBeInTheDocument();

    // Control bar starts visible, hides after 5s of inactivity, reappears on pointermove
    const bar = screen.getByTestId('tv-control-bar');
    expect(bar).toHaveAttribute('data-visible', 'true');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(bar).toHaveAttribute('data-visible', 'false');

    fireEvent.pointerMove(surfaceEl);
    expect(bar).toHaveAttribute('data-visible', 'true');

    // Light mode toggle for sunlit rooms
    fireEvent.click(screen.getByRole('button', { name: /Modo claro/i }));
    expect(surfaceEl).toHaveAttribute('data-theme', 'light');
    expect(screen.getByRole('button', { name: /Modo escuro/i })).toBeInTheDocument();
  });

  it('enforces strict modo_privacidade_lgpd = true in both DOM and Web Speech API', async () => {
    const mock = createMockTvTransport();
    const { speaker, spoken } = createMockSpeaker();
    const { controller, events } = createMockDucking(true);

    const { container } = render(
      <TvView
        transport={mock.transport}
        unidadeId="unit-1"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    act(() => {
      mock.emitSnapshot(
        makeTvSnapshot({
          modo_privacidade_lgpd: true,
        }),
      );
    });

    // Even if dirty fields leak into payload, TvView must strictly suppress them when LGPD is true
    const dirtyItem = makeChamadaItem({
      passagem_id: 'pass-lgpd-1',
      codigo: 'P-042',
      fila_nome: 'Oncologia Urgente',
      destino_nome: 'Consultório Oncologia',
      mesa_nome: 'Consultório 04',
      rotulo_mesa: 'Consultório',
      cor_swatch: 'cobalt',
    });

    await act(async () => {
      mock.emitEvent({
        type: 'call_announced',
        seq: 2,
        server_now: '2026-12-13T17:31:00.000Z',
        data: dirtyItem,
      });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText('P-042')).toBeInTheDocument();
    expect(screen.getByText('Consultório 04')).toBeInTheDocument();

    const textContent = container.textContent ?? '';
    expect(textContent).not.toContain('Oncologia Urgente');
    expect(textContent).not.toContain('Consultório Oncologia');
    expect(textContent.toLowerCase()).not.toContain('sla');
    expect(textContent.toLowerCase()).not.toContain('tma');
    expect(textContent.toLowerCase()).not.toContain('pulada');

    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toBe('Senha P zero 42, Consultório 04.');
    expect(spoken[0]).not.toContain('Oncologia');
    expect(spoken[0]).not.toContain('Urgente');
    expect(events).toEqual(['duck', 'chime', 'restore']);
  });

  it('runs 65%/35% Media Mode with ~5s transient expansion and falls back silently to Fullscreen on video error', async () => {
    const mock = createMockTvTransport();
    const { speaker } = createMockSpeaker();
    const { controller } = createMockDucking(true);

    render(
      <TvView
        transport={mock.transport}
        unidadeId="unit-1"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    act(() => {
      mock.emitSnapshot(
        makeTvSnapshot({
          midia_tv: true,
          video_propaganda_url: 'https://cdn.example.com/institucional.mp4',
          modo_privacidade_lgpd: false,
          ultimas_chamadas: [
            makeChamadaItem({ passagem_id: 'h-1', codigo: 'G-010', mesa_nome: 'Guichê 01', rotulo_mesa: 'Guichê' }),
            makeChamadaItem({ passagem_id: 'h-2', codigo: 'G-011', mesa_nome: 'Guichê 02', rotulo_mesa: 'Guichê' }),
            makeChamadaItem({ passagem_id: 'h-3', codigo: 'G-012', mesa_nome: 'Guichê 03', rotulo_mesa: 'Guichê' }),
            makeChamadaItem({ passagem_id: 'h-4', codigo: 'G-013', mesa_nome: 'Guichê 01', rotulo_mesa: 'Guichê' }),
            makeChamadaItem({ passagem_id: 'h-5', codigo: 'G-014', mesa_nome: 'Guichê 02', rotulo_mesa: 'Guichê' }),
          ],
        }),
      );
    });

    const videoEl = screen.getByTestId('tv-media-video');
    expect(videoEl).toHaveAttribute('crossorigin', 'anonymous');
    // In Media Mode, right column holds current (1) + up to 4 previous calls
    expect(screen.getAllByTestId('tv-history-item')).toHaveLength(4);

    // Incoming call expands over the video stage and retracts after ~5s
    await act(async () => {
      mock.emitEvent({
        type: 'call_announced',
        seq: 2,
        server_now: '2026-12-13T17:32:00.000Z',
        data: makeChamadaItem({
          passagem_id: 'new-1',
          codigo: 'E-007',
          mesa_nome: 'Guichê 01',
          rotulo_mesa: 'Guichê',
        }),
      });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('tv-expanded-announcement')).toHaveTextContent('E-007');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TV_STAGE_EXPANSION_MS);
    });
    expect(screen.queryByTestId('tv-expanded-announcement')).toBeNull();

    // Media failure silently switches to Fullscreen mode (65% current / 35% up to 5 previous calls)
    fireEvent.error(videoEl);
    expect(screen.queryByTestId('tv-media-video')).toBeNull();
    expect(screen.getAllByTestId('tv-history-item')).toHaveLength(5);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('renders YouTube iframe with strict-origin-when-cross-origin referrerPolicy and muted autoplay params', async () => {
    const mock = createMockTvTransport();
    const { speaker } = createMockSpeaker();
    const { controller } = createMockDucking(true);

    render(
      <TvView
        transport={mock.transport}
        unidadeId="unit-1"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    act(() => {
      mock.emitSnapshot(
        makeTvSnapshot({
          midia_tv: true,
          video_propaganda_url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
        }),
      );
    });

    const ytStage = screen.getByTestId('tv-media-youtube');
    const iframe = ytStage.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    expect(iframe?.getAttribute('src')).toContain(
      'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE',
    );
    expect(iframe?.getAttribute('src')).toContain('autoplay=1');
    expect(iframe?.getAttribute('src')).toContain('mute=1');
    expect(iframe).toHaveAttribute('allow', expect.stringContaining('autoplay'));

    // Clock ticks every 1s must NOT re-attach the same YouTube iframe
    const attachIframeCallsWithEl = vi
      .mocked(controller.attachYouTubeIframe!)
      .mock.calls.filter(([arg]) => arg === iframe);
    expect(attachIframeCallsWithEl).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    const attachIframeCallsAfterTicks = vi
      .mocked(controller.attachYouTubeIframe!)
      .mock.calls.filter(([arg]) => arg === iframe);
    expect(attachIframeCallsAfterTicks).toHaveLength(1);
  });

  it('handles blocked autoplay overlay, Testar áudio, Silenciar, FIFO anti-trample, recall without duplicates, and closed reception', async () => {
    const mock = createMockTvTransport();
    const { speaker, spoken } = createMockSpeaker();
    const { controller } = createMockDucking(false);

    render(
      <TvView
        transport={mock.transport}
        unidadeId="unit-1"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // Autoplay blocked -> single activation overlay
    expect(screen.getByTestId('tv-autoplay-overlay')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Ativar som da TV/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByTestId('tv-autoplay-overlay')).toBeNull();
    expect(controller.unlockAudio).toHaveBeenCalledTimes(1);

    // Closed reception state
    act(() => {
      mock.emitSnapshot(makeTvSnapshot({ recepcao_aberta: false }));
    });
    expect(
      screen.getByRole('heading', { name: /Recepção fechada no momento/i }),
    ).toBeInTheDocument();

    // Reopen and test FIFO + recall promotion without duplicate
    act(() => {
      mock.emitEvent({
        type: 'unit_config_updated',
        seq: 2,
        server_now: '2026-12-13T17:35:00.000Z',
        data: {
          midia_tv: false,
          video_propaganda_url: null,
          voz_sintetizada: true,
          modo_privacidade_lgpd: true,
          recepcao_aberta: true,
        },
      });
    });

    await act(async () => {
      mock.emitEvent({
        type: 'call_announced',
        seq: 3,
        server_now: '2026-12-13T17:35:05.000Z',
        data: makeChamadaItem({ passagem_id: 'p-1', codigo: 'G-001', mesa_nome: 'Mesa 01', rotulo_mesa: 'Mesa' }),
      });
      mock.emitEvent({
        type: 'call_announced',
        seq: 4,
        server_now: '2026-12-13T17:35:06.000Z',
        data: makeChamadaItem({ passagem_id: 'p-2', codigo: 'P-002', mesa_nome: 'Mesa 02', rotulo_mesa: 'Mesa' }),
      });
      // p-3 arrives then immediately gets skipped before its turn -> must never be spoken
      mock.emitEvent({
        type: 'call_announced',
        seq: 5,
        server_now: '2026-12-13T17:35:07.000Z',
        data: makeChamadaItem({ passagem_id: 'p-3', codigo: 'E-003', mesa_nome: 'Mesa 03', rotulo_mesa: 'Mesa' }),
      });
      mock.emitEvent({
        type: 'passagem_updated',
        seq: 6,
        server_now: '2026-12-13T17:35:08.000Z',
        data: { passagem_id: 'p-3', estado: 'pulada' },
      });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(spoken).toEqual(['Senha G zero zero 1, Mesa 01.']);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TV_MIN_ANNOUNCEMENT_MS);
    });
    expect(spoken).toEqual([
      'Senha G zero zero 1, Mesa 01.',
      'Senha P zero zero 2, Mesa 02.',
    ]);

    // Recall p-1 -> promoted to current without duplicating p-1 in history
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TV_MIN_ANNOUNCEMENT_MS);
      mock.emitEvent({
        type: 'call_recalled',
        seq: 7,
        server_now: '2026-12-13T17:35:20.000Z',
        data: makeChamadaItem({
          passagem_id: 'p-1',
          codigo: 'G-001',
          mesa_nome: 'Mesa 01',
          rotulo_mesa: 'Mesa',
          total_chamadas: 2,
        }),
      });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getAllByTestId('tv-history-item')).toHaveLength(1);
    expect(screen.getByTestId('tv-history-item')).toHaveTextContent('P-002');

    // Testar áudio button
    fireEvent.click(screen.getByRole('button', { name: /Testar áudio/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(spoken[spoken.length - 1]).toMatch(/Teste de áudio/i);

    // Silenciar button mutes future calls
    fireEvent.click(screen.getByRole('button', { name: /Silenciar/i }));
    expect(controller.setMuted).toHaveBeenCalledWith(true);
    expect(speaker.stop).toHaveBeenCalled();

    // SSE reconnect snapshot clears stale active/pending FIFO timers so old pending calls never fire
    await act(async () => {
      mock.emitEvent({
        type: 'call_announced',
        seq: 8,
        server_now: '2026-12-13T17:35:30.000Z',
        data: makeChamadaItem({ passagem_id: 'p-stale-1', codigo: 'G-088', mesa_nome: 'Mesa 01', rotulo_mesa: 'Mesa' }),
      });
      mock.emitEvent({
        type: 'call_announced',
        seq: 9,
        server_now: '2026-12-13T17:35:31.000Z',
        data: makeChamadaItem({ passagem_id: 'p-stale-2', codigo: 'P-099', mesa_nome: 'Mesa 02', rotulo_mesa: 'Mesa' }),
      });
      mock.emitSnapshot(makeTvSnapshot({ last_seq: 10, ultimas_chamadas: [] }));
      await vi.advanceTimersByTimeAsync(TV_MIN_ANNOUNCEMENT_MS);
    });
    expect(screen.queryByText('P-099')).toBeNull();
  });

  it('renders Organização · Unidade in both Fullscreen and Media modes and enforces LGPD scope indicator redaction', async () => {
    const mock = createMockTvTransport();
    const { speaker } = createMockSpeaker();
    const { controller } = createMockDucking(true);

    const { container } = render(
      <TvView
        transport={mock.transport}
        unidadeId="unit-1"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    // 1. Fullscreen mode with LGPD = true and active scope -> generic scope indicator
    act(() => {
      mock.emitSnapshot(
        makeTvSnapshot({
          organizacao: { nome: 'Clínica Aurora', slug: 'clinica-aurora' },
          unidade: { nome: 'Unidade Centro', slug: 'centro' },
          escopo_ativo: {
            filtrado: true,
            quantidade_filtros: 1,
            rotulos: ['Oncologia Pediátrica'],
          },
          modo_privacidade_lgpd: true,
          midia_tv: false,
        }),
      );
    });

    expect(screen.getByTestId('tv-context-lockup')).toHaveTextContent(
      'Clínica Aurora·Unidade Centro',
    );
    expect(screen.getByTestId('tv-scope-indicator')).toHaveTextContent(
      'Painel filtrado por área',
    );
    expect(container.textContent).not.toContain('Oncologia');

    // 2. Media mode with LGPD = false -> shows detailed filter labels and preserves 65/35 video stage
    act(() => {
      mock.emitEvent({
        type: 'unit_config_updated',
        seq: 2,
        server_now: '2026-12-13T17:31:00.000Z',
        data: {
          midia_tv: true,
          video_propaganda_url: 'https://cdn.example.com/institucional.mp4',
          voz_sintetizada: true,
          modo_privacidade_lgpd: false,
          recepcao_aberta: true,
          escopo_ativo: {
            filtrado: true,
            quantidade_filtros: 2,
            rotulos: ['Cardiologia', 'Triagem'],
          },
        },
      });
    });

    expect(screen.getByTestId('tv-media-video')).toBeInTheDocument();
    expect(screen.getByTestId('tv-context-lockup')).toHaveTextContent(
      'Clínica Aurora·Unidade Centro',
    );
    expect(screen.getByTestId('tv-scope-indicator')).toHaveTextContent(
      'Filtro: Cardiologia, Triagem',
    );
    expect(container.querySelector('a[href*="/noc"], button[data-href*="/noc"]')).toBeNull();

    // 3. Unfiltered -> hides scope indicator
    act(() => {
      mock.emitEvent({
        type: 'unit_config_updated',
        seq: 3,
        server_now: '2026-12-13T17:32:00.000Z',
        data: {
          midia_tv: false,
          video_propaganda_url: null,
          voz_sintetizada: true,
          modo_privacidade_lgpd: false,
          recepcao_aberta: true,
          escopo_ativo: {
            filtrado: false,
            quantidade_filtros: 0,
            rotulos: [],
          },
        },
      });
    });

    expect(screen.queryByTestId('tv-scope-indicator')).toBeNull();
  });

  it('redirects /tv to /parear?revoked=1 when device is revoked', async () => {
    useAuthStore.getState().setPairedDevice({
      id: '01950000-0000-7000-8000-000000000202',
      organizacao_id: '01950000-0000-7000-8000-000000000001',
      unidade_id: '01950000-0000-7000-8000-000000000002',
      tipo: 'tv',
      apelido: 'TV Recepção',
      mesa_padrao_id: null,
      escopos: [],
      ultimo_heartbeat_em: null,
      revogado_em: null,
      criado_em: '2026-12-13T12:00:00.000Z',
      organizacao_slug: 'clinica-alfa',
      organizacao_nome: 'Clínica Alfa',
      unidade_slug: 'matriz',
      unidade_nome: 'Unidade Matriz',
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/dispositivos/heartbeat')) {
        return new Response(
          JSON.stringify({ data: { ok: true }, server_now: '2026-12-13T17:30:00.000Z' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/stream/tv')) {
        return new Response(
          JSON.stringify({
            error: { code: 'DEVICE_REVOKED', message: 'Revogado' },
            server_now: '2026-12-13T17:30:00.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/pareamento/iniciar')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'TV9988',
              status: 'pendente',
              expira_em: '2026-12-13T17:40:00.000Z',
            },
            server_now: '2026-12-13T17:30:00.000Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/tv']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // Simulate stream device revocation
    act(() => {
      useConnectionStore.getState().markRevoked('01950000-0000-7000-8000-000000000202');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('pairing-code')).toHaveTextContent('TV9988');
  });
});
