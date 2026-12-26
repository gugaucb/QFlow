import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { i18n } from '../src/i18n/index.js';
import type {
  AtendenteDto,
  DestinoDto,
  DispositivoPareadoDto,
  EtapaDto,
  EventoSenhaDto,
  FilaDto,
  MesaDto,
  NocStreamEvent,
  NocStreamSnapshot,
  OrganizacaoDto,
  PassagemDto,
  QueueTransport,
  SseStreamName,
  StreamHandlers,
  StreamParamsMap,
  StreamSubscription,
  UnidadeDto,
  UnidadeResumoDto,
  UsuarioDto,
} from '@qflow/contracts';
import { COR_SWATCH_KEYS, createDefaultHorariosFuncionamento } from '@qflow/domain';
import {
  AdminView,
  canReapplyNicheTemplate,
  isDeviceOnline,
  validateAtendentePin,
  validateCsvDateRange,
  validateFilaForm,
} from '../src/features/admin/index.js';
import { OrgView } from '../src/features/org/index.js';
import { PlatformView } from '../src/features/platform/index.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import type { AdminUnitApi } from '../src/transports/admin-api.js';
import type { OrgApi } from '../src/transports/org-api.js';
import type { PlatformApi } from '../src/transports/platform-api.js';

beforeAll(async () => {
  await i18n.loadNamespaces(['admin']);
});

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_1_ID = '01950000-0000-7000-8000-000000000010';

beforeAll(async () => {
  await i18n.loadNamespaces(['noc', 'org', 'platform']);
});
const UNIT_2_ID = '01950000-0000-7000-8000-000000000011';
const EXP_ID = '01950000-0000-7000-8000-000000000020';
const ETAPA_1_ID = '01950000-0000-7000-8000-000000000101';
const ETAPA_2_ID = '01950000-0000-7000-8000-000000000102';
const DEST_1_ID = '01950000-0000-7000-8000-000000000201';
const DEST_2_ID = '01950000-0000-7000-8000-000000000202';
const FILA_E_ID = '01950000-0000-7000-8000-000000000301';
const FILA_P_ID = '01950000-0000-7000-8000-000000000302';
const FILA_G_ID = '01950000-0000-7000-8000-000000000303';
const MESA_1_ID = '01950000-0000-7000-8000-000000000401';
const MESA_2_ID = '01950000-0000-7000-8000-000000000402';
const ATENDENTE_1_ID = '01950000-0000-7000-8000-000000000501';
const ATENDENTE_2_ID = '01950000-0000-7000-8000-000000000502';
const DEVICE_1_ID = '01950000-0000-7000-8000-000000000601';
const PASSAGEM_ACTIVE_ID = '01950000-0000-7000-8000-000000000701';
const PASSAGEM_PULADA_ID = '01950000-0000-7000-8000-000000000702';
const PASSAGEM_ENCAM_ID = '01950000-0000-7000-8000-000000000703';

const BASE_NOW = '2026-12-13T14:00:00.000Z';

function makeUnidade(overrides: Partial<UnidadeDto> = {}): UnidadeDto {
  return {
    id: UNIT_1_ID,
    organizacao_id: ORG_ID,
    nome: 'Unidade Centro',
    slug: 'centro',
    timezone: 'America/Sao_Paulo',
    hora_virada_expediente: '00:00',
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
    atualizado_em: BASE_NOW,
    ...overrides,
  };
}

function makeDefaultFilas(): FilaDto[] {
  return [
    {
      id: FILA_E_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      nome: 'Especial 80+',
      prefixo: 'E',
      obrigatoria: true,
      peso: 3,
      sla_minutos: 10,
      encaminha_por_padrao: true,
      descricao_curta: '80 anos ou mais',
      icone: 'HeartHandshake',
      cor_swatch: 'crimson',
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
    },
    {
      id: FILA_P_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      nome: 'Prioridade Legal',
      prefixo: 'P',
      obrigatoria: true,
      peso: 2,
      sla_minutos: 15,
      encaminha_por_padrao: true,
      descricao_curta: '60+, gestantes e PCD',
      icone: 'Accessibility',
      cor_swatch: 'cobalt',
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
    },
    {
      id: FILA_G_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      nome: 'Atendimento Geral',
      prefixo: 'G',
      obrigatoria: false,
      peso: 1,
      sla_minutos: 25,
      encaminha_por_padrao: true,
      descricao_curta: 'Consultas e exames',
      icone: 'Users',
      cor_swatch: 'emerald',
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
    },
  ];
}

function makeDefaultEtapas(): EtapaDto[] {
  return [
    {
      id: ETAPA_1_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      nome: 'Recepção',
      ordem: 1,
      rotulo_mesa: 'Guichê',
      meta_tma_minutos: 4,
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
    },
    {
      id: ETAPA_2_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      nome: 'Atendimento Clínico',
      ordem: 2,
      rotulo_mesa: 'Consultório',
      meta_tma_minutos: 15,
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
    },
  ];
}

function makeDefaultDestinos(): DestinoDto[] {
  return [
    {
      id: DEST_1_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      etapa_id: ETAPA_1_ID,
      nome: 'Recepção Principal',
      sla_minutos: 10,
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
    },
    {
      id: DEST_2_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      etapa_id: ETAPA_2_ID,
      nome: 'Consultório 01',
      sla_minutos: 20,
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
    },
  ];
}

function makeDefaultMesas(overrides: Partial<MesaDto>[] = []): MesaDto[] {
  const base: MesaDto[] = [
    {
      id: MESA_1_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      etapa_id: ETAPA_1_ID,
      destino_id: DEST_1_ID,
      nome: 'Guichê 01',
      status: 'aberta',
      atendente_atual_id: ATENDENTE_1_ID,
      atendente_atual_nome: 'Ana Paula',
      fila_ids: [FILA_E_ID, FILA_P_ID, FILA_G_ID],
      pin_tentativas_falhas: 0,
      pin_bloqueada_ate: null,
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
      atualizado_em: BASE_NOW,
      ...(overrides[0] ?? {}),
    },
    {
      id: MESA_2_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      etapa_id: ETAPA_2_ID,
      destino_id: DEST_2_ID,
      nome: 'Consultório 01',
      status: 'aberta',
      atendente_atual_id: ATENDENTE_2_ID,
      atendente_atual_nome: 'Carlos Eduardo',
      fila_ids: [],
      pin_tentativas_falhas: 5,
      pin_bloqueada_ate: new Date(Date.now() + 240_000).toISOString(),
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
      atualizado_em: BASE_NOW,
      ...(overrides[1] ?? {}),
    },
  ];
  return base;
}

function makePassagem(overrides: Partial<PassagemDto> & { id: string; codigo: string }): PassagemDto {
  return {
    organizacao_id: ORG_ID,
    unidade_id: UNIT_1_ID,
    expediente_id: EXP_ID,
    senha_id: '01950000-0000-7000-8000-000000000801',
    peso_herdado: 1,
    fila_id: FILA_G_ID,
    etapa_id: ETAPA_1_ID,
    destino_id: DEST_1_ID,
    ordem: 1,
    estado: 'esperando',
    mesa_id: null,
    atendente_id: null,
    sla_minutos_aplicado: null,
    estourou_sla: null,
    entrada_em: '2026-12-13T13:50:00.000Z',
    chamada_em: null,
    finalizada_em: null,
    total_chamadas: 0,
    ultima_chamada_em: null,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<NocStreamSnapshot> = {}): NocStreamSnapshot {
  return {
    mesas: makeDefaultMesas(),
    filas: makeDefaultFilas(),
    etapas: makeDefaultEtapas(),
    destinos: makeDefaultDestinos(),
    passagens_ativas: [
      makePassagem({
        id: PASSAGEM_ACTIVE_ID,
        codigo: 'P-012',
        estado: 'em_atendimento',
        mesa_id: MESA_1_ID,
        atendente_id: ATENDENTE_1_ID,
        chamada_em: '2026-12-13T13:58:00.000Z',
        total_chamadas: 1,
        ultima_chamada_em: '2026-12-13T13:58:00.000Z',
      }),
    ],
    kpis_expediente: {
      fila_agora: 1,
      acima_sla: 0,
      em_atendimento: 1,
      mesas_abertas: 2,
      mesas_pausa: 0,
      mesas_fechadas: 0,
      tma_segundos: 180,
      taxa_conclusao: 0.95,
    },
    series_horarias: [],
    dispositivos_status: [
      {
        dispositivo_id: DEVICE_1_ID,
        tipo: 'totem',
        apelido: 'Totem Entrada',
        online: true,
        ultimo_heartbeat_em: BASE_NOW,
      },
    ],
    alertas_ativos: [],
    last_seq: 1,
    server_now: BASE_NOW,
    ...overrides,
  };
}

function createMockTransport(snapshot: NocStreamSnapshot) {
  let handlersRef: StreamHandlers<'noc'> | null = null;

  const transport: QueueTransport & {
    emitNocEvent: (event: NocStreamEvent) => void;
  } = {
    emitNocEvent(event) {
      handlersRef?.onEvent(event);
    },
    connect<K extends SseStreamName>(
      _stream: K,
      _params: StreamParamsMap[K],
      handlers: StreamHandlers<K>,
    ): StreamSubscription {
      handlersRef = handlers as unknown as StreamHandlers<'noc'>;
      queueMicrotask(() => {
        handlersRef?.onSnapshot(snapshot);
      });
      return {
        close: () => {
          handlersRef = null;
        },
      };
    },
    emitirSenha: vi.fn(),
    entrarPinMesa: vi.fn(),
    sairMesa: vi.fn(),
    chamarProximo: vi.fn(),
    previewSenha: vi.fn(),
    chamarEspecifica: vi.fn(),
    chamarNovamente: vi.fn(),
    pularPassagem: vi.fn(),
    concluirPassagem: vi.fn(),
    encaminharPassagem: vi.fn(),
    reencaminharPassagem: vi.fn(async (_u, id, novoDestinoId) => ({
      passagem: makePassagem({
        id,
        codigo: 'G-019',
        ordem: 2,
        etapa_id: ETAPA_2_ID,
        destino_id: novoDestinoId,
      }),
    })),
    pausarMesa: vi.fn(),
    retomarMesa: vi.fn(),
    toggleRecepcao: vi.fn(async (_u, recepcaoAberta) => ({
      unidade: makeUnidade({ recepcao_aberta: recepcaoAberta }),
    })),
    encerrarExpediente: vi.fn(async () => ({ recepcao_aberta: false })),
    forcarPausaMesa: vi.fn(async (_u, mesaId) => ({
      mesa: makeDefaultMesas()[0] ?? {
        ...makeDefaultMesas()[0]!,
        id: mesaId,
        status: 'pausa',
      },
    })),
    trocarAtendenteMesa: vi.fn(async (_u, mesaId, novoAtendenteId) => ({
      mesa: {
        ...makeDefaultMesas()[0]!,
        id: mesaId,
        atendente_atual_id: novoAtendenteId,
      },
    })),
    destravarPinMesa: vi.fn(async (_u, mesaId) => ({
      mesa: {
        ...makeDefaultMesas()[1]!,
        id: mesaId,
        pin_tentativas_falhas: 0,
        pin_bloqueada_ate: null,
      },
    })),
    reinserirPassagem: vi.fn(async (_u, passagemId) => ({
      passagem: makePassagem({ id: passagemId, codigo: 'G-014', estado: 'esperando' }),
    })),
  };

  return transport;
}

function createMockAdminApi(overrides: Partial<AdminUnitApi> = {}): AdminUnitApi {
  const atendentes: AtendenteDto[] = [
    {
      id: ATENDENTE_1_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      usuario_id: null,
      nome: 'Ana Paula',
      modo_autenticacao: 'pin',
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
      atualizado_em: BASE_NOW,
    },
    {
      id: ATENDENTE_2_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      usuario_id: null,
      nome: 'Carlos Eduardo',
      modo_autenticacao: 'pin',
      ativo: true,
      criado_em: '2026-12-13T08:00:00.000Z',
      atualizado_em: BASE_NOW,
    },
  ];
  const dispositivos: DispositivoPareadoDto[] = [
    {
      id: DEVICE_1_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      tipo: 'totem',
      apelido: 'Totem Entrada',
      mesa_padrao_id: null,
      escopos: [],
      ultimo_heartbeat_em: BASE_NOW,
      revogado_em: null,
      criado_em: '2026-12-13T08:00:00.000Z',
    },
  ];

  const eventos: EventoSenhaDto[] = [
    {
      seq: 12,
      id: '01950000-0000-7000-8000-000000000901',
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      expediente_id: EXP_ID,
      senha_id: '01950000-0000-7000-8000-000000000801',
      passagem_id: PASSAGEM_ACTIVE_ID,
      tipo: 'chamada',
      mesa_id: MESA_1_ID,
      atendente_id: ATENDENTE_1_ID,
      ator_usuario_id: null,
      payload: { codigo: 'P-012' },
      criado_em: '2026-12-13T13:58:00.000Z',
    },
  ];

  return {
    listarFilas: vi.fn(async () => ({ filas: makeDefaultFilas() })),
    criarFila: vi.fn(async (_u, input) => ({
      fila: {
        id: '01950000-0000-7000-8000-000000000399',
        organizacao_id: ORG_ID,
        unidade_id: UNIT_1_ID,
        obrigatoria: false,
        ativo: true,
        criado_em: BASE_NOW,
        ...input,
      },
    })),
    atualizarFila: vi.fn(async (_u, filaId, input) => ({
      fila: { ...makeDefaultFilas()[0]!, id: filaId, ...input },
    })),
    listarEtapas: vi.fn(async () => ({ etapas: makeDefaultEtapas() })),
    criarEtapa: vi.fn(async (_u, input) => ({
      etapa: {
        id: '01950000-0000-7000-8000-000000000199',
        organizacao_id: ORG_ID,
        unidade_id: UNIT_1_ID,
        ativo: true,
        criado_em: BASE_NOW,
        ...input,
      },
    })),
    atualizarEtapa: vi.fn(async (_u, id, input) => ({
      etapa: { ...makeDefaultEtapas()[0]!, id, ...input },
    })),
    listarDestinos: vi.fn(async () => ({ destinos: makeDefaultDestinos() })),
    criarDestino: vi.fn(async (_u, input) => ({
      destino: {
        id: '01950000-0000-7000-8000-000000000299',
        organizacao_id: ORG_ID,
        unidade_id: UNIT_1_ID,
        ativo: true,
        criado_em: BASE_NOW,
        ...input,
      },
    })),
    atualizarDestino: vi.fn(async (_u, id, input) => ({
      destino: { ...makeDefaultDestinos()[0]!, id, ...input },
    })),
    listarMesas: vi.fn(async () => ({ mesas: makeDefaultMesas() })),
    criarMesa: vi.fn(async (_u, input) => ({
      mesa: { ...makeDefaultMesas()[0]!, ...input },
    })),
    atualizarMesa: vi.fn(async (_u, id, input) => ({
      mesa: { ...makeDefaultMesas()[0]!, id, ...input },
    })),
    atualizarConfiguracoes: vi.fn(async (_u, input) => ({
      unidade: makeUnidade(input),
    })),
    reaplicarTemplate: vi.fn(async (_u, template_nicho) => ({
      unidade: makeUnidade({ template_nicho }),
      etapas: makeDefaultEtapas(),
      destinos: makeDefaultDestinos(),
      filas: makeDefaultFilas(),
      mesas: makeDefaultMesas(),
    })),
    listarAtendentes: vi.fn(async () => ({ atendentes })),
    criarAtendente: vi.fn(async (_u, input) => ({
      atendente: {
        id: '01950000-0000-7000-8000-000000000599',
        organizacao_id: ORG_ID,
        unidade_id: UNIT_1_ID,
        usuario_id: input.usuario_id ?? null,
        nome: input.nome,
        modo_autenticacao: input.modo_autenticacao,
        ativo: true,
        criado_em: BASE_NOW,
        atualizado_em: BASE_NOW,
      },
    })),
    atualizarAtendente: vi.fn(async (_u, id, input) => ({
      atendente: { ...atendentes[0]!, id, ...input },
    })),
    redefinirPinAtendente: vi.fn(async () => ({
      atendente: atendentes[0]!,
      pin_gerado: '7391',
    })),
    listarDispositivos: vi.fn(async () => ({ dispositivos })),
    confirmarDispositivo: vi.fn(async (_u, input) => ({
      dispositivo: {
        id: '01950000-0000-7000-8000-000000000699',
        organizacao_id: ORG_ID,
        unidade_id: UNIT_1_ID,
        tipo: input.tipo,
        apelido: input.apelido,
        mesa_padrao_id: input.mesa_padrao_id ?? null,
        escopos: [],
        ultimo_heartbeat_em: BASE_NOW,
        revogado_em: null,
        criado_em: BASE_NOW,
      },
    })),
    atualizarDispositivo: vi.fn(async (_u, id, input) => ({
      dispositivo: {
        ...dispositivos[0]!,
        id,
        apelido: input.apelido ?? dispositivos[0]!.apelido,
      },
    })),
    revogarDispositivo: vi.fn(async (_u, id) => ({
      dispositivo: { ...dispositivos[0]!, id, revogado_em: BASE_NOW },
    })),
    listarPendencias: vi.fn(async () => ({
      puladas: [
        makePassagem({
          id: PASSAGEM_PULADA_ID,
          codigo: 'G-014',
          estado: 'pulada',
        }),
      ],
      encaminhadas_aguardando: [
        makePassagem({
          id: PASSAGEM_ENCAM_ID,
          codigo: 'G-019',
          ordem: 2,
          estado: 'esperando',
          etapa_id: ETAPA_2_ID,
          destino_id: DEST_2_ID,
        }),
      ],
    })),
    listarEventos: vi.fn(async () => ({
      eventos,
      next_cursor_seq: null,
    })),
    exportarCsvAuditoria: vi.fn(async () => ({
      filename: 'qflow-auditoria-2026-12-13-a-2026-12-13.csv',
      content: '\uFEFFseq;tipo\n12;chamada\n',
    })),
    ...overrides,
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
}

describe('Visão 4 — Pure State Seams', () => {
  it('blocks niche template reapplication when reception is open or any passagem is active', () => {
    const activePassagem = makePassagem({
      id: PASSAGEM_ACTIVE_ID,
      codigo: 'P-012',
      estado: 'esperando',
    });

    expect(
      canReapplyNicheTemplate({ recepcaoAberta: true, passagensAtivas: [] }).allowed,
    ).toBe(false);
    expect(
      canReapplyNicheTemplate({
        recepcaoAberta: false,
        passagensAtivas: [activePassagem],
      }).allowed,
    ).toBe(false);
    expect(
      canReapplyNicheTemplate({
        recepcaoAberta: false,
        passagensAtivas: [
          makePassagem({ id: PASSAGEM_PULADA_ID, codigo: 'G-014', estado: 'concluida' }),
        ],
      }).allowed,
    ).toBe(true);
  });

  it('validates Queue form, legal E/P precedence, non-trivial PINs, and 90-day CSV window', () => {
    const filas = makeDefaultFilas();

    expect(
      validateFilaForm(
        {
          nome: 'Exames',
          prefixo: 'E',
          peso: 1,
          sla_minutos: null,
          encaminha_por_padrao: false,
          descricao_curta: null,
          icone: 'Users',
          cor_swatch: 'teal',
        },
        filas,
        null,
      ),
    ).toMatch(/prefixo/i);

    expect(
      validateFilaForm(
        {
          nome: 'Especial 80+',
          prefixo: 'E',
          peso: 1,
          sla_minutos: 10,
          encaminha_por_padrao: true,
          descricao_curta: null,
          icone: 'HeartHandshake',
          cor_swatch: 'crimson',
        },
        filas,
        filas[0]!,
      ),
    ).toMatch(/Fila E/i);

    expect(validateAtendentePin('1234')).toMatch(/previsível/i);
    expect(validateAtendentePin('0000')).toMatch(/previsível/i);
    expect(validateAtendentePin('2580')).toBeNull();

    expect(validateCsvDateRange('2026-01-01', '2026-06-01')).toMatch(/90 dias/i);
    expect(validateCsvDateRange('2026-12-01', '2026-12-13')).toBeNull();

    const baseNowMs = Date.parse(BASE_NOW);
    const device: DispositivoPareadoDto = {
      id: DEVICE_1_ID,
      organizacao_id: ORG_ID,
      unidade_id: UNIT_1_ID,
      tipo: 'totem',
      apelido: 'Totem Entrada',
      mesa_padrao_id: null,
      escopos: [],
      ultimo_heartbeat_em: BASE_NOW,
      revogado_em: null,
      criado_em: BASE_NOW,
    };
    expect(
      isDeviceOnline(
        device,
        [
          {
            dispositivo_id: DEVICE_1_ID,
            tipo: 'totem',
            apelido: 'Totem Entrada',
            online: true,
            ultimo_heartbeat_em: BASE_NOW,
          },
        ],
        baseNowMs + 46_000,
      ),
    ).toBe(false);
    expect(isDeviceOnline(device, [], baseNowMs + 10_000)).toBe(true);
  });
});

describe('Visão 4 — Dashboard Admin Bento (/admin)', () => {
  beforeEach(() => {
    resetStores();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('enforces Editorial Light default with Dark toggle, no Fonte Extra Grande, and Operação rituals', async () => {
    const transport = createMockTransport(makeSnapshot());
    const adminApi = createMockAdminApi();
    const unidade = makeUnidade();

    const { container } = render(
      <MemoryRouter>
        <AdminView
          transport={transport}
          adminApi={adminApi}
          unidade={unidade}
          isRoot
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId(`mesa-row-${MESA_1_ID}`)).toBeInTheDocument();
    });

    const surfaceEl = container.querySelector('[data-surface="admin"]')!;
    expect(surfaceEl).toHaveAttribute('data-theme', 'light');
    expect(surfaceEl).toHaveAttribute('data-assistive-surface', 'false');
    expect(surfaceEl).toHaveAttribute('data-text-scale', 'default');
    expect(container.innerHTML).not.toContain('transition-all');

    // Switch to Dark mode
    fireEvent.click(screen.getByRole('button', { name: 'Modo escuro' }));
    expect(surfaceEl).toHaveAttribute('data-theme', 'dark');

    // Toggle Recepção aberta -> fechada
    const recepcaoSwitch = screen.getByRole('switch', { name: /Recepção aberta/i });
    fireEvent.click(recepcaoSwitch);
    await waitFor(() => {
      expect(transport.toggleRecepcao).toHaveBeenCalledWith(UNIT_1_ID, false);
    });

    // Static Destravar PIN on locked MESA_2_ID (never pulsing/bouncing)
    const lockedMesaRow = screen.getByTestId(`mesa-row-${MESA_2_ID}`);
    const unlockPinBtn = within(lockedMesaRow).getByRole('button', {
      name: /Destravar PIN/i,
    });
    expect(unlockPinBtn.className).not.toMatch(/animate-pulse|animate-bounce/);
    fireEvent.click(unlockPinBtn);
    await waitFor(() => {
      expect(transport.destravarPinMesa).toHaveBeenCalledWith(UNIT_1_ID, MESA_2_ID);
    });

    // Modal Forçar pausa with 4 options on MESA_1_ID (has active P-012)
    const activeMesaRow = screen.getByTestId(`mesa-row-${MESA_1_ID}`);
    fireEvent.click(
      within(activeMesaRow).getByRole('button', { name: /Forçar pausa/i }),
    );
    const pauseDialog = screen.getByRole('dialog');
    expect(
      within(pauseDialog).getByRole('button', {
        name: /Concluir atendimento atual e pausar/i,
      }),
    ).toBeInTheDocument();
    expect(
      within(pauseDialog).getByRole('button', { name: /Encaminhar e pausar/i }),
    ).toBeInTheDocument();
    expect(
      within(pauseDialog).getByRole('button', {
        name: /Devolver ao topo da fila e pausar/i,
      }),
    ).toBeInTheDocument();
    expect(
      within(pauseDialog).getByRole('button', { name: /Cancelar/i }),
    ).toBeInTheDocument();

    fireEvent.click(
      within(pauseDialog).getByRole('button', {
        name: /Concluir atendimento atual e pausar/i,
      }),
    );
    await waitFor(() => {
      expect(transport.forcarPausaMesa).toHaveBeenCalledWith(
        UNIT_1_ID,
        MESA_1_ID,
        'concluir',
        undefined,
      );
    });

    // Encerrar expediente explicit confirmation (drenar vs imediato)
    fireEvent.click(screen.getByRole('button', { name: /Encerrar expediente/i }));
    const closeExpDialog = screen.getByRole('dialog');
    expect(within(closeExpDialog).getByText(/Resumo de pendências/i)).toBeInTheDocument();
    fireEvent.click(
      within(closeExpDialog).getByRole('button', {
        name: /Fechar entrada e atender restantes/i,
      }),
    );
    await waitFor(() => {
      expect(transport.encerrarExpediente).toHaveBeenCalledWith(UNIT_1_ID, 'drenar');
    });

    // Auditoria: reinserir pulada & exportar CSV
    fireEvent.click(screen.getByRole('button', { name: /Reinserir na fila/i }));
    await waitFor(() => {
      expect(transport.reinserirPassagem).toHaveBeenCalledWith(
        UNIT_1_ID,
        PASSAGEM_PULADA_ID,
      );
    });

    fireEvent.click(screen.getByRole('tab', { name: /Linha do tempo/i }));
    await waitFor(() => {
      expect(adminApi.listarEventos).toHaveBeenCalled();
    });
    fireEvent.click(screen.getByRole('button', { name: /Exportar CSV/i }));
    await waitFor(() => {
      expect(adminApi.exportarCsvAuditoria).toHaveBeenCalled();
    });

    // Live SSE mesa_updated must not be shadowed after REST refreshAll()
    act(() => {
      transport.emitNocEvent({
        type: 'mesa_updated',
        seq: 99,
        server_now: BASE_NOW,
        data: {
          mesa: {
            ...makeDefaultMesas()[0]!,
            status: 'pausa',
          },
        },
      });
    });
    expect(within(screen.getByTestId(`mesa-row-${MESA_1_ID}`)).getByText(/Em pausa/i)).toBeInTheDocument();
  });

  it('enforces E/P protection, locked prefixo on edit, 8 AAA swatches, local sandbox Testar, and niche template lock', async () => {
    const transport = createMockTransport(makeSnapshot());
    const adminApi = createMockAdminApi();
    const unidadeOpen = makeUnidade({ recepcao_aberta: true });

    render(
      <MemoryRouter>
        <AdminView
          transport={transport}
          adminApi={adminApi}
          unidade={unidadeOpen}
          initialTab="filas_fluxo"
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('fila-row-E')).toBeInTheDocument();
    });

    // Mandatory E and P cannot be disabled/deleted
    const rowE = screen.getByTestId('fila-row-E');
    const rowP = screen.getByTestId('fila-row-P');
    const rowG = screen.getByTestId('fila-row-G');
    expect(within(rowE).queryByRole('button', { name: /Desativar/i })).toBeNull();
    expect(within(rowP).queryByRole('button', { name: /Desativar/i })).toBeNull();
    expect(within(rowG).getByRole('button', { name: /Desativar/i })).toBeInTheDocument();

    // Local sandbox Testar triggers preview without hitting backend create/emit endpoints
    fireEvent.click(within(rowG).getByRole('button', { name: /Testar/i }));
    expect(screen.getByTestId('fila-sandbox-preview')).toHaveTextContent('G-001');
    expect(adminApi.criarFila).not.toHaveBeenCalled();
    expect(transport.emitirSenha).not.toHaveBeenCalled();

    // Edit Fila: prefixo input is disabled and NOT sent in PATCH payload
    fireEvent.click(within(rowG).getByRole('button', { name: /Editar/i }));
    const drawer = screen.getByRole('dialog');
    const prefixoInput = within(drawer).getByLabelText('Prefixo') as HTMLInputElement;
    expect(prefixoInput).toBeDisabled();
    expect(prefixoInput.value).toBe('G');

    // Strictly 8 curated AAA swatches, zero <input type="color">
    const swatchRadios = within(drawer).getAllByRole('radio');
    expect(swatchRadios).toHaveLength(COR_SWATCH_KEYS.length);
    expect(drawer.querySelector('input[type="color"]')).toBeNull();

    fireEvent.change(within(drawer).getByLabelText('Nome da fila'), {
      target: { value: 'Geral Atualizada' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: /Salvar alterações/i }));
    await waitFor(() => {
      expect(adminApi.atualizarFila).toHaveBeenCalledWith(
        UNIT_1_ID,
        FILA_G_ID,
        expect.not.objectContaining({ prefixo: expect.anything() }),
      );
    });

    // Operational lock prevents niche template reapplication while reception is open
    const reapplyBtn = screen.getByRole('button', { name: /Reaplicar template/i });
    expect(reapplyBtn).toBeDisabled();
    expect(
      screen.getByText(/Feche a recepção antes de reaplicar/i),
    ).toBeInTheDocument();
  });

  it('allows template reapplication when reception is closed and zero passagens are active', async () => {
    const transport = createMockTransport(makeSnapshot({ passagens_ativas: [] }));
    const adminApi = createMockAdminApi();
    const unidadeClosed = makeUnidade({ recepcao_aberta: false });

    render(
      <MemoryRouter>
        <AdminView
          transport={transport}
          adminApi={adminApi}
          unidade={unidadeClosed}
          initialTab="filas_fluxo"
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('fila-row-E')).toBeInTheDocument();
    });

    const reapplyBtn = screen.getByRole('button', { name: /Reaplicar template/i });
    expect(reapplyBtn).not.toBeDisabled();
    fireEvent.click(reapplyBtn);

    const dialog = screen.getByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: /Confirmar reaplicação/i }),
    );
    await waitFor(() => {
      expect(adminApi.reaplicarTemplate).toHaveBeenCalledWith(UNIT_1_ID, 'saude');
    });
  });

  it('manages Attendants (trivial PIN rejection + single-view Redefinir PIN), Paired Devices, and Unit toggles', async () => {
    const transport = createMockTransport(makeSnapshot());
    const adminApi = createMockAdminApi();
    const unidade = makeUnidade();

    render(
      <MemoryRouter>
        <AdminView
          transport={transport}
          adminApi={adminApi}
          unidade={unidade}
          initialTab="dispositivos_unidade"
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId(`atendente-row-${ATENDENTE_1_ID}`)).toBeInTheDocument();
    });

    // Reject trivial PIN 1234 client-side
    fireEvent.click(screen.getByRole('button', { name: /Novo atendente/i }));
    const attDialog = screen.getByRole('dialog');
    fireEvent.change(within(attDialog).getByLabelText(/Nome do atendente/i), {
      target: { value: 'Mariana Souza' },
    });
    fireEvent.change(within(attDialog).getByLabelText(/PIN de 4 dígitos/i), {
      target: { value: '1234' },
    });
    fireEvent.click(within(attDialog).getByRole('button', { name: /Cadastrar atendente/i }));
    expect(within(attDialog).getByRole('alert')).toHaveTextContent(/previsível/i);
    expect(adminApi.criarAtendente).not.toHaveBeenCalled();

    fireEvent.change(within(attDialog).getByLabelText(/PIN de 4 dígitos/i), {
      target: { value: '5823' },
    });
    fireEvent.click(within(attDialog).getByRole('button', { name: /Cadastrar atendente/i }));
    await waitFor(() => {
      expect(adminApi.criarAtendente).toHaveBeenCalledWith(UNIT_1_ID, {
        nome: 'Mariana Souza',
        modo_autenticacao: 'pin',
        pin: '5823',
      });
    });

    // Redefinir PIN single display
    const attRow = screen.getByTestId(`atendente-row-${ATENDENTE_1_ID}`);
    fireEvent.click(within(attRow).getByRole('button', { name: /Redefinir PIN/i }));
    await waitFor(() => {
      expect(screen.getByTestId('revealed-pin-value')).toHaveTextContent('7391');
    });
    fireEvent.click(screen.getByRole('button', { name: /Entendi, ocultar PIN/i }));
    expect(screen.queryByTestId('revealed-pin-value')).toBeNull();

    // Pair new TV device with Etapa filter
    fireEvent.click(screen.getByRole('button', { name: /Parear dispositivo/i }));
    const pairDialog = screen.getByRole('dialog');
    fireEvent.change(within(pairDialog).getByLabelText(/Código de pareamento/i), {
      target: { value: 'k7m9p2' },
    });
    fireEvent.change(within(pairDialog).getByLabelText(/Tipo de dispositivo/i), {
      target: { value: 'tv' },
    });
    fireEvent.change(within(pairDialog).getByLabelText(/Apelido do dispositivo/i), {
      target: { value: 'TV Consultórios' },
    });
    fireEvent.click(within(pairDialog).getByLabelText(/Etapa: Recepção/i));
    fireEvent.click(within(pairDialog).getByRole('button', { name: /Confirmar pareamento/i }));
    await waitFor(() => {
      expect(adminApi.confirmarDispositivo).toHaveBeenCalledWith(UNIT_1_ID, {
        codigo: 'K7M9P2',
        tipo: 'tv',
        apelido: 'TV Consultórios',
        escopos: [{ etapa_id: ETAPA_1_ID }],
      });
    });

    // Toggle global unit setting (Modo privacidade LGPD)
    const lgpdSwitch = screen.getByRole('switch', { name: /Modo privacidade LGPD/i });
    fireEvent.click(lgpdSwitch);
    fireEvent.click(
      screen.getByRole('button', { name: /Salvar configurações da unidade/i }),
    );
    await waitFor(() => {
      expect(adminApi.atualizarConfiguracoes).toHaveBeenCalledWith(
        UNIT_1_ID,
        expect.objectContaining({ modo_privacidade_lgpd: false }),
      );
    });
  });

  it('shows Iniciar expediente when expediente_status is encerrado, exposes unit surface URLs, and saves full unit settings', async () => {
    const snapshot = {
      ...makeSnapshot(),
      expediente_status: 'encerrado' as const,
    };
    const transport = createMockTransport(snapshot);
    const adminApi = createMockAdminApi();
    const unidadeClosed = makeUnidade({ recepcao_aberta: false });

    render(
      <MemoryRouter>
        <AdminView
          transport={transport}
          adminApi={adminApi}
          unidade={unidadeClosed}
          organizacaoNome="Clínica Alfa"
          organizacaoSlug="clinica-alfa"
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Iniciar expediente/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Encerrar expediente/i })).toBeNull();
    expect(screen.getByTestId('admin-context-lockup')).toHaveTextContent(
      /Clínica Alfa.*Unidade Centro/,
    );

    // Quick-access screen buttons visible right on the Operação tab without guessing URLs
    const quickNav = screen.getByTestId('admin-quick-access-screens');
    expect(within(quickNav).getByRole('link', { name: /Totem de senha/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/centro/totem',
    );
    expect(within(quickNav).getByRole('link', { name: /Painel da Mesa/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/centro/mesa',
    );
    expect(within(quickNav).getByRole('link', { name: /TV de Salão/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/centro/tv',
    );
    expect(within(quickNav).getByRole('link', { name: /NOC Gerencial/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/centro/noc',
    );
    expect(within(quickNav).getByRole('link', { name: /Parear dispositivo/i })).toHaveAttribute(
      'href',
      '/parear',
    );
    expect(
      within(quickNav).getByRole('link', { name: /Acompanhamento celular/i }),
    ).toHaveAttribute('href', '/o/clinica-alfa/u/centro');

    // Per-desk "Abrir tela" button points straight to that Mesa
    const mesaRow = screen.getByTestId(`mesa-row-${MESA_1_ID}`);
    expect(within(mesaRow).getByRole('link', { name: /Abrir tela/i })).toHaveAttribute(
      'href',
      `/o/clinica-alfa/u/centro/mesa?mesa=${MESA_1_ID}`,
    );

    fireEvent.click(screen.getByRole('button', { name: /Iniciar expediente/i }));
    await waitFor(() => {
      expect(transport.toggleRecepcao).toHaveBeenCalledWith(UNIT_1_ID, true);
    });

    // Switch to Dispositivos e unidade tab
    fireEvent.click(screen.getByRole('tab', { name: /Dispositivos e unidade/i }));
    await waitFor(() => {
      expect(screen.getByText(/Acessos e URLs da Unidade/i)).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: /Abrir Totem de senha/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/centro/totem',
    );
    expect(
      screen.getByRole('link', { name: /Abrir Painel da Mesa/i }),
    ).toHaveAttribute('href', '/o/clinica-alfa/u/centro/mesa');
    expect(screen.getByRole('link', { name: /Abrir TV de Salão/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/centro/tv',
    );
    expect(screen.getByRole('link', { name: /Abrir NOC Gerencial/i })).toHaveAttribute(
      'href',
      '/o/clinica-alfa/u/centro/noc',
    );
    expect(
      screen.getByRole('link', { name: /Abrir Parear dispositivo/i }),
    ).toHaveAttribute('href', '/parear');
    expect(
      screen.getByRole('link', { name: /Abrir Acompanhamento no celular/i }),
    ).toHaveAttribute('href', '/o/clinica-alfa/u/centro');

    fireEvent.change(screen.getByLabelText(/Nome da unidade/i), {
      target: { value: 'Unidade Centro Atualizada' },
    });
    fireEvent.change(screen.getByLabelText(/Horário de virada do expediente/i), {
      target: { value: '04:30' },
    });

    // Enable structured weekly multi-period operating hours
    fireEvent.click(
      screen.getByRole('switch', {
        name: /Controlar atendimento por horários de funcionamento/i,
      }),
    );

    // Activate Saturday and add a second period (e.g. 08:00–12:00 + 14:00–18:00)
    fireEvent.click(screen.getByLabelText(/Ativar Sábado/i));
    // Verify overlapping periods show inline validation error and block save
    fireEvent.change(screen.getByLabelText(/Sábado período 2 início/i), {
      target: { value: '11:00' },
    });
    expect(screen.getByText(/Períodos sobrepostos em Sábado/i)).toBeInTheDocument();

    // Fix Saturday period 2 start back to 14:00
    fireEvent.change(screen.getByLabelText(/Sábado período 2 início/i), {
      target: { value: '14:00' },
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Salvar configurações da unidade/i }),
    );
    await waitFor(() => {
      expect(adminApi.atualizarConfiguracoes).toHaveBeenCalledWith(
        UNIT_1_ID,
        expect.objectContaining({
          nome: 'Unidade Centro Atualizada',
          timezone: 'America/Sao_Paulo',
          hora_virada_expediente: '04:30',
          horario_funcionamento: 'Seg–Sáb: 08:00–12:00 e 14:00–18:00',
          horarios_funcionamento: expect.objectContaining({
            seg: [
              { inicio: '08:00', fim: '12:00' },
              { inicio: '14:00', fim: '18:00' },
            ],
            sab: [
              { inicio: '08:00', fim: '12:00' },
              { inicio: '14:00', fim: '18:00' },
            ],
          }),
        }),
      );
    });
  });

  it('shows out-of-hours status badge in Operação and triggers Abertura emergencial', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 2026-12-14 is Monday; 12:30 BRT = 15:30Z (lunch break)
    vi.setSystemTime(new Date('2026-12-14T15:30:00.000Z'));
    try {
      const horarios = createDefaultHorariosFuncionamento();
      const unidade = makeUnidade({
        recepcao_aberta: true,
        horarios_funcionamento: horarios,
        abertura_emergencial: false,
      });
      const snapshot = {
        ...makeSnapshot({ server_now: '2026-12-14T15:30:00.000Z' }),
        expediente_status: 'aberto' as const,
      };
      const transport = createMockTransport(snapshot);
      vi.mocked(transport.toggleRecepcao).mockImplementationOnce(
        async (_u, recepcaoAberta, options) => ({
          unidade: makeUnidade({
            recepcao_aberta: recepcaoAberta,
            horarios_funcionamento: horarios,
            abertura_emergencial: recepcaoAberta
              ? (options?.aberturaEmergencial ?? false)
              : false,
          }),
          expediente_status: 'aberto',
        }),
      );
      const adminApi = createMockAdminApi();

      render(
        <MemoryRouter>
          <AdminView
            unidade={unidade}
            transport={transport}
            adminApi={adminApi}
            isRoot
          />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('operating-hours-status-badge')).toHaveTextContent(
          /Fora do horário · Retornamos hoje às 14:00\./i,
        );
      });

      fireEvent.click(
        screen.getByRole('button', { name: /Abertura emergencial/i }),
      );
      await waitFor(() => {
        expect(transport.toggleRecepcao).toHaveBeenCalledWith(UNIT_1_ID, true, {
          aberturaEmergencial: true,
        });
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows Iniciar expediente (not Expediente aberto) on first access when recepcao_aberta is false before snapshot arrives', () => {
    const transport: QueueTransport = {
      ...createMockTransport(makeSnapshot()),
      connect: vi.fn(() => ({ close: vi.fn() })),
    };
    const adminApi = createMockAdminApi();
    const unidadeClosed = makeUnidade({ recepcao_aberta: false });

    render(
      <MemoryRouter>
        <AdminView
          transport={transport}
          adminApi={adminApi}
          unidade={unidadeClosed}
          isRoot
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('expediente-status-badge')).not.toHaveTextContent(
      /Expediente aberto/i,
    );
    expect(
      screen.getByRole('button', { name: /Iniciar expediente/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Encerrar expediente/i })).toBeNull();
  });

  it('shows Recepção pausada and Reabrir recepção when expediente is aberto but recepcao_aberta is false', async () => {
    const snapshot = {
      ...makeSnapshot(),
      expediente_status: 'aberto' as const,
    };
    const transport = createMockTransport(snapshot);
    const adminApi = createMockAdminApi();
    const unidadePaused = makeUnidade({
      recepcao_aberta: false,
      horarios_funcionamento: null,
    });

    render(
      <MemoryRouter>
        <AdminView
          transport={transport}
          adminApi={adminApi}
          unidade={unidadePaused}
          isRoot
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('expediente-status-badge')).toHaveTextContent(
        /^Recepção pausada$/,
      );
    });
    expect(
      screen.getByRole('button', { name: /Reabrir recepção/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Encerrar expediente/i }),
    ).toBeInTheDocument();
  });

  it('adapts header badge, switch label, and emergency actions when outside operating hours', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 2026-12-14 is Monday; 12:30 BRT = 15:30Z (lunch break)
    vi.setSystemTime(new Date('2026-12-14T15:30:00.000Z'));
    try {
      const horarios = createDefaultHorariosFuncionamento();
      const unidade = makeUnidade({
        recepcao_aberta: true,
        horarios_funcionamento: horarios,
        abertura_emergencial: false,
      });
      const snapshot = {
        ...makeSnapshot({ server_now: '2026-12-14T15:30:00.000Z' }),
        expediente_status: 'aberto' as const,
      };
      const transport = createMockTransport(snapshot);
      vi.mocked(transport.toggleRecepcao).mockImplementationOnce(
        async (_u, recepcaoAberta, options) => ({
          unidade: makeUnidade({
            recepcao_aberta: recepcaoAberta,
            horarios_funcionamento: horarios,
            abertura_emergencial: recepcaoAberta
              ? (options?.aberturaEmergencial ?? false)
              : false,
          }),
          expediente_status: 'aberto',
        }),
      );
      const adminApi = createMockAdminApi();

      render(
        <MemoryRouter>
          <AdminView
            unidade={unidade}
            transport={transport}
            adminApi={adminApi}
            isRoot
          />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('expediente-status-badge')).toHaveTextContent(
          /^Fora do horário$/,
        );
      });
      expect(screen.getByTestId('expediente-status-badge')).not.toHaveTextContent(
        /Expediente aberto/i,
      );
      expect(
        screen.getByRole('switch', {
          name: /Recepção programada \(pausada fora do horário\)/i,
        }),
      ).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('button', { name: /Abertura emergencial/i }),
      );
      await waitFor(() => {
        expect(screen.getByTestId('expediente-status-badge')).toHaveTextContent(
          /^Abertura emergencial ativa$/,
        );
      });
      expect(
        screen.getByRole('button', { name: /Encerrar abertura emergencial/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('switch', { name: /Recepção aberta \(emergencial\)/i }),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('allows Abertura emergencial when expediente is encerrado outside operating hours', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-14T15:30:00.000Z'));
    try {
      const horarios = createDefaultHorariosFuncionamento();
      const unidade = makeUnidade({
        recepcao_aberta: false,
        horarios_funcionamento: horarios,
        abertura_emergencial: false,
      });
      const snapshot = {
        ...makeSnapshot({ server_now: '2026-12-14T15:30:00.000Z' }),
        expediente_status: 'encerrado' as const,
      };
      const transport = createMockTransport(snapshot);
      vi.mocked(transport.toggleRecepcao).mockImplementationOnce(
        async (_u, recepcaoAberta, options) => ({
          unidade: makeUnidade({
            recepcao_aberta: recepcaoAberta,
            horarios_funcionamento: horarios,
            abertura_emergencial: recepcaoAberta
              ? (options?.aberturaEmergencial ?? false)
              : false,
          }),
          expediente_status: 'aberto',
        }),
      );
      const adminApi = createMockAdminApi();

      render(
        <MemoryRouter>
          <AdminView
            unidade={unidade}
            transport={transport}
            adminApi={adminApi}
            isRoot
          />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('expediente-status-badge')).toHaveTextContent(
          /^Fora do horário · Expediente encerrado$/,
        );
      });
      expect(screen.queryByRole('button', { name: /Encerrar expediente/i })).toBeNull();

      fireEvent.click(
        screen.getByRole('button', { name: /Abertura emergencial/i }),
      );
      await waitFor(() => {
        expect(transport.toggleRecepcao).toHaveBeenCalledWith(UNIT_1_ID, true, {
          aberturaEmergencial: true,
        });
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows Drenando restantes with Abertura emergencial when draining outside operating hours', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-14T15:30:00.000Z'));
    try {
      const horarios = createDefaultHorariosFuncionamento();
      const unidade = makeUnidade({
        recepcao_aberta: false,
        horarios_funcionamento: horarios,
        abertura_emergencial: false,
      });
      const snapshot = {
        ...makeSnapshot({ server_now: '2026-12-14T15:30:00.000Z' }),
        expediente_status: 'drenando' as const,
      };
      const transport = createMockTransport(snapshot);
      vi.mocked(transport.toggleRecepcao).mockImplementationOnce(
        async (_u, recepcaoAberta, options) => ({
          unidade: makeUnidade({
            recepcao_aberta: recepcaoAberta,
            horarios_funcionamento: horarios,
            abertura_emergencial: recepcaoAberta
              ? (options?.aberturaEmergencial ?? false)
              : false,
          }),
          expediente_status: 'aberto',
        }),
      );
      const adminApi = createMockAdminApi();

      render(
        <MemoryRouter>
          <AdminView
            unidade={unidade}
            transport={transport}
            adminApi={adminApi}
            isRoot
          />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('expediente-status-badge')).toHaveTextContent(
          /^Drenando restantes$/,
        );
      });
      expect(
        screen.getByRole('button', { name: /Abertura emergencial/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /Encerrar expediente/i }),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('transitions automatically from Expediente aberto to Fora do horário when crossing schedule boundary', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 2026-12-14 is Monday; 11:59 BRT = 14:59Z
    vi.setSystemTime(new Date('2026-12-14T14:59:00.000Z'));
    try {
      const horarios = createDefaultHorariosFuncionamento();
      const unidade = makeUnidade({
        recepcao_aberta: true,
        horarios_funcionamento: horarios,
        abertura_emergencial: false,
      });
      const snapshot = {
        ...makeSnapshot({ server_now: '2026-12-14T14:59:00.000Z' }),
        expediente_status: 'aberto' as const,
      };
      const transport = createMockTransport(snapshot);
      vi.mocked(transport.toggleRecepcao).mockImplementationOnce(
        async (_u, recepcaoAberta, options) => ({
          unidade: makeUnidade({
            recepcao_aberta: recepcaoAberta,
            horarios_funcionamento: horarios,
            abertura_emergencial: recepcaoAberta
              ? (options?.aberturaEmergencial ?? false)
              : false,
          }),
          expediente_status: 'aberto',
        }),
      );
      const adminApi = createMockAdminApi();

      render(
        <MemoryRouter>
          <AdminView
            unidade={unidade}
            transport={transport}
            adminApi={adminApi}
            isRoot
          />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('expediente-status-badge')).toHaveTextContent(
          /^Expediente aberto$/,
        );
      });

      await act(async () => {
        vi.setSystemTime(new Date('2026-12-14T15:00:05.000Z'));
        vi.advanceTimersByTime(65_000);
      });

      await waitFor(() => {
        expect(screen.getByTestId('expediente-status-badge')).toHaveTextContent(
          /^Fora do horário$/,
        );
      });
      expect(
        screen.getByRole('button', { name: /Abertura emergencial/i }),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Visão Organização Multi-Unidade (/org) e Plataforma (/platform)', () => {
  beforeEach(() => {
    resetStores();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders /org with header unit selector (>1 unit), 1-line summaries, and 2-step + Nova unidade wizard', async () => {
    const unidadesResumo: UnidadeResumoDto[] = [
      {
        id: UNIT_1_ID,
        nome: 'Unidade Centro',
        slug: 'centro',
        template_nicho: 'saude',
        recepcao_aberta: true,
        expediente_status: 'aberto',
        aguardando_count: 4,
        em_atendimento_count: 2,
        mesas_abertas: 3,
        dispositivos_offline: 0,
      },
      {
        id: UNIT_2_ID,
        nome: 'Unidade Norte',
        slug: 'norte',
        template_nicho: 'varejo',
        recepcao_aberta: false,
        expediente_status: null,
        aguardando_count: 0,
        em_atendimento_count: 0,
        mesas_abertas: 0,
        dispositivos_offline: 1,
      },
    ];
    const usuarios: UsuarioDto[] = [
      {
        id: '01950000-0000-7000-8000-000000000080',
        organizacao_id: ORG_ID,
        nome: 'Maria Clara',
        email: 'maria@clinica.com.br',
        papel: 'org_admin',
        ativo: true,
        unidade_ids: [UNIT_1_ID, UNIT_2_ID],
        criado_em: BASE_NOW,
        atualizado_em: BASE_NOW,
      },
    ];
    const onSelectUnidadeForAdmin = vi.fn();

    const orgApi: OrgApi = {
      listarUnidades: vi.fn(async () => ({ unidades: unidadesResumo })),
      criarUnidade: vi.fn(async (input) => ({
        unidade: makeUnidade({
          id: '01950000-0000-7000-8000-000000000012',
          nome: input.nome,
          slug: input.slug,
          template_nicho: input.template_nicho,
        }),
        etapas: [],
        destinos: [],
        filas: [],
        mesas: [],
      })),
      listarUsuarios: vi.fn(async () => ({ usuarios })),
      criarUsuario: vi.fn(async (input) => ({
        usuario: {
          id: '01950000-0000-7000-8000-000000000081',
          organizacao_id: ORG_ID,
          nome: input.nome,
          email: input.email,
          papel: input.papel,
          ativo: true,
          unidade_ids: input.unidade_ids,
          criado_em: BASE_NOW,
          atualizado_em: BASE_NOW,
        },
      })),
      atualizarUsuario: vi.fn(async (id, input) => ({
        usuario: { ...usuarios[0]!, id, ...input },
      })),
    };

    render(
      <MemoryRouter>
        <OrgView
          orgApi={orgApi}
          organizacaoNome="Clínica Alfa"
          organizacaoSlug="clinica-alfa"
          selectedUnidadeId={UNIT_1_ID}
          onSelectUnidadeForAdmin={onSelectUnidadeForAdmin}
          isRoot
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId(`org-unit-row-${UNIT_1_ID}`)).toBeInTheDocument();
      expect(screen.getByTestId(`org-unit-row-${UNIT_2_ID}`)).toBeInTheDocument();
    });

    expect(screen.getByRole('heading', { name: 'Clínica Alfa' })).toBeInTheDocument();
    expect(screen.getByTestId(`org-unit-row-${UNIT_1_ID}`)).toHaveTextContent(
      '/o/clinica-alfa/u/centro',
    );
    expect(screen.getByTestId(`org-unit-row-${UNIT_2_ID}`)).toHaveTextContent(
      '/o/clinica-alfa/u/norte',
    );

    // Header selector (> 1 unit)
    const headerSelect = screen.getByLabelText('Selecionar unidade no cabeçalho');
    fireEvent.change(headerSelect, { target: { value: UNIT_2_ID } });
    expect(onSelectUnidadeForAdmin).toHaveBeenCalledWith(UNIT_2_ID);

    // 2-step + Nova unidade wizard
    fireEvent.click(screen.getByRole('button', { name: /Nova unidade/i }));
    const wizard = screen.getByRole('dialog');
    fireEvent.change(within(wizard).getByLabelText(/Nome da unidade/i), {
      target: { value: 'Unidade Paulista' },
    });
    expect(
      (within(wizard).getByLabelText(/Slug de acesso/i) as HTMLInputElement).value,
    ).toBe('unidade-paulista');
    fireEvent.click(within(wizard).getByRole('button', { name: /Avançar para template/i }));

    fireEvent.click(
      within(wizard).getByRole('radio', { name: /Atendimento Direto/i }),
    );
    fireEvent.click(within(wizard).getByRole('button', { name: /Criar unidade/i }));

    await waitFor(() => {
      expect(orgApi.criarUnidade).toHaveBeenCalledWith(
        expect.objectContaining({
          nome: 'Unidade Paulista',
          slug: 'unidade-paulista',
          template_nicho: 'direto',
        }),
      );
    });
  });

  it('renders /platform for super_admin: creates orgs, generates 24h invites, and suspends/reactivates orgs', async () => {
    const orgs: OrganizacaoDto[] = [
      {
        id: ORG_ID,
        nome: 'Clinica Modelo',
        slug: 'clinica-modelo',
        status: 'ativa',
        criado_em: BASE_NOW,
        atualizado_em: BASE_NOW,
      },
    ];
    const platformApi: PlatformApi = {
      listarOrganizacoes: vi.fn(async () => ({ organizacoes: orgs })),
      criarOrganizacao: vi.fn(async (input) => ({
        organizacao: {
          id: '01950000-0000-7000-8000-000000000009',
          nome: input.nome,
          slug: input.slug,
          status: 'ativa' as const,
          criado_em: BASE_NOW,
          atualizado_em: BASE_NOW,
        },
      })),
      enviarConvite: vi.fn(async (_orgId, input) => ({
        convite: {
          id: '01950000-0000-7000-8000-000000000960',
          organizacao_id: ORG_ID,
          email: input.email,
          papel: input.papel,
          expira_em: new Date(Date.now() + 86_400_000).toISOString(),
          aceito_em: null,
          criado_em: BASE_NOW,
        },
        token_convite: 'tok-convite-24h-seguro',
      })),
      atualizarStatusOrganizacao: vi.fn(async (_orgId, status) => ({
        organizacao: { ...orgs[0]!, status },
      })),
      listarAuditoria: vi.fn(async () => ({
        registros: [],
        next_cursor_seq: null,
      })),
    };

    render(
      <MemoryRouter>
        <PlatformView platformApi={platformApi} isRoot />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId(`org-row-${ORG_ID}`)).toBeInTheDocument();
    });

    // Create new Organization
    fireEvent.click(screen.getByRole('button', { name: /Nova organização/i }));
    const createDialog = screen.getByRole('dialog');
    fireEvent.change(within(createDialog).getByLabelText(/Nome da organização/i), {
      target: { value: 'Rede Vida' },
    });
    fireEvent.click(within(createDialog).getByRole('button', { name: /Criar organização/i }));
    await waitFor(() => {
      expect(platformApi.criarOrganizacao).toHaveBeenCalledWith({
        nome: 'Rede Vida',
        slug: 'rede-vida',
      });
    });

    // Send 24h invite strictly for first org_admin
    const orgRow = screen.getByTestId(`org-row-${ORG_ID}`);
    fireEvent.click(within(orgRow).getByRole('button', { name: /Enviar convite/i }));
    const inviteDialog = screen.getByRole('dialog');
    fireEvent.change(within(inviteDialog).getByLabelText(/E-mail do administrador/i), {
      target: { value: 'admin@clinicamodelo.com.br' },
    });
    fireEvent.click(within(inviteDialog).getByRole('button', { name: /Gerar convite de 24h/i }));
    await waitFor(() => {
      expect(platformApi.enviarConvite).toHaveBeenCalledWith(ORG_ID, {
        email: 'admin@clinicamodelo.com.br',
        papel: 'org_admin',
      });
      expect(screen.getByTestId('generated-invite-url')).toHaveTextContent(
        '/convites/tok-convite-24h-seguro',
      );
    });
    fireEvent.click(screen.getByRole('button', { name: /Concluir/i }));
    expect(within(orgRow).getByRole('button', { name: /Reenviar convite/i })).toBeInTheDocument();

    // Suspend Organization
    fireEvent.click(within(orgRow).getByRole('button', { name: /Suspender/i }));
    const suspendDialog = screen.getByRole('dialog');
    fireEvent.click(
      within(suspendDialog).getByRole('button', { name: /Confirmar suspensão/i }),
    );
    await waitFor(() => {
      expect(platformApi.atualizarStatusOrganizacao).toHaveBeenCalledWith(
        ORG_ID,
        'suspensa',
      );
    });
  });

  it('highlights "Abrir painel" in OrgView with accent tokens for both canonical Link and fallback PillButton', async () => {
    const unitResumo: UnidadeResumoDto = {
      id: UNIT_1_ID,
      nome: 'SIA Brasilia',
      slug: 'sia-brasilia',
      template_nicho: 'saude',
      recepcao_aberta: true,
      expediente_status: 'aberto',
      aguardando_count: 0,
      em_atendimento_count: 0,
      mesas_abertas: 0,
      dispositivos_offline: 0,
    };

    const orgApi: OrgApi = {
      listarUnidades: vi.fn(async () => ({ unidades: [unitResumo] })),
      criarUnidade: vi.fn(),
      listarUsuarios: vi.fn(async () => ({ usuarios: [] })),
      criarUsuario: vi.fn(),
      atualizarUsuario: vi.fn(),
    };

    const { rerender } = render(
      <MemoryRouter>
        <OrgView
          orgApi={orgApi}
          organizacaoNome="Teste"
          organizacaoSlug="teste-d4fd3a"
          selectedUnidadeId={null}
          onSelectUnidadeForAdmin={vi.fn()}
          onLogout={vi.fn()}
          isRoot
        />
      </MemoryRouter>,
    );

    const canonicalLink = await screen.findByRole('link', { name: /Abrir painel/i });
    expect(canonicalLink.className).toContain('bg-[var(--qf-accent)]');
    expect(canonicalLink.className).toContain('text-[var(--qf-on-accent)]');

    rerender(
      <MemoryRouter>
        <OrgView
          orgApi={orgApi}
          organizacaoNome="Teste"
          organizacaoSlug={null}
          selectedUnidadeId={null}
          onSelectUnidadeForAdmin={vi.fn()}
          onLogout={vi.fn()}
          isRoot
        />
      </MemoryRouter>,
    );

    const fallbackButton = await screen.findByRole('button', { name: /Abrir painel/i });
    expect(fallbackButton.className).toContain('bg-[var(--qf-accent)]');
    expect(fallbackButton.className).toContain('text-[var(--qf-on-accent)]');
  });

  it('keeps AdminView header controls separated for mobile wrapping and preserves accessible names', async () => {
    const transport = createMockTransport(makeSnapshot());
    const adminApi = createMockAdminApi();
    const unidade = makeUnidade({ nome: 'SIA Brasilia', slug: 'sia-brasilia' });

    render(
      <MemoryRouter>
        <AdminView
          transport={transport}
          adminApi={adminApi}
          unidade={unidade}
          organizacaoNome="Teste"
          organizacaoSlug="teste-d4fd3a"
          isOrgAdmin
          onLogout={vi.fn()}
          isRoot
        />
      </MemoryRouter>,
    );

    const header = screen.getByRole('banner');
    const orgLink = within(header).getByRole('link', { name: 'Organização' });
    const nocLink = within(header).getByRole('link', { name: 'NOC' });
    const themeBtn = within(header).getByRole('button', { name: 'Modo escuro' });
    const logoutBtn = within(header).getByRole('button', { name: 'Sair' });
    const devicesTab = within(header).getByRole('tab', {
      name: 'Dispositivos e unidade',
    });

    expect(orgLink).toBeInTheDocument();
    expect(nocLink).toBeInTheDocument();
    expect(themeBtn).toBeInTheDocument();
    expect(logoutBtn).toBeInTheDocument();
    expect(devicesTab).toBeInTheDocument();

    // Ensure external nav links (Organização/NOC) are NOT locked inside the same
    // shrink-0 wrapper as theme toggle and Sair, preventing mobile overflow.
    const actionsWrapper = logoutBtn.parentElement;
    expect(actionsWrapper).not.toBeNull();
    expect(actionsWrapper).toContainElement(themeBtn);
    expect(actionsWrapper).not.toContainElement(orgLink);
    expect(actionsWrapper).not.toContainElement(nocLink);
  });
});
