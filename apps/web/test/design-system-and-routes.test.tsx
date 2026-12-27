import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../src/i18n/index.js';
import { COR_SWATCH_KEYS } from '@qflow/domain';
import { AppRoutes } from '../src/App.js';
import {
  ConnectionBanner,
  SurfaceFrame,
  SwatchSelector,
  TextScaleToggle,
} from '../src/components/ui/index.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

beforeAll(async () => {
  await i18n.loadNamespaces('totem');
});

function resetAllStores() {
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

describe('Design System WCAG AAA, Polarity Lock & Base Components', () => {
  beforeEach(() => {
    resetAllStores();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('locks assistive surfaces (totem, celular, mesa) to light polarity and scopes Fonte Extra Grande exclusively to them', () => {
    useUiStore.getState().setTvThemePreference('dark');
    useUiStore.getState().setAdminThemePreference('dark');

    const { rerender } = render(
      <SurfaceFrame surface="totem">
        <TextScaleToggle surface="totem" />
      </SurfaceFrame>,
    );

    const totemEl = document.querySelector('[data-surface="totem"]')!;
    expect(totemEl).toHaveAttribute('data-theme', 'light');
    expect(totemEl).toHaveAttribute('data-assistive-surface', 'true');
    expect(totemEl).toHaveAttribute('data-text-scale', 'default');

    const toggleBtn = screen.getByRole('button', { name: /Fonte extra grande/i });
    fireEvent.click(toggleBtn);
    expect(totemEl).toHaveAttribute('data-text-scale', 'xl');
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');

    rerender(
      <SurfaceFrame surface="celular">
        <TextScaleToggle surface="celular" />
      </SurfaceFrame>,
    );
    expect(document.querySelector('[data-surface="celular"]')).toHaveAttribute(
      'data-theme',
      'light',
    );

    rerender(
      <SurfaceFrame surface="mesa">
        <TextScaleToggle surface="mesa" />
      </SurfaceFrame>,
    );
    expect(document.querySelector('[data-surface="mesa"]')).toHaveAttribute(
      'data-theme',
      'light',
    );

    // NOC is locked dark and never renders Fonte Extra Grande
    rerender(
      <SurfaceFrame surface="noc">
        <TextScaleToggle surface="noc" />
      </SurfaceFrame>,
    );
    const nocEl = document.querySelector('[data-surface="noc"]')!;
    expect(nocEl).toHaveAttribute('data-theme', 'dark');
    expect(nocEl).toHaveAttribute('data-assistive-surface', 'false');
    expect(nocEl).toHaveAttribute('data-text-scale', 'default');
    expect(screen.queryByRole('button', { name: /Fonte extra grande/i })).toBeNull();

    // TV defaults dark and allows light toggle, never xl
    rerender(
      <SurfaceFrame surface="tv">
        <TextScaleToggle surface="tv" />
      </SurfaceFrame>,
    );
    expect(document.querySelector('[data-surface="tv"]')).toHaveAttribute(
      'data-theme',
      'dark',
    );
    act(() => {
      useUiStore.getState().setTvThemePreference('light');
    });
    expect(document.querySelector('[data-surface="tv"]')).toHaveAttribute(
      'data-theme',
      'light',
    );
    expect(screen.queryByRole('button', { name: /Fonte extra grande/i })).toBeNull();

    // Admin defaults light, allows dark toggle, never xl
    useUiStore.getState().setAdminThemePreference('light');
    rerender(
      <SurfaceFrame surface="admin">
        <TextScaleToggle surface="admin" />
      </SurfaceFrame>,
    );
    expect(document.querySelector('[data-surface="admin"]')).toHaveAttribute(
      'data-theme',
      'light',
    );
    act(() => {
      useUiStore.getState().setAdminThemePreference('dark');
    });
    expect(document.querySelector('[data-surface="admin"]')).toHaveAttribute(
      'data-theme',
      'dark',
    );
    expect(screen.queryByRole('button', { name: /Fonte extra grande/i })).toBeNull();
  });

  it('renders strictly the 8 curated WCAG AAA swatches without free color input', () => {
    const onChange = vi.fn();
    const { container } = render(
      <SwatchSelector value="emerald" onChange={onChange} />,
    );

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(COR_SWATCH_KEYS.length);
    expect(container.querySelector('input[type="color"]')).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: 'Cobalto' }));
    expect(onChange).toHaveBeenCalledWith('cobalt');
  });

  it('renders ConnectionBanner calmly only when reconnecting, offline, or revoked', () => {
    const { rerender } = render(<ConnectionBanner statusOverride="connected" />);
    expect(screen.queryByText(/Sem conexão/i)).toBeNull();

    rerender(<ConnectionBanner statusOverride="reconnecting" />);
    expect(screen.getByText('Sem conexão — reconectando...')).toBeInTheDocument();

    rerender(<ConnectionBanner statusOverride="offline" />);
    expect(screen.getByText('Sem conexão — reconectando...')).toBeInTheDocument();

    rerender(<ConnectionBanner statusOverride="revoked" />);
    expect(screen.getByRole('alert')).toHaveTextContent(/revogado/i);
  });
});

describe('Entry Routes (/parear, /login, /convites/:token) & Production Isolation', () => {
  beforeEach(() => {
    resetAllStores();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders 6-char pairing code on /parear, polls status, shows offline banner on network drop, and redirects by device type', async () => {
    vi.useFakeTimers();

    let pollCount = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/pareamento/iniciar')) {
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'K7M9P2',
              status: 'pendente',
              expira_em: new Date(Date.now() + 600_000).toISOString(),
            },
            server_now: new Date().toISOString(),
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/api/v1/pareamento/K7M9P2/status')) {
        pollCount += 1;
        if (pollCount === 1) {
          throw new TypeError('Offline');
        }
        return new Response(
          JSON.stringify({
            data: {
              codigo: 'K7M9P2',
              status: 'pareado',
              expira_em: new Date(Date.now() + 600_000).toISOString(),
              dispositivo: {
                id: '01950000-0000-7000-8000-000000000101',
                organizacao_id: '01950000-0000-7000-8000-000000000001',
                unidade_id: '01950000-0000-7000-8000-000000000002',
                tipo: 'totem',
                apelido: 'Totem Entrada',
                mesa_padrao_id: null,
                escopos: [],
                ultimo_heartbeat_em: null,
                revogado_em: null,
                criado_em: new Date().toISOString(),
                organizacao_slug: 'clinica-teste',
                organizacao_nome: 'Clínica Teste',
                unidade_slug: 'matriz',
                unidade_nome: 'Matriz',
              },
              device_secret: 'secret-token-value',
            },
            server_now: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/stream/totem')) {
        return new Response(new ReadableStream({ start() {} }), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/parear']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const codeEl = screen.getByTestId('pairing-code');
    expect(codeEl).toHaveTextContent('K7M9P2');
    expect(codeEl.className).toContain('qf-mono');

    // Poll 1 fails -> calm offline banner
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(screen.getByText('Sem conexão — reconectando...')).toBeInTheDocument();

    // Poll 2 confirms pairing as `totem` -> redirects to /totem
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(screen.getByRole('heading', { name: 'Totem de autoatendimento' })).toBeInTheDocument();
    expect(useAuthStore.getState().dispositivo?.tipo).toBe('totem');
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('logs in human user on /login, fetches /auth/me, and redirects by role', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            data: {
              access_token: 'jwt-access-token',
              usuario: {
                id: '01950000-0000-7000-8000-000000000010',
                organizacao_id: '01950000-0000-7000-8000-000000000001',
                nome: 'Gestor Teste',
                email: 'gestor@clinica.com.br',
                papel: 'unit_admin',
                ativo: true,
                unidade_ids: ['01950000-0000-7000-8000-000000000002'],
                criado_em: new Date().toISOString(),
                atualizado_em: new Date().toISOString(),
              },
            },
            server_now: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/me')) {
        return new Response(
          JSON.stringify({
            data: {
              usuario: {
                id: '01950000-0000-7000-8000-000000000010',
                organizacao_id: '01950000-0000-7000-8000-000000000001',
                nome: 'Gestor Teste',
                email: 'gestor@clinica.com.br',
                papel: 'unit_admin',
                ativo: true,
                unidade_ids: ['01950000-0000-7000-8000-000000000002'],
                criado_em: new Date().toISOString(),
                atualizado_em: new Date().toISOString(),
              },
              organizacao: {
                id: '01950000-0000-7000-8000-000000000001',
                nome: 'Clínica Teste',
                slug: 'clinica-teste',
              },
              unidades: [
                {
                  id: '01950000-0000-7000-8000-000000000002',
                  organizacao_id: '01950000-0000-7000-8000-000000000001',
                  nome: 'Unidade Centro',
                  slug: 'centro',
                  timezone: 'America/Sao_Paulo',
                  hora_virada_expediente: '00:00',
                  recepcao_aberta: true,
                  horario_funcionamento: '08h às 18h',
                  template_nicho: 'saude',
                  modo_multi_etapa: true,
                  dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
                  voz_sintetizada: true,
                  fonte_extra_grande_padrao: false,
                  impressao_termica: false,
                  midia_tv: false,
                  video_propaganda_url: null,
                  modo_privacidade_lgpd: true,
                  criado_em: new Date().toISOString(),
                  atualizado_em: new Date().toISOString(),
                },
              ],
            },
            server_now: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/stream/noc')) {
        return new Response(new ReadableStream({ start() {} }), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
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
            },
            server_now: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'gestor@clinica.com.br' },
    });
    fireEvent.change(screen.getByLabelText('Senha'), {
      target: { value: 'SenhaForte123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Painel administrativo' }),
      ).toBeInTheDocument();
    });
    expect(useAuthStore.getState().accessToken).toBe('jwt-access-token');
    expect(useAuthStore.getState().selectedUnidadeId).toBe(
      '01950000-0000-7000-8000-000000000002',
    );
  });

  it('validates and submits invite acceptance on /convites/:token', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/convites/aceitar')) {
        return new Response(
          JSON.stringify({
            data: {
              access_token: 'invite-jwt',
              usuario: {
                id: '01950000-0000-7000-8000-000000000011',
                organizacao_id: '01950000-0000-7000-8000-000000000001',
                nome: 'Maria Clara',
                email: 'maria@clinica.com.br',
                papel: 'org_admin',
                ativo: true,
                unidade_ids: [],
                criado_em: new Date().toISOString(),
                atualizado_em: new Date().toISOString(),
              },
            },
            server_now: new Date().toISOString(),
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/v1/auth/me')) {
        return new Response(
          JSON.stringify({
            data: {
              usuario: {
                id: '01950000-0000-7000-8000-000000000011',
                organizacao_id: '01950000-0000-7000-8000-000000000001',
                nome: 'Maria Clara',
                email: 'maria@clinica.com.br',
                papel: 'org_admin',
                ativo: true,
                unidade_ids: [],
                criado_em: new Date().toISOString(),
                atualizado_em: new Date().toISOString(),
              },
              organizacao: {
                id: '01950000-0000-7000-8000-000000000001',
                nome: 'Clínica Teste',
                slug: 'clinica-teste',
              },
              unidades: [],
            },
            server_now: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/api/v1/organizacao/')) {
        return new Response(
          JSON.stringify({
            data: { unidades: [], usuarios: [] },
            server_now: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/convites/token-convite-valido-123456']}>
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
      target: { value: 'SenhaDiferente123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ativar conta e entrar' }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'As senhas informadas não coincidem.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Confirmar senha'), {
      target: { value: 'SenhaSuperSegura123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ativar conta e entrar' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Clínica Teste' })).toBeInTheDocument();
    });
    expect(useAuthStore.getState().accessToken).toBe('invite-jwt');
  });

  it('keeps DemoTransportControls and local-demo-transport strictly isolated from non-demo source files', () => {
    const srcRoot = path.resolve(__dirname, '../src');
    const allowed = new Set([
      path.join(srcRoot, 'routes', 'demo.tsx'),
      path.join(srcRoot, 'transports', 'local-demo-transport.ts'),
    ]);

    function walk(dir: string): string[] {
      const results: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results.push(...walk(full));
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          results.push(full);
        }
      }
      return results;
    }

    for (const file of walk(srcRoot)) {
      if (allowed.has(file)) {
        continue;
      }
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/local-demo-transport/);
      expect(content).not.toMatch(/@qflow\/contracts\/demo/);
      expect(content).not.toMatch(/DemoTransportControls/);
    }
  });
});
