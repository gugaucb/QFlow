import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../src/i18n/index.js';

beforeAll(async () => {
  await i18n.loadNamespaces(['demo', 'totem', 'celular', 'mesa', 'tv', 'noc', 'admin']);
});
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type {
  NocStreamSnapshot,
  StationStreamSnapshot,
  TvStreamEvent,
  TvStreamSnapshot,
} from '@qflow/contracts';
import { CODIGO_SEGURO_ALFABETO, TEMPLATE_NICHO_KEYS } from '@qflow/domain';
import DemoRoute from '../src/routes/demo.js';
import { buildDemoSeedState } from '../src/transports/demo-seed.js';
import {
  DEMO_BROADCAST_CHANNEL,
  DEMO_STORAGE_KEY,
  LocalDemoTransport,
} from '../src/transports/local-demo-transport.js';

const FIXED_NOW_MS = Date.parse('2026-12-13T16:30:00.000Z');

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: width,
  });
  fireEvent(window, new Event('resize'));
}

beforeEach(() => {
  window.localStorage?.removeItem(DEMO_STORAGE_KEY);
  setViewportWidth(1440);
});

afterEach(() => {
  cleanup();
  window.localStorage?.removeItem(DEMO_STORAGE_KEY);
  vi.restoreAllMocks();
});

describe('Demo Seed Determinístico (12 senhas, 5 mesas, 6h)', () => {
  it.each(TEMPLATE_NICHO_KEYS)(
    'generates deterministic 12 senhas, 5 mesas (4 abertas + 1 pausa) and 6h history for template "%s"',
    (templateKey) => {
      const seedA = buildDemoSeedState(templateKey, FIXED_NOW_MS);
      const seedB = buildDemoSeedState(templateKey, FIXED_NOW_MS);

      expect(seedA).toEqual(seedB);

      // 12 senhas with valid safe 4-char verifier codes and unique public tokens
      expect(seedA.domainState.senhas).toHaveLength(12);
      const seenTokens = new Set<string>();
      for (const senha of seedA.domainState.senhas) {
        const meta = seedA.senhasMetaById[senha.id];
        expect(meta).toBeDefined();
        expect(meta!.codigo_verificador).toHaveLength(4);
        for (const ch of meta!.codigo_verificador) {
          expect(CODIGO_SEGURO_ALFABETO).toContain(ch);
        }
        expect(seenTokens.has(meta!.token_publico)).toBe(false);
        seenTokens.add(meta!.token_publico);
      }

      // 5 mesas: 4 abertas + 1 em pausa
      expect(seedA.domainState.mesas).toHaveLength(5);
      expect(seedA.domainState.mesas.filter((m) => m.status === 'aberta')).toHaveLength(4);
      expect(seedA.domainState.mesas.filter((m) => m.status === 'pausa')).toHaveLength(1);

      // 6 hours coherent history relative to nowMs
      const sixHoursAgoMs = FIXED_NOW_MS - 6 * 3_600_000;
      expect(seedA.domainState.expediente.aberto_em).toBe(
        new Date(sixHoursAgoMs).toISOString(),
      );
      const distinctHours = new Set<number>();
      for (const senha of seedA.domainState.senhas) {
        const emittedMs = Date.parse(senha.emitida_em);
        expect(emittedMs).toBeGreaterThanOrEqual(sixHoursAgoMs);
        expect(emittedMs).toBeLessThanOrEqual(FIXED_NOW_MS);
        distinctHours.add(new Date(emittedMs).getUTCHours());
      }
      expect(distinctHours.size).toBeGreaterThanOrEqual(5);

      // Realistic mix of passagens states (concluida, em_atendimento, pulada, esperando)
      const passagens = seedA.domainState.passagens;
      expect(passagens.some((p) => p.estado === 'concluida')).toBe(true);
      expect(passagens.some((p) => p.estado === 'em_atendimento')).toBe(true);
      expect(passagens.some((p) => p.estado === 'pulada')).toBe(true);
      expect(passagens.some((p) => p.estado === 'esperando')).toBe(true);

      // At least 1 waiting passagem exceeding SLA (e.g. E Senha > 10m)
      const esperandoAbove10m = passagens.some(
        (p) =>
          p.estado === 'esperando' &&
          FIXED_NOW_MS - Date.parse(p.entrada_em) >= 10 * 60_000,
      );
      expect(esperandoAbove10m).toBe(true);

      // Multi-etapa templates include Etapa 2+ mesas and forwarded passagens
      if (templateKey !== 'direto') {
        const etapa2Ids = new Set(
          seedA.domainState.etapas.filter((e) => e.ordem >= 2).map((e) => e.id),
        );
        expect(
          seedA.domainState.mesas.some((m) => etapa2Ids.has(m.etapa_id)),
        ).toBe(true);
        expect(passagens.some((p) => p.ordem >= 2)).toBe(true);
      }
    },
  );

  it('computes data_operacional using unit timezone (America/Sao_Paulo) rather than UTC', () => {
    // 2026-12-14T01:30:00Z is 22:30 BRT on 2026-12-13
    const lateEveningBrt = Date.parse('2026-12-14T01:30:00.000Z');
    const seed = buildDemoSeedState('saude', lateEveningBrt);
    expect(seed.domainState.expediente.data_operacional).toBe('2026-12-13');
  });
});

class TestBroadcastBus {
  private readonly channels = new Map<string, Set<TestChannel>>();

  createChannel = (name: string): BroadcastChannel => {
    const channel = new TestChannel(name, this);
    let set = this.channels.get(name);
    if (!set) {
      set = new Set();
      this.channels.set(name, set);
    }
    set.add(channel);
    return channel as unknown as BroadcastChannel;
  };

  dispatch(name: string, sender: TestChannel, data: unknown): void {
    const set = this.channels.get(name);
    if (!set) return;
    for (const peer of set) {
      if (peer !== sender && !peer.closed && peer.onmessage) {
        peer.onmessage(new MessageEvent('message', { data }));
      }
    }
  }

  remove(name: string, channel: TestChannel): void {
    this.channels.get(name)?.delete(channel);
  }
}

class TestChannel {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  closed = false;

  constructor(
    readonly name: string,
    private readonly bus: TestBroadcastBus,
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

describe('LocalDemoTransport Multi-Tab Sync, Offline AdminApi & Zero Auto-Bot', () => {
  it('syncs emitirSenhaTeste, resetarCenario, and offline Admin mutations via BroadcastChannel(qflow-demo-v1) without fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const storage = createMemoryStorage();
    const bus = new TestBroadcastBus();
    const seenChannels: string[] = [];

    const channelFactory = (name: string) => {
      seenChannels.push(name);
      return bus.createChannel(name);
    };

    const tabA = new LocalDemoTransport({
      storage,
      broadcastChannelFactory: channelFactory,
      nowFn: () => FIXED_NOW_MS,
    });
    const tabB = new LocalDemoTransport({
      storage,
      broadcastChannelFactory: channelFactory,
      nowFn: () => FIXED_NOW_MS,
    });

    expect(seenChannels).toEqual([DEMO_BROADCAST_CHANNEL, DEMO_BROADCAST_CHANNEL]);

    const tabBStations: StationStreamSnapshot[] = [];
    const tabBNocs: NocStreamSnapshot[] = [];
    let tabBStateChanges = 0;

    const subStationB = tabB.connect(
      'station',
      { unidade_id: tabB.getUnidadeId() },
      {
        onSnapshot: (s) => tabBStations.push(s),
        onEvent: () => {},
      },
    );
    const subNocB = tabB.connect(
      'noc',
      { unidade_id: tabB.getUnidadeId() },
      {
        onSnapshot: (s) => tabBNocs.push(s),
        onEvent: () => {},
      },
    );
    const unsubDemoB = tabB.subscribeDemoState(() => {
      tabBStateChanges += 1;
    });

    expect(tabBStations[0]!.passagens_ativas.length).toBeGreaterThanOrEqual(5);
    expect(tabBNocs[0]!.dispositivos_status.length).toBe(4);

    // Emit test Senha on Tab A -> syncs to Tab B
    const emitted = await tabA.emitirSenhaTeste();
    expect(emitted.codigo_verificador).toHaveLength(4);
    for (const ch of emitted.codigo_verificador) {
      expect(CODIGO_SEGURO_ALFABETO).toContain(ch);
    }
    expect(tabBStateChanges).toBeGreaterThanOrEqual(1);
    expect(
      tabBStations[tabBStations.length - 1]!.passagens_ativas.some(
        (p) => p.codigo === emitted.senha.codigo,
      ),
    ).toBe(true);

    // Live chamarProximo on Tab A delivers call_announced to TV stream on both Tab A and Tab B with seq > last_seq
    const tabATvSnapshots: TvStreamSnapshot[] = [];
    const tabATvEvents: TvStreamEvent[] = [];
    const tabBTvSnapshots: TvStreamSnapshot[] = [];
    const tabBTvEvents: TvStreamEvent[] = [];
    const subTvA = tabA.connect(
      'tv',
      { unidade_id: tabA.getUnidadeId() },
      {
        onSnapshot: (s) => tabATvSnapshots.push(s),
        onEvent: (e) => tabATvEvents.push(e),
      },
    );
    const subTvB = tabB.connect(
      'tv',
      { unidade_id: tabB.getUnidadeId() },
      {
        onSnapshot: (s) => tabBTvSnapshots.push(s),
        onEvent: (e) => tabBTvEvents.push(e),
      },
    );
    const openMesa = tabBStations[0]!.mesas.find((m) => m.status === 'aberta')!;
    const called = await tabA.chamarProximo(tabA.getUnidadeId(), openMesa.id);
    expect(tabATvSnapshots).toHaveLength(1);
    expect(tabBTvSnapshots).toHaveLength(1);
    const annA = tabATvEvents.find((e) => e.type === 'call_announced');
    const annB = tabBTvEvents.find((e) => e.type === 'call_announced');
    expect(annA).toBeDefined();
    expect(annB).toBeDefined();
    expect(annA!.seq).toBeGreaterThan(tabATvSnapshots[0]!.last_seq);
    expect(annB!.seq).toBeGreaterThan(tabBTvSnapshots[0]!.last_seq);
    if (annB?.type === 'call_announced') {
      expect(annB.data.codigo).toBe(called.passagem.codigo);
    }
    subTvA.close();
    subTvB.close();

    // Offline Admin API mutation on Tab A -> syncs to Tab B
    const adminApiA = tabA.createDemoAdminApi();
    const createdQueue = await adminApiA.criarFila(tabA.getUnidadeId(), {
      nome: 'Retorno Rápido',
      prefixo: 'RT',
      peso: 1,
      sla_minutos: 12,
      encaminha_por_padrao: false,
      descricao_curta: 'Retorno em até 15 dias',
      icone: 'Users',
      cor_swatch: 'violet',
    });
    expect(createdQueue.fila.prefixo).toBe('RT');
    expect(
      tabBStations[tabBStations.length - 1]!.filas.some((f) => f.prefixo === 'RT'),
    ).toBe(true);

    const rtSenha = await tabA.emitirSenhaTeste(createdQueue.fila.id);
    expect(rtSenha.senha.codigo).toBe('RT-001');

    const csv = await adminApiA.exportarCsvAuditoria(tabA.getUnidadeId(), {
      de: '2026-12-13',
      ate: '2026-12-13',
    });
    expect(csv.content).toContain('RT-001');

    // Reset scenario on Tab A -> Tab B returns cleanly to 12 seed senhas (custom RT queue removed)
    await tabA.resetarCenario('saude');
    const afterReset = tabBStations[tabBStations.length - 1]!;
    expect(afterReset.filas.some((f) => f.prefixo === 'RT')).toBe(false);
    expect(tabB.getDemoSenhasSummary()).toHaveLength(12);

    expect(fetchSpy).not.toHaveBeenCalled();

    unsubDemoB();
    subStationB.close();
    subNocB.close();
    tabA.dispose();
    tabB.dispose();
    fetchSpy.mockRestore();
  });

  it('never emits automatic background Senhas over elapsed time', async () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();
    const bus = new TestBroadcastBus();
    const demo = new LocalDemoTransport({
      storage,
      broadcastChannelFactory: bus.createChannel,
      nowFn: () => FIXED_NOW_MS,
    });

    const initialCount = demo.getDemoSenhasSummary().length;
    expect(initialCount).toBe(12);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(demo.getDemoSenhasSummary()).toHaveLength(12);

    demo.dispose();
    vi.useRealTimers();
  });
});

describe('/demo Topbar & Split-Screen 2x2 UI', () => {
  it('renders single-line topbar, 2x2 grid (>=1280px), NOC Fluxo|Graficos, TV muted default, Totem->Celular shortcut, and zero fetch calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    render(
      <MemoryRouter initialEntries={['/demo']}>
        <DemoRoute />
      </MemoryRouter>,
    );

    // Topbar controls
    const modeTablist = await screen.findByRole('tablist', {
      name: 'Modo de visualização',
    });
    const modeTabs = within(modeTablist).getAllByRole('tab');
    expect(modeTabs.map((t) => t.textContent)).toEqual([
      'Split-Screen',
      'Totem / Celular',
      'Painel da Mesa',
      'TV / NOC',
      'Admin',
    ]);
    expect(screen.getByText('Modo demonstração local')).toBeInTheDocument();
    expect(screen.getByLabelText('Template de nicho')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Emitir senha de teste/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Resetar cenário/i }),
    ).toBeInTheDocument();

    // 2x2 Split-Screen quadrants with independent scroll and @container
    const splitGrid = screen.getByTestId('demo-split-grid');
    expect(splitGrid.className).toContain('grid-cols-2');
    expect(splitGrid.className).toContain('grid-rows-2');

    const q1 = screen.getByTestId('demo-quadrant-visao1');
    const q2 = screen.getByTestId('demo-quadrant-visao2');
    const q3 = screen.getByTestId('demo-quadrant-visao3');
    const q4 = screen.getByTestId('demo-quadrant-visao4');

    for (const q of [q1, q2, q3, q4]) {
      expect(q.querySelector('.\\@container')).not.toBeNull();
      expect(q.querySelector('.overflow-y-auto')).not.toBeNull();
      expect(within(q).getByRole('button', { name: /Expandir/i })).toBeInTheDocument();
    }

    // Visão 3 starts in NOC Gerencial with compact Fluxo | Gráficos toggle
    expect(within(q3).getByRole('heading', { name: 'NOC gerencial' })).toBeInTheDocument();
    const nocSectionTabs = within(q3).getByRole('tablist', { name: 'Seção do NOC' });
    expect(within(q3).getByTestId('noc-flow-svg')).toBeInTheDocument();
    fireEvent.click(within(nocSectionTabs).getByRole('tab', { name: 'Gráficos' }));
    expect(within(q3).getByTestId('noc-chart-hourly')).toBeInTheDocument();

    // Switch Visão 3 to TV de Salão -> starts muted by default
    const v3Toggle = within(q3).getByRole('tablist', { name: 'Modo da Visão 3' });
    fireEvent.click(within(v3Toggle).getByRole('tab', { name: 'TV de Salão' }));
    const unmuteBtn = await within(q3).findByRole('button', { name: 'Ativar som' });
    expect(unmuteBtn).toHaveAttribute('aria-pressed', 'true');

    // Visão 1: emit Senha in Totem -> click post-emission shortcut to open Celular
    const v1Toggle = within(q1).getByRole('tablist', { name: 'Modo da Visão 1' });
    expect(within(v1Toggle).getByRole('tab', { name: 'Totem' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const queueCardE = await within(q1).findByTestId('totem-queue-card-E');
    fireEvent.click(queueCardE);
    const issuedCodeEl = await within(q1).findByTestId('totem-issued-code');
    const issuedCode = issuedCodeEl.textContent?.trim() ?? '';
    expect(issuedCode).toMatch(/^[A-Z]{1,2}-\d{3}$/);

    const followShortcut = within(q1).getByRole('button', {
      name: /Acompanhar no celular/i,
    });
    fireEvent.click(followShortcut);

    await waitFor(() => {
      expect(within(v1Toggle).getByRole('tab', { name: 'Celular' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(within(q1).getByText(issuedCode)).toBeInTheDocument();
    });

    // Expand Visão 4 (Admin) to full screen, then switch back to Split-Screen
    fireEvent.click(within(q4).getByRole('button', { name: /Expandir/i }));
    expect(screen.queryByTestId('demo-split-grid')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Painel administrativo' }),
    ).toBeInTheDocument();

    fireEvent.click(within(modeTablist).getByRole('tab', { name: 'Split-Screen' }));
    expect(screen.getByTestId('demo-split-grid')).toBeInTheDocument();

    // Visão 2: switch mesa and switch to Entrada por PIN (re-query q2 after returning to Split-Screen)
    const q2After = screen.getByTestId('demo-quadrant-visao2');
    const mesaSelect = within(q2After).getByLabelText('Mesa em demonstração');
    fireEvent.change(mesaSelect, { target: { value: '__pin__' } });
    expect(
      await within(q2After).findByText(/Digite seu PIN de 4 dígitos/i),
    ).toBeInTheDocument();

    // Template switching updates unit configuration across quadrants
    fireEvent.change(screen.getByLabelText('Template de nicho'), {
      target: { value: 'varejo' },
    });
    await waitFor(() => {
      expect(
        screen.getAllByText(/Unidade Demo \(Varejo/i).length,
      ).toBeGreaterThanOrEqual(1);
    });

    // Manual "+ Emitir senha de teste" & "Resetar cenário" work offline
    fireEvent.click(screen.getByRole('button', { name: /Emitir senha de teste/i }));
    fireEvent.click(screen.getByRole('button', { name: /Resetar cenário/i }));

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('switches automatically to single-tab full-screen mode below 1280px', async () => {
    setViewportWidth(1024);

    render(
      <MemoryRouter initialEntries={['/demo']}>
        <DemoRoute />
      </MemoryRouter>,
    );

    const modeTablist = await screen.findByRole('tablist', {
      name: 'Modo de visualização',
    });
    const modeTabs = within(modeTablist).getAllByRole('tab');
    expect(modeTabs.map((t) => t.textContent)).toEqual([
      'Totem / Celular',
      'Painel da Mesa',
      'TV / NOC',
      'Admin',
    ]);
    expect(screen.queryByTestId('demo-split-grid')).toBeNull();
  });
});
