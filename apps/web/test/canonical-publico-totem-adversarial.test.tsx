import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n, setQFlowLocale } from '../src/i18n/index.js';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type {
  DispositivoPareadoDto,
  EmitirSenhaResponse,
  FilaDto,
  OrganizacaoResumoDto,
  TicketStreamSnapshot,
  TotemStreamSnapshot,
  UnidadeDto,
  UsuarioDto,
} from '@qflow/contracts';
import { AppRoutes } from '../src/App.js';
import {
  PRINT_80MM_PAGE_RULE,
  buildEscPosSenhaBytes,
} from '../src/lib/print-80mm.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import { resetHumanSessionManagerForTests } from '../src/transports/human-session-manager.js';

const NOW_ISO = '2026-12-14T14:00:00.000Z';
const ORG_ALFA_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_MATRIZ_ID = '01950000-0000-7000-8000-000000000002';
const EXPEDIENTE_ID = '01950000-0000-7000-8000-000000000003';
const ETAPA_ID = '01950000-0000-7000-8000-000000000004';
const DESTINO_ID = '01950000-0000-7000-8000-000000000005';
const MESA_ID = '01950000-0000-7000-8000-000000000201';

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
    impressao_termica: true,
    midia_tv: false,
    video_propaganda_url: null,
    modo_privacidade_lgpd: true,
    criado_em: NOW_ISO,
    atualizado_em: NOW_ISO,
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
    unidade_ids: [UNIT_MATRIZ_ID],
    criado_em: NOW_ISO,
    atualizado_em: NOW_ISO,
    ...overrides,
  };
}

function makePairedTotem(): DispositivoPareadoDto {
  return {
    id: '01950000-0000-7000-8000-000000000099',
    organizacao_id: ORG_ALFA_ID,
    unidade_id: UNIT_MATRIZ_ID,
    tipo: 'totem',
    apelido: 'Totem Entrada Matriz',
    mesa_padrao_id: null,
    escopos: [],
    ultimo_heartbeat_em: NOW_ISO,
    revogado_em: null,
    criado_em: NOW_ISO,
    organizacao_slug: 'clinica-alfa',
    organizacao_nome: 'Clínica Alfa',
    unidade_slug: 'matriz',
    unidade_nome: 'Matriz',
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

describe('Seam 1: Celular /o/:orgSlug/u/:unitSlug, fallback /u/:slug, recibo Totem 80mm e cobertura adversarial', () => {
  beforeAll(async () => {
    await i18n.loadNamespaces(['celular', 'totem']);
  });

  beforeEach(async () => {
    resetStores();
    window.localStorage.clear();
    await setQFlowLocale('pt-BR', { persist: false });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('scopes /o/:orgSlug/u/:unitSlug lookup across two Organizations sharing unitSlug, displays Organização · Unidade on /s/:token, and links back canonically on expiration', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith('/api/v1/publico/o/clinica-alfa/u/matriz/consultar')) {
        expect(init?.credentials).toBe('omit');
        expect(JSON.parse(String(init?.body ?? '{}'))).toEqual({
          codigo: 'G-012',
          codigo_verificador: '7K9M',
        });
        return new Response(
          JSON.stringify({
            data: { token_publico: 'token_alfa_matriz_123456' },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/publico/senhas/token_alfa_matriz_123456')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'G-012',
              fila_cor_swatch: 'cobalt',
              estado: 'esperando',
              etapa_atual: 'Recepção',
              destino_atual: 'Recepção Geral',
              mesa_atual: null,
              pessoas_a_frente: 2,
              tem_prioridade_maior: false,
              total_chamadas: 0,
              chamada_em: null,
              organizacao_nome: 'Clínica Alfa',
              organizacao_slug: 'clinica-alfa',
              unidade_nome: 'Matriz',
              unidade_slug: 'matriz',
            },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/publico/stream/ticket/token_alfa_matriz_123456')) {
        const snap: TicketStreamSnapshot = {
          codigo: 'G-012',
          fila_cor_swatch: 'cobalt',
          estado: 'esperando',
          etapa_atual: 'Recepção',
          destino_atual: 'Recepção Geral',
          mesa_atual: null,
          pessoas_a_frente: 2,
          tem_prioridade_maior: false,
          total_chamadas: 0,
          chamada_em: null,
          organizacao_nome: 'Clínica Alfa',
          organizacao_slug: 'clinica-alfa',
          unidade_nome: 'Matriz',
          unidade_slug: 'matriz',
          server_now: NOW_ISO,
          last_seq: 1,
        };
        return makeSseResponse(snap);
      }

      if (url.endsWith('/api/v1/publico/o/clinica-beta/u/matriz/consultar')) {
        expect(init?.credentials).toBe('omit');
        expect(JSON.parse(String(init?.body ?? '{}'))).toEqual({
          codigo: 'G-012',
          codigo_verificador: '8P4W',
        });
        return new Response(
          JSON.stringify({
            data: { token_publico: 'token_beta_matriz_987654' },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/publico/senhas/token_beta_matriz_987654')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'G-012',
              fila_cor_swatch: 'emerald',
              estado: 'em_atendimento',
              etapa_atual: 'Atendimento',
              destino_atual: 'Guichê 02',
              mesa_atual: 'Mesa 02',
              pessoas_a_frente: 0,
              tem_prioridade_maior: false,
              total_chamadas: 1,
              chamada_em: NOW_ISO,
              organizacao_nome: 'Clínica Beta',
              organizacao_slug: 'clinica-beta',
              unidade_nome: 'Matriz',
              unidade_slug: 'matriz',
            },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/publico/stream/ticket/token_beta_matriz_987654')) {
        const snap: TicketStreamSnapshot = {
          codigo: 'G-012',
          fila_cor_swatch: 'emerald',
          estado: 'em_atendimento',
          etapa_atual: 'Atendimento',
          destino_atual: 'Guichê 02',
          mesa_atual: 'Mesa 02',
          pessoas_a_frente: 0,
          tem_prioridade_maior: false,
          total_chamadas: 1,
          chamada_em: NOW_ISO,
          organizacao_nome: 'Clínica Beta',
          organizacao_slug: 'clinica-beta',
          unidade_nome: 'Matriz',
          unidade_slug: 'matriz',
          server_now: NOW_ISO,
          last_seq: 2,
        };
        return makeSseResponse(snap);
      }

      if (url.endsWith('/api/v1/publico/senhas/token_expirado_alfa_0001')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'TOKEN_EXPIRED',
              message: 'Link de acompanhamento expirado ou indisponível',
              request_id: 'req-exp',
            },
            server_now: NOW_ISO,
          }),
          { status: 410, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    // 1. Invalid canonical slugs fail closed without fetching
    render(
      <MemoryRouter initialEntries={['/o/INVALID_SLUG/u/matriz']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: /Unidade indisponível ou sem permissão/i }),
    ).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    cleanup();

    // 2. Canonical lookup on /o/clinica-alfa/u/matriz
    render(
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz']}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>,
    );

    const surface = document.querySelector('[data-surface="celular"]');
    expect(surface).toHaveAttribute('data-theme', 'light');
    expect(surface).toHaveAttribute('data-assistive-surface', 'true');
    expect(screen.getByTestId('celular-context-lockup')).toHaveTextContent(
      'clinica-alfa·matriz',
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    // Client-side rejection of ambiguous verifier chars (0/O/1/I/L)
    fireEvent.change(screen.getByLabelText(/Número da senha/i), {
      target: { value: 'g12' },
    });
    fireEvent.change(screen.getByLabelText(/Código verificador/i), {
      target: { value: '7O1L' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Acompanhar minha senha/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/0, O, 1, I e L/i);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Valid submit hits scoped endpoint and navigates to /s/:token
    fireEvent.change(screen.getByLabelText(/Código verificador/i), {
      target: { value: '7k9m' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Acompanhar minha senha/i }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/s/token_alfa_matriz_123456',
      );
      expect(screen.getByTestId('celular-context-lockup')).toHaveTextContent(
        'Clínica Alfa·Matriz',
      );
    });
    expect(screen.getByTestId('celular-senha-code')).toHaveTextContent('G-012');
    cleanup();

    // 3. Same unitSlug ('matriz') on /o/clinica-beta/u/matriz hits Beta's scoped endpoint and uses AAA ink on turnAlertMode
    render(
      <MemoryRouter initialEntries={['/o/clinica-beta/u/matriz']}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Número da senha/i), {
      target: { value: 'G-012' },
    });
    fireEvent.change(screen.getByLabelText(/Código verificador/i), {
      target: { value: '8P4W' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Acompanhar minha senha/i }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/s/token_beta_matriz_987654',
      );
      expect(screen.getByTestId('celular-context-lockup')).toHaveTextContent(
        'Clínica Beta·Matriz',
      );
    });
    expect(screen.getByRole('heading', { name: 'Chegou a sua vez' })).toBeInTheDocument();
    expect(
      screen.getByTestId('celular-context-lockup').querySelector('span')?.className,
    ).toContain('text-[var(--qf-alert-turn-ink)]');
    cleanup();

    // 4. Expired /s/:token with org/unit state offers canonical link /o/clinica-alfa/u/matriz
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/s/token_expirado_alfa_0001',
            state: {
              organizacaoNome: 'Clínica Alfa',
              organizacaoSlug: 'clinica-alfa',
              unidadeNome: 'Matriz',
              unidadeSlug: 'matriz',
            },
          },
        ]}
      >
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('celular-status-token_expired')).toBeInTheDocument();
    });
    expect(
      screen.getByRole('link', { name: 'Consultar outra senha' }),
    ).toHaveAttribute('href', '/o/clinica-alfa/u/matriz');
  });

  it('handles legacy /u/:slug safely under ambiguity (404 without leaking Orgs) and displays Organização · Unidade when unambiguous', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith('/api/v1/publico/unidades/matriz/consultar')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'NOT_FOUND',
              message: 'Senha ou código verificador inválido ou expirado',
              request_id: 'req-ambiguous',
            },
            server_now: NOW_ISO,
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/publico/unidades/unidade-exclusiva/consultar')) {
        return new Response(
          JSON.stringify({
            data: { token_publico: 'token_exclusiva_123456' },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/publico/senhas/token_exclusiva_123456')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'E-004',
              fila_cor_swatch: 'crimson',
              estado: 'esperando',
              etapa_atual: 'Triagem',
              destino_atual: 'Sala 01',
              mesa_atual: null,
              pessoas_a_frente: 1,
              tem_prioridade_maior: false,
              total_chamadas: 0,
              chamada_em: null,
              organizacao_nome: 'Clínica Exclusiva',
              organizacao_slug: 'clinica-exclusiva',
              unidade_nome: 'Unidade Exclusiva',
              unidade_slug: 'unidade-exclusiva',
            },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/publico/stream/ticket/token_exclusiva_123456')) {
        const snap: TicketStreamSnapshot = {
          codigo: 'E-004',
          fila_cor_swatch: 'crimson',
          estado: 'esperando',
          etapa_atual: 'Triagem',
          destino_atual: 'Sala 01',
          mesa_atual: null,
          pessoas_a_frente: 1,
          tem_prioridade_maior: false,
          total_chamadas: 0,
          chamada_em: null,
          organizacao_nome: 'Clínica Exclusiva',
          organizacao_slug: 'clinica-exclusiva',
          unidade_nome: 'Unidade Exclusiva',
          unidade_slug: 'unidade-exclusiva',
          server_now: NOW_ISO,
          last_seq: 1,
        };
        return makeSseResponse(snap);
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    // Ambiguous /u/matriz fails safely without leaking Organization names
    render(
      <MemoryRouter initialEntries={['/u/matriz']}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Número da senha/i), {
      target: { value: 'G-001' },
    });
    fireEvent.change(screen.getByLabelText(/Código verificador/i), {
      target: { value: '7K9M' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Acompanhar minha senha/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Senha ou código verificador inválido ou expirado/i,
      );
    });
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/u/matriz');
    expect(document.body.textContent).not.toMatch(/Clínica Alfa|Clínica Beta/i);
    cleanup();

    // Unambiguous /u/unidade-exclusiva resolves and shows Organização · Unidade on /s/:token
    render(
      <MemoryRouter initialEntries={['/u/unidade-exclusiva']}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Número da senha/i), {
      target: { value: 'E-004' },
    });
    fireEvent.change(screen.getByLabelText(/Código verificador/i), {
      target: { value: '3M8P' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Acompanhar minha senha/i }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/s/token_exclusiva_123456',
      );
      expect(screen.getByTestId('celular-context-lockup')).toHaveTextContent(
        'Clínica Exclusiva·Unidade Exclusiva',
      );
    });
  });

  it('displays /o/:orgSlug/u/:unitSlug and Organização · Unidade on Totem confirmation and 80mm receipt while keeping QR Code pointing to /s/<token>', async () => {
    useAuthStore.getState().setPairedDevice(makePairedTotem());
    const printSpy = vi.fn();
    vi.stubGlobal('print', printSpy);

    const fila: FilaDto = {
      id: '01950000-0000-7000-8000-000000000101',
      organizacao_id: ORG_ALFA_ID,
      unidade_id: UNIT_MATRIZ_ID,
      nome: 'Atendimento geral',
      prefixo: 'G',
      obrigatoria: false,
      peso: 1,
      sla_minutos: 20,
      encaminha_por_padrao: false,
      descricao_curta: 'Consultas e retornos',
      icone: 'Users',
      cor_swatch: 'emerald',
      ativo: true,
      criado_em: NOW_ISO,
    };

    const totemSnapshot: TotemStreamSnapshot = {
      organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
      unidade: {
        id: UNIT_MATRIZ_ID,
        nome: 'Matriz',
        slug: 'matriz',
        recepcao_aberta: true,
        horario_funcionamento: 'Segunda a Sexta, 08h as 18h',
        fonte_extra_grande_padrao: false,
        impressao_termica: true,
        dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
      },
      filas_ativas: [fila],
      expediente_status: 'aberto',
      last_seq: 1,
      server_now: NOW_ISO,
    };

    const issuedResponse: EmitirSenhaResponse = {
      senha: {
        id: '01950000-0000-7000-8000-000000000501',
        organizacao_id: ORG_ALFA_ID,
        unidade_id: UNIT_MATRIZ_ID,
        expediente_id: EXPEDIENTE_ID,
        fila_id: fila.id,
        codigo: 'G-019',
        numero_sequencial: 19,
        peso_herdado: 1,
        emitida_em: NOW_ISO,
      },
      passagem: {
        id: '01950000-0000-7000-8000-000000000601',
        organizacao_id: ORG_ALFA_ID,
        unidade_id: UNIT_MATRIZ_ID,
        expediente_id: EXPEDIENTE_ID,
        senha_id: '01950000-0000-7000-8000-000000000501',
        codigo: 'G-019',
        peso_herdado: 1,
        fila_id: fila.id,
        etapa_id: ETAPA_ID,
        destino_id: DESTINO_ID,
        ordem: 1,
        estado: 'esperando',
        mesa_id: null,
        atendente_id: null,
        sla_minutos_aplicado: null,
        estourou_sla: false,
        entrada_em: NOW_ISO,
        chamada_em: null,
        finalizada_em: null,
        total_chamadas: 0,
        ultima_chamada_em: null,
      },
      codigo_verificador: '4H8N',
      token_publico: 'tok_totem_canonical_123456',
      url_acompanhamento: '/s/tok_totem_canonical_123456',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/api/v1/unidades/${UNIT_MATRIZ_ID}/stream/totem`)) {
        return makeSseResponse(totemSnapshot);
      }
      if (url.endsWith(`/api/v1/unidades/${UNIT_MATRIZ_ID}/senhas`)) {
        return new Response(
          JSON.stringify({ data: issuedResponse, server_now: NOW_ISO }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/heartbeat')) {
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
      <MemoryRouter initialEntries={['/o/clinica-alfa/u/matriz/totem']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('totem-queue-card-G')).toBeInTheDocument();
    });
    expect(screen.getByTestId('totem-context-lockup')).toHaveTextContent(
      'Clínica Alfa·Matriz',
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId('totem-queue-card-G'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('totem-confirmation')).toBeInTheDocument();
    });

    expect(screen.getByTestId('totem-short-url')).toHaveTextContent(
      '/o/clinica-alfa/u/matriz',
    );
    expect(screen.getByTestId('totem-verifier-code')).toHaveTextContent('4H8N');

    const confirmationQr = within(screen.getByTestId('totem-confirmation')).getByRole(
      'img',
      { name: /QR Code/i },
    );
    expect(confirmationQr).toHaveAttribute(
      'data-qr-value',
      `${window.location.origin}/s/tok_totem_canonical_123456`,
    );

    const receipt = screen.getByTestId('totem-print-80mm');
    expect(receipt).toHaveAttribute('data-page-rule', PRINT_80MM_PAGE_RULE);
    expect(receipt).toHaveTextContent('Clínica Alfa · Matriz');
    expect(receipt).toHaveTextContent('/o/clinica-alfa/u/matriz');
    expect(receipt).toHaveTextContent('4H8N');

    const escPosAscii = new TextDecoder('ascii').decode(
      buildEscPosSenhaBytes({
        organizacaoNome: 'Clínica Alfa',
        organizacaoSlug: 'clinica-alfa',
        unidadeNome: 'Matriz',
        unidadeSlug: 'matriz',
        codigo: 'G-019',
        filaNome: 'Atendimento geral',
        codigoVerificador: '4H8N',
        urlAcompanhamentoAbsoluta: 'https://qflow.local/s/tok_totem_canonical_123456',
        urlCurtaUnidade: '/o/clinica-alfa/u/matriz',
        emitidaEm: NOW_ISO,
      }),
    );
    expect(escPosAscii).toContain('Cl\u00ednica Alfa - Matriz');
    expect(escPosAscii).toContain('/o/clinica-alfa/u/matriz');
    expect(escPosAscii).toContain('4H8N');
    expect(escPosAscii).toContain('https://qflow.local/s/tok_totem_canonical_123456');
  });

  it('blocks open redirects in /login?next=... and enforces fail-closed cross-tenant & cross-surface isolation', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            data: {
              access_token: 'jwt-alfa',
              usuario: makeUsuario(),
            },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/auth/me')) {
        return new Response(
          JSON.stringify({
            data: {
              usuario: makeUsuario(),
              organizacao: makeOrgAlfa(),
              unidades: [makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz')],
            },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/stream/noc')) {
        return makeSseResponse({
          organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
          unidade: { nome: 'Matriz', slug: 'matriz' },
          mesas: [],
          filas: [],
          etapas: [],
          destinos: [],
          passagens_ativas: [],
          passagens_expediente: [],
          expediente_status: 'aberto',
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
          last_seq: 1,
          server_now: NOW_ISO,
        });
      }
      if (url.includes('/stream/')) {
        return makeSseResponse({
          organizacao: { nome: 'Clínica Alfa', slug: 'clinica-alfa' },
          unidade: { nome: 'Matriz', slug: 'matriz' },
          mesas: [],
          filas: [],
          etapas: [],
          destinos: [],
          passagens_ativas: [],
          passagens_puladas: [],
          encaminhados_recentes: [],
          swrr_scopes: [],
          last_seq: 1,
          server_now: NOW_ISO,
        });
      }
      if (url.endsWith('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Sem sessão', request_id: 'r-auth' },
            server_now: NOW_ISO,
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/unidades/')) {
        return new Response(
          JSON.stringify({
            data: {
              filas: [],
              etapas: [],
              destinos: [],
              mesas: [],
              atendentes: [],
              dispositivos: [],
              puladas: [],
              encaminhadas_aguardando: [],
              eventos: [],
              next_cursor_seq: null,
            },
            server_now: NOW_ISO,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const evilNextVectors = [
      'https://evil.example/phish',
      'http://evil.example/o/clinica-alfa/u/matriz/admin',
      '//evil.example/o/clinica-alfa/u/matriz/admin',
      '///evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      '  /o/clinica-alfa/u/matriz/admin',
      '/o/clinica-alfa/u/matriz/admin\r\nX-Inject: 1',
      '/login',
      '/login/',
      '/login?next=/admin',
    ];

    for (const evilNext of evilNextVectors) {
      resetStores();
      render(
        <MemoryRouter initialEntries={[`/login?next=${encodeURIComponent(evilNext)}`]}>
          <AppRoutes />
          <LocationProbe />
        </MemoryRouter>,
      );

      fireEvent.change(screen.getByLabelText(/E-mail/i), {
        target: { value: 'gestor@alfa.local' },
      });
      fireEvent.change(screen.getByLabelText(/Senha/i), {
        target: { value: 'SenhaForte#2026' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));

      await waitFor(() => {
        expect(screen.getByTestId('location-probe')).toHaveTextContent(
          '/o/clinica-alfa/u/matriz/admin',
        );
      });
      cleanup();
    }

    // Valid internal canonical ?next= with query param succeeds
    resetStores();
    const validNext = `/o/clinica-alfa/u/matriz/mesa?mesa=${MESA_ID}`;
    render(
      <MemoryRouter initialEntries={[`/login?next=${encodeURIComponent(validNext)}`]}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/E-mail/i), {
      target: { value: 'gestor@alfa.local' },
    });
    fireEvent.change(screen.getByLabelText(/Senha/i), {
      target: { value: 'SenhaForte#2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(validNext);
    });
    cleanup();

    // Cross-tenant fail-closed: Clínica Alfa human admin cannot access Clínica Beta routes
    fetchMock.mockClear();
    resetStores();
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-alfa',
      usuario: makeUsuario(),
      organizacao: makeOrgAlfa(),
      unidades: [makeUnidade(UNIT_MATRIZ_ID, 'Matriz', 'matriz')],
    });

    for (const forbiddenPath of [
      '/o/clinica-beta/org',
      '/o/clinica-beta/u/matriz/admin',
      '/o/clinica-beta/u/matriz/tv',
      '/o/clinica-beta/u/matriz/noc',
      '/o/clinica-beta/u/matriz/mesa',
      '/o/clinica-beta/u/matriz/totem',
    ]) {
      render(
        <MemoryRouter initialEntries={[forbiddenPath]}>
          <AppRoutes />
        </MemoryRouter>,
      );
      expect(
        screen.getByRole('heading', { name: /indisponível ou sem permissão/i }),
      ).toBeInTheDocument();
      cleanup();
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // Cross-tenant & cross-surface fail-closed for paired Totem device
    fetchMock.mockClear();
    resetStores();
    useAuthStore.getState().setPairedDevice(makePairedTotem());
    render(
      <MemoryRouter initialEntries={['/o/clinica-beta/u/matriz/totem']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Contexto divergente neste dispositivo/i }),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/clinica-beta/i)).toBeNull();
    cleanup();

    render(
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
    expect(
      fetchMock.mock.calls.some(
        ([u]) => String(u).includes('/stream/') || String(u).includes('/unidades/'),
      ),
    ).toBe(false);
  });
});
