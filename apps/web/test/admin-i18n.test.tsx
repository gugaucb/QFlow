import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type {
  DispositivoPareadoDto,
  NocStreamSnapshot,
  QueueTransport,
  StreamHandlers,
  UnidadeDto,
} from '@qflow/contracts';
import { AdminView } from '../src/features/admin/index.js';
import { getActiveQFlowLocale, i18n, setQFlowLocale } from '../src/i18n/index.js';
import type { AdminUnitApi } from '../src/transports/admin-api.js';

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_ID = '01950000-0000-7000-8000-000000000010';
const DEVICE_ID = '01950000-0000-7000-8000-000000000601';
const BASE_NOW = '2026-12-13T14:00:00.000Z';

function makeUnidade(overrides: Partial<UnidadeDto> = {}): UnidadeDto {
  return {
    id: UNIT_ID,
    organizacao_id: ORG_ID,
    nome: 'Global Clinic',
    slug: 'global-clinic',
    timezone: 'America/Sao_Paulo',
    locale: 'en',
    hora_virada_expediente: '00:00',
    recepcao_aberta: false,
    horario_funcionamento: 'Mon-Fri 08:00-18:00',
    template_nicho: 'saude',
    modo_multi_etapa: true,
    dicionario_rotulos: { rotulo_pessoa: 'Patient' },
    voz_sintetizada: true,
    fonte_extra_grande_padrao: false,
    impressao_termica: false,
    midia_tv: false,
    video_propaganda_url: null,
    modo_privacidade_lgpd: true,
    criado_em: BASE_NOW,
    atualizado_em: BASE_NOW,
    ...overrides,
  };
}

function makeDevice(overrides: Partial<DispositivoPareadoDto> = {}): DispositivoPareadoDto {
  return {
    id: DEVICE_ID,
    organizacao_id: ORG_ID,
    unidade_id: UNIT_ID,
    tipo: 'totem',
    apelido: 'Lobby Kiosk',
    locale: 'es',
    mesa_padrao_id: null,
    escopos: [],
    ultimo_heartbeat_em: BASE_NOW,
    revogado_em: null,
    criado_em: BASE_NOW,
    ...overrides,
  };
}

function makeTransport(): QueueTransport {
  const snapshot: NocStreamSnapshot = {
    organizacao: { nome: 'QFlow Health', slug: 'qflow-health' },
    unidade: { nome: 'Global Clinic', slug: 'global-clinic' },
    mesas: [],
    filas: [],
    etapas: [],
    destinos: [],
    passagens_ativas: [],
    kpis_expediente: {
      fila_agora: 0,
      acima_sla: 0,
      em_atendimento: 0,
      mesas_abertas: 0,
      mesas_pausa: 0,
      mesas_fechadas: 0,
      tma_segundos: null,
      taxa_conclusao: null,
    },
    series_horarias: [],
    dispositivos_status: [],
    alertas_ativos: [],
    expediente_status: 'encerrado',
    last_seq: 1,
    server_now: BASE_NOW,
  };

  return {
    connect(_stream: unknown, _params: unknown, handlers: unknown) {
      queueMicrotask(() => {
        (handlers as StreamHandlers<'noc'>).onSnapshot(snapshot);
      });
      return { close: vi.fn() };
    },
    toggleRecepcao: vi.fn(),
    encerrarExpediente: vi.fn(),
    trocarAtendenteMesa: vi.fn(),
    forcarPausaMesa: vi.fn(),
    destravarPinMesa: vi.fn(),
    reinserirPassagem: vi.fn(),
    reencaminharPassagem: vi.fn(),
    emitirSenha: vi.fn(),
    entrarMesaPin: vi.fn(),
    chamarProximo: vi.fn(),
    previewSenha: vi.fn(),
    chamarEspecifica: vi.fn(),
    chamarNovamente: vi.fn(),
    pularPassagem: vi.fn(),
    concluirPassagem: vi.fn(),
    encaminharPassagem: vi.fn(),
    pausarMesa: vi.fn(),
    retomarMesa: vi.fn(),
    consultarPublicoSenha: vi.fn(),
    lookupSenhaPorCodigo: vi.fn(),
  } as unknown as QueueTransport;
}

function makeAdminApi(overrides: Partial<AdminUnitApi> = {}): AdminUnitApi {
  return {
    listarFilas: vi.fn(async () => ({ filas: [] })),
    criarFila: vi.fn(),
    atualizarFila: vi.fn(),
    listarEtapas: vi.fn(async () => ({ etapas: [] })),
    criarEtapa: vi.fn(),
    atualizarEtapa: vi.fn(),
    listarDestinos: vi.fn(async () => ({ destinos: [] })),
    criarDestino: vi.fn(),
    atualizarDestino: vi.fn(),
    listarMesas: vi.fn(async () => ({ mesas: [] })),
    criarMesa: vi.fn(),
    atualizarMesa: vi.fn(),
    atualizarConfiguracoes: vi.fn(async (_unitId, input) => ({
      unidade: makeUnidade({
        ...(input.nome ? { nome: input.nome } : {}),
        ...(input.locale ? { locale: input.locale } : {}),
      }),
    })),
    reaplicarTemplate: vi.fn(),
    listarAtendentes: vi.fn(async () => ({ atendentes: [] })),
    criarAtendente: vi.fn(),
    atualizarAtendente: vi.fn(),
    redefinirPinAtendente: vi.fn(),
    listarDispositivos: vi.fn(async () => ({ dispositivos: [makeDevice()] })),
    confirmarDispositivo: vi.fn(),
    atualizarDispositivo: vi.fn(async (_unitId, _devId, input) => ({
      dispositivo: makeDevice({
        ...(input.apelido ? { apelido: input.apelido } : {}),
        ...(input.locale !== undefined ? { locale: input.locale } : {}),
      }),
    })),
    revogarDispositivo: vi.fn(),
    listarPendencias: vi.fn(async () => ({ puladas: [], encaminhadas_aguardando: [] })),
    listarEventos: vi.fn(async () => ({ eventos: [], next_cursor_seq: null })),
    exportarCsvAuditoria: vi.fn(async () => ({
      filename: 'qflow-auditoria.csv',
      content: '\uFEFFSeq,Event\n',
    })),
    ...overrides,
  };
}

describe('Admin Dashboard i18n (Ticket 06)', () => {
  beforeAll(async () => {
    await i18n.loadNamespaces(['admin']);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('translates all 3 tabs and uses culturally adapted privacy mode labels in all 4 locales', async () => {
    const cases = [
      {
        locale: 'en' as const,
        tabs: ['Operations', 'Queues and flow', 'Devices and location'],
        privacy: 'Privacy Mode',
        title: 'Admin Panel',
      },
      {
        locale: 'pt-BR' as const,
        tabs: ['Operação', 'Filas e fluxo', 'Dispositivos e unidade'],
        privacy: 'Modo Privacidade LGPD',
        title: 'Painel administrativo',
      },
      {
        locale: 'es' as const,
        tabs: ['Operación', 'Colas y flujo', 'Dispositivos y sede'],
        privacy: 'Modo de Privacidad',
        title: 'Panel administrativo',
      },
      {
        locale: 'zh-CN' as const,
        tabs: ['运营', '队列与流程', '设备与门店'],
        privacy: '隐私保护模式',
        title: '管理后台',
      },
    ];

    for (const c of cases) {
      await setQFlowLocale(c.locale, { persist: false, namespaces: ['admin'] });
      const { unmount } = render(
        <MemoryRouter>
          <AdminView
            transport={makeTransport()}
            adminApi={makeAdminApi()}
            unidade={makeUnidade({ locale: c.locale })}
            initialTab="dispositivos_unidade"
          />
        </MemoryRouter>,
      );

      expect(screen.getByRole('heading', { name: c.title })).toBeInTheDocument();
      for (const tabLabel of c.tabs) {
        expect(screen.getByRole('tab', { name: new RegExp(tabLabel) })).toBeInTheDocument();
      }
      expect(screen.getByLabelText(c.privacy)).toBeInTheDocument();
      unmount();
    }
  });

  it('updates unidades.locale and dispositivos_pareados.locale (including null inherit)', async () => {
    await setQFlowLocale('en', { persist: false, namespaces: ['admin'] });
    const adminApi = makeAdminApi();

    render(
      <MemoryRouter>
        <AdminView
          transport={makeTransport()}
          adminApi={adminApi}
          unidade={makeUnidade({ locale: 'en' })}
          initialTab="dispositivos_unidade"
        />
      </MemoryRouter>,
    );

    // Wait for paired device list to load
    await waitFor(() => {
      expect(screen.getByText('Lobby Kiosk')).toBeInTheDocument();
    });
    expect(screen.getByTestId(`device-row-${DEVICE_ID}`)).toHaveTextContent('Español');

    // Update unit default locale to zh-CN
    fireEvent.change(screen.getByLabelText('Default location language'), {
      target: { value: 'zh-CN' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save location settings' }));

    await waitFor(() => {
      expect(adminApi.atualizarConfiguracoes).toHaveBeenCalledWith(
        UNIT_ID,
        expect.objectContaining({ locale: 'zh-CN' }),
      );
    });

    // Clear device locale override back to inherit (null)
    const editButtons = screen.getAllByRole('button', { name: 'Edit' });
    fireEvent.click(editButtons[0]!);
    const deviceLocaleSelect = screen.getByLabelText('Device language (optional)');
    fireEvent.change(deviceLocaleSelect, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save device' }));

    await waitFor(() => {
      expect(adminApi.atualizarDispositivo).toHaveBeenCalledWith(
        UNIT_ID,
        DEVICE_ID,
        expect.objectContaining({ locale: null }),
      );
    });
  });

  it('passes active locale when exporting audit CSV and respects pt-BR zero pluralization', async () => {
    await setQFlowLocale('pt-BR', { persist: false, namespaces: ['admin'] });
    const adminApi = makeAdminApi();

    render(
      <MemoryRouter>
        <AdminView
          transport={makeTransport()}
          adminApi={adminApi}
          unidade={makeUnidade({ locale: 'pt-BR' })}
          initialTab="operacao"
        />
      </MemoryRouter>,
    );

    // pt-BR zero summary renders cleanly
    expect(screen.getByText(/0 aguardando · 0 em atendimento · 0 puladas/)).toBeInTheDocument();

    // Switch to timeline tab and trigger CSV export
    fireEvent.click(screen.getByRole('tab', { name: 'Linha do tempo' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Exportar CSV' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));

    await waitFor(() => {
      expect(adminApi.exportarCsvAuditoria).toHaveBeenCalledWith(
        UNIT_ID,
        expect.objectContaining({ locale: 'pt-BR' }),
      );
    });
  });

  it('prefers usuarioLocale over unidade.locale and avoids overriding locale when both are null', async () => {
    // When both are null and browser detection is disabled in test setup, keep current locale (pt-BR)
    await setQFlowLocale('pt-BR', { persist: false, namespaces: ['admin'] });
    const { unmount } = render(
      <MemoryRouter>
        <AdminView
          transport={makeTransport()}
          adminApi={makeAdminApi()}
          unidade={makeUnidade({ locale: undefined })}
        />
      </MemoryRouter>,
    );
    expect(getActiveQFlowLocale()).toBe('pt-BR');
    unmount();

    // When usuarioLocale is set, it overrides unidade.locale
    render(
      <MemoryRouter>
        <AdminView
          transport={makeTransport()}
          adminApi={makeAdminApi()}
          unidade={makeUnidade({ locale: 'es' })}
          usuarioLocale="zh-CN"
        />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(getActiveQFlowLocale()).toBe('zh-CN');
      expect(screen.getByRole('heading', { name: '管理后台' })).toBeInTheDocument();
    });
  });
});
