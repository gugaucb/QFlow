import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { i18n } from '../src/i18n/index.js';
import type {
  DispositivoPareadoDto,
  OrganizacaoResumoDto,
  UnidadeDto,
  UsuarioDto,
} from '@qflow/contracts';
import { AppRoutes } from '../src/App.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import { resetHumanSessionManagerForTests } from '../src/transports/human-session-manager.js';

const ORG_ALFA_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_MATRIZ_ID = '01950000-0000-7000-8000-000000000002';
const UNIT_SUL_ID = '01950000-0000-7000-8000-000000000003';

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
    tipo: 'tv',
    apelido: 'TV Recepção Matriz',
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

describe('Seam 1: Roteador Canônico /o/:orgSlug/u/:unitSlug/* Fail-Closed e TV de Salão', () => {
  beforeAll(async () => {
    await i18n.loadNamespaces(['tv']);
  });

  beforeEach(() => {
    resetStores();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('operates /o/:orgSlug/u/:unitSlug/tv in Paired Device mode without Bearer header, starts heartbeat, and redirects to /parear?revoked=1 on revocation', async () => {
    vi.useFakeTimers();
    const device = makePairedDevice({ tipo: 'tv' });
    useAuthStore.getState().setPairedDevice(device);
    // Even if a human session exists in the same browser, exact device match takes precedence
    useAuthStore.getState().setHumanSession({
      accessToken: 'human-jwt-present',
      usuario: makeUsuario(),
      organizacao: makeOrgAlfa(),
      unidades: [makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz')],
    });

    const streamAuthHeaders: Array<string | null> = [];
    const heartbeatCalls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);

      if (url.includes(`/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/tv`)) {
        streamAuthHeaders.push(headers.get('Authorization'));
        return makeSseResponse({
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
        });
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
              codigo: 'REV999',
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

    render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/tv']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(streamAuthHeaders).toEqual([null]);
    expect(screen.getByTestId('tv-context-lockup')).toHaveTextContent(
      'Clínica Alfa·Matriz',
    );

    // Advance 20s -> device heartbeat runs
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(heartbeatCalls).toHaveLength(1);

    // Device revoked -> clears device metadata and navigates to /parear?revoked=1
    act(() => {
      useConnectionStore.getState().markRevoked(device.id);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      '/parear?revoked=1',
    );
    expect(useAuthStore.getState().dispositivo).toBeNull();
  });

  it('fails closed on paired device context mismatch (divergent org or unit) without leaking target data', async () => {
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'tv' }));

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

    const { unmount } = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/unidade-sul/tv']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Contexto divergente neste dispositivo/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: /Ir para Matriz/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/matriz/tv',
    );
    expect(screen.getByRole('link', { name: /Parear outro dispositivo/i })).toHaveAttribute(
      'href',
      '/parear',
    );
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/stream/'))).toBe(false);

    unmount();
    resetStores();
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'tv' }));

    render(
      <MemoryRouter initialEntries={['/o/clinica-beta/u/matriz/tv']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Contexto divergente neste dispositivo/i }),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/clinica-beta/i)).toBeNull();
  });

  it('blocks incompatible paired device surfaces and redirects/links strictly to the device own canonical surface (never exposing /noc)', async () => {
    useAuthStore.getState().setPairedDevice(
      makePairedDevice({
        tipo: 'totem',
        apelido: 'Totem Portaria',
      }),
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Sem sessão', request_id: 'r2' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const { container, unmount } = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/noc']}>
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
    expect(screen.getByRole('link', { name: /Abrir Totem/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/matriz/totem',
    );
    expect(container.querySelector('a[href*="/noc"]')).toBeNull();
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/stream/'))).toBe(false);

    unmount();
    resetStores();
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'tv' }));

    const res2 = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/noc']}>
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
    expect(screen.getByRole('link', { name: /Abrir TV de Salão/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/matriz/tv',
    );
    expect(res2.container.querySelector('a[href*="/noc"]')).toBeNull();
  });

  it('fails closed for unauthorized human sessions without leaking third-party slugs or falling back to unidades[0]', async () => {
    const matriz = makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // Case 1: org_admin from clinica-alfa opening clinica-beta
    useAuthStore.getState().setHumanSession({
      accessToken: 'human-jwt',
      usuario: makeUsuario({ papel: 'org_admin', unidade_ids: [UNIT_MATRIZ_ID] }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz],
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/o/clinica-beta/u/matriz/tv']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: /Unidade indisponível ou sem permissão/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/clinica-beta/i)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Case 2: unit_admin authorized only for matriz opening unidade-sul
    unmount();
    resetStores();
    useAuthStore.getState().setHumanSession({
      accessToken: 'human-jwt',
      usuario: makeUsuario({ papel: 'unit_admin', unidade_ids: [UNIT_MATRIZ_ID] }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz],
    });

    const r2 = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/unidade-sul/tv']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: /Unidade indisponível ou sem permissão/i }),
    ).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Case 3: attendant trying to open /tv
    r2.unmount();
    resetStores();
    useAuthStore.getState().setHumanSession({
      accessToken: 'human-jwt',
      usuario: makeUsuario({ papel: 'attendant', unidade_ids: [UNIT_MATRIZ_ID] }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz],
    });

    const r3 = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/tv']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: /Unidade indisponível ou sem permissão/i }),
    ).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Case 4: invalid slug syntax fails closed with zero API calls
    r3.unmount();
    render(
      <MemoryRouter initialEntries={['/o/INVALID_SLUG/u/matriz/tv']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: /Unidade indisponível ou sem permissão/i }),
    ).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('prevents cookie hijacking in Mixed Session (cold-start tab with paired device on Matriz + human admin opening Unidade Sul)', async () => {
    const matriz = makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
    const unidadeSul = makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul');

    // Paired TV device in localStorage belongs to Matriz
    useAuthStore.getState().setPairedDevice(
      makePairedDevice({
        tipo: 'tv',
        unidade_id: UNIT_MATRIZ_ID,
        unidade_slug: 'matriz',
        unidade_nome: 'Matriz',
      }),
    );

    const tvStreamAuthHeaders: Array<string | null> = [];
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      const headers = new Headers(init?.headers);

      if (url.endsWith('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            data: { access_token: 'admin-mixed-jwt' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/me')) {
        return new Response(
          JSON.stringify({
            data: {
              usuario: makeUsuario({ papel: 'org_admin' }),
              organizacao: makeOrgAlfa(),
              unidades: [matriz, unidadeSul],
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes(`/api/v1/unidades/${UNIT_SUL_ID}/stream/tv`)) {
        tvStreamAuthHeaders.push(headers.get('Authorization'));
        return makeSseResponse({
          organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
          unidade: { nome: 'Unidade Sul', slug: 'unidade-sul' },
          escopo_ativo: { filtrado: false, quantidade_filtros: 0, rotulos: [] },
          ultimas_chamadas: [],
          midia_tv: false,
          video_propaganda_url: null,
          voz_sintetizada: false,
          modo_privacidade_lgpd: true,
          recepcao_aberta: true,
          last_seq: 1,
          server_now: '2026-12-13T12:00:00.000Z',
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/unidade-sul/tv']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(tvStreamAuthHeaders).toEqual(['Bearer admin-mixed-jwt']);
    });
    expect(screen.getByTestId('tv-context-lockup')).toHaveTextContent(
      'Clínica Alfa·Unidade Sul',
    );
    expect(requestedUrls.some((u) => u.includes('/dispositivos/heartbeat'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes(UNIT_MATRIZ_ID))).toBe(false);
  });

  it('redirects unauthenticated canonical requests to /parear (tv) or /login?next=... (admin) and blocks open redirects in ?next=', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (
        url.endsWith('/api/v1/dispositivos/sessao/refresh') ||
        url.endsWith('/api/v1/auth/refresh')
      ) {
        return new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Ausente', request_id: 'r3' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/pareamento/iniciar')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'PAIR01',
              status: 'pendente',
              expira_em: '2026-12-13T12:10:00.000Z',
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            data: {
              access_token: 'login-jwt',
              usuario: makeUsuario({ papel: 'unit_admin' }),
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/me')) {
        return new Response(
          JSON.stringify({
            data: {
              usuario: makeUsuario({ papel: 'unit_admin' }),
              organizacao: makeOrgAlfa(),
              unidades: [makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz')],
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes(`/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/tv`)) {
        return makeSseResponse({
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
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    // 1. Unauthenticated /tv -> /parear
    const r1 = render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/tv']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/parear');
    });
    r1.unmount();

    // 2. Unauthenticated /admin -> /login?next=%2Fo%2Fclinica-alfa%2Fu%2Fmatriz%2Fadmin
    resetStores();
    const r2 = render(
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
    r2.unmount();

    // 3. Valid internal ?next= redirects after login
    resetStores();
    const r3 = render(
      <MemoryRouter
        initialEntries={['/login?next=%2Fo%2Fclinica-alfa%2Fu%2Fmatriz%2Ftv']}
      >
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
        '/o/clinica-alfa/u/matriz/tv',
      );
    });
    r3.unmount();

    // 4. Malicious ?next= values are blocked and fall back to default role landing
    for (const evilNext of [
      'https://evil.com/phish',
      '//evil.com/phish',
      '/\\evil.com',
      'javascript:alert(1)',
      '/login',
    ]) {
      resetStores();
      const rEvil = render(
        <MemoryRouter
          initialEntries={[`/login?next=${encodeURIComponent(evilNext)}`]}
        >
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
          '/o/clinica-alfa/u/matriz/admin',
        );
      });
      rEvil.unmount();
    }
  });

  it('acts as a smart canonical redirector on legacy /tv (auto-redirect for 1 unit, explicit selector for 2+ units, and ?unidade= in mixed session)', async () => {
    const matriz = makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz');
    const unidadeSul = makeUnidade(UNIT_SUL_ID, 'Unidade Sul', 'unidade-sul');

    const streamUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('/stream/tv')) {
        streamUrls.push(url);
        const isSul = url.includes(UNIT_SUL_ID);
        return makeSseResponse({
          organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
          unidade: {
            nome: isSul ? 'Unidade Sul' : 'Matriz',
            slug: isSul ? 'unidade-sul' : 'matriz',
          },
          escopo_ativo: { filtrado: false, quantidade_filtros: 0, rotulos: [] },
          ultimas_chamadas: [],
          midia_tv: false,
          video_propaganda_url: null,
          voz_sintetizada: false,
          modo_privacidade_lgpd: true,
          recepcao_aberta: true,
          last_seq: 1,
          server_now: '2026-12-13T12:00:00.000Z',
        });
      }

      if (url.endsWith('/api/v1/dispositivos/sessao/refresh')) {
        return new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Ausente', request_id: 'r4' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Ausente', request_id: 'r5' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/pareamento/iniciar')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'TVUNAU',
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

    // 1. Human admin with 1 unit -> auto-redirects to /o/clinica-alfa/u/matriz/tv
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-1-unit',
      usuario: makeUsuario({ unidade_ids: [UNIT_MATRIZ_ID] }),
      organizacao: makeOrgAlfa(),
      unidades: [matriz],
    });

    const r1 = render(
      <MemoryRouter initialEntries={['/tv']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/u/matriz/tv',
      );
      expect(screen.getByTestId('tv-context-lockup')).toHaveTextContent(
        'Clínica Alfa·Matriz',
      );
    });
    expect(streamUrls).toHaveLength(1);
    r1.unmount();

    // 2. Human admin with 2 units -> renders explicit UnitSelectorScreen without connecting to /stream/tv yet
    resetStores();
    streamUrls.length = 0;
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-2-units',
      usuario: makeUsuario(),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    });

    const r2 = render(
      <MemoryRouter initialEntries={['/tv']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', {
          name: /Escolha a Unidade para abrir a TV de Salão/i,
        }),
      ).toBeInTheDocument();
    });
    expect(streamUrls).toHaveLength(0);

    fireEvent.click(screen.getByRole('link', { name: /Unidade Sul/i }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/u/unidade-sul/tv',
      );
    });
    expect(screen.getByTestId('tv-context-lockup')).toHaveTextContent(
      'Clínica Alfa·Unidade Sul',
    );
    r2.unmount();

    // 3. Explicit unauthorized ?unidade= fails closed without falling back to unidades[0]
    resetStores();
    streamUrls.length = 0;
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-2-units',
      usuario: makeUsuario(),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    });

    const r3 = render(
      <MemoryRouter initialEntries={['/tv?unidade=unauthorized-uuid']}>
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
    expect(streamUrls).toHaveLength(0);
    r3.unmount();

    // 3b. Mixed session: /tv?unidade=<unidade-sul> is NOT hijacked by paired TV on Matriz
    resetStores();
    streamUrls.length = 0;
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'tv' }));
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-mixed-legacy',
      usuario: makeUsuario(),
      organizacao: makeOrgAlfa(),
      unidades: [matriz, unidadeSul],
    });

    const r3b = render(
      <MemoryRouter initialEntries={[`/tv?unidade=${UNIT_SUL_ID}`]}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/u/unidade-sul/tv',
      );
      expect(screen.getByTestId('tv-context-lockup')).toHaveTextContent(
        'Clínica Alfa·Unidade Sul',
      );
    });
    expect(streamUrls).toEqual([`/api/v1/unidades/${UNIT_SUL_ID}/stream/tv`]);
    r3b.unmount();

    // 4. Paired TV device on /tv -> redirects directly to /o/clinica-alfa/u/matriz/tv
    resetStores();
    streamUrls.length = 0;
    useAuthStore.getState().setPairedDevice(makePairedDevice({ tipo: 'tv' }));

    const r4 = render(
      <MemoryRouter initialEntries={['/tv']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/o/clinica-alfa/u/matriz/tv',
      );
      expect(screen.getByTestId('tv-context-lockup')).toHaveTextContent(
        'Clínica Alfa·Matriz',
      );
    });
    expect(streamUrls).toHaveLength(1);
    r4.unmount();

    // 5. Unauthenticated /tv -> redirects to /parear
    resetStores();
    streamUrls.length = 0;

    render(
      <MemoryRouter initialEntries={['/tv']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/parear');
    });
    expect(streamUrls).toHaveLength(0);
  });
});
