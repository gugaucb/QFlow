import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import type {
  DispositivoPareadoDto,
  QueueTransport,
  SseStreamName,
  StreamHandlers,
  StreamParamsMap,
  StreamSubscription,
  TvChamadaItem,
  TvStreamEvent,
  TvStreamSnapshot,
  UnidadeDto,
} from '@qflow/contracts';
import type { QFlowLocale } from '@qflow/domain';
import { TvView } from '../src/features/tv/TvView.js';
import { formatTvCallTime, formatTvServerTime } from '../src/features/tv/tv-state.js';
import { CanonicalTvRoute } from '../src/routes/tv.js';
import type { UnitScopeOutletContext } from '../src/routes/UnitScopeLayout.js';
import {
  LOCALE_STORAGE_KEY,
  initQFlowI18n,
  setQFlowLocale,
} from '../src/i18n/index.js';
import {
  SPEECH_WATCHDOG_MS,
  createSpeechSpeaker,
  type SpeechWindowLike,
} from '../src/lib/speech.js';
import {
  TV_MIN_ANNOUNCEMENT_MS,
  buildTvSpeechText,
} from '../src/lib/tv-announcement-queue.js';
import type { TvMediaDuckingController } from '../src/lib/tv-media-ducking.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_ID = '01950000-0000-7000-8000-000000000002';
const NOW_ISO = '2026-12-14T15:30:00.000Z';

function makeChamadaItem(overrides: Partial<TvChamadaItem> = {}): TvChamadaItem {
  return {
    passagem_id: '01950000-0000-7000-8000-000000000101',
    codigo: 'P-042',
    fila_nome: 'Oncologia Urgente',
    destino_nome: 'Cardiologia',
    mesa_nome: 'Consultório 04',
    rotulo_mesa: 'Consultório',
    cor_swatch: 'cobalt',
    chamada_em: NOW_ISO,
    total_chamadas: 1,
    ...overrides,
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
    server_now: NOW_ISO,
    ...overrides,
  };
}

function createMockTvTransport() {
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
    emitSnapshot: (snapshot: TvStreamSnapshot) => activeHandlers?.onSnapshot(snapshot),
    emitEvent: (event: TvStreamEvent) => activeHandlers?.onEvent(event),
  };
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

function makeVoice(
  lang: string,
  name: string,
  localService = true,
): SpeechSynthesisVoice {
  return {
    default: false,
    lang,
    localService,
    name,
    voiceURI: `${name}-${lang}`,
  } as SpeechSynthesisVoice;
}

interface FakeUtterance {
  text: string;
  lang: string;
  rate: number;
  pitch: number;
  voice: SpeechSynthesisVoice | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
}

function createFakeSpeechWindow(
  initialVoices: SpeechSynthesisVoice[],
  options: { autoComplete?: boolean } = {},
) {
  const autoComplete = options.autoComplete !== false;
  const utterances: FakeUtterance[] = [];
  const cancelSpy = vi.fn();
  const listeners = new Set<() => void>();

  class MockUtterance {
    text: string;
    lang = '';
    rate = 1;
    pitch = 1;
    voice: SpeechSynthesisVoice | null = null;
    onend: (() => void) | null = null;
    onerror: ((event: { error?: string }) => void) | null = null;

    constructor(text: string) {
      this.text = text;
    }
  }

  let voices = initialVoices;

  const speechSynthesis = {
    getVoices: () => voices,
    cancel: cancelSpy,
    speak: (utterance: FakeUtterance) => {
      utterances.push(utterance);
      if (autoComplete) {
        queueMicrotask(() => {
          utterance.onend?.();
        });
      }
    },
    addEventListener: (_type: string, cb: () => void) => {
      listeners.add(cb);
    },
    removeEventListener: (_type: string, cb: () => void) => {
      listeners.delete(cb);
    },
    onvoiceschanged: null as (() => void) | null,
  } as unknown as SpeechSynthesis;

  const windowObj: SpeechWindowLike = {
    speechSynthesis,
    SpeechSynthesisUtterance:
      MockUtterance as unknown as typeof SpeechSynthesisUtterance,
  };

  return {
    windowObj,
    utterances,
    cancelSpy,
    setVoices(next: SpeechSynthesisVoice[]) {
      voices = next;
      for (const cb of listeners) {
        cb();
      }
    },
  };
}

describe('TV de Salão Multi-Idioma, Voz TTS e Privacidade', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_ISO));
    window.localStorage.clear();
    useUiStore.setState({
      textScaleXl: { totem: false, celular: false, mesa: false },
      tvThemePreference: 'dark',
      adminThemePreference: 'light',
      reducedMotion: false,
    });
    useConnectionStore.getState().reset();
    useAuthStore.getState().clearHumanSession();
    useAuthStore.getState().clearPairedDevice();

    await initQFlowI18n({
      lng: 'en',
      useBrowserDetection: true,
      namespaces: ['common', 'auth', 'errors', 'tv'],
    });
    await setQFlowLocale('en', { persist: false, namespaces: ['tv'] });
    await setQFlowLocale('es', { persist: false, namespaces: ['tv'] });
    await setQFlowLocale('zh-CN', { persist: false, namespaces: ['tv'] });
    await setQFlowLocale('pt-BR', { persist: false, namespaces: ['tv'] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('never renders a public language selector on the waiting-room screen', async () => {
    const mock = createMockTvTransport();
    const { controller } = createMockDucking(true);
    const fakeSpeech = createFakeSpeechWindow([makeVoice('en-US', 'Samantha')]);
    const speaker = createSpeechSpeaker({
      locale: 'en',
      windowObj: fakeSpeech.windowObj,
    });

    const { container } = render(
      <TvView
        transport={mock.transport}
        unidadeId={UNIT_ID}
        deviceLocale="en"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    await act(async () => {
      mock.emitSnapshot(makeTvSnapshot());
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.queryByTestId('language-selector')).toBeNull();
    expect(container.querySelector('select')).toBeNull();
    expect(
      screen.queryByRole('combobox', { name: /language|idioma|语言/i }),
    ).toBeNull();
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
    speaker.dispose();
  });

  it('resolves locale strictly as dispositivos.locale ?? unidades.locale ?? en and never reads browser/localStorage', async () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'es');
    await setQFlowLocale('zh-CN', { persist: false, namespaces: ['tv'] });
    const { controller } = createMockDucking(true);

    // 1. Both null -> defaults to 'en' (ignoring localStorage='es' and previous active='zh-CN')
    const mock1 = createMockTvTransport();
    const { unmount: unmount1 } = render(
      <TvView
        transport={mock1.transport}
        unidadeId={UNIT_ID}
        deviceLocale={null}
        unitLocale={null}
        duckingController={controller}
      />,
    );
    await act(async () => {
      mock1.emitSnapshot(makeTvSnapshot());
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      screen.getByRole('heading', { name: /Waiting for the next call/i }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('Lobby Display — QFlow');
    unmount1();

    // 2. unitLocale='es', deviceLocale=null -> 'es'
    const mock2 = createMockTvTransport();
    const { unmount: unmount2 } = render(
      <TvView
        transport={mock2.transport}
        unidadeId={UNIT_ID}
        deviceLocale={null}
        unitLocale="es"
        duckingController={controller}
      />,
    );
    await act(async () => {
      mock2.emitSnapshot(makeTvSnapshot());
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      screen.getByRole('heading', { name: /Esperando la próxima llamada/i }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('es');
    unmount2();

    // 3. Snapshot unidade.locale='pt-BR' applies when deviceLocale is null
    const mock3 = createMockTvTransport();
    const { unmount: unmount3 } = render(
      <TvView
        transport={mock3.transport}
        unidadeId={UNIT_ID}
        deviceLocale={null}
        unitLocale={null}
        duckingController={controller}
      />,
    );
    await act(async () => {
      mock3.emitSnapshot(
        makeTvSnapshot({
          unidade: { nome: 'Matriz', slug: 'matriz', locale: 'pt-BR' },
        }),
      );
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      screen.getByRole('heading', { name: /Aguardando a próxima chamada/i }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('pt-BR');
    unmount3();

    // 4. deviceLocale='zh-CN' overrides both unitLocale='es' and snapshot.unidade.locale='pt-BR'
    const mock4 = createMockTvTransport();
    render(
      <TvView
        transport={mock4.transport}
        unidadeId={UNIT_ID}
        deviceLocale="zh-CN"
        unitLocale="es"
        duckingController={controller}
      />,
    );
    await act(async () => {
      mock4.emitSnapshot(
        makeTvSnapshot({
          unidade: { nome: '中心门店', slug: 'central', locale: 'pt-BR' },
        }),
      );
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      screen.getByRole('heading', { name: /等待下一次叫号/ }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(document.title).toBe('叫号大屏 — QFlow');
  });

  it('passes deviceLocale, unitLocale and unitTimezone in CanonicalTvRoute', async () => {
    const dispositivo: DispositivoPareadoDto = {
      id: '01950000-0000-7000-8000-000000000902',
      organizacao_id: ORG_ID,
      unidade_id: UNIT_ID,
      tipo: 'tv',
      apelido: 'TV Lobby Intl',
      locale: 'zh-CN',
      mesa_padrao_id: null,
      escopos: [],
      ultimo_heartbeat_em: NOW_ISO,
      revogado_em: null,
      criado_em: NOW_ISO,
      organizacao_slug: 'clinica',
      organizacao_nome: 'Clínica',
      unidade_slug: 'central',
      unidade_nome: 'Central',
    };
    const unidadeDto: UnidadeDto = {
      id: UNIT_ID,
      organizacao_id: ORG_ID,
      nome: 'Central',
      slug: 'central',
      timezone: 'Asia/Shanghai',
      locale: 'es',
      hora_virada_expediente: '00:00:00',
      recepcao_aberta: true,
      horario_funcionamento: '08:00 - 18:00',
      template_nicho: 'saude',
      modo_multi_etapa: true,
      dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
      voz_sintetizada: false,
      fonte_extra_grande_padrao: false,
      impressao_termica: false,
      midia_tv: false,
      video_propaganda_url: null,
      modo_privacidade_lgpd: true,
      criado_em: NOW_ISO,
      atualizado_em: NOW_ISO,
    };
    const scopeContext: UnitScopeOutletContext = {
      surface: 'tv',
      actorMode: 'device',
      organizacao: { id: ORG_ID, nome: 'Clínica', slug: 'clinica' },
      unidade: { id: UNIT_ID, nome: 'Central', slug: 'central' },
      dispositivo,
      usuario: null,
      unidadeDto,
    };

    const sseBody = new ReadableStream<Uint8Array>({
      start(ctrl) {
        const enc = new TextEncoder();
        ctrl.enqueue(
          enc.encode(
            `event: snapshot\ndata: ${JSON.stringify(makeTvSnapshot({ voz_sintetizada: false }))}\n\n`,
          ),
        );
      },
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/stream/tv')) {
        return new Response(sseBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return new Response(JSON.stringify({ data: { ok: true }, server_now: NOW_ISO }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <MemoryRouter initialEntries={['/o/clinica/u/central/tv']}>
        <Routes>
          <Route element={<Outlet context={scopeContext} />}>
            <Route path="/o/:orgSlug/u/:unitSlug/tv" element={<CanonicalTvRoute />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole('heading', { name: /等待下一次叫号/ })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('zh-CN');
    // 15:30Z in Asia/Shanghai (UTC+8) = 23:30
    expect(screen.getByTestId('tv-server-clock')).toHaveTextContent('23:30');
    expect(screen.getByTestId('tv-privacy-badge')).toHaveTextContent('隐私保护模式');
  });

  it('formats server clock and call history times in the Unit timezone across locales', () => {
    const ms = Date.parse('2026-12-14T15:30:00.000Z');
    expect(formatTvServerTime(ms, 'pt-BR', 'America/Sao_Paulo').clock).toBe('12:30');
    expect(formatTvServerTime(ms, 'zh-CN', 'Asia/Shanghai').clock).toBe('23:30');
    expect(formatTvServerTime(ms, 'es', 'Europe/Madrid').clock).toBe('16:30');
    expect(formatTvCallTime('2026-12-14T15:30:00.000Z', 'en', 'America/New_York')).toBe(
      '10:30',
    );
  });

  it.each<{
    locale: QFlowLocale;
    voiceLang: string;
    expectedBadge: string;
    expectedWaiting: string;
    expectedRecentCalls: string;
    expectedSpeechP042: string;
    expectedSpeechE001: string;
  }>([
    {
      locale: 'en',
      voiceLang: 'en-US',
      expectedBadge: 'Privacy Mode',
      expectedWaiting: 'Waiting for the next call',
      expectedRecentCalls: 'Recent calls',
      expectedSpeechP042: 'Ticket P, zero 42, Room 04.',
      expectedSpeechE001: 'Ticket E, zero zero 1, Room 04.',
    },
    {
      locale: 'pt-BR',
      voiceLang: 'pt-BR',
      expectedBadge: 'Modo Privacidade LGPD',
      expectedWaiting: 'Aguardando a próxima chamada',
      expectedRecentCalls: 'Últimas chamadas',
      expectedSpeechP042: 'Senha P zero 42, Room 04.',
      expectedSpeechE001: 'Senha E zero zero 1, Room 04.',
    },
    {
      locale: 'es',
      voiceLang: 'es-ES',
      expectedBadge: 'Modo de Privacidad',
      expectedWaiting: 'Esperando la próxima llamada',
      expectedRecentCalls: 'Últimas llamadas',
      expectedSpeechP042: 'Turno P, cero 42, Room 04.',
      expectedSpeechE001: 'Turno E, cero cero 1, Room 04.',
    },
    {
      locale: 'zh-CN',
      voiceLang: 'zh-CN',
      expectedBadge: '隐私保护模式',
      expectedWaiting: '等待下一次叫号',
      expectedRecentCalls: '最近叫号',
      expectedSpeechP042: '号码 P, 零 四 二，Room 04。',
      expectedSpeechE001: '号码 E, 零 零 一，Room 04。',
    },
  ])(
    'speaks in the right voice/lang, adapts privacy badge, and redacts sensitive fields in $locale',
    async ({
      locale,
      voiceLang,
      expectedBadge,
      expectedWaiting,
      expectedRecentCalls,
      expectedSpeechP042,
      expectedSpeechE001,
    }) => {
      const mock = createMockTvTransport();
      const { controller, events } = createMockDucking(true);
      const fakeSpeech = createFakeSpeechWindow([
        makeVoice('en-US', 'English Local', true),
        makeVoice('pt_BR', 'Portuguese Local', true),
        makeVoice('es-ES', 'Spanish Local', true),
        makeVoice('zh_CN', 'Chinese Local', true),
      ]);
      const speaker = createSpeechSpeaker({
        locale,
        windowObj: fakeSpeech.windowObj,
      });

      const { container } = render(
        <TvView
          transport={mock.transport}
          unidadeId={UNIT_ID}
          deviceLocale={locale}
          unitTimezone="UTC"
          speechSpeaker={speaker}
          duckingController={controller}
        />,
      );

      await act(async () => {
        mock.emitSnapshot(makeTvSnapshot({ modo_privacidade_lgpd: true }));
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(screen.getByRole('heading', { name: expectedWaiting })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: expectedRecentCalls })).toBeInTheDocument();
      expect(screen.getByTestId('tv-privacy-badge')).toHaveTextContent(expectedBadge);
      expect(screen.queryByTestId('tv-voice-unavailable')).toBeNull();

      // Announce P-042 and queue E-001 (FIFO anti-trample)
      await act(async () => {
        mock.emitEvent({
          type: 'call_announced',
          seq: 2,
          server_now: NOW_ISO,
          data: makeChamadaItem({
            passagem_id: 'pass-1',
            codigo: 'P-042',
            fila_nome: 'Oncologia Urgente',
            destino_nome: 'Sala Sigilosa',
            mesa_nome: 'Room 04',
            rotulo_mesa: 'Room',
          }),
        });
        mock.emitEvent({
          type: 'call_announced',
          seq: 3,
          server_now: NOW_ISO,
          data: makeChamadaItem({
            passagem_id: 'pass-2',
            codigo: 'E-001',
            fila_nome: 'Oncologia Urgente',
            destino_nome: 'Sala Sigilosa',
            mesa_nome: 'Room 04',
            rotulo_mesa: 'Room',
          }),
        });
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      // Only first call spoken immediately (FIFO prevents trampling)
      expect(fakeSpeech.utterances).toHaveLength(1);
      expect(fakeSpeech.utterances[0]?.lang).toBe(locale);
      expect(fakeSpeech.utterances[0]?.voice?.lang.replace('_', '-')).toBe(voiceLang);
      expect(fakeSpeech.utterances[0]?.text).toBe(expectedSpeechP042);
      expect(fakeSpeech.utterances[0]?.text).not.toContain('〇');
      expect(fakeSpeech.utterances[0]?.text).not.toContain('Oncologia');
      expect(fakeSpeech.utterances[0]?.text).not.toContain('Sigilosa');
      expect(container.textContent).not.toContain('Oncologia');
      expect(container.textContent).not.toContain('Sigilosa');
      expect(events).toEqual(['duck', 'chime', 'restore']);

      // Advance past FIFO minimum slot -> E-001 spoken cleanly
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TV_MIN_ANNOUNCEMENT_MS);
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(fakeSpeech.utterances).toHaveLength(2);
      expect(fakeSpeech.utterances[1]?.text).toBe(expectedSpeechE001);
      expect(fakeSpeech.utterances[1]?.text).not.toContain('〇');
      speaker.dispose();
    },
  );

  it('degrades honestly when no compatible voice is installed: never speaks wrong language, keeps chime + visual highlight, and shows diagnostic only in control bar', async () => {
    const mock = createMockTvTransport();
    const { controller, events } = createMockDucking(true);
    // Only English and Traditional Chinese (zh-TW) installed — NOT Simplified Chinese (zh-CN)
    const fakeSpeech = createFakeSpeechWindow([
      makeVoice('en-US', 'English Local', true),
      makeVoice('zh-TW', 'Traditional Chinese', true),
    ]);
    const speaker = createSpeechSpeaker({
      locale: 'zh-CN',
      windowObj: fakeSpeech.windowObj,
    });

    render(
      <TvView
        transport={mock.transport}
        unidadeId={UNIT_ID}
        deviceLocale="zh-CN"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    await act(async () => {
      mock.emitSnapshot(makeTvSnapshot({ voz_sintetizada: true }));
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    // Diagnostic badge lives strictly inside authenticated TvControlBar
    const controlBar = screen.getByTestId('tv-control-bar');
    const diagnostic = within(controlBar).getByTestId('tv-voice-unavailable');
    expect(diagnostic).toHaveTextContent('语音不可用');

    // Call still triggers chime + visual highlight + restore, with ZERO wrong-language speak()
    await act(async () => {
      mock.emitEvent({
        type: 'call_announced',
        seq: 2,
        server_now: NOW_ISO,
        data: makeChamadaItem({
          passagem_id: 'pass-zh-missing',
          codigo: 'E-001',
          mesa_nome: '窗口 03',
          rotulo_mesa: '窗口',
        }),
      });
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fakeSpeech.utterances).toHaveLength(0);
    expect(screen.getByText('E-001')).toBeInTheDocument();
    expect(screen.getByText('窗口 03')).toBeInTheDocument();
    expect(events).toEqual(['duck', 'chime', 'restore']);

    // When voz_sintetizada is disabled by unit config, diagnostic badge is hidden
    await act(async () => {
      mock.emitEvent({
        type: 'unit_config_updated',
        seq: 3,
        server_now: NOW_ISO,
        data: {
          midia_tv: false,
          video_propaganda_url: null,
          voz_sintetizada: false,
          modo_privacidade_lgpd: true,
          recepcao_aberta: true,
        },
      });
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByTestId('tv-voice-unavailable')).toBeNull();
    speaker.dispose();
  });

  it('preserves 8s watchdog recovery inside FIFO queue when speechSynthesis hangs', async () => {
    const mock = createMockTvTransport();
    const { controller } = createMockDucking(true);
    // autoComplete = false simulates stalled browser TTS that never fires onend/onerror
    const fakeSpeech = createFakeSpeechWindow(
      [makeVoice('es-ES', 'Spanish Local', true)],
      { autoComplete: false },
    );
    const speaker = createSpeechSpeaker({
      locale: 'es',
      windowObj: fakeSpeech.windowObj,
      watchdogMs: SPEECH_WATCHDOG_MS,
    });

    render(
      <TvView
        transport={mock.transport}
        unidadeId={UNIT_ID}
        deviceLocale="es"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    await act(async () => {
      mock.emitSnapshot(makeTvSnapshot({ voz_sintetizada: true }));
      mock.emitEvent({
        type: 'call_announced',
        seq: 2,
        server_now: NOW_ISO,
        data: makeChamadaItem({
          passagem_id: 'hang-1',
          codigo: 'P-010',
          mesa_nome: 'Puesto 01',
          rotulo_mesa: 'Puesto',
        }),
      });
      mock.emitEvent({
        type: 'call_announced',
        seq: 3,
        server_now: NOW_ISO,
        data: makeChamadaItem({
          passagem_id: 'hang-2',
          codigo: 'G-011',
          mesa_nome: 'Puesto 02',
          rotulo_mesa: 'Puesto',
        }),
      });
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fakeSpeech.utterances).toHaveLength(1);
    expect(fakeSpeech.utterances[0]?.text).toBe('Turno P, cero 10, Puesto 01.');

    // At 4s (min display), stalled TTS has not timed out yet -> still waiting on first call
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TV_MIN_ANNOUNCEMENT_MS);
    });
    expect(fakeSpeech.utterances).toHaveLength(1);

    // At 8s watchdog, first utterance cancels and second call advances cleanly
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SPEECH_WATCHDOG_MS - TV_MIN_ANNOUNCEMENT_MS);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fakeSpeech.utterances).toHaveLength(2);
    expect(fakeSpeech.utterances[1]?.text).toBe('Turno G, cero 11, Puesto 02.');
    speaker.dispose();
  });

  it('includes destino_nome in buildTvSpeechText only when privacy mode is false across all 4 locales', () => {
    const item = makeChamadaItem({
      codigo: 'P-042',
      destino_nome: 'Cardiology',
      mesa_nome: 'Room 04',
      rotulo_mesa: 'Room',
    });

    expect(buildTvSpeechText(item, false, 'en')).toBe(
      'Ticket P, zero 42, Room 04, Cardiology.',
    );
    expect(buildTvSpeechText(item, false, 'pt-BR')).toBe(
      'Senha P zero 42, Room 04, Cardiology.',
    );
    expect(buildTvSpeechText(item, false, 'es')).toBe(
      'Turno P, cero 42, Room 04, Cardiology.',
    );
    expect(buildTvSpeechText(item, false, 'zh-CN')).toBe(
      '号码 P, 零 四 二，Room 04，Cardiology。',
    );
  });

  it('updates localized media iframe title, autoplay overlay, and test audio speech in Spanish', async () => {
    const mock = createMockTvTransport();
    const { controller } = createMockDucking(false);
    const fakeSpeech = createFakeSpeechWindow([makeVoice('es-419', 'Spanish LatAm', true)]);
    const speaker = createSpeechSpeaker({
      locale: 'es',
      windowObj: fakeSpeech.windowObj,
    });

    render(
      <TvView
        transport={mock.transport}
        unidadeId={UNIT_ID}
        deviceLocale="es"
        speechSpeaker={speaker}
        duckingController={controller}
      />,
    );

    await act(async () => {
      mock.emitSnapshot(
        makeTvSnapshot({
          midia_tv: true,
          video_propaganda_url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
        }),
      );
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    const iframe = screen.getByTestId('tv-media-youtube').querySelector('iframe');
    expect(iframe).toHaveAttribute('title', 'Contenido institucional');
    expect(screen.getByTestId('tv-autoplay-overlay')).toHaveTextContent(
      'Activar aviso sonoro de la pantalla',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Activar sonido' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Probar audio' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fakeSpeech.utterances[0]?.text).toBe(
      'Prueba de audio de la pantalla de sala.',
    );
    speaker.dispose();
  });
});
