import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  QueueTransport,
  StreamHandlers,
  StreamParamsMap,
  StreamSubscription,
  TicketPublicProjection,
  TicketStreamEvent,
  TicketStreamSnapshot,
} from '@qflow/contracts';
import { CelularView } from '../src/features/celular/CelularView.js';
import { resolveCelularLocale } from '../src/features/celular/useCelularLocale.js';
import {
  LOCALE_STORAGE_KEY,
  clearStoredLocale,
  i18n,
  initQFlowI18n,
  readStoredLocale,
  setQFlowLocale,
} from '../src/i18n/index.js';
import enCelular from '../src/i18n/locales/en/celular.json';
import esCelular from '../src/i18n/locales/es/celular.json';
import ptBrCelular from '../src/i18n/locales/pt-BR/celular.json';
import zhCnCelular from '../src/i18n/locales/zh-CN/celular.json';
import {
  SPEECH_RATE_BY_LOCALE,
  SPEECH_WATCHDOG_MS,
  VOICES_LOAD_TIMEOUT_MS,
  buildTurnSpeechText,
  createSpeechSpeaker,
  formatTicketCodeForSpeech,
  selectVoiceForLocale,
} from '../src/lib/speech.js';
import {
  buildTurnSpeechText as legacyBuildTurnSpeechText,
  createPtBrSpeechSpeaker,
  formatCodigoParaFalaPtBr,
  playTurnAlertChime,
  selectPtBrVoice,
  triggerTurnVibration,
} from '../src/lib/speech-ptbr.js';
import { STokenRoute } from '../src/routes/s-token.js';
import { USlugRoute } from '../src/routes/u-slug.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';

const NOW_ISO = '2026-12-26T00:00:00.000Z';

function makeTicketProjection(
  overrides: Partial<TicketPublicProjection> = {},
): TicketPublicProjection {
  return {
    codigo: 'P-042',
    fila_cor_swatch: 'cobalt',
    estado: 'esperando',
    etapa_atual: 'Etapa 1',
    destino_atual: 'Recepção',
    mesa_atual: null,
    pessoas_a_frente: 2,
    tem_prioridade_maior: false,
    total_chamadas: 0,
    chamada_em: null,
    server_now: NOW_ISO,
    ...overrides,
  };
}

function makeTicketSnapshot(
  overrides: Partial<TicketStreamSnapshot> = {},
): TicketStreamSnapshot {
  return {
    ...makeTicketProjection(overrides),
    last_seq: overrides.last_seq ?? 1,
  };
}

function createTicketTransportHarness(initialSnapshot?: TicketStreamSnapshot) {
  let activeHandlers: StreamHandlers<'ticket'> | null = null;
  let seq = initialSnapshot?.last_seq ?? 1;
  let currentSnapshot = initialSnapshot;

  const transport: QueueTransport = {
    connect(stream, _params: StreamParamsMap[typeof stream], handlers): StreamSubscription {
      if (stream === 'ticket') {
        activeHandlers = handlers as StreamHandlers<'ticket'>;
        activeHandlers.onStatusChange?.('connected');
        if (currentSnapshot) {
          activeHandlers.onSnapshot(currentSnapshot);
        }
      }
      return {
        close: () => {
          if (stream === 'ticket') {
            activeHandlers = null;
          }
        },
      };
    },
    emitirSenha: vi.fn(),
    entrarPinMesa: vi.fn(),
    sairMesa: vi.fn(),
    chamarProximo: vi.fn(),
    previewSenha: vi.fn(),
    chamarEspecifica: vi.fn(),
    chamarNovamente: vi.fn(),
    pularPassagem: vi.fn(),
    concluirPassagem: vi.fn(),
    encaminharPassagem: vi.fn(),
    reencaminharPassagem: vi.fn(),
    pausarMesa: vi.fn(),
    retomarMesa: vi.fn(),
    toggleRecepcao: vi.fn(),
    encerrarExpediente: vi.fn(),
    forcarPausaMesa: vi.fn(),
    trocarAtendenteMesa: vi.fn(),
    destravarPinMesa: vi.fn(),
    reinserirPassagem: vi.fn(),
  };

  return {
    transport,
    pushTicketUpdate: (overrides: Partial<TicketPublicProjection>) => {
      seq += 1;
      const ev: TicketStreamEvent = {
        type: 'ticket_updated',
        seq,
        server_now: NOW_ISO,
        data: makeTicketProjection(overrides),
      };
      activeHandlers?.onEvent(ev);
    },
  };
}

function createMockSpeechEnv(initialVoices: SpeechSynthesisVoice[] = []) {
  const voiceListeners = new Set<() => void>();
  let voices = initialVoices;
  const spokenUtterances: Array<{
    text: string;
    lang: string;
    rate: number;
    pitch: number;
    voice: SpeechSynthesisVoice | null;
    onend: (() => void) | null;
    onerror: ((event: { error?: string }) => void) | null;
  }> = [];

  class FakeUtterance {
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

  const synth = {
    getVoices: vi.fn(() => voices),
    speak: vi.fn((utt: FakeUtterance) => {
      spokenUtterances.push(utt);
    }),
    cancel: vi.fn(),
    addEventListener: (ev: string, fn: () => void) => {
      if (ev === 'voiceschanged') voiceListeners.add(fn);
    },
    removeEventListener: (ev: string, fn: () => void) => {
      if (ev === 'voiceschanged') voiceListeners.delete(fn);
    },
  };

  return {
    synth,
    spokenUtterances,
    setVoices: (next: SpeechSynthesisVoice[]) => {
      voices = next;
    },
    emitVoicesChanged: () => {
      for (const fn of voiceListeners) fn();
    },
    windowObj: {
      speechSynthesis: synth as unknown as SpeechSynthesis,
      SpeechSynthesisUtterance: FakeUtterance as unknown as typeof SpeechSynthesisUtterance,
    },
  };
}

function setNavigatorLanguages(languages: readonly string[]) {
  Object.defineProperty(window.navigator, 'languages', {
    configurable: true,
    value: languages,
  });
  Object.defineProperty(window.navigator, 'language', {
    configurable: true,
    value: languages[0] ?? '',
  });
}

function collectPlaceholders(value: string): string[] {
  return Array.from(value.matchAll(/\{\{(\w+)\}\}/g), (m) => m[1]!).sort();
}

function flattenJson(
  obj: object,
  prefix = '',
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof val === 'string') {
      out[path] = val;
    } else if (val && typeof val === 'object') {
      Object.assign(out, flattenJson(val, path));
    }
  }
  return out;
}

describe('Ticket 03 — Celular i18n precedence, pluralization & independent selector', () => {
  beforeEach(async () => {
    clearStoredLocale();
    setNavigatorLanguages(['en-US', 'en']);
    useUiStore.setState({
      textScaleXl: { totem: false, celular: false, mesa: false },
      tvThemePreference: 'dark',
      adminThemePreference: 'light',
      reducedMotion: false,
    });
    useConnectionStore.getState().reset();
    await initQFlowI18n({ lng: 'en', useBrowserDetection: true, namespaces: ['common', 'errors', 'celular'] });
  });

  afterEach(() => {
    cleanup();
    clearStoredLocale();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    setNavigatorLanguages(['en-US', 'en']);
    await initQFlowI18n({ lng: 'pt-BR', useBrowserDetection: false });
  });

  it('resolves Celular locale precedence: explicit -> stored -> navigator.languages -> ?lang= -> unidades.locale -> en', () => {
    // 1. Explicit override wins over everything
    expect(
      resolveCelularLocale({
        explicitOverride: 'zh-CN',
        storedLocale: 'es',
        browserLocales: ['pt-BR'],
        urlLangHint: 'en',
        unidadeLocale: 'pt-BR',
      }),
    ).toBe('zh-CN');

    // 2. Stored local preference beats navigator.languages, ?lang=, and unidadeLocale
    expect(
      resolveCelularLocale({
        storedLocale: 'es',
        browserLocales: ['pt-BR'],
        urlLangHint: 'zh-CN',
        unidadeLocale: 'en',
      }),
    ).toBe('es');

    // 3. navigator.languages beats ?lang= and unidadeLocale (skipping unsupported tags and normalizing `_`)
    expect(
      resolveCelularLocale({
        browserLocales: ['fr-FR', 'zh_CN'],
        urlLangHint: 'es',
        unidadeLocale: 'pt-BR',
      }),
    ).toBe('zh-CN');

    // 4. Optional ?lang= hint from Totem beats unidadeLocale when navigator.languages is unsupported
    expect(
      resolveCelularLocale({
        browserLocales: ['de-DE', 'fr-FR'],
        urlLangHint: 'es',
        unidadeLocale: 'pt-BR',
      }),
    ).toBe('es');

    // 5. unidades.locale beats default `en`
    expect(
      resolveCelularLocale({
        browserLocales: ['de-DE'],
        urlLangHint: null,
        unidadeLocale: 'pt-BR',
      }),
    ).toBe('pt-BR');

    // 6. Falls back to `en` when nothing matches (including Traditional Chinese `zh-TW`)
    expect(
      resolveCelularLocale({
        browserLocales: ['ja-JP', 'zh-TW'],
        urlLangHint: null,
        unidadeLocale: null,
      }),
    ).toBe('en');
  });

  it('applies Celular precedence on /s/:token and lets the person switch language independently without changing route slug or calling Unit API', async () => {
    setNavigatorLanguages(['es-MX', 'es']);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/publico/senhas/tok-i18n-01')) {
        return new Response(
          JSON.stringify({
            data: {
              ...makeTicketProjection({ codigo: 'P-042', pessoas_a_frente: 2 }),
              organizacao_nome: 'Clínica Global',
              organizacao_slug: 'clinica-global',
              unidade_nome: 'Sede Centro',
              unidade_slug: 'sede-centro',
            },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/publico/stream/ticket/tok-i18n-01')) {
        const encoder = new TextEncoder();
        const snap = JSON.stringify(
          makeTicketSnapshot({ codigo: 'P-042', pessoas_a_frente: 2 }),
        );
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode(`event: snapshot\ndata: ${snap}\n\n`));
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      throw new Error(`Unexpected fetch (must never mutate Unit): ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/s/tok-i18n-01?lang=pt-BR']}>
        <Routes>
          <Route path="/s/:token" element={<STokenRoute />} />
        </Routes>
      </MemoryRouter>,
    );

    // navigator.languages (es-MX -> es) beats ?lang=pt-BR on Celular
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Mi seguimiento' })).toBeInTheDocument();
      expect(document.documentElement.lang).toBe('es');
      expect(document.title).toBe('Mi turno — QFlow');
    });

    const callCountBeforeSwitch = fetchSpy.mock.calls.length;

    // Independent discrete selector switches to zh-CN, persists locally, updates <html lang> & title
    fireEvent.change(screen.getByTestId('language-selector'), {
      target: { value: 'zh-CN' },
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '我的叫号进度' })).toBeInTheDocument();
      expect(document.documentElement.lang).toBe('zh-CN');
      expect(document.title).toBe('我的叫号进度 — QFlow');
    });
    expect(readStoredLocale()).toBe('zh-CN');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
    // Zero API calls made to alter the Unit
    expect(fetchSpy.mock.calls.length).toBe(callCountBeforeSwitch);
  });

  it('uses ?lang= hint on /u/:slug when navigator.languages is unsupported, keeping lookup slug intact', async () => {
    setNavigatorLanguages(['fr-FR']);
    render(
      <MemoryRouter initialEntries={['/u/clinica-centro?lang=zh-CN']}>
        <Routes>
          <Route path="/u/:slug" element={<USlugRoute />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '查询我的号码' })).toBeInTheDocument();
      expect(document.documentElement.lang).toBe('zh-CN');
    });
  });

  it('handles CLDR pluralization for count 0, 1, 2 in pt-BR (never rendering "0 senha" or singular zero)', async () => {
    await setQFlowLocale('pt-BR', { persist: true, namespaces: ['celular'] });
    const harness = createTicketTransportHarness(
      makeTicketSnapshot({ codigo: 'G-010', pessoas_a_frente: 0 }),
    );

    render(
      <CelularView
        transport={harness.transport}
        token="tok-plural-ptbr"
        isRoot={false}
      />,
    );

    expect(screen.getByText('Você é a próxima pessoa')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\b0\s+senha\b/i);
    expect(document.body.textContent).not.toMatch(/\bFalta\s+0\b/i);

    act(() => {
      harness.pushTicketUpdate({ codigo: 'G-010', pessoas_a_frente: 1 });
    });
    expect(screen.getByText('Falta 1 pessoa antes da sua vez')).toBeInTheDocument();

    act(() => {
      harness.pushTicketUpdate({ codigo: 'G-010', pessoas_a_frente: 2 });
    });
    expect(screen.getByText('Faltam 2 pessoas antes da sua vez')).toBeInTheDocument();

    // Also verify en, es, zh-CN for count 0, 1, 3 (load explicitly so test stays order-independent)
    await i18n.loadLanguages(['en', 'pt-BR', 'es', 'zh-CN']);
    await i18n.loadNamespaces('celular');
    expect(i18n.t('celular:waiting.position', { lng: 'en', count: 0 })).toBe('You are next');
    expect(i18n.t('celular:waiting.position', { lng: 'en', count: 1 })).toBe(
      '1 person ahead of your turn',
    );
    expect(i18n.t('celular:waiting.position', { lng: 'en', count: 3 })).toBe(
      '3 people ahead of your turn',
    );

    expect(i18n.t('celular:waiting.position', { lng: 'es', count: 0 })).toBe(
      'Usted es la siguiente persona',
    );
    expect(i18n.t('celular:waiting.position', { lng: 'es', count: 1 })).toBe(
      'Falta 1 persona antes de su turno',
    );
    expect(i18n.t('celular:waiting.position', { lng: 'es', count: 3 })).toBe(
      'Faltan 3 personas antes de su turno',
    );

    expect(i18n.t('celular:waiting.position', { lng: 'zh-CN', count: 0 })).toBe(
      '下一位就是您',
    );
    expect(i18n.t('celular:waiting.position', { lng: 'zh-CN', count: 3 })).toBe(
      '您前面还有 3 位',
    );
  });

  it('keeps parity across all 4 celular.json catalogs and does not load management namespaces', () => {
    const enFlat = flattenJson(enCelular);
    const ptFlat = flattenJson(ptBrCelular);
    const esFlat = flattenJson(esCelular);
    const zhFlat = flattenJson(zhCnCelular);

    for (const [name, flat] of [
      ['pt-BR', ptFlat],
      ['es', esFlat],
      ['zh-CN', zhFlat],
    ] as const) {
      for (const [key, value] of Object.entries(flat)) {
        expect(value.trim().length, `${name}:${key} must not be empty`).toBeGreaterThan(0);
      }
      for (const [key, enVal] of Object.entries(enFlat)) {
        // CLDR in zh-CN omits `_one` keys
        if (name === 'zh-CN' && key.endsWith('_one')) {
          continue;
        }
        expect(flat[key], `Missing key ${name}:${key}`).toBeDefined();
        expect(
          collectPlaceholders(flat[key]!),
          `Placeholder mismatch on ${name}:${key}`,
        ).toEqual(collectPlaceholders(enVal));
      }
    }

    // No ETA minutes copy leaked into pt-BR
    for (const [key, value] of Object.entries(ptFlat)) {
      expect(value, `Unexpected minute text in pt-BR:${key}`).not.toMatch(/\bmin(uto)?s?\b/i);
    }

    // Management namespaces are NOT loaded by Celular
    for (const ns of ['admin', 'noc', 'org', 'platform', 'totem', 'tv', 'mesa', 'demo']) {
      expect(i18n.hasResourceBundle('en', ns)).toBe(false);
    }
  });
});

describe('Ticket 03 — Multi-locale TTS Engine (speech.ts & retrocompatible speech-ptbr.ts)', () => {
  afterEach(() => {
    cleanup();
    clearStoredLocale();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('formats P-042 and E-001 across all 4 locales without hyphens or SSML, using 零 (never 〇) in zh-CN', () => {
    // en
    expect(formatTicketCodeForSpeech('P-042', 'en')).toBe('P, zero 42');
    expect(formatTicketCodeForSpeech('E-001', 'en')).toBe('E, zero zero 1');

    // pt-BR
    expect(formatTicketCodeForSpeech('P-042', 'pt-BR')).toBe('P zero 42');
    expect(formatTicketCodeForSpeech('E-001', 'pt-BR')).toBe('E zero zero 1');

    // es
    expect(formatTicketCodeForSpeech('P-042', 'es')).toBe('P, cero 42');
    expect(formatTicketCodeForSpeech('E-001', 'es')).toBe('E, cero cero 1');

    // zh-CN — ALWAYS 零 (U+96F6), NEVER 〇 (U+3007), space-separated digit by digit
    expect(formatTicketCodeForSpeech('P-042', 'zh-CN')).toBe('P, 零 四 二');
    expect(formatTicketCodeForSpeech('E-001', 'zh-CN')).toBe('E, 零 零 一');
    expect(formatTicketCodeForSpeech('G-120', 'zh-CN')).toBe('G, 一 二 零');
    for (const code of ['P-042', 'E-001', 'G-120']) {
      const spoken = formatTicketCodeForSpeech(code, 'zh-CN');
      expect(spoken).toContain('零');
      expect(spoken).not.toContain('〇');
      expect(spoken).not.toContain('-');
    }

    // buildTurnSpeechText across all 4 languages
    expect(
      buildTurnSpeechText(
        { codigo: 'P-042', mesaAtual: 'Desk 3', destinoAtual: 'Triage', etapaAtual: 'Check-in' },
        'en',
      ),
    ).toBe('It is your turn. Ticket P, zero 42. Please go to Desk 3.');
    expect(
      buildTurnSpeechText(
        { codigo: 'E-001', mesaAtual: 'Puesto 2', destinoAtual: 'Caja', etapaAtual: 'Atención' },
        'es',
      ),
    ).toBe('Es su turno. Turno E, cero cero 1. Diríjase a Puesto 2.');
    expect(
      buildTurnSpeechText(
        { codigo: 'P-042', mesaAtual: '3号窗口', destinoAtual: '前台', etapaAtual: '初诊' },
        'zh-CN',
      ),
    ).toBe('已轮到您。号码 P, 零 四 二。请前往 3号窗口。');

    // Retrocompatible re-exports in speech-ptbr.ts
    expect(formatCodigoParaFalaPtBr('P-042')).toBe('P zero 42');
    expect(
      legacyBuildTurnSpeechText({
        codigo: 'P-042',
        mesaAtual: 'Guichê 01',
        destinoAtual: 'Recepção',
        etapaAtual: 'Triagem',
      }),
    ).toBe('Chegou a sua vez. Senha P zero 42. Dirija-se para Guichê 01.');
    expect(typeof createPtBrSpeechSpeaker).toBe('function');
    expect(typeof selectPtBrVoice).toBe('function');
    expect(typeof playTurnAlertChime).toBe('function');
    expect(typeof triggerTurnVibration).toBe('function');
  });

  it('normalizes _/- voice tags, prioritizes localService: true, avoids zh-TW for zh-CN, and returns null when no compatible voice exists', () => {
    const voices = [
      { lang: 'en_US', localService: false, name: 'Remote EN' },
      { lang: 'en_US', localService: true, name: 'Local EN' },
      { lang: 'es_ES', localService: true, name: 'Local ES' },
      { lang: 'zh-TW', localService: true, name: 'Taiwan ZH' },
      { lang: 'zh_CN', localService: false, name: 'Cloud ZH-CN' },
      { lang: 'zh_CN', localService: true, name: 'Tingting' },
      { lang: 'pt_BR', localService: true, name: 'Luciana' },
    ] as unknown as SpeechSynthesisVoice[];

    expect(selectVoiceForLocale(voices, 'en')?.name).toBe('Local EN');
    expect(selectVoiceForLocale(voices, 'es')?.name).toBe('Local ES');
    expect(selectVoiceForLocale(voices, 'zh-CN')?.name).toBe('Tingting');
    expect(selectVoiceForLocale(voices, 'pt-BR')?.name).toBe('Luciana');

    // Never match Traditional Chinese for zh-CN
    expect(
      selectVoiceForLocale(
        [{ lang: 'zh-TW', localService: true, name: 'Taiwan' }] as unknown as SpeechSynthesisVoice[],
        'zh-CN',
      ),
    ).toBeNull();
  });

  it('applies 500 ms voices load safety timeout when voiceschanged never fires (Safari iOS)', async () => {
    vi.useFakeTimers();
    const env = createMockSpeechEnv([]);
    const availabilityCalls: Array<[boolean, string]> = [];

    const speaker = createSpeechSpeaker({
      locale: 'zh-CN',
      windowObj: env.windowObj,
      onVoiceAvailabilityChange: (available, loc) => availabilityCalls.push([available, loc]),
    });

    speaker.warmup();
    expect(env.synth.getVoices).toHaveBeenCalledTimes(1);

    // Late voices appear silently without firing `voiceschanged`
    env.setVoices([
      { lang: 'zh_CN', localService: true, name: 'Tingting' },
    ] as unknown as SpeechSynthesisVoice[]);

    await vi.advanceTimersByTimeAsync(VOICES_LOAD_TIMEOUT_MS - 1);
    expect(env.synth.getVoices).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(env.synth.getVoices).toHaveBeenCalledTimes(2);
    expect(availabilityCalls).toEqual([[true, 'zh-CN']]);

    const p = speaker.speak('已轮到您。');
    expect(env.spokenUtterances[0]?.lang).toBe('zh-CN');
    expect(env.spokenUtterances[0]?.rate).toBe(SPEECH_RATE_BY_LOCALE['zh-CN']);
    expect(env.spokenUtterances[0]?.voice?.name).toBe('Tingting');
    env.spokenUtterances[0]?.onend?.();
    await expect(p).resolves.toBe('completed');

    speaker.dispose();
  });

  it('enforces 8 s watchdog timeout and preserves event.error codes for diagnostics', async () => {
    vi.useFakeTimers();
    const env = createMockSpeechEnv([
      { lang: 'es-ES', localService: true, name: 'Monica' },
    ] as unknown as SpeechSynthesisVoice[]);
    const errors: Array<{ code: string; locale: string }> = [];

    const speaker = createSpeechSpeaker({
      locale: 'es',
      windowObj: env.windowObj,
      onError: (err) => errors.push(err),
    });

    // Preserve `voice-unavailable`
    const p1 = speaker.speak('Es su turno.');
    expect(env.spokenUtterances[0]?.rate).toBe(SPEECH_RATE_BY_LOCALE.es);
    env.spokenUtterances[0]?.onerror?.({ error: 'voice-unavailable' });
    await expect(p1).resolves.toBe('voice-unavailable');
    expect(speaker.getLastError()).toEqual({ code: 'voice-unavailable', locale: 'es' });

    // Preserve `language-unavailable`
    const p2 = speaker.speak('Es su turno.');
    env.spokenUtterances[1]?.onerror?.({ error: 'language-unavailable' });
    await expect(p2).resolves.toBe('language-unavailable');
    expect(speaker.getLastError()).toEqual({ code: 'language-unavailable', locale: 'es' });

    // 8 s stall watchdog
    const p3 = speaker.speak('Es su turno.');
    await vi.advanceTimersByTimeAsync(SPEECH_WATCHDOG_MS);
    await expect(p3).resolves.toBe('watchdog_timeout');
    expect(env.synth.cancel).toHaveBeenCalled();
    expect(errors.map((e) => e.code)).toEqual([
      'voice-unavailable',
      'language-unavailable',
      'watchdog_timeout',
    ]);

    speaker.dispose();
  });

  it('does not force wrong-language voice and keeps chime, vibration, and visual alert active on Celular', async () => {
    await setQFlowLocale('zh-CN', { persist: true, namespaces: ['celular'] });
    const env = createMockSpeechEnv([
      { lang: 'en-US', localService: true, name: 'Samantha' },
    ] as unknown as SpeechSynthesisVoice[]);
    vi.stubGlobal('speechSynthesis', env.synth);
    vi.stubGlobal('SpeechSynthesisUtterance', env.windowObj.SpeechSynthesisUtterance);

    const playChimeMock = vi.fn(() => true);
    const vibrateMock = vi.fn(() => true);
    const unlockAudioMock = vi.fn(() => true);
    const harness = createTicketTransportHarness(
      makeTicketSnapshot({
        codigo: 'E-001',
        estado: 'esperando',
        etapa_atual: '初诊',
        destino_atual: '3号窗口',
        pessoas_a_frente: 0,
      }),
    );

    render(
      <CelularView
        transport={harness.transport}
        token="tok-no-zh-voice"
        isRoot={false}
        onUnlockAudio={unlockAudioMock}
        onPlayChime={playChimeMock}
        onVibrate={vibrateMock}
      />,
    );

    // Activate alerts -> warmup detects no compatible zh-CN voice
    fireEvent.click(screen.getByRole('button', { name: '开启语音和声音提醒' }));
    expect(unlockAudioMock).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.getByTestId('celular-voice-unavailable')).toBeInTheDocument();
    });

    // Turn alert arrives -> chime + vibration + visual alert STILL fire; wrong EN voice is NOT forced
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'E-001',
        estado: 'em_atendimento',
        etapa_atual: '初诊',
        destino_atual: '3号窗口',
        mesa_atual: '3号窗口',
        total_chamadas: 1,
        chamada_em: NOW_ISO,
        pessoas_a_frente: 0,
      });
    });

    expect(screen.getByRole('heading', { name: '已轮到您' })).toBeInTheDocument();
    expect(screen.getByTestId('celular-senha-code')).toHaveTextContent('E-001');
    expect(playChimeMock).toHaveBeenCalledTimes(1);
    expect(vibrateMock).toHaveBeenCalledTimes(1);
    expect(env.synth.speak).not.toHaveBeenCalled();
  });
});
