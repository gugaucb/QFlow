import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  EmitirSenhaResponse,
  FilaDto,
  IdempotentMutationOptions,
  QueueTransport,
  StreamHandlers,
  TotemStreamEvent,
  TotemStreamSnapshot,
  TransportConnectionStatus,
} from '@qflow/contracts';
import { createDefaultHorariosFuncionamento, type CorSwatchKey } from '@qflow/domain';
import { TotemView } from '../src/features/totem/TotemView.js';
import { i18n } from '../src/i18n/index.js';
import { encodeQrMatrix, renderQrSvgPaths } from '../src/lib/qr-code.js';
import {
  PRINT_80MM_PAGE_RULE,
  buildEscPosSenhaBytes,
  printThermalSenha80mm,
} from '../src/lib/print-80mm.js';
import { resetTotemAudioContextForTests } from '../src/lib/web-audio-beep.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import { ApiRealtimeTransport } from '../src/transports/api-realtime-transport.js';

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIDADE_ID = '01950000-0000-7000-8000-000000000002';
const EXPEDIENTE_ID = '01950000-0000-7000-8000-000000000003';
const ETAPA_ID = '01950000-0000-7000-8000-000000000004';
const DESTINO_ID = '01950000-0000-7000-8000-000000000005';
const NOW_ISO = '2026-12-13T15:00:00.000Z';

function makeFila(
  index: number,
  prefixo: string,
  nome: string,
  opts: {
    obrigatoria?: boolean;
    cor_swatch?: CorSwatchKey;
    icone?: string;
    descricao_curta?: string | null;
    peso?: number;
  } = {},
): FilaDto {
  return {
    id: `01950000-0000-7000-8000-${String(100 + index).padStart(12, '0')}`,
    organizacao_id: ORG_ID,
    unidade_id: UNIDADE_ID,
    nome,
    prefixo,
    obrigatoria: opts.obrigatoria ?? (prefixo === 'E' || prefixo === 'P'),
    peso: opts.peso ?? (prefixo === 'E' ? 3 : prefixo === 'P' ? 2 : 1),
    sla_minutos: 15,
    encaminha_por_padrao: false,
    descricao_curta: opts.descricao_curta ?? `Descrição da fila ${prefixo}`,
    icone: opts.icone ?? 'Users',
    cor_swatch: opts.cor_swatch ?? 'emerald',
    ativo: true,
    criado_em: NOW_ISO,
  };
}

function makeBaseSnapshot(
  filas: FilaDto[],
  overrides: Partial<TotemStreamSnapshot['unidade']> & {
    expediente_status?: TotemStreamSnapshot['expediente_status'];
  } = {},
): TotemStreamSnapshot {
  const { expediente_status, ...unitOverrides } = overrides;
  return {
    unidade: {
      id: UNIDADE_ID,
      nome: 'Clínica Central',
      slug: 'clinica-central',
      recepcao_aberta: true,
      horario_funcionamento: 'Segunda a Sexta, 08h às 18h',
      fonte_extra_grande_padrao: false,
      impressao_termica: false,
      dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
      ...unitOverrides,
    },
    filas_ativas: filas,
    expediente_status: expediente_status ?? 'aberto',
    last_seq: 1,
    server_now: NOW_ISO,
  };
}

function makeEmitResponse(
  fila: FilaDto,
  codigo: string,
  token = 'token_publico_seguro_123456',
  verificador = '7K9M',
): EmitirSenhaResponse {
  const senhaId = '01950000-0000-7000-8000-000000000501';
  const passagemId = '01950000-0000-7000-8000-000000000601';
  return {
    senha: {
      id: senhaId,
      organizacao_id: ORG_ID,
      unidade_id: UNIDADE_ID,
      expediente_id: EXPEDIENTE_ID,
      fila_id: fila.id,
      codigo,
      numero_sequencial: 1,
      peso_herdado: fila.peso,
      emitida_em: NOW_ISO,
    },
    passagem: {
      id: passagemId,
      organizacao_id: ORG_ID,
      unidade_id: UNIDADE_ID,
      expediente_id: EXPEDIENTE_ID,
      senha_id: senhaId,
      codigo,
      peso_herdado: fila.peso,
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
    codigo_verificador: verificador,
    token_publico: token,
    url_acompanhamento: `/s/${token}`,
  };
}

class MockTotemTransport {
  private handlers: StreamHandlers<'totem'> | null = null;
  emitirSenhaMock = vi.fn<
    (
      unidadeId: string,
      input: { fila_id: string },
      options?: IdempotentMutationOptions,
    ) => Promise<EmitirSenhaResponse>
  >();

  asQueueTransport(): QueueTransport {
    return {
      connect: (_stream: 'totem', _params: unknown, handlers: StreamHandlers<'totem'>) => {
        this.handlers = handlers;
        return {
          close: () => {
            this.handlers = null;
          },
        };
      },
      emitirSenha: this.emitirSenhaMock,
    } as unknown as QueueTransport;
  }

  pushSnapshot(snap: TotemStreamSnapshot): void {
    this.handlers?.onSnapshot(snap);
  }

  pushEvent(event: TotemStreamEvent): void {
    this.handlers?.onEvent(event);
  }

  pushStatus(status: TransportConnectionStatus): void {
    this.handlers?.onStatusChange?.(status);
  }
}

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  window.dispatchEvent(new Event('resize'));
}

function installWebAudioMock() {
  const startSpy = vi.fn();
  const stopSpy = vi.fn();
  const ctorSpy = vi.fn().mockImplementation(() => ({
    state: 'running',
    currentTime: 0,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    createOscillator: () => ({
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: startSpy,
      stop: stopSpy,
    }),
    createGain: () => ({
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    }),
  }));

  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    writable: true,
    value: ctorSpy,
  });

  return { ctorSpy, startSpy, stopSpy };
}

describe('Visão 1 — Totem Assistivo WCAG AAA e Impressão 80mm', () => {
  beforeAll(async () => {
    await i18n.loadNamespaces('totem');
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_ISO));
    useUiStore.setState({
      textScaleXl: { totem: false, celular: false, mesa: false },
      tvThemePreference: 'dark',
      adminThemePreference: 'dark',
      reducedMotion: false,
    });
    useConnectionStore.getState().reset();
    resetTotemAudioContextForTests();
    setViewportWidth(1280);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
  });

  it('locks Totem to Light Assistive polarity without dark-mode toggle or tracking/demo links', () => {
    const mock = new MockTotemTransport();
    const filas = [
      makeFila(1, 'E', 'Especial 80+', { cor_swatch: 'crimson' }),
      makeFila(2, 'P', 'Prioridade legal', { cor_swatch: 'cobalt' }),
    ];

    render(<TotemView transport={mock.asQueueTransport()} unidadeId={UNIDADE_ID} />);
    act(() => {
      mock.pushSnapshot(makeBaseSnapshot(filas));
    });

    const surface = document.querySelector('[data-surface="totem"]')!;
    expect(surface).toHaveAttribute('data-theme', 'light');
    expect(surface).toHaveAttribute('data-assistive-surface', 'true');
    expect(screen.queryByRole('button', { name: /Modo escuro|Modo claro/i })).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText(/demo|acompanhamento/i)).toBeNull();
  });

  it('pins E and P at the top, switches 1-col (<= 4) to 2-col (5-8 landscape), enables scroll (> 8 / narrow / xl), and shows zero waiting counts', () => {
    const mock = new MockTotemTransport();
    const fG = makeFila(1, 'G', 'Atendimento geral', {
      cor_swatch: 'emerald',
      descricao_curta: 'Consultas e cadastro inicial',
    });
    const fR = makeFila(2, 'R', 'Retirada rápida', {
      cor_swatch: 'teal',
      descricao_curta: 'Exames prontos',
    });
    const fP = makeFila(3, 'P', 'Prioridade legal', {
      cor_swatch: 'cobalt',
      descricao_curta: '60+, gestantes e PCD',
    });
    const fE = makeFila(4, 'E', 'Especial 80+', {
      cor_swatch: 'crimson',
      descricao_curta: 'Prioridade especial 80+',
    });

    render(<TotemView transport={mock.asQueueTransport()} unidadeId={UNIDADE_ID} />);
    act(() => {
      // Deliberately out of order
      mock.pushSnapshot(makeBaseSnapshot([fG, fR, fP, fE]));
    });

    const grid = screen.getByTestId('totem-queue-grid');
    expect(grid).toHaveAttribute('data-grid-columns', '1');
    expect(grid).toHaveAttribute('data-scroll-mode', 'false');

    const buttons = within(grid).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('data-queue-prefix'))).toEqual([
      'E',
      'P',
      'G',
      'R',
    ]);
    // Zero waiting count text on cards
    for (const btn of buttons) {
      expect(btn.textContent).not.toMatch(/aguardando|na fila|pessoas?/i);
    }

    // Narrow viewport (< 900px) with 4 queues activates vertical scroll mode
    setViewportWidth(640);
    act(() => {
      mock.pushEvent({
        type: 'filas_updated',
        seq: 2,
        server_now: NOW_ISO,
        data: { filas_ativas: [fG, fR, fP, fE] },
      });
    });
    expect(grid).toHaveAttribute('data-grid-columns', '1');
    expect(grid).toHaveAttribute('data-scroll-mode', 'true');
    expect(screen.getByTestId('totem-scroll-indicator')).toBeInTheDocument();

    setViewportWidth(1280);
    // 5-8 queues in landscape -> 2 columns, E and P stay at top
    const fC = makeFila(5, 'C', 'Coleta laboratorial', { cor_swatch: 'violet' });
    const fV = makeFila(6, 'V', 'Vacinação', { cor_swatch: 'rose' });
    act(() => {
      mock.pushEvent({
        type: 'filas_updated',
        seq: 3,
        server_now: NOW_ISO,
        data: { filas_ativas: [fC, fG, fV, fP, fR, fE] },
      });
    });

    expect(grid).toHaveAttribute('data-grid-columns', '2');
    expect(grid).toHaveAttribute('data-scroll-mode', 'false');
    expect(
      within(grid)
        .getAllByRole('button')
        .slice(0, 2)
        .map((b) => b.getAttribute('data-queue-prefix')),
    ).toEqual(['E', 'P']);

    // Enabling Fonte Extra Grande switches 5-8 queues to scrollable 1-column with indicator
    fireEvent.click(screen.getByRole('button', { name: /Fonte extra grande/i }));
    expect(grid).toHaveAttribute('data-grid-columns', '1');
    expect(grid).toHaveAttribute('data-scroll-mode', 'true');
    expect(screen.getByTestId('totem-scroll-indicator')).toHaveTextContent(
      /Role para ver mais opções/i,
    );

    // Disable Fonte Extra Grande and add > 8 queues -> stays scrollable even in landscape
    fireEvent.click(screen.getByRole('button', { name: /Fonte extra grande/i }));
    const nineFilas = [
      fG,
      fR,
      fP,
      fE,
      fC,
      fV,
      makeFila(7, 'A', 'Autorização'),
      makeFila(8, 'B', 'Biometria'),
      makeFila(9, 'D', 'Documentação'),
    ];
    act(() => {
      mock.pushEvent({
        type: 'filas_updated',
        seq: 4,
        server_now: NOW_ISO,
        data: { filas_ativas: nineFilas },
      });
    });
    expect(grid).toHaveAttribute('data-grid-columns', '2');
    expect(grid).toHaveAttribute('data-scroll-mode', 'true');
    expect(screen.getByTestId('totem-scroll-indicator')).toBeInTheDocument();
  });

  it('prevents double-tap duplicate issuance, plays Web Audio beep once, and reuses Idempotency-Key across retry of the same intent', async () => {
    const audio = installWebAudioMock();
    const fE = makeFila(1, 'E', 'Especial 80+', { cor_swatch: 'crimson' });
    const fG = makeFila(2, 'G', 'Atendimento geral', { cor_swatch: 'emerald' });

    const seenKeys: string[] = [];
    let emitAttempt = 0;
    let resolveDeferred!: (res: Response) => void;

    const sseBody = new ReadableStream<Uint8Array>({
      start(ctrl) {
        const enc = new TextEncoder();
        ctrl.enqueue(
          enc.encode(
            `event: snapshot\ndata: ${JSON.stringify(makeBaseSnapshot([fE, fG]))}\n\n`,
          ),
        );
      },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/stream/totem')) {
        return new Response(sseBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      if (url.endsWith('/senhas')) {
        emitAttempt += 1;
        const headers = new Headers(init?.headers);
        const key = headers.get('Idempotency-Key');
        if (key) seenKeys.push(key);

        if (emitAttempt === 1) {
          // Transient error before retry (ApiRealtimeTransport has maxTransientRetries = 1)
          return new Response(
            JSON.stringify({
              error: {
                code: 'INTERNAL_ERROR',
                message: 'Falha temporária no servidor',
                request_id: 'req-1',
              },
              server_now: NOW_ISO,
            }),
            { status: 500, headers: { 'Content-Type': 'application/json' } },
          );
        }

        return new Promise<Response>((resolve) => {
          resolveDeferred = resolve;
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const transport = new ApiRealtimeTransport({
      fetchImpl: fetchMock as unknown as typeof fetch,
      maxTransientRetries: 0,
    });

    render(<TotemView transport={transport} unidadeId={UNIDADE_ID} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const cardE = screen.getByTestId('totem-queue-card-E');

    // First tap fails with 500
    await act(async () => {
      fireEvent.click(cardE);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(seenKeys).toHaveLength(1);
    expect(audio.startSpy).toHaveBeenCalledTimes(2); // 1 chime = 2 tones
    expect(screen.getByRole('alert')).toHaveTextContent(/Erro interno inesperado/i);

    // Retry same queue E -> must reuse exact same Idempotency-Key, and second rapid click must be blocked
    await act(async () => {
      fireEvent.click(cardE);
      fireEvent.click(cardE);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(seenKeys).toHaveLength(2);
    expect(seenKeys[1]).toBe(seenKeys[0]);
    expect(audio.startSpy).toHaveBeenCalledTimes(4); // only 1 more chime, not 2

    await act(async () => {
      resolveDeferred(
        new Response(
          JSON.stringify({
            data: makeEmitResponse(fE, 'E-001'),
            server_now: NOW_ISO,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('totem-issued-code')).toHaveTextContent('E-001');

    // Return home and issue again -> generates a brand new Idempotency-Key
    fireEvent.click(screen.getByRole('button', { name: /Já anotei \/ Nova senha/i }));

    await act(async () => {
      fireEvent.click(screen.getByTestId('totem-queue-card-E'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(seenKeys).toHaveLength(3);
    expect(seenKeys[2]).not.toBe(seenKeys[0]);

    await act(async () => {
      resolveDeferred(
        new Response(
          JSON.stringify({
            data: makeEmitResponse(fE, 'E-002'),
            server_now: NOW_ISO,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await vi.advanceTimersByTimeAsync(0);
    });

    transport.dispose();
  });

  it('runs paperless 12s timer with +15s extension and resets [data-text-scale] to fonte_extra_grande_padrao on return', async () => {
    const mock = new MockTotemTransport();
    const fP = makeFila(1, 'P', 'Prioridade legal', { cor_swatch: 'cobalt' });
    mock.emitirSenhaMock.mockResolvedValue(
      makeEmitResponse(fP, 'P-042', 'tok_abc1234567890123', '9X4K'),
    );

    let receiptMountedWhenPrinted = false;
    const printSpy = vi.fn(() => {
      receiptMountedWhenPrinted = Boolean(
        document.querySelector('[data-testid="totem-print-80mm"]'),
      );
    });

    render(
      <TotemView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        origin="https://qflow.local"
        printFn={printSpy}
      />,
    );

    act(() => {
      mock.pushSnapshot(makeBaseSnapshot([fP], { impressao_termica: false, fonte_extra_grande_padrao: false }));
    });

    // User enables Fonte Extra Grande locally
    fireEvent.click(screen.getByRole('button', { name: /Fonte extra grande/i }));
    const surface = document.querySelector('[data-surface="totem"]')!;
    expect(surface).toHaveAttribute('data-text-scale', 'xl');

    await act(async () => {
      fireEvent.click(screen.getByTestId('totem-queue-card-P'));
    });

    expect(printSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('totem-issued-code')).toHaveTextContent('P-042');
    expect(screen.getByTestId('totem-verifier-code')).toHaveTextContent('9X4K');
    expect(screen.getByText(/Guarde seu número: P-042/i)).toBeInTheDocument();
    expect(screen.getByText(/\/u\/clinica-central/i)).toBeInTheDocument();
    expect(screen.getByTestId('totem-return-timer')).toHaveTextContent('12s');

    const qrImg = screen.getByRole('img', { name: /QR Code/i });
    expect(qrImg).toHaveAttribute(
      'data-qr-value',
      'https://qflow.local/s/tok_abc1234567890123',
    );

    // +15 segundos adds 15s to remaining timer
    fireEvent.click(screen.getByRole('button', { name: /\+15 segundos/i }));
    expect(screen.getByTestId('totem-return-timer')).toHaveTextContent('27s');

    // Advance 27 seconds -> auto-returns to home and resets data-text-scale back to unit default (default)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(27_000);
    });

    expect(screen.queryByTestId('totem-confirmation')).toBeNull();
    expect(screen.getByTestId('totem-queue-card-P')).toBeInTheDocument();
    expect(surface).toHaveAttribute('data-text-scale', 'default');

    // Also verify reset when unit default is xl and user turned it off before emitting
    act(() => {
      mock.pushEvent({
        type: 'unit_config_updated',
        seq: 2,
        server_now: NOW_ISO,
        data: {
          recepcao_aberta: true,
          horario_funcionamento: '08h às 18h',
          fonte_extra_grande_padrao: true,
          impressao_termica: false,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
      });
    });
    expect(surface).toHaveAttribute('data-text-scale', 'xl');

    fireEvent.click(screen.getByRole('button', { name: /Fonte extra grande/i }));
    expect(surface).toHaveAttribute('data-text-scale', 'default');

    await act(async () => {
      fireEvent.click(screen.getByTestId('totem-queue-card-P'));
    });

    fireEvent.click(screen.getByRole('button', { name: /Já anotei \/ Nova senha/i }));
    expect(screen.queryByTestId('totem-confirmation')).toBeNull();
    expect(surface).toHaveAttribute('data-text-scale', 'xl');
  });

  it('renders @page 80mm thermal template, triggers print with 7s fallback timer, and supports Web Serial ESC/POS', async () => {
    const mock = new MockTotemTransport();
    const fG = makeFila(1, 'G', 'Atendimento geral', { cor_swatch: 'emerald' });
    mock.emitirSenhaMock.mockResolvedValue(
      makeEmitResponse(fG, 'G-018', 'tok_print_1234567890', '3M8P'),
    );

    let receiptMountedWhenPrinted = false;
    const printSpy = vi.fn(() => {
      receiptMountedWhenPrinted = Boolean(
        document.querySelector('[data-testid="totem-print-80mm"]'),
      );
    });

    render(
      <TotemView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        origin="https://qflow.local"
        printFn={printSpy}
      />,
    );

    act(() => {
      mock.pushSnapshot(makeBaseSnapshot([fG], { impressao_termica: true }));
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('totem-queue-card-G'));
    });

    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(receiptMountedWhenPrinted).toBe(true);
    const receipt = screen.getByTestId('totem-print-80mm');
    expect(receipt).toHaveAttribute('data-page-rule', PRINT_80MM_PAGE_RULE);
    expect(receipt.querySelector('style')?.textContent).toContain(
      '@page { size: 80mm 297mm; margin: 0; }',
    );
    expect(receipt).toHaveTextContent('G-018');
    expect(receipt).toHaveTextContent('3M8P');
    expect(receipt).toHaveTextContent('/u/clinica-central');
    expect(screen.getByTestId('totem-return-timer')).toHaveTextContent('7s');

    // Screen remains visible as fallback until 7s elapse
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(screen.getByTestId('totem-confirmation')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.queryByTestId('totem-confirmation')).toBeNull();

    // Verify ESC/POS Web Serial path directly
    const writtenChunks: Uint8Array[] = [];
    const serialResult = await printThermalSenha80mm(
      {
        unidadeNome: 'Clínica Central',
        unidadeSlug: 'clinica-central',
        codigo: 'G-018',
        filaNome: 'Atendimento geral',
        codigoVerificador: '3M8P',
        urlAcompanhamentoAbsoluta: 'https://qflow.local/s/tok_print_1234567890',
        urlCurtaUnidade: '/u/clinica-central',
        emitidaEm: NOW_ISO,
      },
      {
        serialPort: {
          writable: new WritableStream<Uint8Array>({
            write(chunk) {
              writtenChunks.push(chunk);
            },
          }),
          open: vi.fn().mockResolvedValue(undefined),
          close: vi.fn().mockResolvedValue(undefined),
        },
        printFn: printSpy,
      },
    );

    expect(serialResult).toEqual({ method: 'web-serial', ok: true });
    expect(writtenChunks).toHaveLength(1);
    const escBytes = buildEscPosSenhaBytes({
      unidadeNome: 'Clínica Central',
      unidadeSlug: 'clinica-central',
      codigo: 'G-018',
      filaNome: 'Atendimento geral',
      codigoVerificador: '3M8P',
      urlAcompanhamentoAbsoluta: 'https://qflow.local/s/tok_print_1234567890',
      urlCurtaUnidade: '/u/clinica-central',
      emitidaEm: NOW_ISO,
    });
    // ESC @ at start, GS V 66 0 partial cut at end
    expect(Array.from(escBytes.slice(0, 2))).toEqual([0x1b, 0x40]);
    expect(Array.from(escBytes.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00]);
  });

  it('blocks issuance strictly by recepcao_aberta / expediente.status (ignoring wall-clock time) and on network drop', () => {
    // 03:30 AM local time, outside informational "08h às 18h", yet recepcao_aberta=true & status=aberto -> OPEN
    vi.setSystemTime(new Date('2026-12-13T06:30:00.000Z'));

    const mock = new MockTotemTransport();
    const fE = makeFila(1, 'E', 'Especial 80+', { cor_swatch: 'crimson' });

    render(<TotemView transport={mock.asQueueTransport()} unidadeId={UNIDADE_ID} />);
    act(() => {
      mock.pushSnapshot(
        makeBaseSnapshot([fE], {
          recepcao_aberta: true,
          expediente_status: 'aberto',
          horario_funcionamento: 'Segunda a Sexta, 08h às 18h',
        }),
      );
    });

    expect(screen.queryByTestId('totem-operational-block')).toBeNull();
    expect(screen.getByTestId('totem-queue-card-E')).toBeEnabled();

    // Network drop disables queue cards calmly
    act(() => {
      mock.pushStatus('reconnecting');
    });
    expect(screen.getByText('Sem conexão — reconectando...')).toBeInTheDocument();
    expect(screen.getByTestId('totem-queue-card-E')).toBeDisabled();

    act(() => {
      mock.pushStatus('connected');
    });
    expect(screen.getByTestId('totem-queue-card-E')).toBeEnabled();

    // recepcao_aberta = false -> hides queue cards and shows informational schedule
    act(() => {
      mock.pushEvent({
        type: 'unit_config_updated',
        seq: 2,
        server_now: NOW_ISO,
        data: {
          recepcao_aberta: false,
          horario_funcionamento: 'Segunda a Sexta, 08h às 18h',
          fonte_extra_grande_padrao: false,
          impressao_termica: false,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
      });
    });

    const block1 = screen.getByTestId('totem-operational-block');
    expect(block1).toHaveAttribute('data-block-reason', 'recepcao_fechada');
    expect(block1).toHaveTextContent('Segunda a Sexta, 08h às 18h');
    expect(screen.queryByTestId('totem-queue-card-E')).toBeNull();

    // Reopen reception, then set expediente to drenando -> blocked
    act(() => {
      mock.pushEvent({
        type: 'expediente_status_changed',
        seq: 3,
        server_now: NOW_ISO,
        data: {
          status: 'drenando',
          recepcao_aberta: true,
        },
      });
    });
    expect(screen.getByTestId('totem-operational-block')).toHaveAttribute(
      'data-block-reason',
      'expediente_drenando',
    );

    // Expediente encerrado -> blocked
    act(() => {
      mock.pushEvent({
        type: 'expediente_status_changed',
        seq: 4,
        server_now: NOW_ISO,
        data: {
          status: 'encerrado',
          recepcao_aberta: false,
        },
      });
    });
    expect(screen.getByTestId('totem-operational-block')).toHaveAttribute(
      'data-block-reason',
      'expediente_encerrado',
    );
  });

  it('generates valid QR code matrix with finder patterns and quiet zone SVG path', () => {
    const matrix = encodeQrMatrix('https://qflow.local/s/tok_verificacao_1234567890');
    const n = matrix.length;
    expect(n).toBeGreaterThanOrEqual(21);
    expect(matrix.every((row) => row.length === n)).toBe(true);

    // Verify top-left 7x7 finder pattern outer ring is dark
    for (let i = 0; i < 7; i++) {
      expect(matrix[0]![i]).toBe(true);
      expect(matrix[6]![i]).toBe(true);
      expect(matrix[i]![0]).toBe(true);
      expect(matrix[i]![6]).toBe(true);
    }

    const svg = renderQrSvgPaths(matrix, 4);
    expect(svg.size).toBe(n + 8);
    expect(svg.pathData.startsWith('M4,4')).toBe(true);
  });

  it('blocks Totem outside configured split-shift periods (lunch break), auto-unlocks at return time, and honors abertura_emergencial', () => {
    vi.useFakeTimers();
    // 2026-12-14 is Monday; 11:00 BRT = 14:00Z (inside 08:00–12:00)
    vi.setSystemTime(new Date('2026-12-14T14:00:00.000Z'));

    const mock = new MockTotemTransport();
    const fE = makeFila(1, 'E', 'Especial 80+', { cor_swatch: 'crimson' });
    const horarios = createDefaultHorariosFuncionamento();

    render(<TotemView transport={mock.asQueueTransport()} unidadeId={UNIDADE_ID} />);
    act(() => {
      mock.pushSnapshot({
        unidade: {
          id: UNIDADE_ID,
          nome: 'Unidade Centro',
          slug: 'centro',
          recepcao_aberta: true,
          timezone: 'America/Sao_Paulo',
          horario_funcionamento: 'Seg–Sex: 08:00–12:00 e 14:00–18:00',
          horarios_funcionamento: horarios,
          abertura_emergencial: false,
          fonte_extra_grande_padrao: false,
          impressao_termica: false,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
        filas_ativas: [fE],
        expediente_status: 'aberto',
        last_seq: 1,
        server_now: '2026-12-14T14:00:00.000Z',
      });
    });

    // 11:00 BRT -> open
    expect(screen.queryByTestId('totem-operational-block')).toBeNull();
    expect(screen.getByTestId('totem-queue-card-E')).toBeEnabled();

    // Advance 90 min -> 12:30 BRT (lunch break between 12:00 and 14:00) -> auto-blocked
    act(() => {
      vi.advanceTimersByTime(90 * 60_000);
    });
    const blockLunch = screen.getByTestId('totem-operational-block');
    expect(blockLunch).toHaveAttribute('data-block-reason', 'fora_horario_funcionamento');
    expect(blockLunch).toHaveTextContent('Fora do horário de atendimento');
    expect(blockLunch).toHaveTextContent('Retornamos hoje às 14:00.');

    // Emergency opening unlocks Totem during lunch break
    act(() => {
      mock.pushEvent({
        type: 'unit_config_updated',
        seq: 2,
        server_now: new Date().toISOString(),
        data: {
          recepcao_aberta: true,
          timezone: 'America/Sao_Paulo',
          horarios_funcionamento: horarios,
          abertura_emergencial: true,
          fonte_extra_grande_padrao: false,
          impressao_termica: false,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
      });
    });
    expect(screen.queryByTestId('totem-operational-block')).toBeNull();
    expect(screen.getByTestId('totem-queue-card-E')).toBeEnabled();

    // Turn off emergency opening while still at 12:30 BRT -> blocked again
    act(() => {
      mock.pushEvent({
        type: 'unit_config_updated',
        seq: 3,
        server_now: new Date().toISOString(),
        data: {
          recepcao_aberta: true,
          timezone: 'America/Sao_Paulo',
          horarios_funcionamento: horarios,
          abertura_emergencial: false,
          fonte_extra_grande_padrao: false,
          impressao_termica: false,
          dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
        },
      });
    });
    expect(screen.getByTestId('totem-operational-block')).toHaveAttribute(
      'data-block-reason',
      'fora_horario_funcionamento',
    );

    // Advance 90 min -> 14:00 BRT -> automatically unlocks without page refresh
    act(() => {
      vi.advanceTimersByTime(90 * 60_000);
    });
    expect(screen.queryByTestId('totem-operational-block')).toBeNull();
    expect(screen.getByTestId('totem-queue-card-E')).toBeEnabled();
  });
});
