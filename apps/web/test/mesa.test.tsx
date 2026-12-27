import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AtendenteDto,
  DestinoDto,
  EtapaDto,
  FilaDto,
  MesaDto,
  PassagemDto,
  PreviewSenhaResponse,
  QueueTransport,
  StationStreamEvent,
  StationStreamSnapshot,
  StreamHandlers,
  TransportConnectionStatus,
} from '@qflow/contracts';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../src/App.js';
import { i18n, setQFlowLocale } from '../src/i18n/index.js';
import { ApiTransportError } from '../src/transports/api-realtime-transport.js';
import { MesaView } from '../src/features/mesa/MesaView.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIDADE_ID = '01950000-0000-7000-8000-000000000002';
const EXPEDIENTE_ID = '01950000-0000-7000-8000-000000000003';
const ETAPA_1_ID = '01950000-0000-7000-8000-000000000011';
const ETAPA_2_ID = '01950000-0000-7000-8000-000000000012';
const DESTINO_1_ID = '01950000-0000-7000-8000-000000000021';
const DESTINO_2_ID = '01950000-0000-7000-8000-000000000022';
const DESTINO_3_ID = '01950000-0000-7000-8000-000000000023';
const MESA_1_ID = '01950000-0000-7000-8000-000000000031';
const MESA_2_ID = '01950000-0000-7000-8000-000000000032';
const MESA_ETAPA2_ID = '01950000-0000-7000-8000-000000000033';
const ATENDENTE_1_ID = '01950000-0000-7000-8000-000000000041';
const ATENDENTE_2_ID = '01950000-0000-7000-8000-000000000042';
const NOW_ISO = '2026-12-13T15:00:00.000Z';

function makeEtapa(
  id: string,
  ordem: number,
  nome: string,
  rotuloMesa: string,
): EtapaDto {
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

function makeFila(
  index: number,
  prefixo: string,
  nome: string,
  encaminhaPorPadrao = false,
): FilaDto {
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
    cor_swatch: prefixo === 'E' ? 'crimson' : prefixo === 'P' ? 'cobalt' : 'emerald',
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
    nome: 'Guichê 01',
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

function makeAtendente(id = ATENDENTE_1_ID, nome = 'Ana Paula Silva'): AtendenteDto {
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
    peso_herdado: codigo.startsWith('E') ? 3 : codigo.startsWith('P') ? 2 : 1,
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

class MockStationTransport {
  private handlers: StreamHandlers<'station'> | null = null;
  entrarPinMesaMock = vi.fn();
  entrarMesaMock = vi.fn();
  sairMesaMock = vi.fn();
  chamarProximoMock = vi.fn();
  previewSenhaMock = vi.fn();
  chamarEspecificaMock = vi.fn();
  chamarNovamenteMock = vi.fn();
  pularPassagemMock = vi.fn();
  concluirPassagemMock = vi.fn();
  encaminharPassagemMock = vi.fn();
  reencaminharPassagemMock = vi.fn();
  pausarMesaMock = vi.fn();
  retomarMesaMock = vi.fn();

  asQueueTransport(): QueueTransport {
    return {
      connect: (_stream: 'station', _params: unknown, handlers: StreamHandlers<'station'>) => {
        this.handlers = handlers;
        return {
          close: () => {
            this.handlers = null;
          },
        };
      },
      entrarPinMesa: this.entrarPinMesaMock,
      entrarMesa: this.entrarMesaMock,
      sairMesa: this.sairMesaMock,
      chamarProximo: this.chamarProximoMock,
      previewSenha: this.previewSenhaMock,
      chamarEspecifica: this.chamarEspecificaMock,
      chamarNovamente: this.chamarNovamenteMock,
      pularPassagem: this.pularPassagemMock,
      concluirPassagem: this.concluirPassagemMock,
      encaminharPassagem: this.encaminharPassagemMock,
      reencaminharPassagem: this.reencaminharPassagemMock,
      pausarMesa: this.pausarMesaMock,
      retomarMesa: this.retomarMesaMock,
    } as unknown as QueueTransport;
  }

  pushSnapshot(snap: StationStreamSnapshot): void {
    this.handlers?.onSnapshot(snap);
  }

  pushEvent(event: StationStreamEvent): void {
    this.handlers?.onEvent(event);
  }

  pushStatus(status: TransportConnectionStatus): void {
    this.handlers?.onStatusChange?.(status);
  }
}

function makeBaseSnapshot(overrides: Partial<StationStreamSnapshot> = {}): StationStreamSnapshot {
  const filaE = makeFila(1, 'E', 'Especial 80+', true);
  const filaP = makeFila(2, 'P', 'Prioridade Legal', true);
  const filaR = makeFila(3, 'R', 'Retirada Rápida', false);
  const allFilas = [filaE, filaP, filaR];
  const allFilaIds = allFilas.map((f) => f.id);

  return {
    mesas: [
      makeMesa({ id: MESA_1_ID, nome: 'Guichê 01', fila_ids: allFilaIds }),
      makeMesa({
        id: MESA_2_ID,
        nome: 'Guichê 02',
        status: 'aberta',
        atendente_atual_id: ATENDENTE_2_ID,
        atendente_atual_nome: 'Carlos Eduardo',
        fila_ids: allFilaIds,
      }),
      makeMesa({
        id: MESA_ETAPA2_ID,
        etapa_id: ETAPA_2_ID,
        destino_id: DESTINO_2_ID,
        nome: 'Consultório 01',
        fila_ids: [],
      }),
    ],
    filas: allFilas,
    etapas: [
      makeEtapa(ETAPA_1_ID, 1, 'Recepção', 'Guichê'),
      makeEtapa(ETAPA_2_ID, 2, 'Atendimento Médico', 'Consultório'),
    ],
    destinos: [
      makeDestino(DESTINO_1_ID, ETAPA_1_ID, 'Recepção Principal'),
      makeDestino(DESTINO_2_ID, ETAPA_2_ID, 'Consultório Clínico'),
      makeDestino(DESTINO_3_ID, ETAPA_2_ID, 'Sala de Coleta'),
    ],
    passagens_ativas: [
      makePassagem(1, 'E-001', filaE.id),
      makePassagem(2, 'P-001', filaP.id),
      makePassagem(3, 'R-001', filaR.id),
    ],
    passagens_puladas: [],
    encaminhados_recentes: [],
    swrr_scopes: [],
    last_seq: 10,
    server_now: NOW_ISO,
    ...overrides,
  };
}

describe('Visão 2 — Painel da Mesa (/mesa)', () => {
  beforeAll(async () => {
    await i18n.loadNamespaces(['mesa', 'errors']);
  });

  beforeEach(async () => {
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
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('opens directly into 4-digit PIN entry on station with mesa_padrao_id, confirms occupied desk in 1 step, shows lockout after 5 errors, and skips PIN for Conta Individual', async () => {
    const mock = new MockStationTransport();
    const snap = makeBaseSnapshot();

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

    // Opens straight into PIN entry for pre-fixed Guichê 01 with "Trocar de Guichê" link
    expect(screen.getByRole('heading', { name: /Guichê 01/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Trocar de Guichê/i })).toBeInTheDocument();

    // Wrong PIN -> shows remaining attempts
    mock.entrarPinMesaMock.mockRejectedValueOnce(
      new ApiTransportError({
        status: 401,
        code: 'PIN_INVALID',
        message: 'PIN incorreto',
        details: { tentativas_restantes: 4 },
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    fireEvent.click(screen.getByRole('button', { name: /Entrar na mesa/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/4 tentativas restantes/i);
    });

    // 5 errors -> DESK_PIN_LOCKED clear lockout message
    mock.entrarPinMesaMock.mockRejectedValueOnce(
      new ApiTransportError({
        status: 423,
        code: 'DESK_PIN_LOCKED',
        message: 'Mesa temporariamente bloqueada após 5 tentativas inválidas de PIN',
        details: { pin_bloqueada_ate: '2026-12-13T15:05:00.000Z' },
      }),
    );

    // MesaEntryGate clears the PIN after an error, so it must be typed again before retrying.
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    fireEvent.click(screen.getByRole('button', { name: /Entrar na mesa/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/5 tentativas/i);
    });

    // Switch to Guichê 02 (occupied by Carlos Eduardo) -> requires 1-step confirmation
    fireEvent.click(screen.getByRole('button', { name: /Trocar de Guichê/i }));
    fireEvent.click(screen.getByRole('button', { name: /Guichê 02/i }));

    mock.entrarPinMesaMock
      .mockRejectedValueOnce(
        new ApiTransportError({
          status: 409,
          code: 'MESA_OCCUPIED_CONFIRM_REQUIRED',
          message: 'Mesa ocupada por outro Atendente. Confirme para assumir o posto.',
          details: { atendente_atual_id: ATENDENTE_2_ID },
        }),
      )
      .mockResolvedValueOnce({
        mesa: {
          ...snap.mesas[1]!,
          atendente_atual_id: ATENDENTE_1_ID,
          atendente_atual_nome: 'Ana Paula Silva',
        },
        atendente: makeAtendente(),
      });

    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    fireEvent.click(screen.getByRole('button', { name: '8' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: /Entrar na mesa/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Assumir este posto/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Assumir este posto/i }));

    await waitFor(() => {
      expect(mock.entrarPinMesaMock).toHaveBeenLastCalledWith(UNIDADE_ID, MESA_2_ID, {
        pin: '2580',
        confirmar_assumir: true,
      });
    });

    // Conta Individual skips PIN step completely
    const individualMock = new MockStationTransport();
    individualMock.entrarMesaMock.mockResolvedValueOnce({
      mesa: {
        ...snap.mesas[0]!,
        status: 'aberta',
        atendente_atual_id: ATENDENTE_1_ID,
        atendente_atual_nome: 'Ana Paula Silva',
      },
      atendente: makeAtendente(),
    });

    unmount();
    render(
      <MesaView
        transport={individualMock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="individual"
      />,
    );
    act(() => {
      individualMock.pushSnapshot(snap);
    });

    expect(screen.queryByRole('button', { name: /Entrar na mesa/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Guichê 01/i }));

    await waitFor(() => {
      expect(individualMock.entrarMesaMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID, {
        confirmar_assumir: false,
      });
    });
    expect(screen.getByRole('button', { name: /Chamar próxima pessoa/i })).toBeInTheDocument();
  });

  it('enforces 4-button ceiling in Etapa Única with implicit conclusion and read-only Próximos na fila', async () => {
    const mock = new MockStationTransport();
    const filaE = makeFila(1, 'E', 'Especial 80+', false);
    const filaG = makeFila(2, 'G', 'Atendimento Geral', false);
    const activePassagem = makePassagem(1, 'E-001', filaE.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: '2026-12-13T14:55:00.000Z',
      ultima_chamada_em: '2026-12-13T14:55:00.000Z',
      total_chamadas: 1,
    });
    const nextPassagem = makePassagem(2, 'G-001', filaG.id, {
      estado: 'esperando',
      entrada_em: '2026-12-13T14:55:00.000Z',
    });

    const singleStageSnap: StationStreamSnapshot = {
      mesas: [
        makeMesa({
          id: MESA_1_ID,
          nome: 'Guichê 01',
          status: 'aberta',
          atendente_atual_id: ATENDENTE_1_ID,
          atendente_atual_nome: 'Ana Paula Silva',
          fila_ids: [filaE.id, filaG.id],
        }),
      ],
      filas: [filaE, filaG],
      etapas: [makeEtapa(ETAPA_1_ID, 1, 'Atendimento Único', 'Guichê')],
      destinos: [makeDestino(DESTINO_1_ID, ETAPA_1_ID, 'Atendimento Geral')],
      passagens_ativas: [activePassagem, nextPassagem],
      passagens_puladas: [],
      encaminhados_recentes: [],
      swrr_scopes: [],
      last_seq: 1,
      server_now: NOW_ISO,
    };

    mock.chamarProximoMock.mockResolvedValueOnce({
      passagem: {
        ...nextPassagem,
        estado: 'em_atendimento',
        mesa_id: MESA_1_ID,
        atendente_id: ATENDENTE_1_ID,
        chamada_em: NOW_ISO,
        ultima_chamada_em: NOW_ISO,
        total_chamadas: 1,
      },
      passagem_concluida_implicitamente: {
        ...activePassagem,
        estado: 'concluida',
        finalizada_em: NOW_ISO,
      },
      motivo: 'swrr',
    });
    mock.concluirPassagemMock.mockResolvedValueOnce({
      passagem: { ...nextPassagem, estado: 'concluida', finalizada_em: NOW_ISO },
    });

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

    // Strict ceiling of 4 tactile action buttons
    const commandZone = screen.getByTestId('mesa-command-zone');
    const tactileButtons = within(commandZone).getAllByTestId('mesa-tactile-btn');
    expect(tactileButtons).toHaveLength(4);
    expect(tactileButtons.map((b) => b.textContent?.trim())).toEqual([
      'Chamar próxima pessoa',
      'Chamar de novo',
      'Pular esta senha',
      'Chamar senha específica',
    ]);

    // Sidebar Próximos na fila is 100% read-only (zero buttons inside the list)
    const sidebarList = screen.getByTestId('proximos-fila-list');
    expect(sidebarList).toHaveTextContent('G-001');
    expect(within(sidebarList).queryAllByRole('button')).toHaveLength(0);

    // Clicking Chamar próxima pessoa calls next & concludes implicitly
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(NOW_ISO));
    fireEvent.click(screen.getByRole('button', { name: 'Chamar próxima pessoa' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mock.chamarProximoMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID);

    // Advance past 2s post-call anti-double-click lock
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_100);
    });

    // Discrete "Concluir sem chamar próxima" link
    fireEvent.click(screen.getByRole('button', { name: /Concluir sem chamar próxima/i }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mock.concluirPassagemMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID);
    vi.useRealTimers();
  });

  it('performs binary swap to Concluir e encaminhar (#111318) when encaminha_por_padrao is true, forwards in 1 touch, and re-forwards via Encaminhados tab', async () => {
    const mock = new MockStationTransport();
    const base = makeBaseSnapshot();
    const filaE = base.filas[0]!; // encaminha_por_padrao = true
    const filaR = base.filas[2]!; // encaminha_por_padrao = false

    const activeE = makePassagem(10, 'E-012', filaE.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: NOW_ISO,
      ultima_chamada_em: NOW_ISO,
      total_chamadas: 1,
    });
    const waitingR = makePassagem(11, 'R-003', filaR.id, { estado: 'esperando' });

    const snap: StationStreamSnapshot = {
      ...base,
      mesas: [
        makeMesa({
          id: MESA_1_ID,
          nome: 'Guichê 01',
          status: 'aberta',
          atendente_atual_id: ATENDENTE_1_ID,
          atendente_atual_nome: 'Ana Paula Silva',
          fila_ids: base.filas.map((f) => f.id),
        }),
        ...base.mesas.slice(1),
      ],
      passagens_ativas: [activeE, waitingR],
    };

    const forwardedNova = makePassagem(12, 'E-012', filaE.id, {
      ordem: 2,
      etapa_id: ETAPA_2_ID,
      destino_id: DESTINO_2_ID,
      estado: 'esperando',
      entrada_em: NOW_ISO,
    });
    mock.encaminharPassagemMock.mockResolvedValueOnce({
      passagem_concluida: { ...activeE, estado: 'concluida', finalizada_em: NOW_ISO },
      nova_passagem: forwardedNova,
    });
    mock.reencaminharPassagemMock.mockResolvedValueOnce({
      passagem: { ...forwardedNova, destino_id: DESTINO_3_ID },
    });

    render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        initialSeatedMesaId={MESA_1_ID}
      />,
    );

    act(() => {
      mock.pushSnapshot(snap);
    });

    // Binary swap: Concluir e encaminhar replaces Chamar próxima pessoa
    const commandZone = screen.getByTestId('mesa-command-zone');
    const tactileButtons = within(commandZone).getAllByTestId('mesa-tactile-btn');
    expect(tactileButtons).toHaveLength(4);
    expect(tactileButtons[0]).toHaveTextContent('Concluir e encaminhar');
    expect(tactileButtons[0]!.className).toContain('--qf-action-forward');
    expect(screen.queryByRole('button', { name: 'Chamar próxima pessoa' })).toBeNull();
    expect(screen.getByRole('button', { name: /Concluir sem encaminhar/i })).toBeInTheDocument();

    // 1-touch forwarding via Destinos overlay
    fireEvent.click(screen.getByRole('button', { name: 'Concluir e encaminhar' }));
    const overlay = screen.getByRole('dialog', { name: /Encaminhar atendimento/i });
    fireEvent.click(within(overlay).getByRole('button', { name: /Consultório Clínico/i }));

    await waitFor(() => {
      expect(mock.encaminharPassagemMock).toHaveBeenCalledWith(
        UNIDADE_ID,
        MESA_1_ID,
        DESTINO_2_ID,
      );
    });

    // Simulate SSE push of the forwarded passagem into encaminhados_recentes
    act(() => {
      mock.pushEvent({
        type: 'passagem_updated',
        seq: 11,
        server_now: NOW_ISO,
        data: { passagem: { ...activeE, estado: 'concluida', finalizada_em: NOW_ISO } },
      });
      mock.pushEvent({
        type: 'passagem_created',
        seq: 12,
        server_now: NOW_ISO,
        data: { passagem: forwardedNova },
      });
    });

    // Switch sidebar tab to Encaminhados and re-forward to Sala de Coleta
    fireEvent.click(screen.getByRole('tab', { name: /Encaminhados/i }));
    const forwardedRow = screen.getByTestId(`encaminhado-${forwardedNova.id}`);
    fireEvent.click(within(forwardedRow).getByRole('button', { name: /Reencaminhar/i }));

    const reforwardDialog = screen.getByRole('dialog', { name: /Reencaminhar destino/i });
    fireEvent.click(within(reforwardDialog).getByRole('button', { name: /Sala de Coleta/i }));

    await waitFor(() => {
      expect(mock.reencaminharPassagemMock).toHaveBeenCalledWith(
        UNIDADE_ID,
        forwardedNova.id,
        DESTINO_3_ID,
      );
    });

    // When active passagem has encaminha_por_padrao = false -> keeps Chamar próxima pessoa + discrete Encaminhar link
    const activeR = makePassagem(13, 'R-003', filaR.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: NOW_ISO,
      ultima_chamada_em: NOW_ISO,
      total_chamadas: 1,
    });
    const waitingR2 = makePassagem(14, 'R-004', filaR.id, { estado: 'esperando' });
    act(() => {
      mock.pushSnapshot({
        ...snap,
        passagens_ativas: [activeR, waitingR2],
        last_seq: 15,
      });
    });

    expect(screen.getByRole('button', { name: 'Chamar próxima pessoa' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Encaminhar para outro destino/i })).toBeInTheDocument();
  });

  it('enforces 2s post-call lock, 5s recall cooldown with 3rd-call reminder, dynamic CallSpecific modal with keyboard isolation, and optional-reason Skip modal', async () => {
    vi.useFakeTimers();
    const baseMs = Date.parse(NOW_ISO);
    vi.setSystemTime(baseMs);

    const mock = new MockStationTransport();
    const base = makeBaseSnapshot();
    const filaE = base.filas[0]!;
    const filaP = base.filas[1]!;
    const filaR = base.filas[2]!;

    const p1 = makePassagem(20, 'P-010', filaP.id, {
      estado: 'esperando',
      entrada_em: '2026-12-13T14:50:00.000Z',
    });
    const skippedE = makePassagem(21, 'E-005', filaE.id, {
      estado: 'pulada',
      finalizada_em: '2026-12-13T14:58:00.000Z',
    });
    const activeOtherMesa = makePassagem(22, 'E-009', filaE.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_2_ID,
      atendente_id: ATENDENTE_2_ID,
      chamada_em: '2026-12-13T14:57:00.000Z',
      ultima_chamada_em: '2026-12-13T14:57:00.000Z',
      total_chamadas: 1,
    });
    const outOfFilterR = makePassagem(23, 'R-008', filaR.id, {
      estado: 'esperando',
    });

    const mesa1 = makeMesa({
      id: MESA_1_ID,
      nome: 'Guichê 01',
      status: 'aberta',
      atendente_atual_id: ATENDENTE_1_ID,
      atendente_atual_nome: 'Ana Paula Silva',
      fila_ids: [filaE.id, filaP.id],
    });

    const snap: StationStreamSnapshot = {
      ...base,
      mesas: [mesa1, base.mesas[1]!, base.mesas[2]!],
      passagens_ativas: [p1, activeOtherMesa, outOfFilterR],
      passagens_puladas: [skippedE],
    };

    const calledP1: PassagemDto = {
      ...p1,
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: new Date(baseMs).toISOString(),
      ultima_chamada_em: new Date(baseMs).toISOString(),
      total_chamadas: 1,
    };

    mock.chamarProximoMock.mockResolvedValueOnce({
      passagem: calledP1,
      passagem_concluida_implicitamente: null,
      motivo: 'swrr',
    });
    mock.chamarNovamenteMock
      .mockImplementationOnce(async () => ({
        passagem: {
          ...calledP1,
          total_chamadas: 2,
          ultima_chamada_em: new Date(Date.now()).toISOString(),
        },
        lembrar_pular: false,
      }))
      .mockImplementationOnce(async () => ({
        passagem: {
          ...calledP1,
          total_chamadas: 3,
          ultima_chamada_em: new Date(Date.now()).toISOString(),
        },
        lembrar_pular: true,
      }));
    mock.pularPassagemMock.mockResolvedValueOnce({
      passagem: { ...calledP1, estado: 'pulada', finalizada_em: NOW_ISO },
    });
    mock.previewSenhaMock.mockImplementation(async (_u, _m, codigo: string): Promise<PreviewSenhaResponse> => {
      if (codigo === 'E-009') {
        return {
          passagem: activeOtherMesa,
          chamavel: false,
          fora_do_filtro_mesa: false,
          motivo_bloqueio: 'Senha já está em atendimento em uma Mesa.',
        };
      }
      if (codigo === 'R-008') {
        return {
          passagem: outOfFilterR,
          chamavel: true,
          fora_do_filtro_mesa: true,
          motivo_bloqueio: null,
        };
      }
      throw new ApiTransportError({
        status: 404,
        code: 'NOT_FOUND',
        message: 'Senha não encontrada no Expediente atual',
      });
    });
    mock.chamarEspecificaMock.mockResolvedValueOnce({
      passagem: {
        ...skippedE,
        estado: 'em_atendimento',
        mesa_id: MESA_1_ID,
        atendente_id: ATENDENTE_1_ID,
        chamada_em: NOW_ISO,
        ultima_chamada_em: NOW_ISO,
        total_chamadas: 2,
      },
      passagem_concluida_implicitamente: null,
    });

    render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        initialSeatedMesaId={MESA_1_ID}
      />,
    );

    act(() => {
      mock.pushSnapshot(snap);
    });

    // Zero global keyboard shortcuts outside modals
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: '1' });
    expect(mock.chamarProximoMock).not.toHaveBeenCalled();

    // Call next -> triggers 2s post-call lock AND 5s recall cooldown
    fireEvent.click(screen.getByRole('button', { name: 'Chamar próxima pessoa' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mock.chamarProximoMock).toHaveBeenCalledTimes(1);

    // During 2s post-call lock, primary button, skip, and specific call are disabled
    const forwardBtn = screen.getByRole('button', { name: 'Concluir e encaminhar' });
    const skipBtn = screen.getByRole('button', { name: 'Pular esta senha' });
    const specificBtn = screen.getByRole('button', { name: 'Chamar senha específica' });
    expect(forwardBtn).toBeDisabled();
    expect(skipBtn).toBeDisabled();
    expect(specificBtn).toBeDisabled();

    // Recall is also in 5s cooldown
    const recallBtnDuringCooldown = screen.getByRole('button', { name: /Chamar de novo/i });
    expect(recallBtnDuringCooldown).toBeDisabled();
    expect(recallBtnDuringCooldown).toHaveTextContent(/5s|4s/);

    // Advance 2.1s -> post-call lock clears, recall cooldown still active (~3s left)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_100);
    });
    expect(screen.getByRole('button', { name: 'Concluir e encaminhar' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Pular esta senha' })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Chamar de novo/i })).toBeDisabled();

    // Advance remaining 3s -> recall unlocks
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    const recallBtnReady = screen.getByRole('button', { name: 'Chamar de novo' });
    expect(recallBtnReady).toBeEnabled();

    // 2nd call
    fireEvent.click(recallBtnReady);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mock.chamarNovamenteMock).toHaveBeenCalledTimes(1);

    // Advance 5.1s and do 3rd call -> gentle skip reminder appears
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Chamar de novo' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(/3 vezes/i)).toBeInTheDocument();

    // Open Skip modal -> no mandatory reason, confirms in 1 click
    fireEvent.click(screen.getByRole('button', { name: 'Pular esta senha' }));
    const skipDialog = screen.getByRole('dialog', { name: /Pular senha/i });
    fireEvent.click(within(skipDialog).getByRole('button', { name: /Confirmar pulo/i }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mock.pularPassagemMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID, undefined);

    // Open CallSpecific modal -> dynamic prefixes E, P, R via connected SegmentedControl
    fireEvent.click(screen.getByRole('button', { name: 'Chamar senha específica' }));
    const specificDialog = screen.getByRole('dialog', { name: /Chamar senha específica/i });
    expect(within(specificDialog).getByRole('tab', { name: 'E' })).toBeInTheDocument();
    expect(within(specificDialog).getByRole('tab', { name: 'P' })).toBeInTheDocument();
    expect(within(specificDialog).getByRole('tab', { name: 'R' })).toBeInTheDocument();

    // Type E-009 via physical keyboard while modal is open -> blocked because em_atendimento in another Mesa
    fireEvent.click(within(specificDialog).getByRole('tab', { name: 'E' }));
    fireEvent.keyDown(window, { key: '0' });
    fireEvent.keyDown(window, { key: '0' });
    fireEvent.keyDown(window, { key: '9' });

    await act(async () => {
      await Promise.resolve();
    });
    expect(mock.previewSenhaMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID, 'E-009');
    expect(within(specificDialog).getByRole('alert')).toHaveTextContent(
      /em atendimento em uma Mesa/i,
    );
    expect(
      within(specificDialog).getByRole('button', { name: /Chamar esta senha/i }),
    ).toBeDisabled();

    // Select R and type 008 -> allowed as out-of-filter exception with warning
    fireEvent.click(within(specificDialog).getByRole('tab', { name: 'R' }));
    fireEvent.keyDown(window, { key: 'Backspace' });
    fireEvent.keyDown(window, { key: 'Backspace' });
    fireEvent.keyDown(window, { key: 'Backspace' });
    fireEvent.keyDown(window, { key: '0' });
    fireEvent.keyDown(window, { key: '0' });
    fireEvent.keyDown(window, { key: '8' });

    await act(async () => {
      await Promise.resolve();
    });
    expect(mock.previewSenhaMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID, 'R-008');
    expect(within(specificDialog).getByText(/fora do filtro/i)).toBeInTheDocument();
    expect(
      within(specificDialog).getByRole('button', { name: /Chamar esta senha/i }),
    ).toBeEnabled();

    // Also lists "Puladas recentemente" (E-005) with 1-click call
    const skippedSection = within(specificDialog).getByTestId('puladas-recentemente-list');
    expect(skippedSection).toHaveTextContent('E-005');
    fireEvent.click(within(skippedSection).getByRole('button', { name: 'Chamar E-005' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mock.chamarEspecificaMock).toHaveBeenCalledWith(
      UNIDADE_ID,
      MESA_1_ID,
      skippedE.id,
    );
  });

  it('handles pause lock with active passagem (conclude & pause / forward & pause), calm pause screen, and remote Admin actions (Forçar pausa 3 outcomes & Trocar atendente)', async () => {
    const mock = new MockStationTransport();
    const base = makeBaseSnapshot();
    const filaE = base.filas[0]!;
    const activeE = makePassagem(30, 'E-015', filaE.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: '2026-12-13T14:55:00.000Z',
      ultima_chamada_em: '2026-12-13T14:55:00.000Z',
      total_chamadas: 1,
    });

    const mesa1Open = makeMesa({
      id: MESA_1_ID,
      nome: 'Guichê 01',
      status: 'aberta',
      atendente_atual_id: ATENDENTE_1_ID,
      atendente_atual_nome: 'Ana Paula Silva',
      fila_ids: base.filas.map((f) => f.id),
    });

    const snap: StationStreamSnapshot = {
      ...base,
      mesas: [mesa1Open, base.mesas[1]!, base.mesas[2]!],
      passagens_ativas: [activeE],
    };

    mock.concluirPassagemMock.mockResolvedValue({
      passagem: { ...activeE, estado: 'concluida', finalizada_em: NOW_ISO },
    });
    mock.pausarMesaMock.mockResolvedValue({
      mesa: { ...mesa1Open, status: 'pausa' },
    });
    mock.retomarMesaMock.mockResolvedValue({
      mesa: { ...mesa1Open, status: 'aberta' },
    });

    render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="station"
        initialSeatedMesaId={MESA_1_ID}
      />,
    );

    act(() => {
      mock.pushSnapshot(snap);
    });

    // Click Fazer pausa while active passagem exists -> 1-step giant pause lock modal
    fireEvent.click(screen.getByRole('button', { name: /Fazer pausa/i }));
    const pauseDialog = screen.getByRole('dialog', {
      name: /Pausar atendimento com senha ativa/i,
    });
    expect(within(pauseDialog).getByText('E-015')).toBeInTheDocument();
    expect(
      within(pauseDialog).getByRole('button', { name: /Encaminhar e pausar/i }),
    ).toBeInTheDocument();

    fireEvent.click(
      within(pauseDialog).getByRole('button', { name: /Sim, concluir e pausar/i }),
    );
    await waitFor(() => {
      expect(mock.concluirPassagemMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID);
      expect(mock.pausarMesaMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID);
    });

    // Calm full-screen pause state with [Retomar atendimento]
    expect(
      screen.getByRole('heading', { name: /Atendimento em pausa/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Retomar atendimento/i }));
    await waitFor(() => {
      expect(mock.retomarMesaMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID);
    });
    expect(screen.getByTestId('mesa-command-zone')).toBeInTheDocument();

    // Forward & pause flow
    const activeE2 = makePassagem(31, 'E-016', filaE.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: '2026-12-13T14:56:00.000Z',
      ultima_chamada_em: '2026-12-13T14:56:00.000Z',
      total_chamadas: 1,
    });
    const forwardedNova = makePassagem(32, 'E-016', filaE.id, {
      ordem: 2,
      etapa_id: ETAPA_2_ID,
      destino_id: DESTINO_2_ID,
      estado: 'esperando',
    });
    mock.encaminharPassagemMock.mockResolvedValueOnce({
      passagem_concluida: { ...activeE2, estado: 'concluida', finalizada_em: NOW_ISO },
      nova_passagem: forwardedNova,
    });

    act(() => {
      mock.pushSnapshot({
        ...snap,
        passagens_ativas: [activeE2],
        last_seq: 20,
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /Fazer pausa/i }));
    const pauseDialog2 = screen.getByRole('dialog', {
      name: /Pausar atendimento com senha ativa/i,
    });
    fireEvent.click(
      within(pauseDialog2).getByRole('button', { name: /Encaminhar e pausar/i }),
    );
    const forwardDialog = screen.getByRole('dialog', {
      name: /Encaminhar atendimento/i,
    });
    fireEvent.click(
      within(forwardDialog).getByRole('button', { name: /Consultório Clínico/i }),
    );

    await waitFor(() => {
      expect(mock.encaminharPassagemMock).toHaveBeenCalledWith(
        UNIDADE_ID,
        MESA_1_ID,
        DESTINO_2_ID,
      );
      expect(mock.pausarMesaMock).toHaveBeenCalledTimes(2);
    });

    // Remote Trocar atendente keeps active senha and shows clear notice
    act(() => {
      mock.pushSnapshot({
        ...snap,
        mesas: [mesa1Open, base.mesas[1]!, base.mesas[2]!],
        passagens_ativas: [activeE2],
        last_seq: 25,
      });
    });
    act(() => {
      mock.pushEvent({
        type: 'mesa_updated',
        seq: 26,
        server_now: NOW_ISO,
        data: {
          mesa: {
            ...mesa1Open,
            atendente_atual_id: ATENDENTE_2_ID,
            atendente_atual_nome: 'Carlos Eduardo',
          },
        },
      });
    });

    expect(screen.getByTestId('active-senha-code')).toHaveTextContent('E-016');
    expect(screen.getByRole('status')).toHaveTextContent(/Carlos Eduardo/i);

    // Remote Forçar pausa — Outcome 1: devolver_espera
    act(() => {
      mock.pushEvent({
        type: 'passagem_updated',
        seq: 27,
        server_now: NOW_ISO,
        data: {
          passagem: {
            ...activeE2,
            estado: 'esperando',
            mesa_id: null,
            atendente_id: null,
          },
          tipo_evento: 'devolucao_pausa',
        },
      });
      mock.pushEvent({
        type: 'mesa_updated',
        seq: 28,
        server_now: NOW_ISO,
        data: { mesa: { ...mesa1Open, status: 'pausa' } },
      });
    });

    expect(screen.getByRole('heading', { name: /Atendimento em pausa/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/devolvida ao topo da fila/i);

    // Remote Forçar pausa — Outcome 2: concluir
    const activeE3 = makePassagem(33, 'E-017', filaE.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: '2026-12-13T14:57:00.000Z',
    });
    act(() => {
      mock.pushSnapshot({
        ...snap,
        mesas: [mesa1Open, base.mesas[1]!, base.mesas[2]!],
        passagens_ativas: [activeE3],
        last_seq: 30,
      });
    });
    act(() => {
      mock.pushEvent({
        type: 'passagem_updated',
        seq: 31,
        server_now: NOW_ISO,
        data: {
          passagem: { ...activeE3, estado: 'concluida', finalizada_em: NOW_ISO },
          tipo_evento: 'conclusao',
        },
      });
      mock.pushEvent({
        type: 'mesa_updated',
        seq: 32,
        server_now: NOW_ISO,
        data: { mesa: { ...mesa1Open, status: 'pausa' } },
      });
    });
    expect(screen.getByRole('status')).toHaveTextContent(/E-017.*concluído/i);

    // Remote Forçar pausa — Outcome 3: encaminhar
    const activeE4 = makePassagem(34, 'E-018', filaE.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: '2026-12-13T14:58:00.000Z',
    });
    const forwardedE4 = makePassagem(35, 'E-018', filaE.id, {
      senha_id: activeE4.senha_id,
      ordem: 2,
      etapa_id: ETAPA_2_ID,
      destino_id: DESTINO_3_ID,
      estado: 'esperando',
    });
    act(() => {
      mock.pushSnapshot({
        ...snap,
        mesas: [mesa1Open, base.mesas[1]!, base.mesas[2]!],
        passagens_ativas: [activeE4],
        last_seq: 35,
      });
    });
    act(() => {
      mock.pushEvent({
        type: 'passagem_updated',
        seq: 36,
        server_now: NOW_ISO,
        data: {
          passagem: { ...activeE4, estado: 'concluida', finalizada_em: NOW_ISO },
          tipo_evento: 'conclusao',
        },
      });
      mock.pushEvent({
        type: 'passagem_created',
        seq: 37,
        server_now: NOW_ISO,
        data: { passagem: forwardedE4 },
      });
      mock.pushEvent({
        type: 'mesa_updated',
        seq: 38,
        server_now: NOW_ISO,
        data: { mesa: { ...mesa1Open, status: 'pausa' } },
      });
    });
    expect(screen.getByRole('status')).toHaveTextContent(/Sala de Coleta/i);
  });

  it('renders Tela Enxuta de Etapa 2+ at 360px with 2 secondary buttons, discrete specific-call link, compact drawer, and independent Fonte Extra Grande', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 360,
    });
    window.dispatchEvent(new Event('resize'));

    const mock = new MockStationTransport();
    const base = makeBaseSnapshot();
    const filaE = base.filas[0]!;
    const activeStage2 = makePassagem(40, 'E-020', filaE.id, {
      ordem: 2,
      etapa_id: ETAPA_2_ID,
      destino_id: DESTINO_2_ID,
      estado: 'em_atendimento',
      mesa_id: MESA_ETAPA2_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: '2026-12-13T14:55:00.000Z',
      ultima_chamada_em: '2026-12-13T14:55:00.000Z',
      total_chamadas: 1,
    });
    const waitingStage2 = makePassagem(41, 'P-011', base.filas[1]!.id, {
      ordem: 2,
      etapa_id: ETAPA_2_ID,
      destino_id: DESTINO_2_ID,
      estado: 'esperando',
      entrada_em: '2026-12-13T14:57:00.000Z',
    });

    const mesaStage2 = makeMesa({
      id: MESA_ETAPA2_ID,
      etapa_id: ETAPA_2_ID,
      destino_id: DESTINO_2_ID,
      nome: 'Consultório 01',
      status: 'aberta',
      atendente_atual_id: ATENDENTE_1_ID,
      atendente_atual_nome: 'Ana Paula Silva',
      fila_ids: [],
    });

    const snap: StationStreamSnapshot = {
      ...base,
      mesas: [base.mesas[0]!, base.mesas[1]!, mesaStage2],
      passagens_ativas: [activeStage2, waitingStage2],
    };

    render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="individual"
        initialSeatedMesaId={MESA_ETAPA2_ID}
      />,
    );

    act(() => {
      mock.pushSnapshot(snap);
    });

    const stage2View = screen.getByTestId('mesa-etapa2-compact');
    expect(stage2View).toBeInTheDocument();

    // Fixed 30% sidebar is absent; compact drawer is collapsed by default
    expect(screen.queryByTestId('proximos-fila-list')).toBeNull();
    const drawerToggle = screen.getByRole('button', { name: /Fila do destino/i });
    expect(drawerToggle).toHaveAttribute('aria-expanded', 'false');

    // Strictly 3 tactile buttons in compact Stage 2+ (Primary + 2 secondary: Chamar de novo, Pular)
    const tactileButtons = within(stage2View).getAllByTestId('mesa-tactile-btn');
    expect(tactileButtons).toHaveLength(3);
    expect(tactileButtons.map((b) => b.textContent?.trim())).toEqual([
      'Concluir e chamar próximo',
      'Chamar de novo',
      'Pular',
    ]);

    // Discrete specific/skipped link
    expect(
      screen.getByRole('button', { name: /Chamar senha específica \/ pulada/i }),
    ).toBeInTheDocument();

    // Expand compact drawer -> shows waiting ticket in Destino
    fireEvent.click(drawerToggle);
    expect(drawerToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('compact-drawer-list')).toHaveTextContent('P-011');

    // Local Fonte Extra Grande toggle affects only Mesa surface
    const surfaceEl = document.querySelector('[data-surface="mesa"]')!;
    expect(surfaceEl).toHaveAttribute('data-theme', 'light');
    expect(surfaceEl).toHaveAttribute('data-text-scale', 'default');
    fireEvent.click(screen.getByRole('button', { name: /Fonte extra grande/i }));
    expect(surfaceEl).toHaveAttribute('data-text-scale', 'xl');
    expect(useUiStore.getState().textScaleXl.totem).toBe(false);
    expect(useUiStore.getState().textScaleXl.celular).toBe(false);
  });

  it('wires /mesa route for paired station device with mesa_padrao_id', async () => {
    const snap = makeBaseSnapshot();
    useAuthStore.getState().setPairedDevice({
      id: '01950000-0000-7000-8000-000000000901',
      organizacao_id: ORG_ID,
      unidade_id: UNIDADE_ID,
      tipo: 'station',
      apelido: 'Estação Recepção 1',
      mesa_padrao_id: MESA_1_ID,
      escopos: [],
      ultimo_heartbeat_em: null,
      revogado_em: null,
      criado_em: NOW_ISO,
      organizacao_slug: 'clinica-teste',
      organizacao_nome: 'Clínica Teste',
      unidade_slug: 'matriz',
      unidade_nome: 'Matriz',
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
      if (url.includes('/dispositivos/heartbeat')) {
        return new Response(
          JSON.stringify({
            data: { ok: true, ultimo_heartbeat_em: NOW_ISO },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/mesa']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Guichê 01/i })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Trocar de Guichê/i })).toBeInTheDocument();
  });

  it('supports physical keyboard PIN entry, 2-char queue prefix in CallSpecific, avoids duplicate conclude link when queue is empty, and keeps 1366x768 XL mode clean', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1366,
    });
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      writable: true,
      value: 768,
    });
    window.dispatchEvent(new Event('resize'));

    const mock = new MockStationTransport();
    const base = makeBaseSnapshot();
    const filaAP = makeFila(4, 'AP', 'Atendimento Preferencial', false);
    const activeAP = makePassagem(50, 'AP-007', filaAP.id, {
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      chamada_em: '2026-12-13T14:55:00.000Z',
      ultima_chamada_em: '2026-12-13T14:55:00.000Z',
      total_chamadas: 1,
    });

    const snap: StationStreamSnapshot = {
      ...base,
      filas: [...base.filas, filaAP],
      mesas: [
        makeMesa({
          id: MESA_1_ID,
          nome: 'Guichê 01',
          status: 'fechada',
          fila_ids: [...base.filas.map((f) => f.id), filaAP.id],
        }),
        base.mesas[1]!,
        base.mesas[2]!,
      ],
      passagens_ativas: [activeAP],
    };

    mock.entrarPinMesaMock.mockResolvedValueOnce({
      mesa: {
        ...snap.mesas[0]!,
        status: 'aberta',
        atendente_atual_id: ATENDENTE_1_ID,
        atendente_atual_nome: 'Ana Paula Silva',
      },
      atendente: makeAtendente(),
    });
    mock.previewSenhaMock.mockResolvedValueOnce({
      passagem: makePassagem(51, 'AP-012', filaAP.id, { estado: 'esperando' }),
      chamavel: true,
      fora_do_filtro_mesa: false,
      motivo_bloqueio: null,
    });

    render(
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

    // Physical keyboard directly enters PIN on pre-fixed desk
    fireEvent.keyDown(window, { key: '2' });
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '8' });
    fireEvent.keyDown(window, { key: '0' });
    fireEvent.keyDown(window, { key: 'Enter' });

    await waitFor(() => {
      expect(mock.entrarPinMesaMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID, {
        pin: '2580',
        confirmar_assumir: false,
      });
    });

    // Empty queue + encaminha_por_padrao = false -> Concluir atendimento + Encaminhar para outro destino (NO duplicate Concluir sem chamar próxima)
    expect(screen.getByRole('button', { name: 'Concluir atendimento' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Encaminhar para outro destino/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Concluir sem chamar próxima/i })).toBeNull();

    // Activate Fonte Extra Grande on 1366x768
    fireEvent.click(screen.getByRole('button', { name: /Fonte extra grande/i }));
    expect(document.querySelector('[data-surface="mesa"]')).toHaveAttribute(
      'data-text-scale',
      'xl',
    );
    expect(screen.getByTestId('mesa-command-zone')).toBeInTheDocument();

    // CallSpecific modal supports 2-char prefix "AP" via physical keyboard
    fireEvent.click(screen.getByRole('button', { name: 'Chamar senha específica' }));
    const specificDialog = screen.getByRole('dialog', { name: /Chamar senha específica/i });
    expect(within(specificDialog).getByRole('tab', { name: 'AP' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.keyDown(window, { key: 'p' });
    fireEvent.keyDown(window, { key: '0' });
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '2' });

    await waitFor(() => {
      expect(mock.previewSenhaMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID, 'AP-012');
    });
  });

  it('falls back to 4-digit PIN entry in individual mode when /entrar returns 403 FORBIDDEN', async () => {
    const mock = new MockStationTransport();
    const base = makeBaseSnapshot();
    const snap: StationStreamSnapshot = {
      ...base,
      mesas: [
        makeMesa({ id: MESA_1_ID, nome: 'Guichê 01', status: 'fechada' }),
        base.mesas[1]!,
        base.mesas[2]!,
      ],
    };

    mock.entrarMesaMock.mockRejectedValueOnce(
      new ApiTransportError({
        status: 403,
        code: 'FORBIDDEN',
        message: 'Usuário não possui vínculo de Conta Individual ativo nesta Unidade',
      }),
    );
    mock.entrarPinMesaMock.mockResolvedValueOnce({
      mesa: {
        ...snap.mesas[0]!,
        status: 'aberta',
        atendente_atual_id: ATENDENTE_1_ID,
        atendente_atual_nome: 'Ana Paula Silva',
      },
      atendente: makeAtendente(),
    });

    render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="individual"
      />,
    );

    act(() => {
      mock.pushSnapshot(snap);
    });

    fireEvent.click(screen.getByRole('button', { name: /Guichê 01/i }));

    await waitFor(() => {
      expect(screen.getByText(/Digite seu PIN de 4 dígitos/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Conta Individual/i)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: '2' });
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '8' });
    fireEvent.keyDown(window, { key: '0' });
    fireEvent.keyDown(window, { key: 'Enter' });

    await waitFor(() => {
      expect(mock.entrarPinMesaMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_1_ID, {
        pin: '2580',
        confirmar_assumir: false,
      });
    });
  });

  it('auto-targets initialTargetMesaId and falls back to that desk PIN keypad on 403', async () => {
    const mock = new MockStationTransport();
    const base = makeBaseSnapshot();
    const snap: StationStreamSnapshot = {
      ...base,
      mesas: [
        makeMesa({ id: MESA_1_ID, nome: 'Guichê 01', status: 'fechada' }),
        base.mesas[1]!,
        base.mesas[2]!,
      ],
    };

    mock.entrarMesaMock.mockRejectedValueOnce(
      new ApiTransportError({
        status: 403,
        code: 'FORBIDDEN',
        message: 'Usuário não possui vínculo de Conta Individual ativo nesta Unidade',
      }),
    );

    render(
      <MesaView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        entryMode="individual"
        initialTargetMesaId={MESA_ETAPA2_ID}
      />,
    );

    act(() => {
      mock.pushSnapshot(snap);
    });

    await waitFor(() => {
      expect(mock.entrarMesaMock).toHaveBeenCalledWith(UNIDADE_ID, MESA_ETAPA2_ID, {
        confirmar_assumir: false,
      });
    });
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Consultório 01' })).toBeInTheDocument();
    });
    expect(screen.getByText(/Digite seu PIN de 4 dígitos/i)).toBeInTheDocument();
  });
});
