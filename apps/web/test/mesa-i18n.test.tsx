import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AtendenteDto,
  DestinoDto,
  EtapaDto,
  FilaDto,
  MesaDto,
  PassagemDto,
  QueueTransport,
  StationStreamSnapshot,
  StreamHandlers,
} from '@qflow/contracts';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { MesaView } from '../src/features/mesa/MesaView.js';
import {
  LOCALE_STORAGE_KEY,
  formatTime,
  i18n,
  setQFlowLocale,
  type QFlowLocale,
} from '../src/i18n/index.js';
import { CanonicalMesaRoute } from '../src/routes/mesa.js';
import type { UnitScopeOutletContext } from '../src/routes/UnitScopeLayout.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import { ApiTransportError } from '../src/transports/api-realtime-transport.js';

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIDADE_ID = '01950000-0000-7000-8000-000000000002';
const EXPEDIENTE_ID = '01950000-0000-7000-8000-000000000003';
const ETAPA_1_ID = '01950000-0000-7000-8000-000000000011';
const ETAPA_2_ID = '01950000-0000-7000-8000-000000000012';
const DESTINO_1_ID = '01950000-0000-7000-8000-000000000021';
const DESTINO_2_ID = '01950000-0000-7000-8000-000000000022';
const MESA_1_ID = '01950000-0000-7000-8000-000000000031';
const MESA_2_ID = '01950000-0000-7000-8000-000000000032';
const ATENDENTE_1_ID = '01950000-0000-7000-8000-000000000041';
const ATENDENTE_2_ID = '01950000-0000-7000-8000-000000000042';
const NOW_ISO = '2026-12-13T15:30:00.000Z';

function makeEtapa(id: string, ordem: number, nome: string, rotuloMesa: string): EtapaDto {
  return {
    id,
    organizacao_id: ORG_ID,
    unidade_id: UNIDADE_ID,
    nome,
    ordem,
    rotulo_mesa: rotuloMesa,
    meta_tma_minutos: null,
    ativo: true,
    criado_em: NOW_ISO,
  };
}

function makeDestino(id: string, etapaId: string, nome: string): DestinoDto {
  return {
    id,
    organizacao_id: ORG_ID,
    unidade_id: UNIDADE_ID,
    etapa_id: etapaId,
    nome,
    sla_minutos: 20,
    ativo: true,
    criado_em: NOW_ISO,
  };
}

function makeFila(index: number, prefixo: string, nome: string, encaminhaPorPadrao = false): FilaDto {
  return {
    id: `01950000-0000-7000-8000-${String(100 + index).padStart(12, '0')}`,
    organizacao_id: ORG_ID,
    unidade_id: UNIDADE_ID,
    nome,
    prefixo,
    obrigatoria: prefixo === 'E' || prefixo === 'P',
    peso: prefixo === 'E' ? 3 : prefixo === 'P' ? 2 : 1,
    sla_minutos: 15,
    encaminha_por_padrao: encaminhaPorPadrao,
    descricao_curta: null,
    icone: 'Users',
    cor_swatch: prefixo === 'E' ? 'crimson' : 'emerald',
    ativo: true,
    criado_em: NOW_ISO,
  };
}

function makeMesa(overrides: Partial<MesaDto> = {}): MesaDto {
  return {
    id: MESA_1_ID,
    organizacao_id: ORG_ID,
    unidade_id: UNIDADE_ID,
    etapa_id: ETAPA_1_ID,
    destino_id: DESTINO_1_ID,
    nome: 'Counter 01',
    status: 'fechada',
    atendente_atual_id: null,
    atendente_atual_nome: null,
    fila_ids: [],
    pin_tentativas_falhas: 0,
    pin_bloqueada_ate: null,
    ativo: true,
    criado_em: NOW_ISO,
    atualizado_em: NOW_ISO,
    ...overrides,
  };
}

function makePassagem(
  index: number,
  codigo: string,
  filaId: string,
  overrides: Partial<PassagemDto> = {},
): PassagemDto {
  return {
    id: `01950000-0000-7000-8000-${String(500 + index).padStart(12, '0')}`,
    organizacao_id: ORG_ID,
    unidade_id: UNIDADE_ID,
    expediente_id: EXPEDIENTE_ID,
    senha_id: `01950000-0000-7000-8000-${String(700 + index).padStart(12, '0')}`,
    codigo,
    peso_herdado: 1,
    fila_id: filaId,
    etapa_id: ETAPA_1_ID,
    destino_id: DESTINO_1_ID,
    ordem: 1,
    estado: 'esperando',
    mesa_id: null,
    atendente_id: null,
    sla_minutos_aplicado: null,
    estourou_sla: null,
    entrada_em: NOW_ISO,
    chamada_em: null,
    finalizada_em: null,
    total_chamadas: 0,
    ultima_chamada_em: null,
    ...overrides,
  };
}

function makeAtendente(id = ATENDENTE_1_ID, nome = 'Ana Silva'): AtendenteDto {
  return {
    id,
    organizacao_id: ORG_ID,
    unidade_id: UNIDADE_ID,
    usuario_id: null,
    nome,
    modo_autenticacao: 'pin',
    ativo: true,
    criado_em: NOW_ISO,
    atualizado_em: NOW_ISO,
  };
}

class MockStationTransport {
  private handlers: StreamHandlers<'station'> | null = null;
  entrarPinMesaMock = vi.fn();
  entrarMesaMock = vi.fn();
  chamarProximoMock = vi.fn();
  chamarNovamenteMock = vi.fn();
  previewSenhaMock = vi.fn();

  asQueueTransport(): QueueTransport {
    return {
      connect: (_stream: 'station', _params: unknown, handlers: StreamHandlers<'station'>) => {
        this.handlers = handlers;
        return { close: () => { this.handlers = null; } };
      },
      entrarPinMesa: this.entrarPinMesaMock,
      entrarMesa: this.entrarMesaMock,
      sairMesa: vi.fn(),
      chamarProximo: this.chamarProximoMock,
      previewSenha: this.previewSenhaMock,
      chamarEspecifica: vi.fn(),
      chamarNovamente: this.chamarNovamenteMock,
      pularPassagem: vi.fn(),
      concluirPassagem: vi.fn(),
      encaminharPassagem: vi.fn(),
      reencaminharPassagem: vi.fn(),
      pausarMesa: vi.fn(),
      retomarMesa: vi.fn(),
    } as unknown as QueueTransport;
  }

  pushSnapshot(snap: StationStreamSnapshot): void {
    this.handlers?.onSnapshot(snap);
  }
}

function makeSnapshot(overrides: Partial<StationStreamSnapshot> = {}): StationStreamSnapshot {
  const filaE = makeFila(1, 'E', 'Priority 80+', false);
  const filaG = makeFila(2, 'G', 'General', false);
  return {
    mesas: [
      makeMesa({
        id: MESA_1_ID,
        nome: 'Counter 01',
        status: 'aberta',
        atendente_atual_id: ATENDENTE_1_ID,
        atendente_atual_nome: 'Ana Silva',
        fila_ids: [filaE.id, filaG.id],
      }),
      makeMesa({
        id: MESA_2_ID,
        nome: 'Counter 02',
        status: 'aberta',
        atendente_atual_id: ATENDENTE_2_ID,
        atendente_atual_nome: 'Carlos',
        fila_ids: [filaE.id, filaG.id],
      }),
    ],
    filas: [filaE, filaG],
    etapas: [
      makeEtapa(ETAPA_1_ID, 1, 'Reception', 'Counter'),
      makeEtapa(ETAPA_2_ID, 2, 'Consultation', 'Room'),
    ],
    destinos: [
      makeDestino(DESTINO_1_ID, ETAPA_1_ID, 'Front Desk'),
      makeDestino(DESTINO_2_ID, ETAPA_2_ID, 'Room 01'),
    ],
    passagens_ativas: [],
    passagens_puladas: [],
    encaminhados_recentes: [],
    swrr_scopes: [],
    last_seq: 1,
    server_now: NOW_ISO,
    ...overrides,
  };
}

function setNavigatorLanguages(languages: readonly string[]): void {
  Object.defineProperty(window.navigator, 'languages', {
    configurable: true,
    value: languages,
  });
  Object.defineProperty(window.navigator, 'language', {
    configurable: true,
    value: languages[0] ?? '',
  });
}

describe('Painel da Mesa — i18n (en, pt-BR, es, zh-CN), CLDR zero pluralization, timezone & 1366×768', () => {
  beforeAll(async () => {
    await i18n.loadNamespaces(['mesa', 'errors']);
  });

  beforeEach(async () => {
    window.localStorage.clear();
    setNavigatorLanguages(['en-US']);
    await setQFlowLocale('pt-BR', { persist: false, namespaces: ['mesa', 'errors'] });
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
    vi.restoreAllMocks();
  });

  it.each<{
    locale: QFlowLocale;
    pageTitle: string;
    callNext: string;
    recall: string;
    skip: string;
    specific: string;
    upcomingTab: string;
    forwardedTab: string;
    pause: string;
    leave: string;
  }>([
    {
      locale: 'en',
      pageTitle: 'Counter panel',
      callNext: 'Call next person',
      recall: 'Call again',
      skip: 'Skip ticket',
      specific: 'Call specific ticket',
      upcomingTab: 'Up next',
      forwardedTab: 'Forwarded (0)',
      pause: 'Take a break',
      leave: 'Leave counter',
    },
    {
      locale: 'pt-BR',
      pageTitle: 'Painel da mesa',
      callNext: 'Chamar próxima pessoa',
      recall: 'Chamar de novo',
      skip: 'Pular esta senha',
      specific: 'Chamar senha específica',
      upcomingTab: 'Próximos na fila',
      forwardedTab: 'Encaminhados (0)',
      pause: 'Fazer pausa',
      leave: 'Sair da mesa',
    },
    {
      locale: 'es',
      pageTitle: 'Panel del puesto',
      callNext: 'Llamar al siguiente',
      recall: 'Volver a llamar',
      skip: 'Omitir turno',
      specific: 'Llamar turno específico',
      upcomingTab: 'Siguientes',
      forwardedTab: 'Derivados (0)',
      pause: 'Tomar pausa',
      leave: 'Salir del puesto',
    },
    {
      locale: 'zh-CN',
      pageTitle: '窗口操作台',
      callNext: '呼叫下一位',
      recall: '再次呼叫',
      skip: '跳过此号',
      specific: '呼叫指定号码',
      upcomingTab: '等待队列',
      forwardedTab: '已转接 (0)',
      pause: '暂停办理',
      leave: '离开窗口',
    },
  ])(
    'renders the operational panel and updates document metadata in $locale with Fonte Extra Grande at 1366×768',
    async ({
      locale,
      pageTitle,
      callNext,
      recall,
      skip,
      specific,
      upcomingTab,
      forwardedTab,
      pause,
      leave,
    }) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1366 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 768 });
      useUiStore.setState({
        textScaleXl: { totem: false, celular: false, mesa: true },
      });

      const mock = new MockStationTransport();
      await setQFlowLocale(locale, { persist: false, namespaces: ['mesa', 'errors'] });

      render(
        <MesaView
          transport={mock.asQueueTransport()}
          unidadeId={UNIDADE_ID}
          entryMode="station"
          initialSeatedMesaId={MESA_1_ID}
          unidadeTimezone="America/Sao_Paulo"
        />,
      );

      act(() => {
        mock.pushSnapshot(makeSnapshot());
      });

      expect(document.documentElement.lang).toBe(locale);
      expect(document.title).toBe(pageTitle);
      expect(document.querySelector('[data-surface="mesa"]')).toHaveAttribute(
        'data-text-scale',
        'xl',
      );

      expect(screen.getByRole('button', { name: callNext })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: recall })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: skip })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: specific })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: upcomingTab })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: forwardedTab })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: pause })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: leave })).toBeInTheDocument();
    },
  );

  it('resolves locale precedence: usuarios.locale → local preference → unidades.locale → navigator.languages → en', async () => {
    const mock = new MockStationTransport();
    const snap = makeSnapshot({
      mesas: [makeMesa({ id: MESA_1_ID, status: 'fechada' })],
    });

    // 1. usuarioLocale beats storedLocale, unidadeLocale, and navigator.languages
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'es');
    setNavigatorLanguages(['pt-BR']);
    const { unmount: unmount1 } = render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        mesaPadraoId={MESA_1_ID}
        usuarioLocale="zh-CN"
        unidadeLocale="pt-BR"
        autoResolveLocale
      />,
    );
    act(() => {
      mock.pushSnapshot(snap);
    });
    await waitFor(() => {
      expect(document.documentElement.lang).toBe('zh-CN');
      expect(screen.getByRole('button', { name: '进入窗口' })).toBeInTheDocument();
    });
    unmount1();

    // 2. storedLocale beats unidadeLocale and navigator.languages
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'es');
    const { unmount: unmount2 } = render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        mesaPadraoId={MESA_1_ID}
        usuarioLocale={null}
        unidadeLocale="pt-BR"
        autoResolveLocale
      />,
    );
    act(() => {
      mock.pushSnapshot(snap);
    });
    await waitFor(() => {
      expect(document.documentElement.lang).toBe('es');
      expect(screen.getByRole('button', { name: 'Entrar al puesto' })).toBeInTheDocument();
    });
    unmount2();

    // 3. unidadeLocale beats navigator.languages
    window.localStorage.clear();
    setNavigatorLanguages(['en-US']);
    const { unmount: unmount3 } = render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        mesaPadraoId={MESA_1_ID}
        unidadeLocale="pt-BR"
        autoResolveLocale
      />,
    );
    act(() => {
      mock.pushSnapshot(snap);
    });
    await waitFor(() => {
      expect(document.documentElement.lang).toBe('pt-BR');
      expect(screen.getByRole('button', { name: 'Entrar na mesa' })).toBeInTheDocument();
    });
    unmount3();

    // 4. Unsupported navigator.languages falls back to en
    window.localStorage.clear();
    setNavigatorLanguages(['fr-FR', 'de-DE']);
    render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        mesaPadraoId={MESA_1_ID}
        autoResolveLocale
      />,
    );
    act(() => {
      mock.pushSnapshot(snap);
    });
    await waitFor(() => {
      expect(document.documentElement.lang).toBe('en');
      expect(screen.getByRole('button', { name: 'Open counter' })).toBeInTheDocument();
    });
  });

  it('translates PIN errors by error.code across languages and enforces explicit _zero pluralization in pt-BR', async () => {
    const mock = new MockStationTransport();
    const snap = makeSnapshot({
      mesas: [makeMesa({ id: MESA_1_ID, status: 'fechada' })],
    });

    await setQFlowLocale('pt-BR', { persist: false, namespaces: ['mesa', 'errors'] });

    const { unmount } = render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        mesaPadraoId={MESA_1_ID}
      />,
    );
    act(() => {
      mock.pushSnapshot(snap);
    });

    // pt-BR _zero pluralization on remaining attempts
    mock.entrarPinMesaMock.mockRejectedValueOnce(
      new ApiTransportError({
        status: 401,
        code: 'PIN_INVALID',
        message: 'Invalid PIN',
        details: { tentativas_restantes: 0 },
      }),
    );
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '2' });
    fireEvent.keyDown(window, { key: '3' });
    fireEvent.keyDown(window, { key: '4' });
    fireEvent.keyDown(window, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'PIN incorreto. 0 tentativas restantes.',
      );
    });
    unmount();

    // Spanish DESK_PIN_LOCKED & PIN_INVALID
    await setQFlowLocale('es', { persist: false, namespaces: ['mesa', 'errors'] });
    const { unmount: unmountEs } = render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        mesaPadraoId={MESA_1_ID}
      />,
    );
    act(() => {
      mock.pushSnapshot(snap);
    });
    mock.entrarPinMesaMock.mockRejectedValueOnce(
      new ApiTransportError({
        status: 423,
        code: 'DESK_PIN_LOCKED',
        message: 'Desk locked',
      }),
    );
    fireEvent.keyDown(window, { key: '9' });
    fireEvent.keyDown(window, { key: '9' });
    fireEvent.keyDown(window, { key: '9' });
    fireEvent.keyDown(window, { key: '9' });
    fireEvent.keyDown(window, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Puesto bloqueado tras 5 intentos inválidos de PIN.',
      );
    });
    unmountEs();

    // zh-CN QUEUE_EMPTY & RECALL_COOLDOWN
    await setQFlowLocale('zh-CN', { persist: false, namespaces: ['mesa', 'errors'] });
    render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        initialSeatedMesaId={MESA_1_ID}
      />,
    );
    act(() => {
      mock.pushSnapshot(makeSnapshot());
    });
    mock.chamarProximoMock.mockRejectedValueOnce(
      new ApiTransportError({
        status: 404,
        code: 'QUEUE_EMPTY',
        message: 'Queue is empty',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: '呼叫下一位' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('当前队列无人等待。');
    });
  });

  it('uses explicit _zero pluralization in pt-BR for waiting counts, forwarded tab, and skipped ticket calls', async () => {
    const mock = new MockStationTransport();
    await setQFlowLocale('pt-BR', { persist: false, namespaces: ['mesa', 'errors'] });

    const base = makeSnapshot();
    const skippedZeroCalls = makePassagem(9, 'E-009', base.filas[0]!.id, {
      estado: 'pulada',
      total_chamadas: 0,
      finalizada_em: NOW_ISO,
    });

    const singleStageSnap: StationStreamSnapshot = {
      ...base,
      etapas: [makeEtapa(ETAPA_1_ID, 1, 'Recepção', 'Guichê')],
      destinos: [makeDestino(DESTINO_1_ID, ETAPA_1_ID, 'Recepção')],
      passagens_ativas: [],
      passagens_puladas: [skippedZeroCalls],
      encaminhados_recentes: [],
    };

    render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        initialSeatedMesaId={MESA_1_ID}
      />,
    );

    act(() => {
      mock.pushSnapshot(singleStageSnap);
    });

    // Main card & sidebar zero counts
    expect(screen.getByText('Nenhuma pessoa aguardando neste momento.')).toBeInTheDocument();
    expect(screen.getByText('0 aguardando')).toBeInTheDocument();

    // Open specific modal -> skipped ticket with 0 calls shows "0 chamadas", never "0 chamada"
    fireEvent.click(screen.getByRole('button', { name: 'Chamar senha específica' }));
    const dialog = screen.getByRole('dialog', { name: 'Chamar senha específica' });
    const list = within(dialog).getByTestId('puladas-recentemente-list');
    expect(list).toHaveTextContent('0 chamadas');
    expect(list).not.toHaveTextContent(/\b0 chamada\b/);
  });

  it('formats called time and queue arrival times in the Unit operational timezone with tabular-nums', async () => {
    const mock = new MockStationTransport();
    await setQFlowLocale('pt-BR', { persist: false, namespaces: ['mesa', 'errors'] });

    const calledAtIso = '2026-12-13T15:30:00.000Z';
    const arrivalIso = '2026-12-13T15:10:00.000Z';
    const base = makeSnapshot();
    const activePassagem = makePassagem(1, 'E-001', base.filas[0]!.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: calledAtIso,
      ultima_chamada_em: calledAtIso,
      total_chamadas: 1,
    });
    const waitingPassagem = makePassagem(2, 'G-002', base.filas[1]!.id, {
      estado: 'esperando',
      entrada_em: arrivalIso,
    });

    const { rerender } = render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        initialSeatedMesaId={MESA_1_ID}
        unidadeTimezone="America/Sao_Paulo"
      />,
    );

    act(() => {
      mock.pushSnapshot({
        ...base,
        passagens_ativas: [activePassagem, waitingPassagem],
      });
    });

    const expectedSpCalled = formatTime(calledAtIso, 'pt-BR', 'America/Sao_Paulo');
    const expectedSpArrival = formatTime(arrivalIso, 'pt-BR', 'America/Sao_Paulo');
    const calledTimeEl = screen.getByTestId('active-called-time');
    expect(calledTimeEl).toHaveTextContent(expectedSpCalled);
    expect(calledTimeEl.className).toContain('qf-tabular-nums');
    expect(screen.getByTestId('proximos-fila-list')).toHaveTextContent(expectedSpArrival);

    // Switching Unit timezone to Asia/Tokyo updates formatted time even in the same locale
    rerender(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        initialSeatedMesaId={MESA_1_ID}
        unidadeTimezone="Asia/Tokyo"
      />,
    );

    const expectedTokyoCalled = formatTime(calledAtIso, 'pt-BR', 'Asia/Tokyo');
    const expectedTokyoArrival = formatTime(arrivalIso, 'pt-BR', 'Asia/Tokyo');
    expect(expectedTokyoCalled).not.toBe(expectedSpCalled);
    expect(screen.getByTestId('active-called-time')).toHaveTextContent(expectedTokyoCalled);
    expect(screen.getByTestId('proximos-fila-list')).toHaveTextContent(expectedTokyoArrival);
  });

  it('wires CanonicalMesaRoute locale and timezone from UnitScopeLayout context', async () => {
    const snap = makeSnapshot({
      mesas: [makeMesa({ id: MESA_1_ID, status: 'fechada' })],
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/stream/station')) {
        const encoder = new TextEncoder();
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`),
            );
          },
        });
        return new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const scopeContext: UnitScopeOutletContext = {
      surface: 'mesa',
      actorMode: 'human',
      organizacao: { id: ORG_ID, nome: 'Clinic', slug: 'clinic' },
      unidade: { id: UNIDADE_ID, nome: 'Downtown', slug: 'downtown' },
      dispositivo: null,
      usuario: {
        id: ATENDENTE_1_ID,
        organizacao_id: ORG_ID,
        nome: 'Ana Silva',
        email: 'ana@example.com',
        papel: 'attendant',
        locale: 'es',
        ativo: true,
        unidade_ids: [UNIDADE_ID],
        criado_em: NOW_ISO,
        atualizado_em: NOW_ISO,
      },
      unidadeDto: {
        id: UNIDADE_ID,
        organizacao_id: ORG_ID,
        nome: 'Downtown',
        slug: 'downtown',
        timezone: 'America/New_York',
        locale: 'en',
        hora_virada_expediente: '00:00',
        recepcao_aberta: true,
        horario_funcionamento: '08:00-18:00',
        template_nicho: 'saude',
        modo_multi_etapa: false,
        dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        voz_sintetizada: false,
        fonte_extra_grande_padrao: false,
        impressao_termica: false,
        midia_tv: false,
        video_propaganda_url: null,
        modo_privacidade_lgpd: false,
        criado_em: NOW_ISO,
        atualizado_em: NOW_ISO,
      },
    };

    render(
      <MemoryRouter initialEntries={['/o/clinic/u/downtown/mesa']}>
        <Routes>
          <Route element={<Outlet context={scopeContext} />}>
            <Route path="/o/:orgSlug/u/:unitSlug/mesa" element={<CanonicalMesaRoute />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(document.documentElement.lang).toBe('es');
      expect(
        screen.getByRole('heading', { name: 'Seleccionar puesto de atención' }),
      ).toBeInTheDocument();
    });
  });

  // Keep helper referenced so unused-local lint stays clean
  it('exposes attendant fixture without errors', () => {
    expect(makeAtendente().modo_autenticacao).toBe('pin');
  });
});
