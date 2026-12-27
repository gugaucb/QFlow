import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../src/i18n/index.js';
import type {
  QueueTransport,
  StreamHandlers,
  StreamParamsMap,
  StreamSubscription,
  TicketPublicProjection,
  TicketStreamEvent,
  TicketStreamSnapshot,
  TransportConnectionStatus,
} from '@qflow/contracts';
import { AppRoutes } from '../src/App.js';
import { CelularView } from '../src/features/celular/CelularView.js';
import { ApiRealtimeTransport } from '../src/transports/api-realtime-transport.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import {
  createScreenWakeLockController,
  type WakeLockSentinelLike,
} from '../src/lib/wake-lock.js';
import {
  ALERT_VIBRATION_PATTERN,
  SPEECH_WATCHDOG_MS,
  buildTurnSpeechText,
  createPtBrSpeechSpeaker,
  formatCodigoParaFalaPtBr,
  playTurnAlertChime,
  resetAlertAudioContextForTests,
  selectPtBrVoice,
  triggerTurnVibration,
  unlockAlertAudioContext,
} from '../src/lib/speech-ptbr.js';

beforeAll(async () => {
  await i18n.loadNamespaces('celular');
});

function makeMockWakeLockEnv() {
  let released = false;
  const listeners = new Map<string, Set<() => void>>();
  const docListeners = new Map<string, Set<() => void>>();
  let visibilityState: DocumentVisibilityState = 'visible';

  const sentinel: WakeLockSentinelLike = {
    get released() {
      return released;
    },
    release: vi.fn(async () => {
      released = true;
      for (const fn of listeners.get('release') ?? []) {
        fn();
      }
    }),
    addEventListener: (event: string, listener: () => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
    },
    removeEventListener: (event: string, listener: () => void) => {
      listeners.get(event)?.delete(listener);
    },
  };

  const requestMock = vi.fn(async () => {
    released = false;
    return sentinel;
  });

  const navigatorObj = {
    wakeLock: {
      request: requestMock,
    },
  };

  const documentObj = {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener: (event: string, listener: () => void) => {
      const set = docListeners.get(event) ?? new Set();
      set.add(listener);
      docListeners.set(event, set);
    },
    removeEventListener: (event: string, listener: () => void) => {
      docListeners.get(event)?.delete(listener);
    },
  };

  const triggerVisibility = (nextState: DocumentVisibilityState) => {
    visibilityState = nextState;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn();
    }
  };

  const simulateExternalRelease = () => {
    released = true;
    for (const fn of listeners.get('release') ?? []) {
      fn();
    }
  };

  return {
    navigatorObj,
    documentObj,
    requestMock,
    sentinel,
    triggerVisibility,
    simulateExternalRelease,
  };
}

describe('Slice 1: Wake Lock & Speech pt-BR / Audio / Vibration', () => {
  beforeEach(() => {
    resetAlertAudioContextForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetAlertAudioContextForTests();
  });

  it('acquires Screen Wake Lock, re-acquires on visibilitychange, triggers resync, and releases cleanly', async () => {
    const env = makeMockWakeLockEnv();
    const controller = createScreenWakeLockController({
      navigatorObj: env.navigatorObj,
      documentObj: env.documentObj,
    });

    expect(controller.isSupported()).toBe(true);
    expect(controller.isLocked()).toBe(false);
    expect(controller.isDesired()).toBe(false);

    const acquired = await controller.acquire();
    expect(acquired).toBe(true);
    expect(env.requestMock).toHaveBeenCalledWith('screen');
    expect(controller.isLocked()).toBe(true);
    expect(controller.isDesired()).toBe(true);

    const onVisibleResync = vi.fn();
    const detach = controller.attachVisibilityListener(onVisibleResync);

    // Simulate OS releasing wake lock when screen turns off / tab backgrounds
    env.simulateExternalRelease();
    expect(controller.isLocked()).toBe(false);

    // Background -> should not re-acquire or resync
    env.triggerVisibility('hidden');
    expect(env.requestMock).toHaveBeenCalledTimes(1);
    expect(onVisibleResync).not.toHaveBeenCalled();

    // Return to foreground -> re-acquires wake lock and fires resync callback
    env.triggerVisibility('visible');
    await vi.waitFor(() => {
      expect(env.requestMock).toHaveBeenCalledTimes(2);
    });
    expect(controller.isLocked()).toBe(true);
    expect(onVisibleResync).toHaveBeenCalledTimes(1);

    await controller.release();
    expect(controller.isDesired()).toBe(false);
    expect(env.sentinel.release).toHaveBeenCalledTimes(1);

    // After explicit release, visibilitychange must not re-acquire
    env.triggerVisibility('visible');
    expect(env.requestMock).toHaveBeenCalledTimes(2);
    expect(onVisibleResync).toHaveBeenCalledTimes(2);

    detach();
  });

  it('selects pt-BR voice prioritizing localService: true and formats codes clearly', () => {
    const voices = [
      { lang: 'en-US', localService: true, name: 'Samantha' },
      { lang: 'pt-PT', localService: true, name: 'Joana' },
      { lang: 'pt-BR', localService: false, name: 'Google português do Brasil' },
      { lang: 'pt-BR', localService: true, name: 'Luciana' },
    ] as unknown as SpeechSynthesisVoice[];

    expect(selectPtBrVoice(voices)?.name).toBe('Luciana');
    expect(
      selectPtBrVoice([
        { lang: 'en-US', localService: true, name: 'Samantha' },
        { lang: 'pt-BR', localService: false, name: 'Cloud PT-BR' },
      ] as unknown as SpeechSynthesisVoice[])?.name,
    ).toBe('Cloud PT-BR');
    expect(
      selectPtBrVoice([
        { lang: 'es-ES', localService: true, name: 'Monica' },
      ] as unknown as SpeechSynthesisVoice[]),
    ).toBeNull();

    expect(formatCodigoParaFalaPtBr('P-042')).toBe('P zero 42');
    expect(formatCodigoParaFalaPtBr('E-005')).toBe('E zero zero 5');
    expect(formatCodigoParaFalaPtBr('G-120')).toBe('G 120');

    expect(
      buildTurnSpeechText({
        codigo: 'P-042',
        mesaAtual: 'Consultório 01',
        destinoAtual: 'Triagem',
        etapaAtual: 'Atendimento',
      }),
    ).toBe('Chegou a sua vez. Senha P zero 42. Dirija-se para Consultório 01.');
  });

  it('listens to voiceschanged, speaks in pt-BR, and cancels via 8s watchdog if synthesis stalls', async () => {
    vi.useFakeTimers();

    const voiceListeners = new Set<() => void>();
    let availableVoices: SpeechSynthesisVoice[] = [];
    const spokenUtterances: Array<{
      text: string;
      lang: string;
      voice: SpeechSynthesisVoice | null;
      onend: (() => void) | null;
      onerror: (() => void) | null;
    }> = [];

    class FakeUtterance {
      text: string;
      lang = '';
      rate = 1;
      pitch = 1;
      voice: SpeechSynthesisVoice | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    const synth = {
      getVoices: vi.fn(() => availableVoices),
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

    const speaker = createPtBrSpeechSpeaker({
      windowObj: {
        speechSynthesis: synth as unknown as SpeechSynthesis,
        SpeechSynthesisUtterance: FakeUtterance as unknown as typeof SpeechSynthesisUtterance,
      },
    });

    speaker.warmup();
    expect(synth.getVoices).toHaveBeenCalledTimes(1);

    // Voices load asynchronously via voiceschanged
    availableVoices = [
      { lang: 'pt-BR', localService: false, name: 'Remote PT-BR' },
      { lang: 'pt-BR', localService: true, name: 'Local PT-BR' },
    ] as unknown as SpeechSynthesisVoice[];
    for (const fn of voiceListeners) fn();

    // First utterance completes normally before 8s
    const p1 = speaker.speak('Chegou a sua vez.');
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect(spokenUtterances[0]?.lang).toBe('pt-BR');
    expect(spokenUtterances[0]?.voice?.name).toBe('Local PT-BR');
    spokenUtterances[0]?.onend?.();
    await expect(p1).resolves.toBe('completed');

    // Second utterance stalls -> 8s watchdog cancels synthesis
    const p2 = speaker.speak('Rechamada da senha P zero 42.');
    expect(synth.cancel).toHaveBeenCalledTimes(2); // 1 per speak() before speaking
    await vi.advanceTimersByTimeAsync(SPEECH_WATCHDOG_MS);
    await expect(p2).resolves.toBe('watchdog_timeout');
    expect(synth.cancel).toHaveBeenCalledTimes(3);

    speaker.dispose();
  });

  it('unlocks AudioContext, plays chime, and triggers ALERT_VIBRATION_PATTERN', () => {
    const resumeMock = vi.fn(async () => {});
    const startMock = vi.fn();
    const stopMock = vi.fn();
    const connectMock = vi.fn();

    class FakeAudioContext {
      state: AudioContextState = 'suspended';
      currentTime = 0;
      destination = {};
      resume = resumeMock;
      createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime: vi.fn() },
          connect: connectMock,
          start: startMock,
          stop: stopMock,
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: connectMock,
        };
      }
    }

    vi.stubGlobal('AudioContext', FakeAudioContext);

    expect(unlockAlertAudioContext()).toBe(true);
    expect(resumeMock).toHaveBeenCalledTimes(1);
    expect(playTurnAlertChime()).toBe(true);
    expect(startMock).toHaveBeenCalledTimes(3);

    const vibrateMock = vi.fn(() => true);
    expect(triggerTurnVibration({ vibrate: vibrateMock })).toBe(true);
    expect(vibrateMock).toHaveBeenCalledWith([...ALERT_VIBRATION_PATTERN]);
  });
});

const NOW_ISO = '2026-12-13T15:00:00.000Z';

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
    pessoas_a_frente: 4,
    tem_prioridade_maior: true,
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
  let connectCount = 0;
  let currentSnapshot = initialSnapshot;

  const transport: QueueTransport = {
    connect(stream, _params: StreamParamsMap[typeof stream], handlers): StreamSubscription {
      connectCount += 1;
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
    getConnectCount: () => connectCount,
    setNextSnapshot: (snap: TicketStreamSnapshot) => {
      currentSnapshot = snap;
    },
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
    pushTokenExpired: (motivo: 'expirado' | 'expediente_encerrado' = 'expirado') => {
      seq += 1;
      activeHandlers?.onEvent({
        type: 'token_expired',
        seq,
        server_now: NOW_ISO,
        data: { motivo },
      });
    },
    pushStatus: (status: TransportConnectionStatus) => {
      activeHandlers?.onStatusChange?.(status);
    },
  };
}

describe('Slice 2: CelularView, Monotonic Progress, Multi-Etapa & Turn Alert', () => {
  beforeEach(() => {
    useUiStore.setState({
      textScaleXl: { totem: false, celular: false, mesa: false },
      tvThemePreference: 'dark',
      adminThemePreference: 'light',
      reducedMotion: false,
    });
    useConnectionStore.getState().reset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps progress bar monotonic when priority arrivals push position back, resets only on new Multi-Etapa Passagem, and shows no ETA in minutes', () => {
    const harness = createTicketTransportHarness(
      makeTicketSnapshot({
        codigo: 'G-019',
        fila_cor_swatch: 'emerald',
        pessoas_a_frente: 4,
        etapa_atual: 'Etapa 1',
        destino_atual: 'Recepção',
        tem_prioridade_maior: true,
      }),
    );

    render(
      <CelularView
        transport={harness.transport}
        token="token-publico-celular-01"
        isRoot={false}
        unidadeNome="Clínica Central"
      />,
    );

    // Light assistive polarity lock & local Fonte Extra Grande toggle
    const surface = document.querySelector('[data-surface="celular"]');
    expect(surface).toHaveAttribute('data-theme', 'light');
    expect(surface).toHaveAttribute('data-assistive-surface', 'true');
    expect(screen.getByTestId('celular-senha-code')).toHaveTextContent('G-019');
    expect(screen.getByText('Faltam 4 pessoas antes da sua vez')).toBeInTheDocument();
    expect(
      screen.getByText(/A posição pode variar se chegar atendimento prioritário por lei/i),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bmin(uto)?s?\b/i);

    const progress = screen.getByRole('progressbar');
    const initialVal = Number(progress.getAttribute('aria-valuenow'));
    expect(initialVal).toBeGreaterThanOrEqual(10);

    // Position improves from 4 -> 1: bar moves forward
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'G-019',
        fila_cor_swatch: 'emerald',
        pessoas_a_frente: 1,
        etapa_atual: 'Etapa 1',
        destino_atual: 'Recepção',
      });
    });
    expect(screen.getByText('Falta 1 pessoa antes da sua vez')).toBeInTheDocument();
    const advancedVal = Number(
      screen.getByRole('progressbar').getAttribute('aria-valuenow'),
    );
    expect(advancedVal).toBeGreaterThan(initialVal);

    // Priority arrival pushes pessoas_a_frente back up 1 -> 3: bar MUST stay monotonic!
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'G-019',
        fila_cor_swatch: 'emerald',
        pessoas_a_frente: 3,
        etapa_atual: 'Etapa 1',
        destino_atual: 'Recepção',
      });
    });
    expect(screen.getByText('Faltam 3 pessoas antes da sua vez')).toBeInTheDocument();
    expect(Number(screen.getByRole('progressbar').getAttribute('aria-valuenow'))).toBe(
      advancedVal,
    );

    // Reencaminhamento while esperando updates Destino immediately without resetting bar
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'G-019',
        fila_cor_swatch: 'emerald',
        pessoas_a_frente: 3,
        etapa_atual: 'Etapa 1',
        destino_atual: 'Triagem Expressa',
      });
    });
    expect(
      screen.getByText('Etapa 1 · Aguardando Triagem Expressa'),
    ).toBeInTheDocument();
    expect(Number(screen.getByRole('progressbar').getAttribute('aria-valuenow'))).toBe(
      advancedVal,
    );

    // Advancing to Etapa 2 resets the bar for the new Passagem
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'G-019',
        fila_cor_swatch: 'emerald',
        pessoas_a_frente: 5,
        etapa_atual: 'Etapa 2',
        destino_atual: 'Consultório 01',
      });
    });
    expect(screen.getByText('Etapa 2 · Aguardando Consultório 01')).toBeInTheDocument();
    const resetVal = Number(
      screen.getByRole('progressbar').getAttribute('aria-valuenow'),
    );
    expect(resetVal).toBeLessThan(advancedVal);
  });

  it('displays calm dedicated screens for pulada, devolução por pausa, concluida, expirada, TOKEN_EXPIRED, and retains code when offline', () => {
    const harness = createTicketTransportHarness(
      makeTicketSnapshot({
        codigo: 'P-042',
        estado: 'esperando',
        pessoas_a_frente: 0,
      }),
    );

    render(
      <MemoryRouter>
        <CelularView
          transport={harness.transport}
          token="token-publico-celular-02"
          isRoot={false}
          unidadeSlug="clinica-central"
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Você é a próxima pessoa')).toBeInTheDocument();

    // Network drops -> calm offline banner while ticket code & state remain visible
    act(() => {
      harness.pushStatus('offline');
    });
    expect(screen.getByText('Sem conexão — reconectando...')).toBeInTheDocument();
    expect(screen.getByTestId('celular-senha-code')).toHaveTextContent('P-042');
    expect(screen.getByText('Você é a próxima pessoa')).toBeInTheDocument();

    act(() => {
      harness.pushStatus('connected');
    });

    // Called -> then forced pause returns ticket to esperando on same Destino
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'P-042',
        estado: 'em_atendimento',
        mesa_atual: 'Guichê 02',
        destino_atual: 'Recepção',
        etapa_atual: 'Etapa 1',
        total_chamadas: 1,
        chamada_em: NOW_ISO,
        pessoas_a_frente: 0,
      });
    });
    expect(screen.getByRole('heading', { name: 'Chegou a sua vez' })).toBeInTheDocument();

    act(() => {
      harness.pushTicketUpdate({
        codigo: 'P-042',
        estado: 'esperando',
        mesa_atual: null,
        destino_atual: 'Recepção',
        etapa_atual: 'Etapa 1',
        total_chamadas: 1,
        chamada_em: null,
        pessoas_a_frente: 0,
      });
    });
    expect(
      screen.getByText(/atendimento retornou para a fila de espera/i),
    ).toBeInTheDocument();

    // Pulada
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'P-042',
        estado: 'pulada',
        pessoas_a_frente: 0,
      });
    });
    expect(
      screen.getByRole('heading', { name: 'Sua senha foi chamada e pulada' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('celular-senha-code')).toHaveTextContent('P-042');

    // Concluida
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'P-042',
        estado: 'concluida',
        pessoas_a_frente: 0,
      });
    });
    expect(
      screen.getByRole('heading', { name: 'Atendimento concluído' }),
    ).toBeInTheDocument();

    // Expirada
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'P-042',
        estado: 'expirada',
        pessoas_a_frente: 0,
      });
    });
    expect(
      screen.getByRole('heading', { name: 'Expediente encerrado' }),
    ).toBeInTheDocument();

    // TOKEN_EXPIRED SSE event
    act(() => {
      harness.pushTokenExpired('expirado');
    });
    expect(
      screen.getByRole('heading', { name: 'Link de acompanhamento expirado' }),
    ).toBeInTheDocument();
  });

  it('unlocks AudioContext, pt-BR speech, and Wake Lock via single button, re-acquires and resyncs on visibilitychange, and locks "Chegou a sua vez" without dismiss button', async () => {
    const env = makeMockWakeLockEnv();
    const wakeLock = createScreenWakeLockController({
      navigatorObj: env.navigatorObj,
      documentObj: env.documentObj,
    });

    const speakMock = vi.fn(async () => 'completed' as const);
    const warmupMock = vi.fn();
    const stopMock = vi.fn();
    const disposeMock = vi.fn();
    const unlockAudioMock = vi.fn(() => true);
    const playChimeMock = vi.fn(() => true);
    const vibrateMock = vi.fn(() => true);

    const harness = createTicketTransportHarness(
      makeTicketSnapshot({
        codigo: 'E-007',
        fila_cor_swatch: 'crimson',
        estado: 'esperando',
        etapa_atual: 'Consultório',
        destino_atual: 'Consultório 04',
        pessoas_a_frente: 1,
      }),
    );

    render(
      <CelularView
        transport={harness.transport}
        token="token-publico-celular-03"
        isRoot={false}
        wakeLock={wakeLock}
        speechSpeaker={{
          isSupported: () => true,
          warmup: warmupMock,
          speak: speakMock,
          stop: stopMock,
          dispose: disposeMock,
        }}
        onUnlockAudio={unlockAudioMock}
        onPlayChime={playChimeMock}
        onVibrate={vibrateMock}
      />,
    );

    expect(harness.getConnectCount()).toBe(1);

    // Single button unlocks audio, speech warmup, and Wake Lock
    const activateBtn = screen.getByRole('button', {
      name: /Ativar aviso de voz e som/i,
    });
    await act(async () => {
      fireEvent.click(activateBtn);
    });
    expect(unlockAudioMock).toHaveBeenCalledTimes(1);
    expect(warmupMock).toHaveBeenCalledTimes(1);
    expect(env.requestMock).toHaveBeenCalledTimes(1);

    // Simulate OS dropping Wake Lock while backgrounded, then returning to foreground
    env.simulateExternalRelease();
    await act(async () => {
      env.triggerVisibility('visible');
    });
    await vi.waitFor(() => {
      expect(env.requestMock).toHaveBeenCalledTimes(2);
      expect(harness.getConnectCount()).toBe(2);
    });

    // Enter em_atendimento -> static #ecfdf5 / #065f46 alert with no dismiss button
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'E-007',
        fila_cor_swatch: 'crimson',
        estado: 'em_atendimento',
        etapa_atual: 'Consultório',
        destino_atual: 'Consultório 04',
        mesa_atual: 'Consultório 04',
        pessoas_a_frente: 0,
        total_chamadas: 1,
        chamada_em: NOW_ISO,
      });
    });

    const alertEl = screen.getByTestId('celular-turn-alert');
    const surfaceShell = document.querySelector('[data-surface="celular"]')!;
    expect(surfaceShell.className).toContain('bg-[var(--qf-alert-turn-bg)]');
    expect(surfaceShell.className).toContain('border-[var(--qf-alert-turn-border)]');
    expect(alertEl.className).toContain('bg-[var(--qf-alert-turn-bg)]');
    expect(alertEl.className).toContain('border-[var(--qf-alert-turn-border)]');
    expect(screen.getByRole('heading', { name: 'Chegou a sua vez' })).toBeInTheDocument();
    expect(screen.getByTestId('celular-senha-code')).toHaveTextContent('E-007');
    expect(screen.getByText('Consultório 04')).toBeInTheDocument();

    // Audio chime + vibration + pt-BR speech triggered
    expect(playChimeMock).toHaveBeenCalledTimes(1);
    expect(vibrateMock).toHaveBeenCalledTimes(1);
    expect(speakMock).toHaveBeenCalledWith(
      'Chegou a sua vez. Senha E zero zero 7. Dirija-se para Consultório 04.',
    );

    // Strictly NO close/dismiss button while em_atendimento (only "Silenciar som" + footer Fonte extra grande)
    expect(screen.queryByRole('button', { name: /fechar|dispensar|ocultar|ok/i })).toBeNull();
    const silenceBtn = screen.getByRole('button', { name: 'Silenciar som' });

    // Rechamada (total_chamadas increments) fires voice/chime/vibration again
    act(() => {
      harness.pushTicketUpdate({
        codigo: 'E-007',
        fila_cor_swatch: 'crimson',
        estado: 'em_atendimento',
        etapa_atual: 'Consultório',
        destino_atual: 'Consultório 04',
        mesa_atual: 'Consultório 04',
        pessoas_a_frente: 0,
        total_chamadas: 2,
        chamada_em: NOW_ISO,
      });
    });
    expect(playChimeMock).toHaveBeenCalledTimes(2);
    expect(vibrateMock).toHaveBeenCalledTimes(2);
    expect(speakMock).toHaveBeenCalledTimes(2);

    // Mute suppresses subsequent rechamada audio/speech while keeping alert locked on screen
    fireEvent.click(silenceBtn);
    expect(stopMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Reativar som' })).toBeInTheDocument();

    act(() => {
      harness.pushTicketUpdate({
        codigo: 'E-007',
        fila_cor_swatch: 'crimson',
        estado: 'em_atendimento',
        etapa_atual: 'Consultório',
        destino_atual: 'Consultório 04',
        mesa_atual: 'Consultório 04',
        pessoas_a_frente: 0,
        total_chamadas: 3,
        chamada_em: NOW_ISO,
      });
    });
    expect(playChimeMock).toHaveBeenCalledTimes(2);
    expect(speakMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('heading', { name: 'Chegou a sua vez' })).toBeInTheDocument();
  });
});

describe('Slice 3: ApiRealtimeTransport 410 TOKEN_EXPIRED & Public Routes (/u/:slug, /s/:token)', () => {
  beforeEach(() => {
    useUiStore.setState({
      textScaleXl: { totem: false, celular: false, mesa: false },
      tvThemePreference: 'dark',
      adminThemePreference: 'light',
      reducedMotion: false,
    });
    useConnectionStore.getState().reset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('emits token_expired and stops reconnecting when /stream/ticket/:token responds with 410 TOKEN_EXPIRED', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'TOKEN_EXPIRED',
            message: 'Link de acompanhamento expirado ou indisponível',
            request_id: 'req-410',
          },
          server_now: NOW_ISO,
        }),
        { status: 410, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const transport = new ApiRealtimeTransport({
      fetchImpl: fetchMock as unknown as typeof fetch,
      backoffInitialMs: 500,
    });

    const onSnapshot = vi.fn();
    const onEvent = vi.fn();
    const onStatusChange = vi.fn();

    const sub = transport.connect(
      'ticket',
      { token: 'token_expirado_1234567890' },
      { onSnapshot, onEvent, onStatusChange },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'token_expired',
        data: { motivo: 'expirado' },
      }),
    );

    sub.close();
    transport.dispose();
  });

  it('renders /u/:slug in locked light assistive mode, rejects ambiguous verifier chars 0/O/1/I/L, and navigates to /s/:token on success', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith('/api/v1/publico/unidades/clinica-central/consultar')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          codigo: string;
          codigo_verificador: string;
        };
        expect(body).toEqual({
          codigo: 'P-042',
          codigo_verificador: '7K9M',
        });

        return new Response(
          JSON.stringify({
            data: { token_publico: 'token_valido_1234567890abcdef' },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/publico/senhas/token_valido_1234567890abcdef')) {
        return new Response(
          JSON.stringify({
            data: {
              ...makeTicketProjection({ codigo: 'P-042', pessoas_a_frente: 2 }),
              organizacao_nome: 'Clínica Central',
              organizacao_slug: 'clinica-central',
              unidade_nome: 'Unidade Centro',
              unidade_slug: 'clinica-central',
            },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/publico/stream/ticket/token_valido_1234567890abcdef')) {
        const encoder = new TextEncoder();
        const snapshotPayload = JSON.stringify(
          makeTicketSnapshot({ codigo: 'P-042', pessoas_a_frente: 2 }),
        );
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(`event: snapshot\ndata: ${snapshotPayload}\n\n`),
            );
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/u/clinica-central']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const surface = document.querySelector('[data-surface="celular"]');
    expect(surface).toHaveAttribute('data-theme', 'light');
    expect(surface).toHaveAttribute('data-assistive-surface', 'true');
    expect(
      screen.getByRole('button', { name: /Fonte extra grande/i }),
    ).toBeInTheDocument();

    // Ambiguous verifier characters 0/O/1/I/L are rejected client-side without fetching
    fireEvent.change(screen.getByLabelText(/Número da senha/i), {
      target: { value: 'p42' },
    });
    fireEvent.change(screen.getByLabelText(/Código verificador/i), {
      target: { value: '7O1L' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Acompanhar minha senha/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/0, O, 1, I e L/i);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Valid verifier navigates to /s/:token and renders live tracking
    fireEvent.change(screen.getByLabelText(/Código verificador/i), {
      target: { value: '7k9m' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Acompanhar minha senha/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Meu acompanhamento' }),
      ).toBeInTheDocument();
      expect(screen.getByTestId('celular-senha-code')).toHaveTextContent('P-042');
    });
    expect(screen.getByText('Faltam 2 pessoas antes da sua vez')).toBeInTheDocument();
  });
});


