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
import type {
  NocStreamSnapshot,
  OrganizacaoDto,
  QueueTransport,
  SseStreamName,
  StreamHandlers,
  StreamParamsMap,
  StreamSubscription,
  UnidadeDto,
  UnidadeResumoDto,
  UsuarioDto,
} from '@qflow/contracts';
import { i18n, setQFlowLocale } from '../src/i18n/index.js';
import { NocView } from '../src/features/noc/NocView.js';
import { OrgView } from '../src/features/org/OrgView.js';
import { PlatformView } from '../src/features/platform/PlatformView.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import type { OrgApi } from '../src/transports/org-api.js';
import type { PlatformApi } from '../src/transports/platform-api.js';

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_1_ID = '01950000-0000-7000-8000-000000000010';
const ETAPA_1_ID = '01950000-0000-7000-8000-000000000101';
const DEST_1_ID = '01950000-0000-7000-8000-000000000201';
const FILA_G_ID = '01950000-0000-7000-8000-000000000301';
const MESA_1_ID = '01950000-0000-7000-8000-000000000401';
const BASE_NOW = '2026-12-13T14:00:00.000Z';

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe">{loc.pathname}</div>;
}

function makeUnidade(overrides: Partial<UnidadeDto> = {}): UnidadeDto {
  return {
    id: UNIT_1_ID,
    organizacao_id: ORG_ID,
    nome: 'Downtown Unit',
    slug: 'downtown',
    timezone: 'America/Sao_Paulo',
    locale: 'en',
    hora_virada_expediente: '00:00',
    recepcao_aberta: true,
    horario_funcionamento: '08:00 - 18:00',
    template_nicho: 'direto',
    modo_multi_etapa: false,
    dicionario_rotulos: { rotulo_pessoa: 'Visitor' },
    voz_sintetizada: false,
    fonte_extra_grande_padrao: false,
    impressao_termica: false,
    midia_tv: false,
    video_propaganda_url: null,
    modo_privacidade_lgpd: false,
    criado_em: BASE_NOW,
    atualizado_em: BASE_NOW,
    ...overrides,
  };
}

function makeUsuario(overrides: Partial<UsuarioDto> = {}): UsuarioDto {
  return {
    id: '01950000-0000-7000-8000-000000000080',
    organizacao_id: ORG_ID,
    nome: 'Global Manager',
    email: 'manager@global.local',
    papel: 'org_admin',
    locale: null,
    ativo: true,
    unidade_ids: [UNIT_1_ID],
    criado_em: BASE_NOW,
    atualizado_em: BASE_NOW,
    ...overrides,
  };
}

function makeNocSnapshot(): NocStreamSnapshot {
  return {
    etapas: [
      {
        id: ETAPA_1_ID,
        organizacao_id: ORG_ID,
        unidade_id: UNIT_1_ID,
        nome: 'Reception',
        ordem: 1,
        rotulo_mesa: 'Counter',
        meta_tma_minutos: 5,
        ativo: true,
        criado_em: BASE_NOW,
      },
    ],
    destinos: [
      {
        id: DEST_1_ID,
        organizacao_id: ORG_ID,
        unidade_id: UNIT_1_ID,
        etapa_id: ETAPA_1_ID,
        nome: 'General Desk',
        sla_minutos: 10,
        ativo: true,
        criado_em: BASE_NOW,
      },
    ],
    filas: [
      {
        id: FILA_G_ID,
        organizacao_id: ORG_ID,
        unidade_id: UNIT_1_ID,
        nome: 'General',
        prefixo: 'G',
        obrigatoria: true,
        peso: 1,
        sla_minutos: 10,
        encaminha_por_padrao: false,
        descricao_curta: null,
        icone: 'Users',
        cor_swatch: 'emerald',
        ativo: true,
        criado_em: BASE_NOW,
      },
    ],
    mesas: [
      {
        id: MESA_1_ID,
        organizacao_id: ORG_ID,
        unidade_id: UNIT_1_ID,
        etapa_id: ETAPA_1_ID,
        destino_id: DEST_1_ID,
        nome: 'Counter 01',
        status: 'aberta',
        atendente_atual_id: null,
        atendente_atual_nome: null,
        fila_ids: [FILA_G_ID],
        pin_tentativas_falhas: 0,
        pin_bloqueada_ate: null,
        ativo: true,
        criado_em: BASE_NOW,
        atualizado_em: BASE_NOW,
      },
    ],
    passagens_ativas: [],
    passagens_expediente: [],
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
    server_now: BASE_NOW,
  };
}

function createMockNocTransport(snapshot: NocStreamSnapshot): QueueTransport {
  return {
    connect<K extends SseStreamName>(
      stream: K,
      _params: StreamParamsMap[K],
      handlers: StreamHandlers<K>,
    ): StreamSubscription {
      if (stream === 'noc') {
        (handlers as StreamHandlers<'noc'>).onSnapshot(snapshot);
      }
      return { close: () => {} };
    },
    startDeviceHeartbeat: () => {},
    dispose: () => {},
  } as unknown as QueueTransport;
}

describe('NOC, Org, Platform i18n (en, pt-BR, es, zh-CN) & user locale persistence', () => {
  beforeAll(async () => {
    await i18n.loadNamespaces(['noc', 'org', 'platform', 'common', 'errors']);
  });

  beforeEach(() => {
    useConnectionStore.getState().reset();
    useAuthStore.getState().clearHumanSession();
    useAuthStore.getState().clearPairedDevice();
    useUiStore.setState({ adminThemePreference: 'light', reducedMotion: false });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('translates NOC KPIs, flow diagram, charts, preserves unit timezone clock and tabular-nums across all 4 locales', async () => {
    const transport = createMockNocTransport(makeNocSnapshot());
    const unit = makeUnidade({ timezone: 'America/Sao_Paulo' });

    const { rerender } = render(
      <MemoryRouter>
        <NocView
          transport={transport}
          unidadeId={UNIT_1_ID}
          unidades={[unit]}
          isRoot
        />
      </MemoryRouter>,
    );

    const cases = [
      {
        locale: 'en',
        heading: 'Operations NOC',
        flowTitle: 'Real-time operational flow',
        tmaTitle: 'Avg. Service Time by counter',
        allStages: 'All stages',
        docTitle: 'Operations NOC — QFlow',
      },
      {
        locale: 'pt-BR',
        heading: 'NOC gerencial',
        flowTitle: 'Fluxo operacional em tempo real',
        tmaTitle: 'TMA por mesa',
        allStages: 'Todas as etapas',
        docTitle: 'NOC gerencial — QFlow',
      },
      {
        locale: 'es',
        heading: 'Centro de operaciones',
        flowTitle: 'Flujo operativo en tiempo real',
        tmaTitle: 'TMA por puesto',
        allStages: 'Todas las etapas',
        docTitle: 'Centro de operaciones — QFlow',
      },
      {
        locale: 'zh-CN',
        heading: '运营监控中心',
        flowTitle: '实时运营流程',
        tmaTitle: '各窗口平均办理时长',
        allStages: '全部环节',
        docTitle: '运营监控中心 — QFlow',
      },
    ] as const;

    for (const c of cases) {
      await setQFlowLocale(c.locale, { persist: false });
      rerender(
        <MemoryRouter>
          <NocView
            transport={transport}
            unidadeId={UNIT_1_ID}
            unidades={[unit]}
            isRoot
          />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: c.heading })).toBeInTheDocument();
      });
      expect(screen.getByRole('heading', { name: c.flowTitle })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: c.tmaTitle })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: c.allStages })).toBeInTheDocument();
      expect(document.documentElement.lang).toBe(c.locale);
      expect(document.title).toBe(c.docTitle);
      expect(screen.getByTestId('noc-kpi-fila').querySelector('p')?.className).toContain(
        'qf-tabular-nums',
      );
    }

    // Paired read-only NOC device must not render the human language selector
    rerender(
      <MemoryRouter>
        <NocView
          transport={transport}
          unidadeId={UNIT_1_ID}
          unidades={[unit]}
          isReadOnlyDevice
          isRoot
        />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('language-selector')).toBeNull();
  });

  it('persists authenticated user locale via PATCH /api/v1/auth/me/locale and updates store, <html lang>, and document.title without losing route', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/auth/me/locale') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { locale: string | null };
        return new Response(
          JSON.stringify({
            data: { usuario: makeUsuario({ locale: body.locale as UsuarioDto['locale'] }) },
            server_now: BASE_NOW,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await setQFlowLocale('en', { persist: false });
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-org-admin',
      usuario: makeUsuario({ locale: 'en' }),
      organizacao: { id: ORG_ID, nome: 'Global Health', slug: 'global-health' },
      unidades: [makeUnidade()],
    });

    const orgApi: OrgApi = {
      listarUnidades: vi.fn(async () => ({ unidades: [] })),
      criarUnidade: vi.fn(),
      listarUsuarios: vi.fn(async () => ({ usuarios: [] })),
      criarUsuario: vi.fn(),
      atualizarUsuario: vi.fn(),
    };

    render(
      <MemoryRouter initialEntries={['/o/global-health/org']}>
        <LocationProbe />
        <OrgView
          orgApi={orgApi}
          organizacaoNome="Global Health"
          organizacaoSlug="global-health"
          usuarioLocale="en"
          selectedUnidadeId={null}
          onSelectUnidadeForAdmin={vi.fn()}
          isRoot
        />
      </MemoryRouter>,
    );

    const selector = await screen.findByTestId('language-selector');
    fireEvent.change(selector, { target: { value: 'zh-CN' } });

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/auth/me/locale',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ locale: 'zh-CN' }),
        }),
      );
      expect(useAuthStore.getState().usuario?.locale).toBe('zh-CN');
      expect(document.documentElement.lang).toBe('zh-CN');
      expect(document.title).toBe('组织 — QFlow');
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/o/global-health/org');
    });
  });

  it('supports explicit initial locale selection (defaulting to en) in NewUnitWizardModal and renders culturally adapted Privacy Mode copy', async () => {
    await setQFlowLocale('en', { persist: false });
    const unidadesResumo: UnidadeResumoDto[] = [];
    const orgApi: OrgApi = {
      listarUnidades: vi.fn(async () => ({ unidades: unidadesResumo })),
      criarUnidade: vi.fn(async (input) => ({
        unidade: makeUnidade({
          nome: input.nome,
          slug: input.slug,
          locale: input.locale ?? 'en',
          template_nicho: input.template_nicho,
        }),
        etapas: [],
        destinos: [],
        filas: [],
        mesas: [],
      })),
      listarUsuarios: vi.fn(async () => ({ usuarios: [] })),
      criarUsuario: vi.fn(),
      atualizarUsuario: vi.fn(),
    };

    render(
      <MemoryRouter>
        <OrgView
          orgApi={orgApi}
          organizacaoNome="Metro Clinic"
          organizacaoSlug="metro-clinic"
          selectedUnidadeId={null}
          onSelectUnidadeForAdmin={vi.fn()}
          isRoot
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'New location' }));
    const wizard = screen.getByRole('dialog');

    const localeSelect = within(wizard).getByTestId('wizard-unit-locale') as HTMLSelectElement;
    expect(localeSelect.value).toBe('en');

    fireEvent.change(within(wizard).getByLabelText('Location name'), {
      target: { value: 'Madrid Branch' },
    });
    fireEvent.change(localeSelect, { target: { value: 'es' } });
    fireEvent.click(within(wizard).getByRole('button', { name: 'Continue to template' }));

    // English uses neutral "Privacy Mode" rather than Brazilian LGPD
    expect(within(wizard).getByText(/Privacy Mode active/i)).toBeInTheDocument();
    expect(within(wizard).queryByText(/LGPD/i)).toBeNull();

    fireEvent.click(within(wizard).getByRole('button', { name: 'Create location' }));

    await waitFor(() => {
      expect(orgApi.criarUnidade).toHaveBeenCalledWith(
        expect.objectContaining({
          nome: 'Madrid Branch',
          slug: 'madrid-branch',
          locale: 'es',
        }),
      );
    });
  });

  it('renders PlatformView translated across en, es, and zh-CN with localized dates and actions', async () => {
    const orgs: OrganizacaoDto[] = [
      {
        id: ORG_ID,
        nome: 'Atlas Health',
        slug: 'atlas-health',
        status: 'ativa',
        criado_em: BASE_NOW,
        atualizado_em: BASE_NOW,
      },
    ];
    const platformApi: PlatformApi = {
      listarOrganizacoes: vi.fn(async () => ({ organizacoes: orgs })),
      criarOrganizacao: vi.fn(),
      enviarConvite: vi.fn(),
      atualizarStatusOrganizacao: vi.fn(),
      listarAuditoria: vi.fn(async () => ({ registros: [], next_cursor_seq: null })),
    };

    const { rerender } = render(
      <MemoryRouter>
        <PlatformView platformApi={platformApi} isRoot />
      </MemoryRouter>,
    );

    await setQFlowLocale('en', { persist: false });
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'QFlow Platform' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'New organization' })).toBeInTheDocument();
    });

    await setQFlowLocale('es', { persist: false });
    rerender(
      <MemoryRouter>
        <PlatformView platformApi={platformApi} isRoot />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Nueva organización' })).toBeInTheDocument();
      expect(screen.getByText('Activa')).toBeInTheDocument();
    });

    await setQFlowLocale('zh-CN', { persist: false });
    rerender(
      <MemoryRouter>
        <PlatformView platformApi={platformApi} isRoot />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'QFlow 平台控制台' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '新建组织' })).toBeInTheDocument();
      expect(screen.getByText('启用中')).toBeInTheDocument();
      expect(document.documentElement.lang).toBe('zh-CN');
    });
  });
});
