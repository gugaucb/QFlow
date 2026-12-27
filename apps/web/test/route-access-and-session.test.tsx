import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../src/i18n/index.js';

beforeAll(async () => {
  await i18n.loadNamespaces(['tv', 'totem', 'mesa', 'noc', 'admin', 'org', 'platform']);
});
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { DispositivoPareadoDto, UnidadeDto, UsuarioDto } from '@qflow/contracts';
import { AppRoutes } from '../src/App.js';
import {
  DEVICE_META_STORAGE_KEY,
  useAuthStore,
} from '../src/stores/auth-store.js';
import { buscarMe } from '../src/transports/auth-api.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import { resetHumanSessionManagerForTests } from '../src/transports/human-session-manager.js';

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_ID = '01950000-0000-7000-8000-000000000002';

function makeUnidade(): UnidadeDto {
  return {
    id: UNIT_ID,
    organizacao_id: ORG_ID,
    nome: 'Unidade 01',
    slug: 'unidade-01',
    timezone: 'America/Sao_Paulo',
    hora_virada_expediente: '00:00:00',
    recepcao_aberta: true,
    horario_funcionamento: 'Segunda a Sexta, 08h as 18h',
    template_nicho: 'saude',
    modo_multi_etapa: true,
    dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
    voz_sintetizada: true,
    fonte_extra_grande_padrao: false,
    impressao_termica: false,
    midia_tv: false,
    video_propaganda_url: null,
    modo_privacidade_lgpd: true,
    criado_em: '2026-12-13T08:00:00.000Z',
    atualizado_em: '2026-12-13T08:00:00.000Z',
  };
}

function makeAdminUsuario(): UsuarioDto {
  return {
    id: '01950000-0000-7000-8000-000000000010',
    organizacao_id: ORG_ID,
    nome: 'Joao',
    email: 'joao@gmail.com',
    papel: 'org_admin',
    ativo: true,
    unidade_ids: [UNIT_ID],
    criado_em: '2026-12-13T08:00:00.000Z',
    atualizado_em: '2026-12-13T08:00:00.000Z',
  };
}

function makeTotemDevice(): DispositivoPareadoDto {
  return {
    id: '01950000-0000-7000-8000-000000000099',
    organizacao_id: ORG_ID,
    unidade_id: UNIT_ID,
    tipo: 'totem',
    apelido: 'Totem 01',
    mesa_padrao_id: null,
    escopos: [],
    ultimo_heartbeat_em: '2026-12-13T08:00:00.000Z',
    revogado_em: null,
    criado_em: '2026-12-13T08:00:00.000Z',
    organizacao_slug: 'clinica-alfa',
    organizacao_nome: 'Clínica Alfa',
    unidade_slug: 'unidade-01',
    unidade_nome: 'Unidade 01',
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

describe('Surface Route Device-Type Isolation & Admin Session Fallbacks', () => {
  beforeEach(() => {
    resetStores();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('ignores paired totem device when opening /mesa, resolves human session, and connects to /stream/station with Bearer token', async () => {
    useAuthStore.getState().setPairedDevice(makeTotemDevice());

    const stationAuthHeaders: Array<string | null> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);

      if (url.endsWith('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            data: { access_token: 'human-jwt-token' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/me')) {
        return new Response(
          JSON.stringify({
            data: {
              usuario: makeAdminUsuario(),
              organizacao: {
                id: ORG_ID,
                nome: 'Clínica Alfa',
                slug: 'clinica-alfa',
              },
              unidades: [makeUnidade()],
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/stream/station')) {
        stationAuthHeaders.push(headers.get('Authorization'));
        return makeSseResponse({
          mesas: [
            {
              id: '01950000-0000-7000-8000-000000000201',
              organizacao_id: ORG_ID,
              unidade_id: UNIT_ID,
              etapa_id: '01950000-0000-7000-8000-000000000101',
              destino_id: '01950000-0000-7000-8000-000000000151',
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
              id: '01950000-0000-7000-8000-000000000101',
              organizacao_id: ORG_ID,
              unidade_id: UNIT_ID,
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
        });
      }

      if (url.endsWith('/api/v1/dispositivos/heartbeat')) {
        throw new Error('Must NOT send totem heartbeat from /mesa');
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/mesa']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Guichê 01/i })).toBeInTheDocument();
    });
    expect(stationAuthHeaders).toEqual(['Bearer human-jwt-token']);
  });

  it('ignores paired totem device when opening /tv and resolves human admin session', async () => {
    useAuthStore.getState().setPairedDevice(makeTotemDevice());

    const tvAuthHeaders: Array<string | null> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);

      if (url.endsWith('/api/v1/dispositivos/sessao/refresh')) {
        return new Response(
          JSON.stringify({
            data: { ok: true, dispositivo: makeTotemDevice() },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            data: { access_token: 'human-tv-jwt' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/me')) {
        return new Response(
          JSON.stringify({
            data: {
              usuario: makeAdminUsuario(),
              organizacao: {
                id: ORG_ID,
                nome: 'Clínica Alfa',
                slug: 'clinica-alfa',
              },
              unidades: [makeUnidade()],
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/stream/tv')) {
        tvAuthHeaders.push(headers.get('Authorization'));
        return makeSseResponse({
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
      <MemoryRouter initialEntries={['/tv']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(tvAuthHeaders).toEqual(['Bearer human-tv-jwt']);
    });
    expect(screen.getByText(/Aguardando a próxima chamada/i)).toBeInTheDocument();
  });

  it('allows an authenticated admin to open /totem without a paired totem device', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith('/api/v1/dispositivos/sessao/refresh')) {
        return new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Ausente', request_id: 'r1' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            data: { access_token: 'human-totem-jwt' },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/me')) {
        return new Response(
          JSON.stringify({
            data: {
              usuario: makeAdminUsuario(),
              organizacao: {
                id: ORG_ID,
                nome: 'Clínica Alfa',
                slug: 'clinica-alfa',
              },
              unidades: [makeUnidade()],
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/stream/totem')) {
        return makeSseResponse({
          unidade: {
            id: UNIT_ID,
            nome: 'Unidade 01',
            slug: 'unidade-01',
            recepcao_aberta: true,
            horario_funcionamento: 'Segunda a Sexta, 08h as 18h',
            fonte_extra_grande_padrao: false,
            impressao_termica: false,
            dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
          },
          filas_ativas: [
            {
              id: '01950000-0000-7000-8000-000000000301',
              organizacao_id: ORG_ID,
              unidade_id: UNIT_ID,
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
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/totem']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Atendimento Geral')).toBeInTheDocument();
    });
  });

  it('clears stale paired totem metadata and shows error when /stream/totem returns 401 UNAUTHORIZED', async () => {
    useAuthStore.getState().setPairedDevice(makeTotemDevice());

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/stream/totem')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'UNAUTHORIZED',
              message: 'Credencial de autenticação ausente ou inválida',
              request_id: 'req-unauth-1',
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/totem']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Totem de autoatendimento' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Credencial de autenticação ausente ou inválida',
      );
    });

    expect(screen.getByRole('link', { name: 'Parear Totem' })).toHaveAttribute(
      'href',
      '/parear',
    );
    expect(useAuthStore.getState().dispositivo).toBeNull();
  });

  it('persists device context metadata in localStorage when refreshing /tv or pairing via /parear', async () => {
    const storeMap = new Map<string, string>();
    const memoryStorage: Storage = {
      get length() {
        return storeMap.size;
      },
      clear: () => storeMap.clear(),
      getItem: (key) => storeMap.get(key) ?? null,
      key: (index) => Array.from(storeMap.keys())[index] ?? null,
      removeItem: (key) => {
        storeMap.delete(key);
      },
      setItem: (key, value) => {
        storeMap.set(key, value);
      },
    };
    const prevDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: memoryStorage,
    });

    try {
      const enrichedDevice = {
        ...makeTotemDevice(),
        tipo: 'tv' as const,
        apelido: 'TV Recepção Matriz',
        organizacao_slug: 'clinica-alfa',
        organizacao_nome: 'Clínica Alfa',
        unidade_slug: 'matriz',
        unidade_nome: 'Unidade Matriz',
      };

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();

        if (url.endsWith('/api/v1/dispositivos/sessao/refresh')) {
          return new Response(
            JSON.stringify({
              data: { ok: true, dispositivo: enrichedDevice },
              server_now: '2026-12-13T12:00:00.000Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        const futureExpiraEm = new Date(Date.now() + 600_000).toISOString();

        if (url.endsWith('/api/v1/pareamento/iniciar')) {
          return new Response(
            JSON.stringify({
              data: {
                codigo: 'AB7K9M',
                status: 'pendente',
                expira_em: futureExpiraEm,
              },
              server_now: new Date().toISOString(),
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.endsWith('/api/v1/pareamento/AB7K9M/status')) {
          return new Response(
            JSON.stringify({
              data: {
                codigo: 'AB7K9M',
                status: 'pareado',
                expira_em: futureExpiraEm,
                dispositivo: {
                  ...enrichedDevice,
                  organizacao_slug: 'clinica-beta',
                  organizacao_nome: 'Clínica Beta',
                  unidade_slug: 'centro',
                  unidade_nome: 'Unidade Centro',
                },
                device_secret: 'paired-secret',
              },
              server_now: '2026-12-13T12:00:00.000Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.includes('/stream/tv')) {
          return makeSseResponse({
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

      const { unmount } = render(
        <MemoryRouter initialEntries={['/tv']}>
          <AppRoutes />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/Aguardando a próxima chamada/i)).toBeInTheDocument();
      });

      const storedAfterRefresh = window.localStorage.getItem(DEVICE_META_STORAGE_KEY);
      expect(storedAfterRefresh).toBeTruthy();
      expect(JSON.parse(storedAfterRefresh!)).toMatchObject({
        organizacao_slug: 'clinica-alfa',
        organizacao_nome: 'Clínica Alfa',
        unidade_slug: 'matriz',
        unidade_nome: 'Unidade Matriz',
      });

      unmount();
      resetStores();

      render(
        <MemoryRouter initialEntries={['/parear']}>
          <AppRoutes />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('pairing-code')).toHaveTextContent('AB7K9M');
      });

      await waitFor(
        () => {
          expect(screen.getByText(/Aguardando a próxima chamada/i)).toBeInTheDocument();
        },
        { timeout: 5_000 },
      );

      const storedAfterPairing = window.localStorage.getItem(DEVICE_META_STORAGE_KEY);
      expect(storedAfterPairing).toBeTruthy();
      expect(JSON.parse(storedAfterPairing!)).toMatchObject({
        organizacao_slug: 'clinica-beta',
        organizacao_nome: 'Clínica Beta',
        unidade_slug: 'centro',
        unidade_nome: 'Unidade Centro',
      });
    } finally {
      if (prevDescriptor) {
        Object.defineProperty(window, 'localStorage', prevDescriptor);
      }
    }
  }, 10_000);

  it('returns organizacao metadata from /api/v1/auth/me (object for tenant users, null for super_admin)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const auth = new Headers(init?.headers).get('Authorization');

      if (url.endsWith('/api/v1/auth/me')) {
        if (auth === 'Bearer super-jwt') {
          return new Response(
            JSON.stringify({
              data: {
                usuario: {
                  ...makeAdminUsuario(),
                  organizacao_id: null,
                  papel: 'super_admin',
                },
                organizacao: null,
                unidades: [],
              },
              server_now: '2026-12-13T12:00:00.000Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        return new Response(
          JSON.stringify({
            data: {
              usuario: makeAdminUsuario(),
              organizacao: {
                id: ORG_ID,
                nome: 'Clínica Alfa',
                slug: 'clinica-alfa',
              },
              unidades: [makeUnidade()],
            },
            server_now: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    const tenantMe = await buscarMe('tenant-jwt');
    expect(tenantMe.organizacao).toEqual({
      id: ORG_ID,
      nome: 'Clínica Alfa',
      slug: 'clinica-alfa',
    });

    const superMe = await buscarMe('super-jwt');
    expect(superMe.organizacao).toBeNull();
  });
});
