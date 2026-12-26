import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { i18n } from '../src/i18n/index.js';
import type {
  DispositivoPareadoDto,
  OrganizacaoResumoDto,
  UnidadeDto,
  UsuarioDto,
} from '@qflow/contracts';
import type { DispositivoTipo } from '@qflow/domain';
import { AppRoutes } from '../src/App.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import { resetHumanSessionManagerForTests } from '../src/transports/human-session-manager.js';

const ORG_ALFA_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_MATRIZ_ID = '01950000-0000-7000-8000-000000000002';

beforeAll(async () => {
  await i18n.loadNamespaces(['noc', 'org', 'platform']);
});
const UNIT_SUL_ID = '01950000-0000-7000-8000-000000000003';
const MESA_1_ID = '01950000-0000-7000-8000-000000000201';
const ETAPA_1_ID = '01950000-0000-7000-8000-000000000101';
const DESTINO_1_ID = '01950000-0000-7000-8000-000000000151';

function LocationProbe() {
  const loc = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="location-probe">{`${loc.pathname}${loc.search}`}</div>
      <button type="button" data-testid="history-back-btn" onClick={() => navigate(-1)}>
        Back
      </button>
    </>
  );
}

function makeOrgAlfa(): OrganizacaoResumoDto {
  return {
    id: ORG_ALFA_ID,
    nome: 'Clínica Alfa',
    slug: 'clinica-alfa',
  };
}

function makeUnidade(id: string, nome: string, slug: string): UnidadeDto {
  return {
    id,
    organizacao_id: ORG_ALFA_ID,
    nome,
    slug,
    timezone: 'America/Sao_Paulo',
    hora_virada_expediente: '00:00:00',
    recepcao_aberta: true,
    horario_funcionamento: 'Segunda a Sexta, 08h as 18h',
    template_nicho: 'saude',
    modo_multi_etapa: true,
    dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
    voz_sintetizada: false,
    fonte_extra_grande_padrao: false,
    impressao_termica: false,
    midia_tv: false,
    video_propaganda_url: null,
    modo_privacidade_lgpd: true,
    criado_em: '2026-12-13T08:00:00.000Z',
    atualizado_em: '2026-12-13T08:00:00.000Z',
  };
}

function makeUsuario(overrides: Partial<UsuarioDto> = {}): UsuarioDto {
  return {
    id: '01950000-0000-7000-8000-000000000010',
    organizacao_id: ORG_ALFA_ID,
    nome: 'Gestor Alfa',
    email: 'gestor@alfa.local',
    papel: 'org_admin',
    ativo: true,
    unidade_ids: [UNIT_MATRIZ_ID, UNIT_SUL_ID],
    criado_em: '2026-12-13T08:00:00.000Z',
    atualizado_em: '2026-12-13T08:00:00.000Z',
    ...overrides,
  };
}

function makePairedDevice(
  overrides: Partial<DispositivoPareadoDto> = {},
): DispositivoPareadoDto {
  return {
    id: '01950000-0000-7000-8000-000000000099',
    organizacao_id: ORG_ALFA_ID,
    unidade_id: UNIT_MATRIZ_ID,
    tipo: 'totem',
    apelido: 'Totem Entrada Matriz',
    mesa_padrao_id: null,
    escopos: [],
    ultimo_heartbeat_em: '2026-12-13T08:00:00.000Z',
    revogado_em: null,
    criado_em: '2026-12-13T08:00:00.000Z',
    organizacao_slug: 'clinica-alfa',
    organizacao_nome: 'Clínica Alfa',
    unidade_slug: 'matriz',
    unidade_nome: 'Matriz',
    ...overrides,
  };
}

function makeSseResponse(snapshot: unknown): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`),
      );
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function makeTotemSnapshot(unidadeId: string, unidadeNome: string, unidadeSlug: string) {
  return {
    organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
    unidade: {
      id: unidadeId,
      nome: unidadeNome,
      slug: unidadeSlug,
      recepcao_aberta: true,
      horario_funcionamento: '08h às 18h',
      fonte_extra_grande_padrao: false,
      impressao_termica: false,
      dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
    },
    filas_ativas: [
      {
        id: '01950000-0000-7000-8000-000000000301',
        organizacao_id: ORG_ALFA_ID,
        unidade_id: unidadeId,
        nome: 'Atendimento Geral',
        prefixo: 'G',
        obrigatoria: false,
        peso: 1,
        sla_minutos: 20,
        encaminha_por_padrao: false,
        descricao_curta: null,
        icone: 'Users',
        cor_swatch: 'emerald',
        ativo: true,
        criado_em: '2026-12-13T08:00:00.000Z',
      },
    ],
    expediente_status: 'aberto',
    last_seq: 1,
    server_now: '2026-12-13T12:00:00.000Z',
  };
}

function makeStationSnapshot(unidadeId: string, unidadeNome: string, unidadeSlug: string) {
  return {
    organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
    unidade: { nome: unidadeNome, slug: unidadeSlug },
    mesas: [
      {
        id: MESA_1_ID,
        organizacao_id: ORG_ALFA_ID,
        unidade_id: unidadeId,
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
        criado_em: '2026-12-13T08:00:00.000Z',
        atualizado_em: '2026-12-13T08:00:00.000Z',
      },
    ],
    filas: [],
    etapas: [
      {
        id: ETAPA_1_ID,
        organizacao_id: ORG_ALFA_ID,
        unidade_id: unidadeId,
        nome: 'Recepção',
        ordem: 1,
        rotulo_mesa: 'Guichê',
        meta_tma_minutos: 4,
        ativo: true,
        criado_em: '2026-12-13T08:00:00.000Z',
      },
    ],
    destinos: [],
    passagens_ativas: [],
    passagens_puladas: [],
    encaminhados_recentes: [],
    swrr_scopes: [],
    last_seq: 1,
    server_now: '2026-12-13T12:00:00.000Z',
  };
}

function makeNocSnapshot(unidadeId: string, unidadeNome: string, unidadeSlug: string) {
  return {
    organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
    unidade: { nome: unidadeNome, slug: unidadeSlug },
    mesas: [
      {
        id: MESA_1_ID,
        organizacao_id: ORG_ALFA_ID,
        unidade_id: unidadeId,
        etapa_id: ETAPA_1_ID,
        destino_id: DESTINO_1_ID,
        nome: 'Guichê 01',
        status: 'aberta',
        atendente_atual_id: null,
        atendente_atual_nome: null,
        fila_ids: [],
        pin_tentativas_falhas: 0,
        pin_bloqueada_ate: null,
        ativo: true,
        criado_em: '2026-12-13T08:00:00.000Z',
        atualizado_em: '2026-12-13T08:00:00.000Z',
      },
    ],
    filas: [],
    etapas: [
      {
        id: ETAPA_1_ID,
        organizacao_id: ORG_ALFA_ID,
        unidade_id: unidadeId,
        nome: 'Recepção',
        ordem: 1,
        rotulo_mesa: 'Guichê',
        meta_tma_minutos: 4,
        ativo: true,
        criado_em: '2026-12-13T08:00:00.000Z',
      },
    ],
    destinos: [],
    passagens_ativas: [],
    passagens_expediente: [],
    expediente_status: 'aberto',
    kpis_expediente: {
      fila_agora: 0,
      acima_sla: 0,
      em_atendimento: 0,
      mesas_abertas: 1,
      mesas_pausa: 0,
      mesas_fechadas: 0,
      tma_segundos: null,
      taxa_conclusao: null,
    },
    series_horarias: [],
    dispositivos_status: [],
    alertas_ativos: [],
    last_seq: 1,
    server_now: '2026-12-13T12:00:00.000Z',
  };
}

function resetStores() {
  useUiStore.setState({
    textScaleXl: { totem: false, celular: false, mesa: false },
    tvThemePreference: 'dark',
    adminThemePreference: 'light',
    reducedMotion: false,
  });
  useConnectionStore.getState().reset();
  useAuthStore.getState().clearHumanSession();
  useAuthStore.getState().clearPairedDevice();
  resetHumanSessionManagerForTests();
}

describe('Seam 1: Totem, Mesa e NOC canônicos, exibição de Unidade, redirecionamento pós-/parear e legados', () => {
  beforeEach(() => {
    resetStores();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('operates /o/:orgSlug/u/:unitSlug/totem in Paired Device mode and in Mixed Session human mode without heartbeat', async () => {
    vi.useFakeTimers();
    const device = makePairedDevice({ tipo: 'totem' });
    useAuthStore.getState().setPairedDevice(device);

    const streamAuthHeaders: Array<string | null> = [];
    const heartbeatCalls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);

      if (url.includes(`/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/totem`)) {
        streamAuthHeaders.push(headers.get('Authorization'));
        return makeSseResponse(makeTotemSnapshot(UNIT_MATRIZ_ID, 'Matriz', 'matriz'));
      }
      if (url.includes(`/api/v1/unidades/${UNIT_SUL_ID}/stream/totem`)) {
        streamAuthHeaders.push(headers.get('Authorization'));
        return makeSseResponse(
          makeTotemSnapshot(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul'),
        );
      }
      if (url.endsWith('/api/v1/dispositivos/heartbeat')) {
        heartbeatCalls.push(url);
        return new Response(
          JSON.stringify({
            data: { ok: true, ultimo_heartbeat_em: '2026-12-13T12:00:20.000Z' },
            server_now: '2026-12-13T12:00:20.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/pareamento/iniciar')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'REV111',
              status: 'pendente',
              expira_em: '2026-12-13T12:10:00.000Z',
            },
            server_now: '2026-12-13T12:00:25.000Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/totem']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(streamAuthHeaders).toEqual([null]);
    expect(screen.getByTestId('totem-context-lockup')).toHaveTextContent(
      'Clínica Alfa·Matriz',
    );
    expect(screen.getByText('Atendimento Geral')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(heartbeatCalls).toHaveLength(1);

    act(() => {
      useConnectionStore.getState().markRevoked(device.id);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/parear?revoked=1');
    expect(useAuthStore.getState().dispositivo).toBeNull();
    unmount();

    // Mixed session: old paired totem on Matriz + org_admin opening Unidade Sul -> Bearer JWT, zero heartbeat
    resetStores();
    streamAuthHeaders.length = 0;
    heartbeatCalls.length = 0;
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'totem' }));
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-admin-sul',
      usuario: makeUsuario(),
      organizacao: makeOrgAlfa(),
      unidades: [
        makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz'),
        makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul'),
      ],
    });

    render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/unidade-sul/totem']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(streamAuthHeaders).toEqual(['Bearer jwt-admin-sul']);
    expect(screen.getByTestId('totem-context-lockup')).toHaveTextContent(
      'Clínica Alfa·Unidade Sul',
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(heartbeatCalls).toHaveLength(0);
  });

  it('operates /o/:orgSlug/u/:unitSlug/mesa in Paired Device mode, Human ?mesa=<id> mode, and Mixed Session without hijacking', async () => {
    const streamAuthHeaders: Array<string | null> = [];
    const entrarMesaUrls: string[] = [];
    const heartbeatCalls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);

      if (url.includes(`/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/station`)) {
        streamAuthHeaders.push(headers.get('Authorization'));
        return makeSseResponse(makeStationSnapshot(UNIT_MATRIZ_ID, 'Matriz', 'matriz'));
      }
      if (url.includes(`/api/v1/unidades/${UNIT_SUL_ID}/stream/station`)) {
        streamAuthHeaders.push(headers.get('Authorization'));
        return makeSseResponse(
          makeStationSnapshot(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul'),
        );
      }
      if (
        url.endsWith(`/api/v1/unidades/${UNIT_SUL_ID}/mesas/${MESA_1_ID}/entrar`)
      ) {
        entrarMesaUrls.push(url);
        return new Response(
          JSON.stringify({
            data: {
              mesa: {
                id: MESA_1_ID,
                organizacao_id: ORG_ALFA_ID,
                unidade_id: UNIT_SUL_ID,
                etapa_id: ETAPA_1_ID,
                destino_id: DESTINO_1_ID,
                nome: 'Guichê 01',
                status: 'aberta',
                atendente_atual_id: '01950000-0000-7000-8000-000000000011',
                atendente_atual_nome: 'Atendente Sul',
                fila_ids: [],
                pin_tentativas_falhas: 0,
                pin_bloqueada_ate: null,
                ativo: true,
                criado_em: '2026-12-13T08:00:00.000Z',
                atualizado_em: '2026-12-13T08:00:00.000Z',
              },
              atendente: {
                id: '01950000-0000-7000-8000-000000000011',
                organizacao_id: ORG_ALFA_ID,
                unidade_id: UNIT_SUL_ID,
                nome: 'Atendente Sul',
                modo_autenticacao: 'conta_individual',
                ativo: true,
                criado_em: '2026-12-13T08:00:00.000Z',
              },
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/dispositivos/heartbeat')) {
        heartbeatCalls.push(url);
        return new Response(
          JSON.stringify({
            data: { ok: true, ultimo_heartbeat_em: '2026-12-13T12:00:20.000Z' },
            server_now: '2026-12-13T12:00:20.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    // 1. Paired station device
    useAuthStore.getState().setPairedDevice(
      makePairedDevice({
        tipo: 'station',
        apelido: 'Estação Recepção 1',
      }),
    );

    const r1 = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/mesa']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mesa-context-lockup')).toHaveTextContent(
        'Clínica Alfa·Matriz',
      );
      expect(screen.getByTestId('mesa-session-mode')).toHaveTextContent(
        'Dispositivo pareado · Estação Recepção 1',
      );
      expect(screen.getByRole('button', { name: /Guichê 01/i })).toBeInTheDocument();
    });
    expect(streamAuthHeaders).toEqual([null]);
    r1.unmount();

    // 2. Mixed session (old station paired on Matriz + human attendant opening Unidade Sul with ?mesa=<id>)
    resetStores();
    streamAuthHeaders.length = 0;
    useAuthStore.getState().setPairedDevice(
      makePairedDevice({
        tipo: 'station',
        apelido: 'Estação Antiga',
      }),
    );
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-att-sul',
      usuario: makeUsuario({
        nome: 'Atendente Sul',
        papel: 'attendant',
        unidade_ids: [UNIT_SUL_ID],
      }),
      organizacao: makeOrgAlfa(),
      unidades: [makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul')],
    });

    render(
      <MemoryRouter
        initialEntries={[`/o/clinica-alfa/u/unidade-sul/mesa?mesa=${MESA_1_ID}`]}
      >
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mesa-context-lockup')).toHaveTextContent(
        'Clínica Alfa·Unidade Sul',
      );
      expect(screen.getByTestId('mesa-session-mode')).toHaveTextContent(
        'Sessão humana · Atendente Sul',
      );
      expect(entrarMesaUrls).toEqual([
        `/api/v1/unidades/${UNIT_SUL_ID}/mesas/${MESA_1_ID}/entrar`,
      ]);
    });
    expect(streamAuthHeaders).toEqual(['Bearer jwt-att-sul']);
    expect(heartbeatCalls).toHaveLength(0);
  });

  it('operates /o/:orgSlug/u/:unitSlug/noc in Paired Device mode and navigates canonically on Unit switch for multi-unit admin', async () => {
    vi.useFakeTimers();
    const streamCalls: Array<{ url: string; auth: string | null }> = [];
    const heartbeatCalls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const auth = new Headers(init?.headers).get('Authorization');

      if (url.includes(`/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/noc`)) {
        streamCalls.push({ url, auth });
        return makeSseResponse(makeNocSnapshot(UNIT_MATRIZ_ID, 'Matriz', 'matriz'));
      }
      if (url.includes(`/api/v1/unidades/${UNIT_SUL_ID}/stream/noc`)) {
        streamCalls.push({ url, auth });
        return makeSseResponse(
          makeNocSnapshot(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul'),
        );
      }
      if (url.endsWith('/api/v1/dispositivos/heartbeat')) {
        heartbeatCalls.push(url);
        return new Response(
          JSON.stringify({
            data: { ok: true, ultimo_heartbeat_em: '2026-12-13T12:00:20.000Z' },
            server_now: '2026-12-13T12:00:20.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/pareamento/iniciar')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'NOCREV',
              status: 'pendente',
              expira_em: '2026-12-13T12:10:00.000Z',
            },
            server_now: '2026-12-13T12:00:25.000Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    // 1. Paired noc device
    const nocDevice = makePairedDevice({
      tipo: 'noc',
      apelido: 'Painel NOC Matriz',
    });
    useAuthStore.getState().setPairedDevice(nocDevice);

    const r1 = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/noc']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(streamCalls).toEqual([
      { url: `/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/noc`, auth: null },
    ]);
    expect(screen.getByTestId('noc-context-lockup')).toHaveTextContent(
      'Clínica Alfa·Matriz',
    );
    expect(screen.getByTestId('noc-session-mode')).toHaveTextContent(
      'Dispositivo pareado · Painel NOC Matriz',
    );
    expect(screen.queryByLabelText('Selecionar unidade')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(heartbeatCalls).toHaveLength(1);

    act(() => {
      useConnectionStore.getState().markRevoked(nocDevice.id);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/parear?revoked=1');
    r1.unmount();

    // 2. Multi-unit org_admin switches unit -> navigates to /o/clinica-alfa/u/unidade-sul/noc
    resetStores();
    streamCalls.length = 0;
    heartbeatCalls.length = 0;
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-noc-admin',
      usuario: makeUsuario(),
      organizacao: makeOrgAlfa(),
      unidades: [
        makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz'),
        makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul'),
      ],
    });

    render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/noc']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('noc-context-lockup')).toHaveTextContent(
      'Clínica Alfa·Matriz',
    );
    expect(screen.getByTestId('noc-session-mode')).toHaveTextContent(
      'Sessão humana · Gestor Alfa',
    );

    const select = screen.getByLabelText('Selecionar unidade');
    fireEvent.change(select, { target: { value: UNIT_SUL_ID } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      '/o/clinica-alfa/u/unidade-sul/noc',
    );
    expect(screen.getByTestId('noc-context-lockup')).toHaveTextContent(
      'Clínica Alfa·Unidade Sul',
    );
    expect(streamCalls).toEqual([
      {
        url: `/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/noc`,
        auth: 'Bearer jwt-noc-admin',
      },
      {
        url: `/api/v1/unidades/${UNIT_SUL_ID}/stream/noc`,
        auth: 'Bearer jwt-noc-admin',
      },
    ]);
  });

  it('enforces strict isolation between Painel da Mesa and NOC Gerencial across canonical and legacy routes', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Sem sessão', request_id: 'r1' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    // 1. Paired station trying to open canonical /noc or legacy /noc
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'station' }));
    for (const path of ['/o/clinica-alfa/u/matriz/noc', '/noc']) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>,
      );
      await waitFor(() => {
        expect(
          screen.getByRole('heading', {
            name: /Superfície incompatível com este dispositivo/i,
          }),
        ).toBeInTheDocument();
      });
      expect(
        screen.getByRole('link', { name: /Abrir Painel da Mesa/i }),
      ).toHaveAttribute('href', '/o/clinica-alfa/u/matriz/mesa');
      unmount();
    }

    // 2. Paired noc trying to open canonical /mesa or legacy /mesa
    resetStores();
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'noc' }));
    for (const path of ['/o/clinica-alfa/u/matriz/mesa', '/mesa']) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>,
      );
      await waitFor(() => {
        expect(
          screen.getByRole('heading', {
            name: /Superfície incompatível com este dispositivo/i,
          }),
        ).toBeInTheDocument();
      });
      expect(
        screen.getByRole('link', { name: /Abrir NOC Gerencial/i }),
      ).toHaveAttribute('href', '/o/clinica-alfa/u/matriz/noc');
      unmount();
    }

    // 3. Human attendant trying to open canonical /noc or legacy /noc
    resetStores();
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-att',
      usuario: makeUsuario({ papel: 'attendant', unidade_ids: [UNIT_MATRIZ_ID] }),
      organizacao: makeOrgAlfa(),
      unidades: [makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz')],
    });
    for (const path of ['/o/clinica-alfa/u/matriz/noc', '/noc']) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>,
      );
      await waitFor(() => {
        expect(
          screen.getByRole('heading', {
            name: /Unidade indisponível ou sem permissão/i,
          }),
        ).toBeInTheDocument();
      });
      expect(
        screen.getByRole('link', { name: /Ir para o Painel da Mesa/i }),
      ).toHaveAttribute('href', '/o/clinica-alfa/u/matriz/mesa');
      unmount();
    }

    expect(
      fetchSpy.mock.calls.some(([u]) => String(u).includes('/stream/')),
    ).toBe(false);
  });

  it('keeps /parear neutral while pending and redirects with replace to /o/:orgSlug/u/:unitSlug/<superficie> upon confirmation for all device types', async () => {
    vi.useFakeTimers();

    const cases: Array<{
      tipo: DispositivoTipo;
      expectedPath: string;
      streamPart: string;
      snapshot: unknown;
    }> = [
      {
        tipo: 'totem',
        expectedPath: '/o/clinica-alfa/u/matriz/totem',
        streamPart: '/stream/totem',
        snapshot: makeTotemSnapshot(UNIT_MATRIZ_ID, 'Matriz', 'matriz'),
      },
      {
        tipo: 'tv',
        expectedPath: '/o/clinica-alfa/u/matriz/tv',
        streamPart: '/stream/tv',
        snapshot: {
          organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
          unidade: { nome: 'Matriz', slug: 'matriz' },
          escopo_ativo: { filtrado: false, quantidade_filtros: 0, rotulos: [] },
          ultimas_chamadas: [],
          midia_tv: false,
          video_propaganda_url: null,
          voz_sintetizada: false,
          modo_privacidade_lgpd: true,
          recepcao_aberta: true,
          last_seq: 1,
          server_now: '2026-12-13T12:00:00.000Z',
        },
      },
      {
        tipo: 'station',
        expectedPath: '/o/clinica-alfa/u/matriz/mesa',
        streamPart: '/stream/station',
        snapshot: makeStationSnapshot(UNIT_MATRIZ_ID, 'Matriz', 'matriz'),
      },
      {
        tipo: 'noc',
        expectedPath: '/o/clinica-alfa/u/matriz/noc',
        streamPart: '/stream/noc',
        snapshot: makeNocSnapshot(UNIT_MATRIZ_ID, 'Matriz', 'matriz'),
      },
    ];

    for (const c of cases) {
      resetStores();
      let pollCount = 0;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        const futureExpiraEm = new Date(Date.now() + 600_000).toISOString();

        if (url.endsWith('/api/v1/pareamento/iniciar')) {
          return new Response(
            JSON.stringify({
              data: {
                codigo: 'PAR999',
                status: 'pendente',
                expira_em: futureExpiraEm,
              },
              server_now: new Date().toISOString(),
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.endsWith('/api/v1/pareamento/PAR999/status')) {
          pollCount += 1;
          if (pollCount === 1) {
            return new Response(
              JSON.stringify({
                data: {
                  codigo: 'PAR999',
                  status: 'pendente',
                  expira_em: futureExpiraEm,
                  dispositivo: null,
                  device_secret: null,
                },
                server_now: new Date().toISOString(),
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              data: {
                codigo: 'PAR999',
                status: 'pareado',
                expira_em: futureExpiraEm,
                dispositivo: makePairedDevice({ tipo: c.tipo }),
                device_secret: 'paired-secret',
              },
              server_now: new Date().toISOString(),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.includes(c.streamPart)) {
          return makeSseResponse(c.snapshot);
        }

        throw new Error(`Unexpected fetch: ${url}`);
      });

      const { container, unmount } = render(
        <MemoryRouter initialEntries={['/login', '/parear']} initialIndex={1}>
          <LocationProbe />
          <AppRoutes />
        </MemoryRouter>,
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByTestId('pairing-code')).toHaveTextContent('PAR999');

      // First poll -> still pending and neutral (no Org/Unit leaked)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      expect(container.textContent).not.toContain('Clínica Alfa');
      expect(container.textContent).not.toContain('Matriz');

      // Second poll -> paired -> replace-navigates to canonical URL
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      expect(screen.getByTestId('location-probe')).toHaveTextContent(c.expectedPath);

      // Verify replace semantics: going back returns to /login, not /parear
      fireEvent.click(screen.getByTestId('history-back-btn'));
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/login');

      unmount();
      vi.restoreAllMocks();
    }
  });

  it('acts as smart canonical redirectors on legacy /totem, /mesa, and /noc without silent multi-unit fallback', async () => {
    const matriz = makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
    const unidadeSul = makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul');
    const streamUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes(`/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/totem`)) {
        streamUrls.push(url);
        return makeSseResponse(makeTotemSnapshot(UNIT_MATRIZ_ID, 'Matriz', 'matriz'));
      }
      if (url.includes(`/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/station`)) {
        streamUrls.push(url);
        return makeSseResponse(makeStationSnapshot(UNIT_MATRIZ_ID, 'Matriz', 'matriz'));
      }
      if (url.includes(`/api/v1/unidades/${UNIT_SUL_ID}/stream/station`)) {
        streamUrls.push(url);
        return makeSseResponse(
          makeStationSnapshot(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul'),
        );
      }
      if (url.includes(`/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/noc`)) {
        streamUrls.push(url);
        return makeSseResponse(makeNocSnapshot(UNIT_MATRIZ_ID, 'Matriz', 'matriz'));
      }
      if (url.includes(`/api/v1/unidades/${UNIT_SUL_ID}/stream/noc`)) {
        streamUrls.push(url);
        return makeSseResponse(
          makeNocSnapshot(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul'),
        );
      }
      if (url.endsWith(`/api/v1/unidades/${UNIT_MATRIZ_ID}/mesas/${MESA_1_ID}/entrar`)) {
        return new Response(
          JSON.stringify({
            data: {
              mesa: {
                id: MESA_1_ID,
                organizacao_id: ORG_ALFA_ID,
                unidade_id: UNIT_MATRIZ_ID,
                etapa_id: ETAPA_1_ID,
                destino_id: DESTINO_1_ID,
                nome: 'Guichê 01',
                status: 'aberta',
                atendente_atual_id: '01950000-0000-7000-8000-000000000010',
                atendente_atual_nome: 'Gestor Alfa',
                fila_ids: [],
                pin_tentativas_falhas: 0,
                pin_bloqueada_ate: null,
                ativo: true,
                criado_em: '2026-12-13T08:00:00.000Z',
                atualizado_em: '2026-12-13T08:00:00.000Z',
              },
              atendente: {
                id: '01950000-0000-7000-8000-000000000010',
                organizacao_id: ORG_ALFA_ID,
                unidade_id: UNIT_MATRIZ_ID,
                nome: 'Gestor Alfa',
                modo_autenticacao: 'conta_individual',
                ativo: true,
                criado_em: '2026-12-13T08:00:00.000Z',
              },
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (
        url.endsWith('/api/v1/dispositivos/sessao/refresh') ||
        url.endsWith('/api/v1/auth/refresh')
      ) {
        return new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Ausente', request_id: 'r1' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/pareamento/iniciar')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'TOTUNAU',
              status: 'pendente',
              expira_em: '2026-12-13T12:10:00.000Z',
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    // 1. Compatible paired devices redirect to canonical URL (preserving ?mesa= on /mesa)
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'station' }));
    const rDevMesa = render(
      <MemoryRouter initialEntries={[`/mesa?mesa=${MESA_1_ID}`]}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        `/o/clinica-alfa/u/matriz/mesa?mesa=${MESA_1_ID}`,
      );
    });
    rDevMesa.unmount();

    // 2. Single-unit human on /mesa?mesa=<id> -> redirects preserving ?mesa=<id>
    resetStores();
    streamUrls.length = 0;
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-1-unit',
      usuario: makeUsuario({ unidade_ids: [UNIT_MATRIZ_ID] }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz],
    });
    const rSingleMesa = render(
      <MemoryRouter initialEntries={[`/mesa?mesa=${MESA_1_ID}`]}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        `/o/clinica-alfa/u/matriz/mesa?mesa=${MESA_1_ID}`,
      );
    });
    rSingleMesa.unmount();

    // 3. Multi-unit human on /totem, /mesa, /mesa?mesa=<id>, /noc -> shows UnitSelectorScreen without connecting to stream
    for (const entry of [
      { path: '/totem', heading: /Escolha a Unidade para abrir o Totem/i, expected: '/o/clinica-alfa/u/unidade-sul/totem' },
      { path: '/mesa', heading: /Escolha a Unidade para abrir o Painel da Mesa/i, expected: '/o/clinica-alfa/u/unidade-sul/mesa' },
      { path: `/mesa?mesa=${MESA_1_ID}`, heading: /Escolha a Unidade para abrir o Painel da Mesa/i, expected: `/o/clinica-alfa/u/unidade-sul/mesa?mesa=${MESA_1_ID}` },
      { path: '/noc', heading: /Escolha a Unidade para abrir o NOC Gerencial/i, expected: '/o/clinica-alfa/u/unidade-sul/noc' },
    ]) {
      resetStores();
      streamUrls.length = 0;
      useAuthStore.getState().setHumanSession({
        accessToken: 'jwt-2-units',
        usuario: makeUsuario(),
        organizacao: makeOrgAlfa(),
        unidades: [matriz, unidadeSul],
      });
      const rMulti = render(
        <MemoryRouter initialEntries={[entry.path]}>
          <LocationProbe />
          <AppRoutes />
        </MemoryRouter>,
      );
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: entry.heading })).toBeInTheDocument();
      });
      expect(streamUrls).toHaveLength(0);
      fireEvent.click(screen.getByRole('link', { name: /Unidade Sul/i }));
      await waitFor(() => {
        expect(screen.getByTestId('location-probe')).toHaveTextContent(entry.expected);
      });
      rMulti.unmount();
    }

    // 4. Unauthorized ?unidade= fails closed without fallback to unidades[0]
    resetStores();
    streamUrls.length = 0;
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-2-units',
      usuario: makeUsuario(),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    });
    const rUnauth = render(
      <MemoryRouter initialEntries={['/noc?unidade=unauthorized-uuid']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Unidade indisponível ou sem permissão/i }),
      ).toBeInTheDocument();
    });
    expect(streamUrls).toHaveLength(0);
    rUnauth.unmount();

    // 5. Unauthenticated redirects: /totem -> /parear; /mesa?mesa=<id> -> /login?next=...; /noc -> /login?next=%2Fnoc
    for (const check of [
      { path: '/totem', expected: '/parear' },
      {
        path: `/mesa?mesa=${MESA_1_ID}`,
        expected: `/login?next=${encodeURIComponent(`/mesa?mesa=${MESA_1_ID}`)}`,
      },
      { path: '/noc', expected: '/login?next=%2Fnoc' },
    ]) {
      resetStores();
      const rAnon = render(
        <MemoryRouter initialEntries={[check.path]}>
          <LocationProbe />
          <AppRoutes />
        </MemoryRouter>,
      );
      await waitFor(() => {
        expect(screen.getByTestId('location-probe')).toHaveTextContent(check.expected);
      });
      rAnon.unmount();
    }
  });
});
