import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  QFLOW_LOCALES,
  TEMPLATE_NICHO_KEYS,
  getNicheTemplate,
  type QFlowLocale,
} from '@qflow/domain';
import { i18n, setQFlowLocale } from '../src/i18n/index.js';
import DemoRoute from '../src/routes/demo.js';
import { buildDemoSeedState } from '../src/transports/demo-seed.js';
import {
  DEMO_BROADCAST_CHANNEL,
  DEMO_STORAGE_KEY,
  LocalDemoTransport,
} from '../src/transports/local-demo-transport.js';

const FIXED_NOW_MS = Date.parse('2026-12-13T16:30:00.000Z');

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

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: width,
  });
  fireEvent(window, new Event('resize'));
}

const EXPECTED_UI_COPY: Record<
  QFlowLocale,
  {
    readonly pageTitle: string;
    readonly viewModeAria: string;
    readonly splitTab: string;
    readonly badge: string;
    readonly emitBtn: string;
    readonly resetBtn: string;
    readonly q1Title: string;
    readonly q2Title: string;
    readonly q3Title: string;
    readonly q4Title: string;
    readonly expandLabel: string;
    readonly seedUnitName: string;
  }
> = {
  en: {
    pageTitle: 'Demo Mode — QFlow',
    viewModeAria: 'View mode',
    splitTab: 'Split-Screen',
    badge: 'Local demo mode',
    emitBtn: 'Issue test ticket',
    resetBtn: 'Reset scenario',
    q1Title: 'Kiosk & mobile',
    q2Title: 'Counter panel',
    q3Title: 'TV & NOC',
    q4Title: 'Administration',
    expandLabel: 'Expand',
    seedUnitName: 'Demo Location (Medical Clinic & Lab)',
  },
  'pt-BR': {
    pageTitle: 'Modo Demonstração — QFlow',
    viewModeAria: 'Modo de visualização',
    splitTab: 'Split-Screen',
    badge: 'Modo demonstração local',
    emitBtn: 'Emitir senha de teste',
    resetBtn: 'Resetar cenário',
    q1Title: 'Totem e celular',
    q2Title: 'Painel da mesa',
    q3Title: 'TV e NOC',
    q4Title: 'Administração',
    expandLabel: 'Expandir',
    seedUnitName: 'Unidade Demo (Clinica Medica & Laboratorio)',
  },
  es: {
    pageTitle: 'Modo Demostración — QFlow',
    viewModeAria: 'Modo de visualización',
    splitTab: 'Pantalla dividida',
    badge: 'Modo demostración local',
    emitBtn: 'Emitir turno de prueba',
    resetBtn: 'Restablecer escenario',
    q1Title: 'Tótem y móvil',
    q2Title: 'Panel de puesto',
    q3Title: 'Pantalla y NOC',
    q4Title: 'Administración',
    expandLabel: 'Expandir',
    seedUnitName: 'Sede Demo (Clínica Médica y Laboratorio)',
  },
  'zh-CN': {
    pageTitle: '演示模式 — QFlow',
    viewModeAria: '视图模式',
    splitTab: '分屏视图',
    badge: '本地演示模式',
    emitBtn: '发放测试号码',
    resetBtn: '重置场景',
    q1Title: '取号机与手机',
    q2Title: '窗口工作台',
    q3Title: '大屏与监控中心',
    q4Title: '管理后台',
    expandLabel: '展开',
    seedUnitName: '演示门店（综合诊所与检验中心）',
  },
};

beforeAll(async () => {
  await i18n.loadNamespaces(['demo', 'totem', 'celular', 'mesa', 'tv', 'noc', 'admin']);
});

beforeEach(() => {
  window.localStorage?.removeItem(DEMO_STORAGE_KEY);
  setViewportWidth(1440);
});

afterEach(() => {
  cleanup();
  window.localStorage?.removeItem(DEMO_STORAGE_KEY);
  vi.restoreAllMocks();
});

describe('Demo Seed i18n (4 idiomas × 3 templates)', () => {
  it('defaults to pt-BR when locale is omitted (backward compatibility)', () => {
    const seed = buildDemoSeedState('saude', FIXED_NOW_MS);
    expect(seed.unidade.locale).toBe('pt-BR');
    expect(seed.unidade.nome).toBe('Unidade Demo (Clinica Medica & Laboratorio)');
    expect(seed.dispositivos[0]?.apelido).toBe('Totem Entrada Principal');
  });

  it.each(QFLOW_LOCALES)(
    'generates localized seed state across all 3 templates for locale "%s"',
    (locale) => {
      for (const templateKey of TEMPLATE_NICHO_KEYS) {
        const seed = buildDemoSeedState(templateKey, FIXED_NOW_MS, locale);
        const tpl = getNicheTemplate(templateKey, locale);

        expect(seed.unidade.locale).toBe(locale);
        expect(seed.unidade.nome).toContain(tpl.nome);
        expect(seed.domainState.etapas[0]?.nome).toBe(tpl.etapas[0]?.nome);
        expect(seed.domainState.filas[0]?.nome).toBe(tpl.filas_iniciais[0]?.nome);
        expect(seed.domainState.destinos[0]?.nome).toBe(
          tpl.etapas[0]?.destinos[0]?.nome,
        );
        expect(seed.domainState.senhas).toHaveLength(12);
        expect(seed.domainState.mesas).toHaveLength(5);

        if (locale !== 'pt-BR') {
          expect(seed.unidade.nome).not.toContain('Unidade Demo');
          expect(seed.unidade.horario_funcionamento).not.toContain('Segunda a Sexta');
          expect(seed.dispositivos[0]?.apelido).not.toBe('Totem Entrada Principal');
        }
      }
    },
  );
});

describe('Demo CLDR Pluralization', () => {
  it('formats zero count naturally in all 4 locales (no "0 senha" in pt-BR)', async () => {
    const expectations: Record<QFlowLocale, [string, string, string]> = {
      en: ['No tickets', '1 ticket', '12 tickets'],
      'pt-BR': ['Nenhuma senha', '1 senha', '12 senhas'],
      es: ['Ningún turno', '1 turno', '12 turnos'],
      'zh-CN': ['暂无号码', '1 个号码', '12 个号码'],
    };

    for (const locale of QFLOW_LOCALES) {
      await setQFlowLocale(locale, { persist: false, namespaces: ['demo'] });
      expect(i18n.t('demo:ticketCount', { count: 0 })).toBe(expectations[locale][0]);
      expect(i18n.t('demo:ticketCount', { count: 1 })).toBe(expectations[locale][1]);
      expect(i18n.t('demo:ticketCount', { count: 12 })).toBe(expectations[locale][2]);
    }
  });
});

describe('LocalDemoTransport BroadcastChannel Locale Sync', () => {
  it('propagates locale changes and localized seed across open tabs', async () => {
    const storageA = createMemoryStorage();
    const storageB = createMemoryStorage();
    const bus = new TestBroadcastBus();
    const channelFactory = (name: string) => bus.createChannel(name);

    const seenChannels: string[] = [];
    const trackedFactory = (name: string) => {
      seenChannels.push(name);
      return channelFactory(name);
    };

    const tabA = new LocalDemoTransport({
      storage: storageA,
      broadcastChannelFactory: trackedFactory,
      nowFn: () => FIXED_NOW_MS,
      initialLocale: 'pt-BR',
    });
    const tabB = new LocalDemoTransport({
      storage: storageB,
      broadcastChannelFactory: trackedFactory,
      nowFn: () => FIXED_NOW_MS,
      initialLocale: 'pt-BR',
    });

    expect(seenChannels).toEqual([DEMO_BROADCAST_CHANNEL, DEMO_BROADCAST_CHANNEL]);

    const observedLocalesB: QFlowLocale[] = [];
    const unsubLocaleB = tabB.subscribeDemoLocale((loc) => {
      observedLocalesB.push(loc);
    });

    await tabA.trocarIdiomaDemo('es');

    expect(tabA.getLocale()).toBe('es');
    expect(tabB.getLocale()).toBe('es');
    expect(observedLocalesB).toContain('es');
    expect(tabB.getUnidade().nome).toBe(EXPECTED_UI_COPY.es.seedUnitName);

    // Switching template preserves the active locale across tabs
    await tabA.trocarTemplateDemo('varejo');
    expect(tabB.getLocale()).toBe('es');
    expect(tabB.getUnidade().nome).toContain(getNicheTemplate('varejo', 'es').nome);

    // Pure locale sync message without reseed updates Tab B locale too
    await tabA.trocarIdiomaDemo('zh-CN', { reseed: false });
    expect(tabB.getLocale()).toBe('zh-CN');
    expect(observedLocalesB).toContain('zh-CN');

    unsubLocaleB();
    tabA.dispose();
    tabB.dispose();
  });
});

describe('/demo Split-Screen 2x2 i18n UI', () => {
  it.each(QFLOW_LOCALES)(
    'renders topbar, 2x2 quadrants, and seed copy in "%s"',
    async (locale) => {
      const copy = EXPECTED_UI_COPY[locale];
      await setQFlowLocale(locale, {
        persist: false,
        namespaces: ['demo', 'totem', 'celular', 'mesa', 'tv', 'noc', 'admin'],
      });

      render(
        <MemoryRouter initialEntries={['/demo']}>
          <DemoRoute />
        </MemoryRouter>,
      );

      const modeTablist = await screen.findByRole('tablist', {
        name: copy.viewModeAria,
      });
      expect(within(modeTablist).getByRole('tab', { name: copy.splitTab })).toBeInTheDocument();
      expect(screen.getByText(copy.badge)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: copy.emitBtn })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: copy.resetBtn })).toBeInTheDocument();

      const q1 = screen.getByTestId('demo-quadrant-visao1');
      const q2 = screen.getByTestId('demo-quadrant-visao2');
      const q3 = screen.getByTestId('demo-quadrant-visao3');
      const q4 = screen.getByTestId('demo-quadrant-visao4');

      expect(within(q1).getByRole('heading', { name: copy.q1Title })).toBeInTheDocument();
      expect(within(q2).getByRole('heading', { name: copy.q2Title })).toBeInTheDocument();
      expect(within(q3).getByRole('heading', { name: copy.q3Title })).toBeInTheDocument();
      expect(within(q4).getAllByRole('heading', { name: copy.q4Title }).length).toBeGreaterThanOrEqual(1);

      for (const q of [q1, q2, q3, q4]) {
        expect(within(q).getByRole('button', { name: new RegExp(copy.expandLabel) })).toBeInTheDocument();
      }

      await waitFor(() => {
        expect(screen.getAllByText(new RegExp(copy.seedUnitName.replace(/[()]/g, '\\$&'))).length).toBeGreaterThanOrEqual(1);
      });

      expect(document.documentElement.lang).toBe(locale);
      expect(document.title).toBe(copy.pageTitle);
    },
  );

  it('consumes ?lang= URL hint from institutional site over previous localStorage state', async () => {
    // Seed existing localStorage with pt-BR state
    const existingSeed = buildDemoSeedState('saude', FIXED_NOW_MS, 'pt-BR');
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(existingSeed));

    render(
      <MemoryRouter initialEntries={['/demo?lang=es']}>
        <DemoRoute />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(document.documentElement.lang).toBe('es');
      expect(screen.getByText(EXPECTED_UI_COPY.es.badge)).toBeInTheDocument();
      expect(
        screen.getAllByText(
          new RegExp(EXPECTED_UI_COPY.es.seedUnitName.replace(/[()]/g, '\\$&')),
        ).length,
      ).toBeGreaterThanOrEqual(1);
    });
  });

  it('switches all 4 Split-Screen quadrants immediately via LanguageSelector and broadcasts locale', async () => {
    const originalBroadcastChannel = globalThis.BroadcastChannel;
    const bus = new TestBroadcastBus();
    const peerChannel = bus.createChannel(DEMO_BROADCAST_CHANNEL);
    const peerMessages: unknown[] = [];
    peerChannel.onmessage = (ev: MessageEvent) => {
      peerMessages.push(ev.data);
    };

    Object.defineProperty(globalThis, 'BroadcastChannel', {
      configurable: true,
      writable: true,
      value: class MockBroadcastChannel {
        onmessage: ((ev: MessageEvent) => void) | null = null;
        private readonly inner: BroadcastChannel;
        constructor(name: string) {
          this.inner = bus.createChannel(name);
          this.inner.onmessage = (ev) => this.onmessage?.(ev);
        }
        postMessage(data: unknown) {
          this.inner.postMessage(data);
        }
        close() {
          this.inner.close();
        }
      },
    });

    try {
      render(
        <MemoryRouter initialEntries={['/demo']}>
          <DemoRoute />
        </MemoryRouter>,
      );

      const selector = (await screen.findAllByTestId('language-selector'))[0]!;
      fireEvent.change(selector, { target: { value: 'zh-CN' } });

      await waitFor(() => {
        expect(document.documentElement.lang).toBe('zh-CN');
        expect(screen.getByText(EXPECTED_UI_COPY['zh-CN'].badge)).toBeInTheDocument();
        expect(
          screen.getByRole('button', { name: EXPECTED_UI_COPY['zh-CN'].emitBtn }),
        ).toBeInTheDocument();
        expect(
          screen.getAllByText(/演示门店（综合诊所与检验中心）/).length,
        ).toBeGreaterThanOrEqual(1);
      });

      expect(
        peerMessages.some(
          (msg) =>
            typeof msg === 'object' &&
            msg !== null &&
            (msg as { type?: string; locale?: string }).type === 'locale_sync' &&
            (msg as { type?: string; locale?: string }).locale === 'zh-CN',
        ),
      ).toBe(true);
    } finally {
      peerChannel.close();
      Object.defineProperty(globalThis, 'BroadcastChannel', {
        configurable: true,
        writable: true,
        value: originalBroadcastChannel,
      });
    }
  });
});
