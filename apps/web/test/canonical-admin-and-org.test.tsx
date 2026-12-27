import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { i18n } from '../src/i18n/index.js';
import type {
  DispositivoPareadoDto,
  MesaDto,
  OrganizacaoResumoDto,
  UnidadeDto,
  UnidadeResumoDto,
  UsuarioDto,
} from '@qflow/contracts';
import { AppRoutes } from '../src/App.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import { resetHumanSessionManagerForTests } from '../src/transports/human-session-manager.js';

beforeAll(async () => {
  await i18n.loadNamespaces(['admin']);
});

const ORG_ALFA_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_MATRIZ_ID = '01950000-0000-7000-8000-000000000002';

beforeAll(async () => {
  await i18n.loadNamespaces(['noc', 'org', 'platform']);
});
const UNIT_SUL_ID = '01950000-0000-7000-8000-000000000003';
const MESA_MATRIZ_ID = '01950000-0000-7000-8000-000000000401';
const BASE_NOW = '2026-12-13T14:00:00.000Z';

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe">{`${loc.pathname}${loc.search}`}</div>;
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
    horario_funcionamento: 'Segunda a Sexta, 08h às 18h',
    template_nicho: 'saude',
    modo_multi_etapa: true,
    dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
    voz_sintetizada: false,
    fonte_extra_grande_padrao: false,
    impressao_termica: false,
    midia_tv: false,
    video_propaganda_url: null,
    modo_privacidade_lgpd: true,
    criado_em: BASE_NOW,
    atualizado_em: BASE_NOW,
  };
}

function makeUnidadeResumo(
  id: string,
  nome: string,
  slug: string,
): UnidadeResumoDto {
  return {
    id,
    nome,
    slug,
    template_nicho: 'saude',
    recepcao_aberta: true,
    expediente_status: 'aberto',
    aguardando_count: 2,
    em_atendimento_count: 1,
    mesas_abertas: 1,
    dispositivos_offline: 0,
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
    criado_em: BASE_NOW,
    atualizado_em: BASE_NOW,
    ...overrides,
  };
}

function makeMesa(unidadeId: string, id = MESA_MATRIZ_ID): MesaDto {
  return {
    id,
    organizacao_id: ORG_ALFA_ID,
    unidade_id: unidadeId,
    etapa_id: '01950000-0000-7000-8000-000000000101',
    destino_id: '01950000-0000-7000-8000-000000000201',
    nome: 'Mesa 01',
    status: 'aberta',
    atendente_atual_id: null,
    atendente_atual_nome: null,
    fila_ids: [],
    pin_tentativas_falhas: 0,
    pin_bloqueada_ate: null,
    ativo: true,
    criado_em: BASE_NOW,
    atualizado_em: BASE_NOW,
  };
}

function makePairedDevice(
  overrides: Partial<DispositivoPareadoDto> = {},
): DispositivoPareadoDto {
  return {
    id: '01950000-0000-7000-8000-000000000099',
    organizacao_id: ORG_ALFA_ID,
    unidade_id: UNIT_MATRIZ_ID,
    tipo: 'tv',
    apelido: 'TV Recepção Matriz',
    mesa_padrao_id: null,
    escopos: [],
    ultimo_heartbeat_em: BASE_NOW,
    revogado_em: null,
    criado_em: BASE_NOW,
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

function jsonOk(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ data, server_now: BASE_NOW }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function jsonErr(code: string, message: string, status: number): Response {
  return new Response(
    JSON.stringify({
      error: { code, message, request_id: 'req-test' },
      server_now: BASE_NOW,
    }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

function createAdminAndOrgFetchMock(options?: {
  onFetch?: (url: string, headers: Headers) => void;
  unidadesResumo?: UnidadeResumoDto[];
}) {
  const matrizResumo = makeUnidadeResumo(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
  const sulResumo = makeUnidadeResumo(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul');
  const resumoList = options?.unidadesResumo ?? [matrizResumo, sulResumo];

  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const headers = new Headers(init?.headers);
    options?.onFetch?.(url, headers);

    if (url.includes('/stream/noc')) {
      const unitId = url.includes(UNIT_SUL_ID) ? UNIT_SUL_ID : UNIT_MATRIZ_ID;
      const isSul = unitId === UNIT_SUL_ID;
      return makeSseResponse({
        organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
        unidade: {
          nome: isSul ? 'Unidade Sul' : 'Matriz',
          slug: isSul ? 'unidade-sul' : 'matriz',
        },
        mesas: [makeMesa(unitId)],
        filas: [],
        etapas: [],
        destinos: [],
        passagens_ativas: [],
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
        expediente_status: 'aberto',
        last_seq: 1,
        server_now: BASE_NOW,
      });
    }

    if (url.includes('/stream/station')) {
      return makeSseResponse({
        organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
        unidade: { nome: 'Matriz', slug: 'matriz' },
        mesas: [makeMesa(UNIT_MATRIZ_ID)],
        filas: [],
        etapas: [],
        destinos: [],
        passagens_ativas: [],
        passagens_puladas: [],
        encaminhados_recentes: [],
        swrr_scopes: [],
        last_seq: 1,
        server_now: BASE_NOW,
      });
    }

    if (url.includes('/api/v1/unidades/') && url.endsWith('/mesas')) {
      const unitId = url.includes(UNIT_SUL_ID) ? UNIT_SUL_ID : UNIT_MATRIZ_ID;
      return jsonOk({ mesas: [makeMesa(unitId)] });
    }
    if (url.includes('/api/v1/unidades/') && url.endsWith('/filas')) {
      return jsonOk({ filas: [] });
    }
    if (url.includes('/api/v1/unidades/') && url.endsWith('/etapas')) {
      return jsonOk({ etapas: [] });
    }
    if (url.includes('/api/v1/unidades/') && url.endsWith('/destinos')) {
      return jsonOk({ destinos: [] });
    }
    if (url.includes('/api/v1/unidades/') && url.endsWith('/atendentes')) {
      return jsonOk({ atendentes: [] });
    }
    if (url.includes('/api/v1/unidades/') && url.endsWith('/dispositivos')) {
      return jsonOk({ dispositivos: [] });
    }
    if (url.includes('/api/v1/unidades/') && url.endsWith('/pendencias')) {
      return jsonOk({ puladas: [], encaminhadas_aguardando: [] });
    }
    if (url.endsWith('/api/v1/organizacao/unidades')) {
      return jsonOk({ unidades: resumoList });
    }
    if (url.endsWith('/api/v1/organizacao/usuarios')) {
      return jsonOk({ usuarios: [makeUsuario()] });
    }
    if (url.endsWith('/api/v1/auth/refresh') || url.endsWith('/api/v1/dispositivos/sessao/refresh')) {
      return jsonErr('UNAUTHORIZED', 'Ausente', 401);
    }

    throw new Error(`Unexpected fetch: ${url}`);
  });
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

describe('Seam 1: Painel Administrativo (/o/:orgSlug/u/:unitSlug/admin), Organização (/o/:orgSlug/org) e URLs unificadas', () => {
  beforeEach(() => {
    resetStores();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('enforces fail-closed access on /o/:orgSlug/u/:unitSlug/admin, isolates mixed sessions, and switches Units by canonical URL', async () => {
    const matriz = makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
    const unidadeSul = makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul');

    const requestedUrls: string[] = [];
    const nocStreamAuthHeaders: Array<string | null> = [];
    createAdminAndOrgFetchMock({
      onFetch: (url, headers) => {
        requestedUrls.push(url);
        if (url.includes('/stream/noc')) {
          nocStreamAuthHeaders.push(headers.get('Authorization'));
        }
      },
    });

    // 1. Unauthenticated -> /login?next=...
    const rUnauth = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/admin']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/login?next=%2Fo%2Fclinica-alfa%2Fu%2Fmatriz%2Fadmin',
      );
    });
    rUnauth.unmount();

    // 2. Paired device ONLY cannot access /admin
    resetStores();
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'tv' }));
    const rDeviceOnly = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/admin']}>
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
      screen.getByRole('link', { name: /Abrir TV de Salão/i }),
    ).toHaveAttribute('href', '/o/clinica-alfa/u/matriz/tv');
    rDeviceOnly.unmount();

    // 3. Disallowed human roles (attendant, super_admin), wrong orgSlug, and unauthorized unitSlug fail closed without API calls
    for (const [label, user, org, units, path] of [
      [
        'attendant',
        makeUsuario({ papel: 'attendant', unidade_ids: [UNIT_MATRIZ_ID] }),
        makeOrgAlfa(),
        [matriz],
        '/o/clinica-alfa/u/matriz/admin',
      ],
      [
        'super_admin',
        makeUsuario({ papel: 'super_admin', organizacao_id: null, unidade_ids: [] }),
        null,
        [],
        '/o/clinica-alfa/u/matriz/admin',
      ],
      [
        'wrong orgSlug',
        makeUsuario({ papel: 'org_admin' }),
        makeOrgAlfa(),
        [matriz, unidadeSul],
        '/o/clinica-beta/u/matriz/admin',
      ],
      [
        'unauthorized unitSlug',
        makeUsuario({ papel: 'unit_admin', unidade_ids: [UNIT_MATRIZ_ID] }),
        makeOrgAlfa(),
        [matriz],
        '/o/clinica-alfa/u/unidade-sul/admin',
      ],
    ] as const) {
      resetStores();
      requestedUrls.length = 0;
      useAuthStore.getState().setHumanSession({
        accessToken: `jwt-${label}`,
        usuario: user,
        organizacao: org,
        unidades: [...units],
      });
      const rFail = render(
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
        requestedUrls.some((u) => u.includes('/api/v1/unidades/')),
      ).toBe(false);
      rFail.unmount();
    }

    // 4. Mixed session: paired TV of Matriz + human org_admin authorized for Unidade Sul
    resetStores();
    requestedUrls.length = 0;
    nocStreamAuthHeaders.length = 0;
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'tv' }));
    useAuthStore.getState().setHumanSession({
      accessToken: 'admin-jwt-mixed',
      usuario: makeUsuario({ papel: 'org_admin' }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    });

    render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/admin']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('admin-context-lockup')).toHaveTextContent(
        /Clínica Alfa.*Matriz/,
      );
    });
    expect(nocStreamAuthHeaders).toContain('Bearer admin-jwt-mixed');
    expect(
      requestedUrls.some((u) => u.includes('/api/v1/dispositivos/heartbeat')),
    ).toBe(false);

    // Switch Unit via selector -> navigates to canonical URL for Unidade Sul
    fireEvent.change(screen.getByLabelText('Selecionar unidade'), {
      target: { value: UNIT_SUL_ID },
    });

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/u/unidade-sul/admin',
      );
      expect(screen.getByTestId('admin-context-lockup')).toHaveTextContent(
        /Clínica Alfa.*Unidade Sul/,
      );
    });
    expect(
      requestedUrls.some((u) => u.includes(`/api/v1/unidades/${UNIT_SUL_ID}/stream/noc`)),
    ).toBe(true);
  });

  it('emits, displays, opens, and copies exclusively canonical URLs in Admin header, quick-access bar, OperacaoTab, and DispositivosUnidadeTab', async () => {
    const matriz = makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
    createAdminAndOrgFetchMock();

    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    useAuthStore.getState().setHumanSession({
      accessToken: 'admin-jwt',
      usuario: makeUsuario({ papel: 'org_admin', unidade_ids: [UNIT_MATRIZ_ID] }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz],
    });

    render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/admin']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('admin-quick-access-screens')).toBeInTheDocument();
    });

    // Header links for org_admin
    expect(screen.getByRole('link', { name: 'Organização' })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/org',
    );
    expect(screen.getByRole('link', { name: 'NOC' })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/matriz/noc',
    );

    // Quick-access bar
    const quickNav = screen.getByTestId('admin-quick-access-screens');
    const quickHrefs = within(quickNav)
      .getAllByRole('link')
      .map((el) => el.getAttribute('href'));
    expect(quickHrefs).toEqual([
      '/o/clinica-alfa/u/matriz/totem',
      '/o/clinica-alfa/u/matriz/mesa',
      '/o/clinica-alfa/u/matriz/tv',
      '/o/clinica-alfa/u/matriz/noc',
      '/parear',
      '/o/clinica-alfa/u/matriz',
    ]);
    for (const href of quickHrefs) {
      expect(href).not.toContain('unidade=');
    }

    // OperacaoTab links
    expect(
      screen.getByRole('link', { name: /Abrir painel das mesas/i }),
    ).toHaveAttribute('href', '/o/clinica-alfa/u/matriz/mesa');
    const mesaRow = screen.getByTestId(`mesa-row-${MESA_MATRIZ_ID}`);
    expect(within(mesaRow).getByRole('link', { name: /Abrir tela/i })).toHaveAttribute(
      'href',
      `/o/clinica-alfa/u/matriz/mesa?mesa=${MESA_MATRIZ_ID}`,
    );

    // Dispositivos e unidade tab: Acessos e URLs da Unidade + Copiar URL
    fireEvent.click(screen.getByRole('tab', { name: /Dispositivos e unidade/i }));
    await waitFor(() => {
      expect(screen.getByText(/Acessos e URLs da Unidade/i)).toBeInTheDocument();
    });

    const expectedPaths = [
      { label: 'Totem de senha', path: '/o/clinica-alfa/u/matriz/totem' },
      { label: 'Painel da Mesa', path: '/o/clinica-alfa/u/matriz/mesa' },
      { label: 'TV de Salão', path: '/o/clinica-alfa/u/matriz/tv' },
      { label: 'NOC Gerencial', path: '/o/clinica-alfa/u/matriz/noc' },
      { label: 'Parear dispositivo', path: '/parear' },
      { label: 'Acompanhamento no celular', path: '/o/clinica-alfa/u/matriz' },
    ];

    const copyButtons = screen.getAllByRole('button', { name: /Copiar URL/i });
    expect(copyButtons).toHaveLength(expectedPaths.length);

    for (let i = 0; i < expectedPaths.length; i += 1) {
      const { label, path } = expectedPaths[i]!;
      expect(screen.getByRole('link', { name: `Abrir ${label}` })).toHaveAttribute(
        'href',
        path,
      );
      fireEvent.click(copyButtons[i]!);
      expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}${path}`);
    }
  });

  it('enforces fail-closed access on /o/:orgSlug/org, displays Org name and canonical unit paths, and navigates to /o/:orgSlug/u/:unitSlug/admin', async () => {
    const matriz = makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
    const unidadeSul = makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul');
    const requestedUrls: string[] = [];
    createAdminAndOrgFetchMock({
      onFetch: (url) => {
        requestedUrls.push(url);
      },
    });

    // 1. Unauthenticated -> /login?next=%2Fo%2Fclinica-alfa%2Forg
    const rUnauth = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/org']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/login?next=%2Fo%2Fclinica-alfa%2Forg',
      );
    });
    rUnauth.unmount();

    // 2. unit_admin, attendant, super_admin, and wrong :orgSlug fail closed without fetching org API
    for (const [label, user, org, units, path] of [
      [
        'unit_admin',
        makeUsuario({ papel: 'unit_admin', unidade_ids: [UNIT_MATRIZ_ID] }),
        makeOrgAlfa(),
        [matriz],
        '/o/clinica-alfa/org',
      ],
      [
        'attendant',
        makeUsuario({ papel: 'attendant', unidade_ids: [UNIT_MATRIZ_ID] }),
        makeOrgAlfa(),
        [matriz],
        '/o/clinica-alfa/org',
      ],
      [
        'super_admin',
        makeUsuario({ papel: 'super_admin', organizacao_id: null, unidade_ids: [] }),
        null,
        [],
        '/o/clinica-alfa/org',
      ],
      [
        'wrong orgSlug',
        makeUsuario({ papel: 'org_admin' }),
        makeOrgAlfa(),
        [matriz, unidadeSul],
        '/o/clinica-beta/org',
      ],
    ] as const) {
      resetStores();
      requestedUrls.length = 0;
      useAuthStore.getState().setHumanSession({
        accessToken: `jwt-${label}`,
        usuario: user,
        organizacao: org,
        unidades: [...units],
      });
      const rFail = render(
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>,
      );
      await waitFor(() => {
        expect(
          screen.getByRole('heading', {
            name: /Organização indisponível ou sem permissão/i,
          }),
        ).toBeInTheDocument();
      });
      expect(
        requestedUrls.some((u) => u.includes('/api/v1/organizacao/')),
      ).toBe(false);
      rFail.unmount();
    }

    // 3. Authorized org_admin on /o/clinica-alfa/org
    resetStores();
    requestedUrls.length = 0;
    useAuthStore.getState().setHumanSession({
      accessToken: 'org-admin-jwt',
      usuario: makeUsuario({ papel: 'org_admin' }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    });

    const rOrg = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/org']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId(`org-unit-row-${UNIT_MATRIZ_ID}`)).toBeInTheDocument();
      expect(screen.getByTestId(`org-unit-row-${UNIT_SUL_ID}`)).toBeInTheDocument();
    });

    expect(screen.getByTestId('org-context-lockup')).toHaveTextContent('Clínica Alfa');
    expect(screen.getByRole('heading', { name: 'Clínica Alfa' })).toBeInTheDocument();

    const matrizRow = screen.getByTestId(`org-unit-row-${UNIT_MATRIZ_ID}`);
    const sulRow = screen.getByTestId(`org-unit-row-${UNIT_SUL_ID}`);
    expect(matrizRow).toHaveTextContent('/o/clinica-alfa/u/matriz');
    expect(sulRow).toHaveTextContent('/o/clinica-alfa/u/unidade-sul');
    expect(within(matrizRow).getByRole('link', { name: /Abrir painel/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/matriz/admin',
    );
    expect(within(sulRow).getByRole('link', { name: /Abrir painel/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/unidade-sul/admin',
    );

    // Navigate via header selector to Unidade Sul
    fireEvent.change(screen.getByLabelText('Selecionar unidade no cabeçalho'), {
      target: { value: UNIT_SUL_ID },
    });
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/u/unidade-sul/admin',
      );
    });
    rOrg.unmount();
  });

  it('operates legacy /admin and /org strictly as smart canonical redirectors without silent unit fallback', async () => {
    const matriz = makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
    const unidadeSul = makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul');
    const requestedUrls: string[] = [];
    createAdminAndOrgFetchMock({
      onFetch: (url) => {
        requestedUrls.push(url);
      },
    });

    // 1. Unauthenticated /admin -> /login?next=%2Fadmin and /org -> /login?next=%2Forg
    for (const legacyPath of ['/admin', '/org']) {
      resetStores();
      const rUnauth = render(
        <MemoryRouter initialEntries={[legacyPath]}>
          <LocationProbe />
          <AppRoutes />
        </MemoryRouter>,
      );
      await waitFor(() => {
        expect(screen.getByTestId('location-probe')).toHaveTextContent(
          `/login?next=${encodeURIComponent(legacyPath)}`,
        );
      });
      rUnauth.unmount();
    }

    // 2. /admin with 1 unit -> auto-redirect to /o/clinica-alfa/u/matriz/admin
    resetStores();
    useAuthStore.getState().setHumanSession({
      accessToken: 'unit-admin-jwt',
      usuario: makeUsuario({ papel: 'unit_admin', unidade_ids: [UNIT_MATRIZ_ID] }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz],
    });
    const rSingleAdmin = render(
      <MemoryRouter initialEntries={['/admin']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/u/matriz/admin',
      );
    });
    rSingleAdmin.unmount();

    // 3. /admin with 2+ units -> explicit UnitSelectorScreen (never silently enters Matriz)
    resetStores();
    requestedUrls.length = 0;
    useAuthStore.getState().setHumanSession({
      accessToken: 'org-admin-jwt',
      usuario: makeUsuario({ papel: 'org_admin' }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    });
    const rMultiAdmin = render(
      <MemoryRouter initialEntries={['/admin']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(
        screen.getByRole('heading', {
          name: /Escolha a Unidade para abrir o Painel Administrativo/i,
        }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: /Matriz/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/matriz/admin',
    );
    expect(screen.getByRole('link', { name: /Unidade Sul/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/unidade-sul/admin',
    );
    expect(
      requestedUrls.some((u) => u.includes('/api/v1/unidades/')),
    ).toBe(false);
    rMultiAdmin.unmount();

    // 4. /admin?unidade=<unitSulId> -> redirects to Unidade Sul canonical /admin
    resetStores();
    useAuthStore.getState().setHumanSession({
      accessToken: 'org-admin-jwt',
      usuario: makeUsuario({ papel: 'org_admin' }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    });
    const rQueryAdmin = render(
      <MemoryRouter initialEntries={[`/admin?unidade=${UNIT_SUL_ID}`]}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/u/unidade-sul/admin',
      );
    });
    rQueryAdmin.unmount();

    // 5. /org with org_admin -> redirects to /o/clinica-alfa/org
    resetStores();
    useAuthStore.getState().setHumanSession({
      accessToken: 'org-admin-jwt',
      usuario: makeUsuario({ papel: 'org_admin' }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    });
    const rOrgRedirect = render(
      <MemoryRouter initialEntries={['/org']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/org',
      );
    });
    rOrgRedirect.unmount();

    // 6. /org with unit_admin -> fail closed without calling org API
    resetStores();
    requestedUrls.length = 0;
    useAuthStore.getState().setHumanSession({
      accessToken: 'unit-admin-jwt',
      usuario: makeUsuario({ papel: 'unit_admin', unidade_ids: [UNIT_MATRIZ_ID] }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz],
    });
    const rOrgDenied = render(
      <MemoryRouter initialEntries={['/org']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(
        screen.getByRole('heading', {
          name: /Organização indisponível ou sem permissão/i,
        }),
      ).toBeInTheDocument();
    });
    expect(
      requestedUrls.some((u) => u.includes('/api/v1/organizacao/')),
    ).toBe(false);
    rOrgDenied.unmount();
  });

  it('redirects post-login and post-invite directly to canonical routes by role and unit count', async () => {
    const matriz = makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
    const unidadeSul = makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul');

    let nextMePayload: {
      usuario: UsuarioDto;
      organizacao: OrganizacaoResumoDto | null;
      unidades: UnidadeDto[];
    } = {
      usuario: makeUsuario({ papel: 'org_admin' }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith('/api/v1/auth/login')) {
        return jsonOk({
          access_token: 'login-jwt',
          usuario: nextMePayload.usuario,
        });
      }
      if (url.endsWith('/api/v1/auth/convites/aceitar')) {
        return jsonOk(
          {
            access_token: 'invite-jwt',
            usuario: nextMePayload.usuario,
          },
          201,
        );
      }
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonOk(nextMePayload);
      }
      if (url.includes('/stream/noc') || url.includes('/stream/station')) {
        return makeSseResponse({
          organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
          unidade: { nome: 'Matriz', slug: 'matriz' },
          mesas: [makeMesa(UNIT_MATRIZ_ID)],
          filas: [],
          etapas: [],
          destinos: [],
          passagens_ativas: [],
          passagens_puladas: [],
          encaminhados_recentes: [],
          swrr_scopes: [],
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
          expediente_status: 'aberto',
          last_seq: 1,
          server_now: BASE_NOW,
        });
      }
      if (url.includes('/api/v1/unidades/')) {
        return jsonOk({
          filas: [],
          etapas: [],
          destinos: [],
          mesas: [makeMesa(UNIT_MATRIZ_ID)],
          atendentes: [],
          dispositivos: [],
          puladas: [],
          encaminhadas_aguardando: [],
        });
      }
      if (url.endsWith('/api/v1/organizacao/unidades')) {
        return jsonOk({ unidades: [] });
      }
      if (url.endsWith('/api/v1/organizacao/usuarios')) {
        return jsonOk({ usuarios: [nextMePayload.usuario] });
      }
      if (url.endsWith('/api/v1/plataforma/organizacoes')) {
        return jsonOk({ organizacoes: [] });
      }
      if (url.endsWith('/api/v1/plataforma/auditoria')) {
        return jsonOk({ registros: [], next_cursor_seq: null });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    const loginCases: Array<{
      label: string;
      payload: typeof nextMePayload;
      expectedPath: string;
    }> = [
      {
        label: 'org_admin 2 units -> /o/clinica-alfa/org',
        payload: {
          usuario: makeUsuario({ papel: 'org_admin' }),
          organizacao: makeOrgAlfa(),
          unidades: [matriz, unidadeSul],
        },
        expectedPath: '/o/clinica-alfa/org',
      },
      {
        label: 'org_admin 1 unit -> /o/clinica-alfa/u/matriz/admin',
        payload: {
          usuario: makeUsuario({ papel: 'org_admin', unidade_ids: [UNIT_MATRIZ_ID] }),
          organizacao: makeOrgAlfa(),
          unidades: [matriz],
        },
        expectedPath: '/o/clinica-alfa/u/matriz/admin',
      },
      {
        label: 'attendant 1 unit -> /o/clinica-alfa/u/matriz/mesa',
        payload: {
          usuario: makeUsuario({ papel: 'attendant', unidade_ids: [UNIT_MATRIZ_ID] }),
          organizacao: makeOrgAlfa(),
          unidades: [matriz],
        },
        expectedPath: '/o/clinica-alfa/u/matriz/mesa',
      },
      {
        label: 'super_admin -> /platform',
        payload: {
          usuario: makeUsuario({
            papel: 'super_admin',
            organizacao_id: null,
            unidade_ids: [],
          }),
          organizacao: null,
          unidades: [],
        },
        expectedPath: '/platform',
      },
    ];

    for (const c of loginCases) {
      resetStores();
      nextMePayload = c.payload;
      const rLogin = render(
        <MemoryRouter initialEntries={['/login']}>
          <LocationProbe />
          <AppRoutes />
        </MemoryRouter>,
      );
      fireEvent.change(screen.getByLabelText('E-mail'), {
        target: { value: 'gestor@alfa.local' },
      });
      fireEvent.change(screen.getByLabelText('Senha'), {
        target: { value: 'SenhaForte123!' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));

      await waitFor(() => {
        expect(screen.getByTestId('location-probe')).toHaveTextContent(
          c.expectedPath,
        );
      });
      rLogin.unmount();
    }

    // Post-invite org_admin with 0 units -> /o/clinica-alfa/org
    resetStores();
    nextMePayload = {
      usuario: makeUsuario({ papel: 'org_admin', unidade_ids: [] }),
      organizacao: makeOrgAlfa(),
      unidades: [],
    };
    const rInvite = render(
      <MemoryRouter initialEntries={['/convites/token-convite-valido-123456']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Nome completo'), {
      target: { value: 'Maria Clara' },
    });
    fireEvent.change(screen.getByLabelText('Senha (mínimo 10 caracteres)'), {
      target: { value: 'SenhaSuperSegura123' },
    });
    fireEvent.change(screen.getByLabelText('Confirmar senha'), {
      target: { value: 'SenhaSuperSegura123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ativar conta e entrar' }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/org',
      );
    });
    rInvite.unmount();
  });
});
