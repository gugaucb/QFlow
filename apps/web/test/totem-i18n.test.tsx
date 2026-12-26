import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import type {
  DispositivoPareadoDto,
  EmitirSenhaResponse,
  FilaDto,
  QueueTransport,
  StreamHandlers,
  TotemStreamSnapshot,
} from '@qflow/contracts';
import { createDefaultHorariosFuncionamento, type QFlowLocale } from '@qflow/domain';
import { TotemView } from '../src/features/totem/TotemView.js';
import { CanonicalTotemRoute } from '../src/routes/totem.js';
import type { UnitScopeOutletContext } from '../src/routes/UnitScopeLayout.js';
import { LOCALE_STORAGE_KEY, initQFlowI18n, setQFlowLocale } from '../src/i18n/index.js';
import {
  PRINT_80MM_PAGE_RULE,
  THERMAL_80MM_DOT_WIDTH,
  buildEscPosSenhaBytes,
  buildGsV0Bands,
  canEncodeCp1252,
  encodeCp1252,
  formatEmitidaEm,
  formatEmitidaEmPtBr,
  printThermalSenha80mm,
} from '../src/lib/print-80mm.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { ApiTransportError } from '../src/transports/transport-error.js';

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIDADE_ID = '01950000-0000-7000-8000-000000000002';
const EXPEDIENTE_ID = '01950000-0000-7000-8000-000000000003';
const ETAPA_ID = '01950000-0000-7000-8000-000000000004';
const DESTINO_ID = '01950000-0000-7000-8000-000000000005';
const NOW_ISO = '2026-12-14T15:30:00.000Z';

function makeFila(prefixo = 'G', nome = 'Atendimento geral'): FilaDto {
  return {
    id: `01950000-0000-7000-8000-${prefixo.charCodeAt(0).toString().padStart(12, '0')}`,
    organizacao_id: ORG_ID,
    unidade_id: UNIDADE_ID,
    nome,
    prefixo,
    obrigatoria: prefixo === 'E' || prefixo === 'P',
    peso: 1,
    sla_minutos: 15,
    encaminha_por_padrao: false,
    descricao_curta: null,
    icone: 'Users',
    cor_swatch: 'emerald',
    ativo: true,
    criado_em: NOW_ISO,
  };
}

function makeSnapshot(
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
      timezone: 'America/Sao_Paulo',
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
  codigo = 'G-018',
  token = 'tok_i18n_1234567890',
  verificador = '7K9M',
): EmitirSenhaResponse {
  return {
    senha: {
      id: '01950000-0000-7000-8000-000000000501',
      organizacao_id: ORG_ID,
      unidade_id: UNIDADE_ID,
      expediente_id: EXPEDIENTE_ID,
      fila_id: fila.id,
      codigo,
      numero_sequencial: 18,
      peso_herdado: fila.peso,
      emitida_em: NOW_ISO,
    },
    passagem: {
      id: '01950000-0000-7000-8000-000000000601',
      organizacao_id: ORG_ID,
      unidade_id: UNIDADE_ID,
      expediente_id: EXPEDIENTE_ID,
      senha_id: '01950000-0000-7000-8000-000000000501',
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

class MockTransport {
  private handlers: StreamHandlers<'totem'> | null = null;
  emitirSenhaMock = vi.fn();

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
}

function findSequence(haystack: Uint8Array, needle: readonly number[]): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        continue outer;
      }
    }
    return i;
  }
  return -1;
}

function countSequence(haystack: Uint8Array, needle: readonly number[]): number {
  let count = 0;
  for (let i = 0; i <= haystack.length - needle.length; i++) {
    let match = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        match = false;
        break;
      }
    }
    if (match) {
      count += 1;
    }
  }
  return count;
}

describe('Totem Multi-Idioma (en, pt-BR, es, zh-CN)', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_ISO));
    window.localStorage.clear();
    useUiStore.setState({
      textScaleXl: { totem: false, celular: false, mesa: false },
      tvThemePreference: 'dark',
      adminThemePreference: 'dark',
      reducedMotion: false,
    });
    useConnectionStore.getState().reset();
    await initQFlowI18n({
      lng: 'en',
      useBrowserDetection: true,
      namespaces: ['common', 'auth', 'errors', 'totem'],
    });
    await setQFlowLocale('en', { persist: false, namespaces: ['totem', 'errors'] });
    await setQFlowLocale('es', { persist: false, namespaces: ['totem', 'errors'] });
    await setQFlowLocale('zh-CN', { persist: false, namespaces: ['totem', 'errors'] });
    await setQFlowLocale('pt-BR', { persist: false, namespaces: ['totem', 'errors'] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('resolves initial locale as dispositivos.locale ?? unidades.locale ?? en', async () => {
    await setQFlowLocale('en', { persist: false, namespaces: ['totem', 'errors'] });
    const fG = makeFila('G', 'General');

    // 1. Both null -> defaults to 'en'
    const mock1 = new MockTransport();
    const { unmount: unmount1 } = render(
      <TotemView
        transport={mock1.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        deviceLocale={null}
        unitLocale={null}
      />,
    );
    await act(async () => {
      mock1.pushSnapshot(makeSnapshot([fG]));
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Tap your queue to get a ticket',
    );
    expect(document.documentElement.lang).toBe('en');
    unmount1();

    // 2. unitLocale 'es', deviceLocale null -> 'es'
    const mock2 = new MockTransport();
    const { unmount: unmount2 } = render(
      <TotemView
        transport={mock2.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        deviceLocale={null}
        unitLocale="es"
      />,
    );
    await act(async () => {
      mock2.pushSnapshot(makeSnapshot([fG]));
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Toque su cola para retirar el turno',
    );
    expect(document.documentElement.lang).toBe('es');
    unmount2();

    // 3. deviceLocale 'zh-CN' overrides unitLocale 'es' -> 'zh-CN'
    const mock3 = new MockTransport();
    render(
      <TotemView
        transport={mock3.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        deviceLocale="zh-CN"
        unitLocale="es"
      />,
    );
    await act(async () => {
      mock3.pushSnapshot(makeSnapshot([fG], { locale: 'pt-BR' }));
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      '点击队列以获取号码',
    );
    expect(document.documentElement.lang).toBe('zh-CN');
  });

  it('switches language temporarily without persisting, appends ?lang= to QR /s/:token, localizes receipt, and resets with Fonte Extra Grande on timeout', async () => {
    const mock = new MockTransport();
    const fG = makeFila('G', 'Atendimento geral');
    mock.emitirSenhaMock.mockResolvedValue(
      makeEmitResponse(fG, 'G-018', 'tok_temp_zh_123456', '9X4K'),
    );
    const printSpy = vi.fn();

    render(
      <TotemView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        deviceLocale="pt-BR"
        unitLocale="en"
        origin="https://qflow.local"
        printFn={printSpy}
      />,
    );

    await act(async () => {
      mock.pushSnapshot(
        makeSnapshot([fG], {
          impressao_termica: true,
          fonte_extra_grande_padrao: false,
        }),
      );
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Toque na sua fila para retirar a senha',
    );

    // Enable Fonte Extra Grande and temporarily switch to zh-CN
    fireEvent.click(screen.getByRole('button', { name: /Fonte extra grande/i }));
    const surface = document.querySelector('[data-surface="totem"]')!;
    expect(surface).toHaveAttribute('data-text-scale', 'xl');

    await act(async () => {
      fireEvent.change(screen.getByTestId('language-selector'), {
        target: { value: 'zh-CN' },
      });
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    // Must NOT persist temporary override to localStorage
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      '点击队列以获取号码',
    );

    // Issue ticket -> confirmation, QR (?lang=zh-CN), and 80mm receipt in zh-CN
    await act(async () => {
      fireEvent.click(screen.getByTestId('totem-queue-card-G'));
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      '您的号码已生成',
    );
    const qr = screen.getByTestId('totem-confirmation').querySelector('svg[data-qr-value]');
    expect(qr).toHaveAttribute(
      'data-qr-value',
      'https://qflow.local/s/tok_temp_zh_123456?lang=zh-CN',
    );

    const receipt = screen.getByTestId('totem-print-80mm');
    expect(receipt).toHaveAttribute('data-locale', 'zh-CN');
    expect(receipt).toHaveAttribute('data-page-rule', PRINT_80MM_PAGE_RULE);
    expect(receipt).toHaveTextContent('手机扫码查看进度：');
    expect(receipt).toHaveTextContent('验证码：');
    expect(receipt).toHaveTextContent(
      formatEmitidaEm(NOW_ISO, 'zh-CN', 'America/Sao_Paulo'),
    );
    expect(printSpy).toHaveBeenCalledTimes(1);

    // After 7s thermal confirmation timeout, returns to default pt-BR & resets text scale
    await act(async () => {
      await vi.advanceTimersByTimeAsync(7_000);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.queryByTestId('totem-confirmation')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Toque na sua fila para retirar a senha',
    );
    expect(document.documentElement.lang).toBe('pt-BR');
    expect(surface).toHaveAttribute('data-text-scale', 'default');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
  });

  it('resets temporary language and Fonte Extra Grande after home-screen inactivity timeout', async () => {
    const mock = new MockTransport();
    const fG = makeFila('G', 'General');

    render(
      <TotemView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        deviceLocale={null}
        unitLocale="en"
      />,
    );

    await act(async () => {
      mock.pushSnapshot(makeSnapshot([fG]));
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.click(screen.getByRole('button', { name: /Extra large text/i }));
    const surface = document.querySelector('[data-surface="totem"]')!;
    expect(surface).toHaveAttribute('data-text-scale', 'xl');

    await act(async () => {
      fireEvent.change(screen.getByTestId('language-selector'), {
        target: { value: 'es' },
      });
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Toque su cola para retirar el turno',
    );
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();

    // Advance 30s inactivity -> resets back to 'en' and default text scale
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Tap your queue to get a ticket',
    );
    expect(document.documentElement.lang).toBe('en');
    expect(surface).toHaveAttribute('data-text-scale', 'default');
  });

  it('translates operational blocks (closed / outside hours) and API emit errors via error.code', async () => {
    // 2026-12-14 12:30 BRT = 15:30Z (lunch break in default Mon-Fri schedule)
    const mock = new MockTransport();
    const fG = makeFila('G', 'General');
    const horarios = createDefaultHorariosFuncionamento();
    mock.emitirSenhaMock.mockRejectedValue(
      new ApiTransportError({
        status: 409,
        code: 'RECEPTION_CLOSED',
        message: 'Reception is closed',
      }),
    );

    render(
      <TotemView
        transport={mock.asQueueTransport()}
        unidadeId={UNIDADE_ID}
        deviceLocale="en"
      />,
    );

    await act(async () => {
      mock.pushSnapshot(
        makeSnapshot([fG], {
          horarios_funcionamento: horarios,
          abertura_emergencial: false,
        }),
      );
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    const block = screen.getByTestId('totem-operational-block');
    expect(block).toHaveTextContent('Outside operating hours');
    expect(block).toHaveTextContent('We return today at 14:00.');
    expect(block).toHaveTextContent('Mon–Fri: 08:00–12:00 and 14:00–18:00');

    // Switch to es -> updates block message cleanly
    await act(async () => {
      fireEvent.change(screen.getByTestId('language-selector'), {
        target: { value: 'es' },
      });
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(block).toHaveTextContent('Fuera del horario de atención');
    expect(block).toHaveTextContent('Volvemos hoy a las 14:00.');

    // Reopen via emergency flag and trigger RECEPTION_CLOSED emit error
    await act(async () => {
      mock.pushSnapshot(
        makeSnapshot([fG], {
          horarios_funcionamento: horarios,
          abertura_emergencial: true,
        }),
      );
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('totem-queue-card-G'));
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'La recepción está cerrada en este momento.',
    );
  });

  it('passes paired device locale to TotemView in CanonicalTotemRoute', async () => {
    const fG = makeFila('G', 'Atención General');
    const dispositivo: DispositivoPareadoDto = {
      id: '01950000-0000-7000-8000-000000000901',
      organizacao_id: ORG_ID,
      unidade_id: UNIDADE_ID,
      tipo: 'totem',
      apelido: 'Totem Lobby Intl',
      locale: 'es',
      mesa_padrao_id: null,
      escopos: [],
      ultimo_heartbeat_em: NOW_ISO,
      revogado_em: null,
      criado_em: NOW_ISO,
      organizacao_slug: 'clinica',
      organizacao_nome: 'Clínica',
      unidade_slug: 'central',
      unidade_nome: 'Central',
    };
    const scopeContext: UnitScopeOutletContext = {
      surface: 'totem',
      actorMode: 'device',
      organizacao: { id: ORG_ID, nome: 'Clínica', slug: 'clinica' },
      unidade: { id: UNIDADE_ID, nome: 'Central', slug: 'central' },
      dispositivo,
      usuario: null,
      unidadeDto: null,
    };

    const sseBody = new ReadableStream<Uint8Array>({
      start(ctrl) {
        const enc = new TextEncoder();
        ctrl.enqueue(
          enc.encode(`event: snapshot\ndata: ${JSON.stringify(makeSnapshot([fG]))}\n\n`),
        );
      },
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/stream/totem')) {
        return new Response(sseBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return new Response(JSON.stringify({ data: { ok: true }, server_now: NOW_ISO }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    useAuthStore.getState().setPairedDevice(dispositivo);

    render(
      <MemoryRouter initialEntries={['/o/clinica/u/central/totem']}>
        <Routes>
          <Route element={<Outlet context={scopeContext} />}>
            <Route
              path="/o/:orgSlug/u/:unitSlug/totem"
              element={<CanonicalTotemRoute />}
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Toque su cola para retirar el turno',
    );
    expect(document.documentElement.lang).toBe('es');
    useAuthStore.getState().clearPairedDevice();
  });
});

describe('Impressão Térmica 80 mm — ESC t 16 (WPC1252) & Híbrido GS v 0 (CJK)', () => {
  it('preserves pt-BR and es diacritics via ESC t 16 (WPC1252) without stripping accents', () => {
    expect(canEncodeCp1252('Clínica Recepção Atención Niños Código')).toBe(true);
    expect(canEncodeCp1252('自助取号机')).toBe(false);

    const cpBytes = encodeCp1252('Recepção Atención Niños');
    expect(cpBytes).toContain(0xe7); // ç
    expect(cpBytes).toContain(0xe3); // ã
    expect(cpBytes).toContain(0xf3); // ó
    expect(cpBytes).toContain(0xf1); // ñ

    const ptBytes = buildEscPosSenhaBytes({
      organizacaoNome: 'Organização Saúde',
      unidadeNome: 'Clínica Recepção',
      unidadeSlug: 'clinica-recepcao',
      codigo: 'P-042',
      filaNome: 'Atendimento Prioritário',
      codigoVerificador: '7K9M',
      urlAcompanhamentoAbsoluta: 'https://qflow.local/s/tok_pt',
      urlCurtaUnidade: '/u/clinica-recepcao',
      emitidaEm: NOW_ISO,
      locale: 'pt-BR',
    });

    // ESC @ followed immediately by ESC t 16 (WPC1252)
    expect(Array.from(ptBytes.slice(0, 5))).toEqual([0x1b, 0x40, 0x1b, 0x74, 0x10]);
    expect(ptBytes).toContain(0xe7); // ç preserved
    expect(ptBytes).toContain(0xe3); // ã preserved
    expect(ptBytes).toContain(0xed); // í preserved
    expect(ptBytes).toContain(0xf3); // ó preserved in "Código verificador:"

    // Spanish preserves ñ and ó
    const esBytes = buildEscPosSenhaBytes({
      unidadeNome: 'Clínica Niños',
      unidadeSlug: 'clinica-ninos',
      codigo: 'G-007',
      filaNome: 'Atención General',
      codigoVerificador: '3M8P',
      urlAcompanhamentoAbsoluta: 'https://qflow.local/s/tok_es',
      urlCurtaUnidade: '/u/clinica-ninos',
      emitidaEm: NOW_ISO,
      locale: 'es',
    });
    expect(esBytes).toContain(0xf1); // ñ preserved
    expect(esBytes).toContain(0xf3); // ó preserved
    // Zero GS v 0 raster bands for pure Latin content
    expect(findSequence(esBytes, [0x1d, 0x76, 0x30, 0x00])).toBe(-1);
  });

  it('emits hybrid GS v 0 horizontal bands (24–64 rows × 72 bytes @ 576 dots) only for non-Latin lines in zh-CN while keeping ASCII code, native QR, feed, and cut', () => {
    const rasterizedTexts: string[] = [];
    const bytesPerRow = THERMAL_80MM_DOT_WIDTH / 8; // 72 bytes

    // Fake 70-row bitmap so banding splits into 48 + 22 rows (verifying <= 64 max)
    const mockRaster = (text: string, options: { widthDots: number; fontSize: number; bold?: boolean }) => {
      rasterizedTexts.push(text);
      expect(options.widthDots).toBe(576);
      const buf = new Uint8Array(bytesPerRow * 70);
      buf.fill(0xaa);
      return buf;
    };

    const bytes = buildEscPosSenhaBytes(
      {
        unidadeNome: '中心诊所',
        unidadeSlug: 'central-clinic',
        codigo: 'E-001',
        filaNome: '80岁以上优先',
        codigoVerificador: '9X4K',
        urlAcompanhamentoAbsoluta: 'https://qflow.local/s/tok_zh?lang=zh-CN',
        urlCurtaUnidade: '/u/central-clinic',
        emitidaEm: NOW_ISO,
        locale: 'zh-CN',
      },
      {
        encodeTextRaster: mockRaster,
        rasterBandHeight: 48,
      },
    );

    // Non-Latin lines were rasterized; ASCII ticket code and short URL were NOT rasterized
    expect(rasterizedTexts).toContain('中心诊所');
    expect(rasterizedTexts).toContain('80岁以上优先');
    expect(rasterizedTexts.some((line) => line.includes('手机扫码查看进度'))).toBe(true);
    expect(rasterizedTexts.some((line) => line.includes('验证码'))).toBe(true);
    expect(rasterizedTexts).not.toContain('E-001');
    expect(rasterizedTexts).not.toContain('/u/central-clinic');

    // Header: GS v 0 m=0 xL=72(0x48) xH=0 yL=48(0x30) yH=0
    const bandHeader48 = [0x1d, 0x76, 0x30, 0x00, 0x48, 0x00, 0x30, 0x00];
    expect(findSequence(bytes, bandHeader48)).toBeGreaterThan(-1);
    const bandHeader22 = [0x1d, 0x76, 0x30, 0x00, 0x48, 0x00, 0x16, 0x00];
    expect(findSequence(bytes, bandHeader22)).toBeGreaterThan(-1);

    // Ticket code ASCII preserved natively
    expect(findSequence(bytes, Array.from('E-001', (c) => c.charCodeAt(0)))).toBeGreaterThan(-1);
    // Native QR Code (GS ( k ... 1 P 0) preserved
    expect(findSequence(bytes, [0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00])).toBeGreaterThan(-1);
    // Native feed (ESC d 4) and partial cut (GS V 66 0) preserved
    expect(Array.from(bytes.slice(-7))).toEqual([0x1b, 0x64, 0x04, 0x1d, 0x56, 0x42, 0x00]);

    // Pure banding check for > 64 rows clamped cleanly
    const rawBands = buildGsV0Bands(new Uint8Array(72 * 100), 576, 128);
    expect(countSequence(new Uint8Array(rawBands), [0x1d, 0x76, 0x30, 0x00, 0x48, 0x00])).toBe(2); // 64 + 36
  });

  it('uses configurable baudRate (default 9600, recommended 115200 for CJK) and falls back silently to @page 80mm when rasterization is unavailable or serial throws', async () => {
    const written: Uint8Array[] = [];
    const openMock = vi.fn().mockResolvedValue(undefined);
    const closeMock = vi.fn().mockResolvedValue(undefined);

    const makePort = (shouldThrow = false) => {
      const port = {
        writable: null as WritableStream<Uint8Array> | null,
        open: async (opts: { baudRate: number }) => {
          openMock(opts);
          if (shouldThrow) {
            throw new Error('Serial open failed');
          }
          port.writable = new WritableStream<Uint8Array>({
            write(chunk) {
              written.push(chunk);
            },
          });
        },
        close: closeMock,
      };
      return port;
    };

    const portObj = makePort(false);
    const printSpy = vi.fn();

    const zhPayload = {
      unidadeNome: '中心诊所',
      unidadeSlug: 'central',
      codigo: 'E-001',
      filaNome: '80岁以上优先',
      codigoVerificador: '9X4K',
      urlAcompanhamentoAbsoluta: 'https://qflow.local/s/tok_zh',
      urlCurtaUnidade: '/u/central',
      emitidaEm: NOW_ISO,
      locale: 'zh-CN' as QFlowLocale,
    };

    // 1. With raster encoder & explicit 115200 baudRate -> succeeds via Web Serial
    const okRes = await printThermalSenha80mm(zhPayload, {
      serialPort: portObj,
      baudRate: 115200,
      encodeTextRaster: () => new Uint8Array(72 * 24).fill(0x55),
      printFn: printSpy,
    });
    expect(okRes).toEqual({ method: 'web-serial', ok: true });
    expect(openMock).toHaveBeenCalledWith({ baudRate: 115200 });
    expect(written).toHaveLength(1);
    expect(printSpy).not.toHaveBeenCalled();

    // 2. Default baudRate is 9600 for Latin receipt
    openMock.mockClear();
    const portDefaultBaud = {
      writable: null as WritableStream<Uint8Array> | null,
      open: async (opts: { baudRate: number }) => {
        openMock(opts);
        portDefaultBaud.writable = new WritableStream<Uint8Array>({
          write() {},
        });
      },
      close: closeMock,
    };
    const latinRes = await printThermalSenha80mm(
      {
        ...zhPayload,
        unidadeNome: 'Clínica Central',
        filaNome: 'Atendimento geral',
        locale: 'en',
      },
      { serialPort: portDefaultBaud, printFn: printSpy },
    );
    expect(latinRes).toEqual({ method: 'web-serial', ok: true });
    expect(openMock).toHaveBeenCalledWith({ baudRate: 9600 });

    // 3. When raster encoder returns null for zh-CN -> falls back silently to @page 80mm browser print
    const fallbackNoRaster = await printThermalSenha80mm(zhPayload, {
      serialPort: makePort(false),
      encodeTextRaster: () => null,
      printFn: printSpy,
    });
    expect(fallbackNoRaster).toEqual({ method: 'browser-print', ok: true });
    expect(printSpy).toHaveBeenCalledTimes(1);

    // 4. When serial port throws -> falls back silently to @page 80mm browser print without throwing
    const fallbackSerialError = await printThermalSenha80mm(
      { ...zhPayload, unidadeNome: 'Clinic', filaNome: 'General', locale: 'en' },
      { serialPort: makePort(true), printFn: printSpy },
    );
    expect(fallbackSerialError).toEqual({ method: 'browser-print', ok: true });
    expect(printSpy).toHaveBeenCalledTimes(2);

    // Backwards-compatible timestamp alias still works
    expect(formatEmitidaEmPtBr(NOW_ISO)).toBe(formatEmitidaEm(NOW_ISO, 'pt-BR'));
  });
});
