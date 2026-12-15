import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  NocStreamSnapshot,
  StationStreamEvent,
  StationStreamSnapshot,
  TotemStreamEvent,
  TotemStreamSnapshot,
  TransportConnectionStatus,
  TvChamadaItem,
  TvStreamSnapshot,
} from '@qflow/contracts';
import { ServerClockOffset } from '../src/transports/clock-offset.js';
import {
  ApiRealtimeTransport,
  ApiTransportError,
  DEVICE_HEARTBEAT_INTERVAL_MS,
} from '../src/transports/api-realtime-transport.js';
import {
  MAX_HTTP1_SSE_SLOTS,
  SseTabHub,
  type SseHubChannel,
} from '../src/transports/sse-tab-hub.js';
import {
  DEMO_BROADCAST_CHANNEL,
  DEMO_STORAGE_KEY,
  LocalDemoTransport,
} from '../src/transports/local-demo-transport.js';

function createControlledSseStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      controller = ctrl;
    },
  });
  return {
    stream,
    push(chunk: string) {
      controller.enqueue(encoder.encode(chunk));
    },
    close() {
      try {
        controller.close();
      } catch {
        // already closed
      }
    },
    error(err: unknown) {
      try {
        controller.error(err);
      } catch {
        // already closed
      }
    },
  };
}

function makeTotemSnapshot(lastSeq: number, serverNow: string): TotemStreamSnapshot {
  return {
    unidade: {
      id: '01950000-0000-7000-8000-000000000001',
      nome: 'Unidade Centro',
      slug: 'centro',
      recepcao_aberta: true,
      fonte_extra_grande_padrao: false,
      impressao_termica: false,
      dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
    },
    filas_ativas: [],
    expediente_status: 'aberto',
    last_seq: lastSeq,
    server_now: serverNow,
  };
}

describe('ServerClockOffset', () => {
  it('computes server_now offset and elapsed seconds clamped at zero', () => {
    let clientNowMs = Date.parse('2026-12-12T12:00:00.000Z');
    const clock = new ServerClockOffset(() => clientNowMs);

    const offset = clock.sync('2026-12-12T12:00:05.000Z');
    expect(offset).toBe(5000);
    expect(clock.getOffsetMs()).toBe(5000);
    expect(clock.nowMs()).toBe(Date.parse('2026-12-12T12:00:05.000Z'));
    expect(clock.nowIso()).toBe('2026-12-12T12:00:05.000Z');
    expect(clock.elapsedSecondsSince('2026-12-12T11:59:52.400Z')).toBe(12);
    expect(clock.elapsedSecondsSince('2026-12-12T12:00:10.000Z')).toBe(0);

    clientNowMs += 3000;
    expect(clock.nowMs()).toBe(Date.parse('2026-12-12T12:00:08.000Z'));
  });
});

describe('ApiRealtimeTransport', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('discards SSE events with seq <= snapshot.last_seq and updates baseline on reconnect', async () => {
    const stream1 = createControlledSseStream();
    const stream2 = createControlledSseStream();
    let connectCount = 0;

    const fetchMock = vi.fn(async () => {
      connectCount += 1;
      const body = connectCount === 1 ? stream1.stream : stream2.stream;
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const transport = new ApiRealtimeTransport({
      fetchImpl: fetchMock as unknown as typeof fetch,
      backoffInitialMs: 500,
      backoffMaxMs: 4000,
    });

    const snapshots: TotemStreamSnapshot[] = [];
    const events: TotemStreamEvent[] = [];
    const statuses: TransportConnectionStatus[] = [];

    const sub = transport.connect(
      'totem',
      { unidade_id: '01950000-0000-7000-8000-000000000001' },
      {
        onSnapshot: (s) => snapshots.push(s),
        onEvent: (e) => events.push(e),
        onStatusChange: (st) => statuses.push(st),
      },
    );

    await vi.advanceTimersByTimeAsync(0);

    stream1.push(
      `event: snapshot\ndata: ${JSON.stringify(
        makeTotemSnapshot(10, '2026-12-12T12:00:03.000Z'),
      )}\n\n`,
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(snapshots).toHaveLength(1);
    expect(transport.getClockOffsetMs()).toBe(3000);
    expect(statuses).toContain('connected');

    // seq <= 10 must be discarded
    stream1.push(
      `event: unit_config_updated\ndata: ${JSON.stringify({
        type: 'unit_config_updated',
        seq: 9,
        server_now: '2026-12-12T12:00:04.000Z',
        data: {
          recepcao_aberta: false,
          fonte_extra_grande_padrao: false,
          impressao_termica: false,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
      })}\n\n`,
    );
    stream1.push(
      `event: unit_config_updated\ndata: ${JSON.stringify({
        type: 'unit_config_updated',
        seq: 10,
        server_now: '2026-12-12T12:00:04.500Z',
        data: {
          recepcao_aberta: false,
          fonte_extra_grande_padrao: false,
          impressao_termica: false,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
      })}\n\n`,
    );
    // seq 11 must be delivered
    stream1.push(
      `event: unit_config_updated\ndata: ${JSON.stringify({
        type: 'unit_config_updated',
        seq: 11,
        server_now: '2026-12-12T12:00:05.000Z',
        data: {
          recepcao_aberta: false,
          fonte_extra_grande_padrao: true,
          impressao_termica: false,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
      })}\n\n`,
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(events).toHaveLength(1);
    expect(events[0]?.seq).toBe(11);

    // Drop stream1 -> reconnect -> snapshot with last_seq = 15
    stream1.close();
    await vi.advanceTimersByTimeAsync(500);

    stream2.push(
      `event: snapshot\ndata: ${JSON.stringify(
        makeTotemSnapshot(15, '2026-12-12T12:00:08.000Z'),
      )}\n\n`,
    );
    stream2.push(
      `event: unit_config_updated\ndata: ${JSON.stringify({
        type: 'unit_config_updated',
        seq: 14,
        server_now: '2026-12-12T12:00:08.000Z',
        data: {
          recepcao_aberta: true,
          fonte_extra_grande_padrao: false,
          impressao_termica: false,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
      })}\n\n`,
    );
    stream2.push(
      `event: unit_config_updated\ndata: ${JSON.stringify({
        type: 'unit_config_updated',
        seq: 16,
        server_now: '2026-12-12T12:00:09.000Z',
        data: {
          recepcao_aberta: true,
          fonte_extra_grande_padrao: false,
          impressao_termica: true,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
      })}\n\n`,
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(snapshots).toHaveLength(2);
    expect(events).toHaveLength(2);
    expect(events[1]?.seq).toBe(16);

    sub.close();
    transport.dispose();
  });

  it('applies exponential backoff on SSE failures and respects silence timeout vs heartbeats', async () => {
    const stream1 = createControlledSseStream();
    const stream2 = createControlledSseStream();
    let attempt = 0;

    const fetchMock = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response(stream1.stream, { status: 200 });
      }
      if (attempt <= 3) {
        throw new TypeError('Network failure');
      }
      return new Response(stream2.stream, { status: 200 });
    });

    const statuses: TransportConnectionStatus[] = [];
    const transport = new ApiRealtimeTransport({
      fetchImpl: fetchMock as unknown as typeof fetch,
      backoffInitialMs: 1000,
      backoffMaxMs: 4000,
      silenceTimeoutMs: 30_000,
      onStatusChange: (s) => statuses.push(s),
    });

    const sub = transport.connect(
      'totem',
      { unidade_id: '01950000-0000-7000-8000-000000000001' },
      {
        onSnapshot: () => {},
        onEvent: () => {},
      },
    );

    await vi.advanceTimersByTimeAsync(0);
    stream1.push(
      `event: snapshot\ndata: ${JSON.stringify(
        makeTotemSnapshot(1, '2026-12-12T12:00:00.000Z'),
      )}\n\n`,
    );
    await vi.advanceTimersByTimeAsync(0);

    // Heartbeat comment at 20s keeps stream alive past 30s
    await vi.advanceTimersByTimeAsync(20_000);
    stream1.push(': heartbeat\n\n');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(attempt).toBe(1);

    // 30s silence from last heartbeat triggers reconnect (attempt 2 after 1000ms backoff)
    await vi.advanceTimersByTimeAsync(15_000);
    expect(statuses).toContain('reconnecting');
    expect(attempt).toBe(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(attempt).toBe(2);

    // Attempt 2 failed -> backoff 2000ms -> attempt 3
    await vi.advanceTimersByTimeAsync(1999);
    expect(attempt).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempt).toBe(3);

    // Attempt 3 failed -> backoff 4000ms -> attempt 4 succeeds
    await vi.advanceTimersByTimeAsync(3999);
    expect(attempt).toBe(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempt).toBe(4);

    stream2.push(
      `event: snapshot\ndata: ${JSON.stringify(
        makeTotemSnapshot(2, '2026-12-12T12:01:00.000Z'),
      )}\n\n`,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses[statuses.length - 1]).toBe('connected');

    sub.close();
    transport.dispose();
  });

  it('transitions immediately to revoked on device_revoked SSE event and stops heartbeat/reconnect', async () => {
    const stream = createControlledSseStream();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/stream/')) {
        return new Response(stream.stream, { status: 200 });
      }
      return new Response(
        JSON.stringify({
          data: { ok: true, ultimo_heartbeat_em: '2026-12-12T12:00:20.000Z' },
          server_now: '2026-12-12T12:00:20.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const statuses: TransportConnectionStatus[] = [];
    const onDeviceRevoked = vi.fn();
    const transport = new ApiRealtimeTransport({
      fetchImpl: fetchMock as unknown as typeof fetch,
      onStatusChange: (s) => statuses.push(s),
      onDeviceRevoked,
    });

    transport.startDeviceHeartbeat('1.0.0');
    const sub = transport.connect(
      'totem',
      { unidade_id: '01950000-0000-7000-8000-000000000001' },
      { onSnapshot: () => {}, onEvent: () => {} },
    );

    await vi.advanceTimersByTimeAsync(0);
    stream.push(
      `event: snapshot\ndata: ${JSON.stringify(
        makeTotemSnapshot(5, '2026-12-12T12:00:00.000Z'),
      )}\n\n`,
    );
    await vi.advanceTimersByTimeAsync(DEVICE_HEARTBEAT_INTERVAL_MS);

    const callsBeforeRevoke = fetchMock.mock.calls.length;
    expect(callsBeforeRevoke).toBeGreaterThanOrEqual(2);

    stream.push(
      `event: device_revoked\ndata: ${JSON.stringify({
        type: 'device_revoked',
        seq: 6,
        server_now: '2026-12-12T12:00:21.000Z',
        data: { dispositivo_id: '01950000-0000-7000-8000-000000000099' },
      })}\n\n`,
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(statuses[statuses.length - 1]).toBe('revoked');
    expect(onDeviceRevoked).toHaveBeenCalledWith(
      '01950000-0000-7000-8000-000000000099',
    );

    // Advancing timers must not trigger SSE reconnect or further heartbeats
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock.mock.calls.length).toBe(callsBeforeRevoke);

    sub.close();
    transport.dispose();
  });

  it('sends automatic Idempotency-Key on critical mutations, preserves key on transient retry, and handles DEVICE_REVOKED REST error', async () => {
    let callIndex = 0;
    const seenKeys: string[] = [];

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      callIndex += 1;
      const headers = new Headers(init?.headers);
      const key = headers.get('Idempotency-Key');
      if (key) seenKeys.push(key);

      if (callIndex === 1) {
        throw new TypeError('Transient network drop');
      }
      if (callIndex === 2) {
        return new Response(
          JSON.stringify({
            data: { passagem: { id: 'p1' } },
            server_now: '2026-12-12T12:00:10.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          error: {
            code: 'DEVICE_REVOKED',
            message: 'Dispositivo revogado',
            request_id: 'req-1',
          },
          server_now: '2026-12-12T12:00:11.000Z',
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      );
    });

    let keyCounter = 0;
    const onDeviceRevoked = vi.fn();
    const statuses: TransportConnectionStatus[] = [];

    const transport = new ApiRealtimeTransport({
      fetchImpl: fetchMock as unknown as typeof fetch,
      generateIdempotencyKey: () => `idem-${++keyCounter}`,
      onDeviceRevoked,
      onStatusChange: (s) => statuses.push(s),
    });

    const result = await transport.concluirPassagem(
      '01950000-0000-7000-8000-000000000001',
      '01950000-0000-7000-8000-000000000010',
    );
    expect(result.passagem.id).toBe('p1');
    expect(seenKeys).toEqual(['idem-1', 'idem-1']);
    expect(transport.getClockOffsetMs()).toBe(10_000);

    await expect(
      transport.pularPassagem(
        '01950000-0000-7000-8000-000000000001',
        '01950000-0000-7000-8000-000000000010',
      ),
    ).rejects.toBeInstanceOf(ApiTransportError);

    expect(seenKeys[2]).toBe('idem-2');
    expect(onDeviceRevoked).toHaveBeenCalledTimes(1);
    expect(statuses[statuses.length - 1]).toBe('revoked');

    transport.dispose();
  });

  it('retries once on 401 UNAUTHORIZED when onUnauthorized supplies a fresh token, skips retry on PIN_INVALID/DEVICE_REVOKED, and stops SSE reconnect loop on 403', async () => {
    let token = 'stale-token';
    const onUnauthorized = vi.fn(async (failedToken: string | null) => {
      if (failedToken === 'stale-token') {
        token = 'fresh-token';
        return 'fresh-token';
      }
      return null;
    });
    const onAuthError = vi.fn();

    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');

      if (urlStr.endsWith('/recepcao')) {
        if (auth === 'Bearer stale-token') {
          return new Response(
            JSON.stringify({
              error: {
                code: 'UNAUTHORIZED',
                message: 'Sessão expirada ou revogada',
                request_id: 'req-401',
              },
              server_now: '2026-12-12T12:00:00.000Z',
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            data: { unidade: { id: 'u1', recepcao_aberta: true } },
            server_now: '2026-12-12T12:00:01.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (urlStr.includes('/entrar-pin')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'PIN_INVALID',
              message: 'PIN incorreto',
              request_id: 'req-pin',
              details: { tentativas_restantes: 4 },
            },
            server_now: '2026-12-12T12:00:02.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (urlStr.includes('/stream/station')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'FORBIDDEN',
              message: 'Tipo de dispositivo não autorizado para esta rota',
              request_id: 'req-403',
            },
            server_now: '2026-12-12T12:00:03.000Z',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch: ${urlStr}`);
    });

    const transport = new ApiRealtimeTransport({
      getAccessToken: () => token,
      fetchImpl: fetchMock as unknown as typeof fetch,
      onUnauthorized,
      onAuthError,
      backoffInitialMs: 50,
    });

    const toggled = await transport.toggleRecepcao('u1', true);
    expect(toggled.unidade.recepcao_aberta).toBe(true);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledWith('stale-token');

    await expect(
      transport.entrarPinMesa('u1', 'm1', { pin: '9999', confirmar_assumir: false }),
    ).rejects.toMatchObject({ code: 'PIN_INVALID' });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    const sub = transport.connect(
      'station',
      { unidade_id: 'u1' },
      { onSnapshot: vi.fn(), onEvent: vi.fn() },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(onAuthError).toHaveBeenCalledWith({
      status: 403,
      code: 'FORBIDDEN',
      message: 'Tipo de dispositivo não autorizado para esta rota',
    });

    const callsAfter403 = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock.mock.calls.length).toBe(callsAfter403);

    sub.close();
    transport.dispose();
  });
});

class InMemoryBroadcastBus {
  private readonly channels = new Map<string, Set<InMemoryChannel>>();

  createChannel = (name: string): BroadcastChannel => {
    const channel = new InMemoryChannel(name, this);
    let set = this.channels.get(name);
    if (!set) {
      set = new Set();
      this.channels.set(name, set);
    }
    set.add(channel);
    return channel as unknown as BroadcastChannel;
  };

  dispatch(name: string, sender: InMemoryChannel, data: unknown): void {
    const set = this.channels.get(name);
    if (!set) return;
    for (const peer of set) {
      if (peer !== sender && !peer.closed) {
        peer.emitMessage(new MessageEvent('message', { data }));
      }
    }
  }

  remove(name: string, channel: InMemoryChannel): void {
    this.channels.get(name)?.delete(channel);
  }
}

class InMemoryChannel {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  private readonly listeners = new Set<(ev: MessageEvent) => void>();
  closed = false;

  constructor(
    readonly name: string,
    private readonly bus: InMemoryBroadcastBus,
  ) {}

  addEventListener(type: string, listener: (ev: MessageEvent) => void): void {
    if (type === 'message') {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type: string, listener: (ev: MessageEvent) => void): void {
    if (type === 'message') {
      this.listeners.delete(listener);
    }
  }

  emitMessage(ev: MessageEvent): void {
    if (this.onmessage) {
      this.onmessage(ev);
    }
    for (const listener of this.listeners) {
      listener(ev);
    }
  }

  postMessage(data: unknown): void {
    if (!this.closed) {
      this.bus.dispatch(this.name, this, data);
    }
  }

  close(): void {
    this.closed = true;
    this.listeners.clear();
    this.bus.remove(this.name, this);
  }
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('LocalDemoTransport', () => {
  it('runs domain state transitions offline, persists to localStorage, and syncs across tabs via BroadcastChannel', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const storage = createMemoryStorage();
    const bus = new InMemoryBroadcastBus();
    const createdChannels: string[] = [];

    const channelFactory = (name: string) => {
      createdChannels.push(name);
      return bus.createChannel(name);
    };

    const tabA = new LocalDemoTransport({
      storage,
      broadcastChannelFactory: channelFactory,
    });
    const tabB = new LocalDemoTransport({
      storage,
      broadcastChannelFactory: channelFactory,
    });

    expect(createdChannels).toEqual([
      DEMO_BROADCAST_CHANNEL,
      DEMO_BROADCAST_CHANNEL,
    ]);

    const tabBStationSnapshots: StationStreamSnapshot[] = [];
    const tabBNocSnapshots: NocStreamSnapshot[] = [];

    const unidadeId = tabA.getUnidadeId();
    const subStationB = tabB.connect(
      'station',
      { unidade_id: unidadeId },
      {
        onSnapshot: (s) => tabBStationSnapshots.push(s),
        onEvent: () => {},
      },
    );
    const subNocB = tabB.connect(
      'noc',
      { unidade_id: unidadeId },
      {
        onSnapshot: (s) => tabBNocSnapshots.push(s),
        onEvent: () => {},
      },
    );

    expect(tabBStationSnapshots).toHaveLength(1);
    const initialWaitingCount = tabBStationSnapshots[0]!.passagens_ativas.filter(
      (p) => p.estado === 'esperando',
    ).length;

    // Emit test ticket on Tab A -> Tab B receives updated snapshot via BroadcastChannel
    const emitted = await tabA.emitirSenhaTeste();
    expect(emitted.senha.codigo).toMatch(/^[A-Z]{1,2}-\d{3}$/);
    expect(storage.getItem(DEMO_STORAGE_KEY)).not.toBeNull();
    expect(tabBStationSnapshots.length).toBeGreaterThanOrEqual(2);

    const afterEmitWaitingCount = tabBStationSnapshots[
      tabBStationSnapshots.length - 1
    ]!.passagens_ativas.filter((p) => p.estado === 'esperando').length;
    expect(afterEmitWaitingCount).toBe(initialWaitingCount + 1);

    // Desk action on Tab A propagates to Tab B
    const openMesa = tabBStationSnapshots[0]!.mesas.find((m) => m.status === 'aberta')!;
    const called = await tabA.chamarProximo(unidadeId, openMesa.id);
    expect(called.passagem.estado).toBe('em_atendimento');

    const latestNoc = tabBNocSnapshots[tabBNocSnapshots.length - 1]!;
    expect(latestNoc.kpis_expediente.em_atendimento).toBeGreaterThanOrEqual(1);

    // Switch template and reset scenario on Tab A -> Tab B syncs immediately
    await tabA.trocarTemplateDemo('varejo');
    const afterTemplate = tabBStationSnapshots[tabBStationSnapshots.length - 1]!;
    expect(afterTemplate.etapas.some((e) => e.rotulo_mesa === 'Balcao')).toBe(true);

    await tabA.resetarCenario('saude');
    const afterReset = tabBStationSnapshots[tabBStationSnapshots.length - 1]!;
    expect(afterReset.etapas.some((e) => e.rotulo_mesa === 'Consultorio')).toBe(true);

    expect(fetchSpy).not.toHaveBeenCalled();

    subStationB.close();
    subNocB.close();
    tabA.dispose();
    tabB.dispose();
    fetchSpy.mockRestore();
  });

  it('delivers onEvent updates, guards pausarMesa while serving, and enforces 5-attempt PIN lockout/destrave', async () => {
    const storage = createMemoryStorage();
    const bus = new InMemoryBroadcastBus();
    const demo = new LocalDemoTransport({
      storage,
      broadcastChannelFactory: bus.createChannel,
    });

    const unidadeId = demo.getUnidadeId();
    const stationEvents: StationStreamEvent[] = [];
    let latestSnapshot!: StationStreamSnapshot;

    const sub = demo.connect(
      'station',
      { unidade_id: unidadeId },
      {
        onSnapshot: (s) => {
          latestSnapshot = s;
        },
        onEvent: (e) => {
          stationEvents.push(e);
        },
      },
    );

    const openMesa = latestSnapshot.mesas.find((m) => m.status === 'aberta')!;
    await demo.emitirSenhaTeste();
    expect(stationEvents.some((e) => e.type === 'passagem_created')).toBe(true);

    await demo.chamarProximo(unidadeId, openMesa.id);
    expect(stationEvents.some((e) => e.type === 'passagem_updated')).toBe(true);

    // Pausing while serving an active Passagem must throw PASSAGEM_INVALID_STATE
    await expect(demo.pausarMesa(unidadeId, openMesa.id)).rejects.toMatchObject({
      code: 'PASSAGEM_INVALID_STATE',
    });

    await demo.concluirPassagem(unidadeId, openMesa.id);
    const paused = await demo.pausarMesa(unidadeId, openMesa.id);
    expect(paused.mesa.status).toBe('pausa');

    // 4 invalid PIN attempts -> PIN_INVALID; 5th -> DESK_PIN_LOCKED
    for (let i = 0; i < 4; i++) {
      await expect(
        demo.entrarPinMesa(unidadeId, openMesa.id, {
          pin: '9999',
          confirmar_assumir: true,
        }),
      ).rejects.toMatchObject({ code: 'PIN_INVALID' });
    }
    await expect(
      demo.entrarPinMesa(unidadeId, openMesa.id, {
        pin: '9999',
        confirmar_assumir: true,
      }),
    ).rejects.toMatchObject({ code: 'DESK_PIN_LOCKED' });

    const unlocked = await demo.destravarPinMesa(unidadeId, openMesa.id);
    expect(unlocked.mesa.pin_tentativas_falhas).toBe(0);
    expect(unlocked.mesa.pin_bloqueada_ate).toBeNull();

    const entered = await demo.entrarPinMesa(unidadeId, openMesa.id, {
      pin: '2580',
      confirmar_assumir: true,
    });
    expect(entered.mesa.status).toBe('aberta');

    sub.close();
    demo.dispose();
  });

  it('preserves concluded calls in tv snapshot ultimas_chamadas (up to 6) and excludes pulada', async () => {
    const storage = createMemoryStorage();
    const bus = new InMemoryBroadcastBus();
    const demo = new LocalDemoTransport({
      storage,
      broadcastChannelFactory: bus.createChannel,
    });
    const unidadeId = demo.getUnidadeId();

    let stationSnap!: StationStreamSnapshot;
    const subStation = demo.connect(
      'station',
      { unidade_id: unidadeId },
      {
        onSnapshot: (s) => {
          stationSnap = s;
        },
        onEvent: () => {},
      },
    );

    const openMesas = stationSnap.mesas.filter((m) => m.status === 'aberta');
    const targetMesa = openMesas[0]!;
    for (const m of openMesas) {
      if (
        stationSnap.passagens_ativas.some(
          (p) => p.mesa_id === m.id && p.estado === 'em_atendimento',
        )
      ) {
        await demo.concluirPassagem(unidadeId, m.id);
      }
    }

    // Call & conclude 1, call & skip 1, then call 1 active
    const c1 = await demo.chamarProximo(unidadeId, targetMesa.id);
    await demo.concluirPassagem(unidadeId, targetMesa.id);

    const c2 = await demo.chamarProximo(unidadeId, targetMesa.id);
    await demo.pularPassagem(unidadeId, targetMesa.id);

    const c3 = await demo.chamarProximo(unidadeId, targetMesa.id);

    let tvSnap!: TvStreamSnapshot;
    const subTv = demo.connect(
      'tv',
      { unidade_id: unidadeId },
      {
        onSnapshot: (s) => {
          tvSnap = s;
        },
        onEvent: () => {},
      },
    );

    const codes = tvSnap.ultimas_chamadas.map((c) => c.codigo);
    expect(codes).toContain(c3.passagem.codigo);
    expect(codes).toContain(c1.passagem.codigo);
    expect(codes).not.toContain(c2.passagem.codigo);

    subTv.close();
    subStation.close();
    demo.dispose();
  });
});

describe('HTTP/1.1 6-connection pool & cross-tab SSE hub', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T11:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createHttp1PoolFetch(maxSockets = 6) {
    let activeSockets = 0;
    const pendingQueue: Array<() => void> = [];
    const activeStreamControllers = new Map<string, ReadableStreamDefaultController<Uint8Array>>();
    const encoder = new TextEncoder();
    let seqCounter = 1;

    const fetchImpl = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
      return new Promise<Response>((resolve, reject) => {
        const tryAcquire = () => {
          if (init.signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          if (activeSockets >= maxSockets) {
            pendingQueue.push(tryAcquire);
            return;
          }
          activeSockets += 1;
          const url = typeof input === 'string' ? input : input.toString();
          let released = false;
          const release = () => {
            if (released) return;
            released = true;
            activeSockets -= 1;
            const next = pendingQueue.shift();
            if (next) next();
          };

          if (url.includes('/stream/')) {
            const streamKey = url;
            const stream = new ReadableStream<Uint8Array>({
              start(controller) {
                activeStreamControllers.set(streamKey, controller);
                const snapshot = url.includes('/stream/totem')
                  ? makeTotemSnapshot(seqCounter++, '2026-12-14T11:00:00.000Z')
                  : url.includes('/stream/tv')
                    ? ({
                        ultimas_chamadas: [],
                        midia_tv: false,
                        video_propaganda_url: null,
                        voz_sintetizada: true,
                        modo_privacidade_lgpd: true,
                        recepcao_aberta: true,
                        last_seq: 10,
                        server_now: '2026-12-14T11:00:00.000Z',
                      } satisfies TvStreamSnapshot)
                    : {
                        last_seq: seqCounter++,
                        server_now: '2026-12-14T11:00:00.000Z',
                      };
                controller.enqueue(
                  encoder.encode(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`),
                );
                init.signal?.addEventListener(
                  'abort',
                  () => {
                    activeStreamControllers.delete(streamKey);
                    try {
                      controller.close();
                    } catch {
                      // already closed
                    }
                    release();
                  },
                  { once: true },
                );
              },
              cancel() {
                activeStreamControllers.delete(streamKey);
                release();
              },
            });
            resolve(
              new Response(stream, {
                status: 200,
                headers: { 'Content-Type': 'text/event-stream' },
              }),
            );
            return;
          }

          if (url.includes('/dispositivos/heartbeat')) {
            release();
            resolve(
              new Response(
                JSON.stringify({
                  data: { ok: true, ultimo_heartbeat_em: '2026-12-14T11:00:01.000Z' },
                  server_now: '2026-12-14T11:00:01.000Z',
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              ),
            );
            return;
          }

          release();
          resolve(
            new Response(
              JSON.stringify({
                data: {
                  senha: { codigo: 'G-001' },
                  passagem: { id: 'p-1' },
                  codigo_verificador: '2345',
                  token_publico: 'tok-1',
                  url_acompanhamento: '/s/tok-1',
                },
                server_now: '2026-12-14T11:00:01.000Z',
              }),
              { status: 201, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        };
        tryAcquire();
      });
    });

    return {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      fetchMock: fetchImpl,
      getActiveSockets: () => activeSockets,
      getQueuedCount: () => pendingQueue.length,
      pushStreamEvent(urlFragment: string, eventName: string, data: unknown) {
        for (const [url, ctrl] of activeStreamControllers.entries()) {
          if (url.includes(urlFragment)) {
            ctrl.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`));
          }
        }
      },
    };
  }

  it('deduplicates identical SSE streams across tabs and lets emitirSenha complete without HTTP/1.1 starvation', async () => {
    const bus = new InMemoryBroadcastBus();
    const pool = createHttp1PoolFetch(6);
    const tabs = [
      { stream: 'totem' as const, tabId: 'tab-totem-1' },
      { stream: 'totem' as const, tabId: 'tab-totem-2' },
      { stream: 'totem' as const, tabId: 'tab-totem-3' },
      { stream: 'tv' as const, tabId: 'tab-tv-1' },
      { stream: 'noc' as const, tabId: 'tab-noc-1' },
      { stream: 'station' as const, tabId: 'tab-station-1' },
    ];

    const hubs = tabs.map(
      (t) =>
        new SseTabHub({
          tabId: t.tabId,
          channelFactory: (name) => bus.createChannel(name) as unknown as SseHubChannel,
          isHttp1: true,
          electionWaitMs: 10,
        }),
    );
    const transports = hubs.map(
      (tabHub) =>
        new ApiRealtimeTransport({
          fetchImpl: pool.fetchImpl,
          tabHub,
        }),
    );

    const totemSnapshots: TotemStreamSnapshot[][] = [[], [], []];
    const totemEvents: TotemStreamEvent[][] = [[], [], []];

    const subs = tabs.map((t, i) =>
      transports[i]!.connect(
        t.stream,
        { unidade_id: 'u1' },
        {
          onSnapshot: (snap) => {
            if (i < 3) totemSnapshots[i]!.push(snap as TotemStreamSnapshot);
          },
          onEvent: (ev) => {
            if (i < 3) totemEvents[i]!.push(ev as TotemStreamEvent);
          },
        },
      ),
    );

    await vi.advanceTimersByTimeAsync(30);

    // 3 totem tabs share 1 socket + tv + noc + station = 4 open sockets (2 sockets free for REST)
    expect(pool.getActiveSockets()).toBe(4);
    expect(totemSnapshots[0]).toHaveLength(1);
    expect(totemSnapshots[1]).toHaveLength(1);
    expect(totemSnapshots[2]).toHaveLength(1);

    // Live SSE event reaches all 3 totem tabs via BroadcastChannel
    pool.pushStreamEvent('/stream/totem', 'unit_config_updated', {
      type: 'unit_config_updated',
      seq: 99,
      server_now: '2026-12-14T11:00:05.000Z',
      data: {
        recepcao_aberta: false,
        fonte_extra_grande_padrao: false,
        impressao_termica: false,
        dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
      },
    });
    await vi.advanceTimersByTimeAsync(10);

    expect(totemEvents[0]).toHaveLength(1);
    expect(totemEvents[1]).toHaveLength(1);
    expect(totemEvents[2]).toHaveLength(1);

    // REST mutation completes immediately without waiting on HTTP/1.1 connection pool
    const issued = await transports[0]!.emitirSenha('u1', { fila_id: 'f1' });
    expect(issued.senha.codigo).toBe('G-001');
    expect(pool.getQueuedCount()).toBe(0);

    subs.forEach((s) => s.close());
    transports.forEach((t) => t.dispose());
    hubs.forEach((h) => h.dispose());
  });

  it('aborts active SSE streams synchronously on beforeunload/pagehide and hands leadership to surviving tab', async () => {
    const bus = new InMemoryBroadcastBus();
    const pool = createHttp1PoolFetch(6);

    const hub1 = new SseTabHub({
      tabId: 'tab-1',
      channelFactory: (name) => bus.createChannel(name) as unknown as SseHubChannel,
      isHttp1: true,
      electionWaitMs: 10,
    });
    const hub2 = new SseTabHub({
      tabId: 'tab-2',
      channelFactory: (name) => bus.createChannel(name) as unknown as SseHubChannel,
      isHttp1: true,
      electionWaitMs: 10,
    });

    const t1 = new ApiRealtimeTransport({ fetchImpl: pool.fetchImpl, tabHub: hub1 });
    const t2 = new ApiRealtimeTransport({
      fetchImpl: pool.fetchImpl,
      tabHub: hub2,
      listenPageLifecycle: false,
    });

    const snap2: TotemStreamSnapshot[] = [];
    const sub1 = t1.connect(
      'totem',
      { unidade_id: 'u1' },
      { onSnapshot: () => {}, onEvent: () => {} },
    );
    await vi.advanceTimersByTimeAsync(20);
    expect(pool.getActiveSockets()).toBe(1);

    const sub2 = t2.connect(
      'totem',
      { unidade_id: 'u1' },
      { onSnapshot: (s) => snap2.push(s), onEvent: () => {} },
    );
    await vi.advanceTimersByTimeAsync(20);
    expect(pool.getActiveSockets()).toBe(1);

    const callsBeforeUnload = pool.fetchMock.mock.calls.length;
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(20);

    // Tab 1 released its socket synchronously without scheduling a reconnect; Tab 2 promoted to leader
    expect(pool.getActiveSockets()).toBe(1);
    expect(pool.fetchMock.mock.calls.length).toBe(callsBeforeUnload + 1);
    expect(snap2.length).toBeGreaterThanOrEqual(1);

    sub1.close();
    sub2.close();
    t1.dispose();
    t2.dispose();
    hub1.dispose();
    hub2.dispose();
  });

  it('caps active SSE sockets at MAX_HTTP1_SSE_SLOTS (4) across >4 distinct streams and resumes hidden tab when visible', async () => {
    const bus = new InMemoryBroadcastBus();
    const pool = createHttp1PoolFetch(6);
    const visibilities = [true, true, true, false, false, false];

    const streams = [
      { stream: 'tv' as const, params: { unidade_id: 'u1' } },
      { stream: 'totem' as const, params: { unidade_id: 'u1' } },
      { stream: 'station' as const, params: { unidade_id: 'u1' } },
      { stream: 'noc' as const, params: { unidade_id: 'u1' } },
      { stream: 'ticket' as const, params: { token: 'tok-a' } },
      { stream: 'ticket' as const, params: { token: 'tok-b' } },
    ];

    const hubs = streams.map(
      (_s, idx) =>
        new SseTabHub({
          tabId: `distinct-${idx}`,
          channelFactory: (name) => bus.createChannel(name) as unknown as SseHubChannel,
          isHttp1: true,
          electionWaitMs: 10,
          isVisible: () => visibilities[idx] ?? true,
        }),
    );
    const transports = hubs.map(
      (tabHub) => new ApiRealtimeTransport({ fetchImpl: pool.fetchImpl, tabHub }),
    );
    const sixthSnapshots: unknown[] = [];

    const subs = streams.map((s, idx) =>
      transports[idx]!.connect(s.stream as 'totem', s.params as { unidade_id: 'u1' }, {
        onSnapshot: (snap) => {
          if (idx === 5) sixthSnapshots.push(snap);
        },
        onEvent: () => {},
      }),
    );

    await vi.advanceTimersByTimeAsync(50);

    // Must never exceed MAX_HTTP1_SSE_SLOTS (4), leaving >= 2 sockets free for REST
    expect(pool.getActiveSockets()).toBeLessThanOrEqual(MAX_HTTP1_SSE_SLOTS);
    const issued = await transports[1]!.emitirSenha('u1', { fila_id: 'f1' });
    expect(issued.senha.codigo).toBe('G-001');

    // Bring hidden 6th tab to foreground -> evicts a lower-priority hidden tab and receives snapshot
    visibilities[5] = true;
    hubs[5]!.notifyVisibilityChange(true);
    await vi.advanceTimersByTimeAsync(50);

    expect(pool.getActiveSockets()).toBeLessThanOrEqual(MAX_HTTP1_SSE_SLOTS);
    expect(sixthSnapshots.length).toBeGreaterThanOrEqual(1);

    subs.forEach((s) => s.close());
    transports.forEach((t) => t.dispose());
    hubs.forEach((h) => h.dispose());
  });

  it('deduplicates device heartbeat POSTs across tabs sharing storage', async () => {
    const storage = createMemoryStorage();
    const pool = createHttp1PoolFetch(6);
    const t1 = new ApiRealtimeTransport({
      fetchImpl: pool.fetchImpl,
      tabHub: false,
      storage,
      heartbeatIntervalMs: 20_000,
    });
    const t2 = new ApiRealtimeTransport({
      fetchImpl: pool.fetchImpl,
      tabHub: false,
      storage,
      heartbeatIntervalMs: 20_000,
    });

    t1.startDeviceHeartbeat('1.0.0');
    t2.startDeviceHeartbeat('1.0.0');

    await vi.advanceTimersByTimeAsync(20_000);
    const hbCalls = pool.fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/dispositivos/heartbeat'),
    );
    expect(hbCalls).toHaveLength(1);

    t1.dispose();
    t2.dispose();
  });

  it('keeps sending device heartbeats when the stored dedup timestamp is in the future', async () => {
    const storage = createMemoryStorage();
    const pool = createHttp1PoolFetch(6);
    // Simulates a wall clock that went backwards after the last heartbeat was stored
    // (NTP correction or manual change): the dedup guard must not silence heartbeats.
    storage.setItem(
      'qflow:last-device-heartbeat-ms',
      String(Date.now() + 60 * 60 * 1000),
    );
    const transport = new ApiRealtimeTransport({
      fetchImpl: pool.fetchImpl,
      tabHub: false,
      storage,
      heartbeatIntervalMs: 20_000,
    });

    transport.startDeviceHeartbeat('1.0.0');

    await vi.advanceTimersByTimeAsync(20_000);
    const hbCalls = pool.fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/dispositivos/heartbeat'),
    );
    expect(hbCalls).toHaveLength(1);

    transport.dispose();
  });

  it('folds live tv call_announced, call_recalled, and unit_config_updated events into cached SseTabHub snapshot for joining tabs', async () => {
    const bus = new InMemoryBroadcastBus();
    const pool = createHttp1PoolFetch(6);
    const hub1 = new SseTabHub({
      tabId: 'tv-tab-1',
      channelFactory: (name) => bus.createChannel(name) as unknown as SseHubChannel,
      isHttp1: true,
      electionWaitMs: 10,
    });
    const hub2 = new SseTabHub({
      tabId: 'tv-tab-2',
      channelFactory: (name) => bus.createChannel(name) as unknown as SseHubChannel,
      isHttp1: true,
      electionWaitMs: 10,
    });

    const t1 = new ApiRealtimeTransport({ fetchImpl: pool.fetchImpl, tabHub: hub1 });
    const t2 = new ApiRealtimeTransport({ fetchImpl: pool.fetchImpl, tabHub: hub2 });

    const tab1Snapshots: TvStreamSnapshot[] = [];
    const tab2Snapshots: TvStreamSnapshot[] = [];
    const tab2Events: unknown[] = [];

    const sub1 = t1.connect(
      'tv',
      { unidade_id: 'u1' },
      {
        onSnapshot: (s) => tab1Snapshots.push(s),
        onEvent: () => {},
      },
    );
    await vi.advanceTimersByTimeAsync(20);
    expect(tab1Snapshots).toHaveLength(1);
    expect(tab1Snapshots[0]!.ultimas_chamadas).toEqual([]);

    const makeCallItem = (id: string, codigo: string, total = 1): TvChamadaItem => ({
      passagem_id: id,
      codigo,
      fila_nome: null,
      destino_nome: null,
      mesa_nome: 'Guichê 01',
      rotulo_mesa: 'Guichê',
      cor_swatch: 'emerald',
      chamada_em: '2026-12-14T11:00:05.000Z',
      total_chamadas: total,
    });

    pool.pushStreamEvent('/stream/tv', 'call_announced', {
      type: 'call_announced',
      seq: 11,
      server_now: '2026-12-14T11:00:05.000Z',
      data: makeCallItem('p-1', 'G-001'),
    });
    pool.pushStreamEvent('/stream/tv', 'call_announced', {
      type: 'call_announced',
      seq: 12,
      server_now: '2026-12-14T11:00:08.000Z',
      data: makeCallItem('p-2', 'E-001'),
    });
    pool.pushStreamEvent('/stream/tv', 'call_recalled', {
      type: 'call_recalled',
      seq: 13,
      server_now: '2026-12-14T11:00:10.000Z',
      data: makeCallItem('p-1', 'G-001', 2),
    });
    pool.pushStreamEvent('/stream/tv', 'unit_config_updated', {
      type: 'unit_config_updated',
      seq: 14,
      server_now: '2026-12-14T11:00:12.000Z',
      data: {
        midia_tv: true,
        video_propaganda_url: 'https://cdn.example.com/video.mp4',
        voz_sintetizada: false,
        modo_privacidade_lgpd: false,
        recepcao_aberta: false,
      },
    });
    await vi.advanceTimersByTimeAsync(10);

    const sub2 = t2.connect(
      'tv',
      { unidade_id: 'u1' },
      {
        onSnapshot: (s) => tab2Snapshots.push(s),
        onEvent: (ev) => tab2Events.push(ev),
      },
    );
    await vi.advanceTimersByTimeAsync(20);

    expect(tab2Snapshots).toHaveLength(1);
    const snap2 = tab2Snapshots[0]!;
    expect(snap2.last_seq).toBe(14);
    expect(snap2.ultimas_chamadas.map((c) => c.codigo)).toEqual(['G-001', 'E-001']);
    expect(snap2.ultimas_chamadas[0]!.total_chamadas).toBe(2);
    expect(snap2.midia_tv).toBe(true);
    expect(snap2.recepcao_aberta).toBe(false);
    // Joining tab receives folded snapshot only — no duplicate event replay
    expect(tab2Events).toHaveLength(0);

    sub1.close();
    sub2.close();
    t1.dispose();
    t2.dispose();
    hub1.dispose();
    hub2.dispose();
  });
});


