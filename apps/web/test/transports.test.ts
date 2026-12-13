import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  NocStreamSnapshot,
  StationStreamEvent,
  StationStreamSnapshot,
  TotemStreamEvent,
  TotemStreamSnapshot,
  TransportConnectionStatus,
} from '@qflow/contracts';
import { ServerClockOffset } from '../src/transports/clock-offset.js';
import {
  ApiRealtimeTransport,
  ApiTransportError,
  DEVICE_HEARTBEAT_INTERVAL_MS,
} from '../src/transports/api-realtime-transport.js';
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
      if (peer !== sender && !peer.closed && peer.onmessage) {
        peer.onmessage(new MessageEvent('message', { data }));
      }
    }
  }

  remove(name: string, channel: InMemoryChannel): void {
    this.channels.get(name)?.delete(channel);
  }
}

class InMemoryChannel {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  closed = false;

  constructor(
    readonly name: string,
    private readonly bus: InMemoryBroadcastBus,
  ) {}

  postMessage(data: unknown): void {
    if (!this.closed) {
      this.bus.dispatch(this.name, this, data);
    }
  }

  close(): void {
    this.closed = true;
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
});

