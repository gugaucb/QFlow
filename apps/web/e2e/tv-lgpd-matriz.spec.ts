import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  apiRequest,
  loginAsAdminInPage,
  pairDeviceViaUi,
  provisionE2eUnit,
} from './support/e2e-fixture.js';

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const FORBIDDEN_LGPD_TERMS = [
  'oncologia confidencial',
  'oncologia',
  'psiquiatria infantojuvenil',
  'psiquiatria',
  'especial 80+',
  'prioridade legal',
  'recepcao principal',
  'estourou_sla',
  'sla_minutos',
  'meta_tma',
  'acima do sla',
  'atraso',
  'tma',
];

interface RawSseCapture {
  readonly rawFrames: string[];
  readonly parsedPayloads: Array<{ eventName: string; data: unknown }>;
  stop: () => Promise<void>;
}

async function startTvSseCapture(params: {
  readonly baseUrl: string;
  readonly unidadeId: string;
  readonly cookieHeader: string;
}): Promise<RawSseCapture> {
  const controller = new AbortController();
  const rawFrames: string[] = [];
  const parsedPayloads: Array<{ eventName: string; data: unknown }> = [];

  const response = await fetch(
    `${params.baseUrl}/api/v1/unidades/${params.unidadeId}/stream/tv`,
    {
      headers: {
        Accept: 'text/event-stream',
        Cookie: params.cookieHeader,
      },
      signal: controller.signal,
    },
  );

  if (!response.ok || !response.body) {
    throw new Error(`Failed to open /stream/tv SSE capture: HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        let sepIndex = buffer.indexOf('\n\n');
        while (sepIndex !== -1) {
          const frame = buffer.slice(0, sepIndex);
          buffer = buffer.slice(sepIndex + 2);
          if (frame.trim() && !frame.startsWith(':')) {
            rawFrames.push(frame);
            const lines = frame.split('\n');
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of lines) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length > 0) {
              try {
                parsedPayloads.push({
                  eventName,
                  data: JSON.parse(dataLines.join('\n')) as unknown,
                });
              } catch {
                // Ignore non-JSON frame
              }
            }
          }
          sepIndex = buffer.indexOf('\n\n');
        }
      }
    } catch {
      // Expected AbortError when stop() aborts the stream
    }
  })();

  return {
    rawFrames,
    parsedPayloads,
    stop: async () => {
      controller.abort();
      await pump;
    },
  };
}

test.describe('Matriz Automatizada de Vazamento Zero LGPD na TV de Salão', () => {
  test('com modo_privacidade_lgpd = true, redige Fila, Destino, SLA/TMA e pulada nas 3 camadas (SSE + DOM + Web Speech API)', async ({
    browser,
    baseURL,
  }) => {
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:4173';
    const unit = await provisionE2eUnit(resolvedBaseUrl, {
      template: 'saude',
      prefix: 'lgpd',
      modoPrivacidadeLgpd: true,
      vozSintetizada: true,
      midiaTv: false,
    });

    // Cria Fila e Destino com termos clínicos sensíveis para validar redação estrita
    const oncoFila = await apiRequest<{ fila: { id: string; nome: string } }>(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/filas`,
      {
        method: 'POST',
        token: unit.adminToken,
        body: {
          nome: 'Oncologia Confidencial',
          prefixo: 'O',
          peso: 4,
          sla_minutos: 1,
          encaminha_por_padrao: true,
          descricao_curta: 'Atendimento oncológico',
          icone: 'HeartHandshake',
          cor_swatch: 'rose',
        },
      },
    );

    const etapa2 = unit.etapas[1]!;
    const psiqDestino = await apiRequest<{ destino: { id: string; nome: string } }>(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/destinos`,
      {
        method: 'POST',
        token: unit.adminToken,
        body: {
          etapa_id: etapa2.id,
          nome: 'Psiquiatria Infantojuvenil',
          sla_minutos: 1,
        },
      },
    );

    // Vincula Fila O à Mesa da Recepção e cria Mesa neutra Consultório 09 no Destino sensível
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas/${unit.recepcaoMesa.id}`,
      {
        method: 'PATCH',
        token: unit.adminToken,
        body: {
          fila_ids: [...unit.recepcaoMesa.fila_ids, oncoFila.fila.id],
        },
      },
    );

    const neutralConsultorio = await apiRequest<{ mesa: { id: string; nome: string } }>(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas`,
      {
        method: 'POST',
        token: unit.adminToken,
        body: {
          etapa_id: etapa2.id,
          destino_id: psiqDestino.destino.id,
          nome: 'Consultorio 09',
          fila_ids: [],
        },
      },
    );

    // Ocupa as 2 mesas via API com os PINs dos atendentes
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas/${unit.recepcaoMesa.id}/entrar-pin`,
      {
        method: 'POST',
        token: unit.adminToken,
        body: { pin: '2580', confirmar_assumir: true },
      },
    );
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas/${neutralConsultorio.mesa.id}/entrar-pin`,
      {
        method: 'POST',
        token: unit.adminToken,
        body: { pin: '3691', confirmar_assumir: true },
      },
    );

    // Emite e pula O-001 ANTES de capturar o snapshot da TV, garantindo que `pulada` não vaze
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/senhas`,
      {
        method: 'POST',
        token: unit.adminToken,
        idempotencyKey: crypto.randomUUID(),
        body: { fila_id: oncoFila.fila.id },
      },
    );
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas/${unit.recepcaoMesa.id}/chamar-proximo`,
      {
        method: 'POST',
        token: unit.adminToken,
        idempotencyKey: crypto.randomUUID(),
        body: {},
      },
    );
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas/${unit.recepcaoMesa.id}/encaminhar`,
      {
        method: 'POST',
        token: unit.adminToken,
        idempotencyKey: crypto.randomUUID(),
        body: { destino_id: psiqDestino.destino.id },
      },
    );
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas/${neutralConsultorio.mesa.id}/chamar-proximo`,
      {
        method: 'POST',
        token: unit.adminToken,
        idempotencyKey: crypto.randomUUID(),
        body: {},
      },
    );
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas/${neutralConsultorio.mesa.id}/pular`,
      {
        method: 'POST',
        token: unit.adminToken,
        idempotencyKey: crypto.randomUUID(),
        body: { motivo: 'Ausente no salão' },
      },
    );

    const adminCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1280, height: 800 },
    });
    const tvCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1280, height: 720 },
    });

    let sseCapture: RawSseCapture | null = null;

    try {
      const adminPage = await adminCtx.newPage();
      const tvPage = await tvCtx.newPage();

      // Intercepta Web Speech API no navegador para capturar 100% das strings faladas
      await tvPage.addInitScript(() => {
        const spokenTexts: string[] = [];
        (window as unknown as { __qflowSpokenTexts: string[] }).__qflowSpokenTexts =
          spokenTexts;

        class MockSpeechSynthesisUtterance {
          text: string;
          lang = 'pt-BR';
          rate = 1;
          pitch = 1;
          voice: unknown = null;
          onend: ((ev?: unknown) => void) | null = null;
          onerror: ((ev?: unknown) => void) | null = null;
          constructor(text: string) {
            this.text = text;
          }
        }

        const mockSynthesis = {
          getVoices: () => [
            {
              lang: 'pt-BR',
              localService: true,
              name: 'Mock PT-BR',
              default: true,
              voiceURI: 'mock-pt-br',
            },
          ],
          speak: (utterance: { text?: string; onend?: () => void }) => {
            if (utterance?.text) {
              spokenTexts.push(utterance.text);
            }
            setTimeout(() => {
              utterance?.onend?.();
            }, 25);
          },
          cancel: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
        };

        Object.defineProperty(window, 'SpeechSynthesisUtterance', {
          configurable: true,
          writable: true,
          value: MockSpeechSynthesisUtterance,
        });
        Object.defineProperty(window, 'speechSynthesis', {
          configurable: true,
          writable: true,
          value: mockSynthesis,
        });
      });

      await loginAsAdminInPage(adminPage, unit);

      // Pareia a TV com filtro no destino sensível para validar também o chip de escopo LGPD
      await pairDeviceViaUi({
        devicePage: tvPage,
        adminPage,
        unit,
        tipo: 'tv',
        apelido: 'TV LGPD Matriz E2E',
        destinoCheckboxes: ['Destino: Psiquiatria Infantojuvenil'],
      });

      // Garante desbloqueio de áudio caso o overlay de autoplay esteja visível
      const autoplayOverlay = tvPage.getByTestId('tv-autoplay-overlay');
      if (await autoplayOverlay.isVisible().catch(() => false)) {
        await tvPage.getByRole('button', { name: 'Ativar som da TV' }).click();
        await expect(autoplayOverlay).toBeHidden();
      }

      // Valida indicador discreto de filtro na TV sem vazar nome do destino
      const scopeIndicator = tvPage.getByTestId('tv-scope-indicator');
      await expect(scopeIndicator).toBeVisible();
      await expect(scopeIndicator).not.toContainText(/psiquiatria/i);

      // Camada 1: abre leitor SSE direto em /stream/tv usando o cookie real do dispositivo
      const cookies = await tvCtx.cookies();
      const deviceCookie = cookies.find((c) => c.name === 'qflow_device');
      expect(deviceCookie?.value).toBeTruthy();

      sseCapture = await startTvSseCapture({
        baseUrl: resolvedBaseUrl,
        unidadeId: unit.unidade.id,
        cookieHeader: `qflow_device=${deviceCookie!.value}`,
      });

      await expect
        .poll(() => sseCapture!.parsedPayloads.length, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);

      // Dispara O-002 na fila sensível e encaminha até Consultorio 09
      await apiRequest(
        resolvedBaseUrl,
        `/api/v1/unidades/${unit.unidade.id}/senhas`,
        {
          method: 'POST',
          token: unit.adminToken,
          idempotencyKey: crypto.randomUUID(),
          body: { fila_id: oncoFila.fila.id },
        },
      );
      await apiRequest(
        resolvedBaseUrl,
        `/api/v1/unidades/${unit.unidade.id}/mesas/${unit.recepcaoMesa.id}/chamar-proximo`,
        {
          method: 'POST',
          token: unit.adminToken,
          idempotencyKey: crypto.randomUUID(),
          body: {},
        },
      );
      await apiRequest(
        resolvedBaseUrl,
        `/api/v1/unidades/${unit.unidade.id}/mesas/${unit.recepcaoMesa.id}/encaminhar`,
        {
          method: 'POST',
          token: unit.adminToken,
          idempotencyKey: crypto.randomUUID(),
          body: { destino_id: psiqDestino.destino.id },
        },
      );
      await apiRequest(
        resolvedBaseUrl,
        `/api/v1/unidades/${unit.unidade.id}/mesas/${neutralConsultorio.mesa.id}/chamar-proximo`,
        {
          method: 'POST',
          token: unit.adminToken,
          idempotencyKey: crypto.randomUUID(),
          body: {},
        },
      );

      // Camada 2 (DOM): O-002 e Consultorio 09 aparecem na TV; O-001 (pulada) não aparece
      await expect(tvPage.getByRole('heading', { level: 1 })).toContainText('O-002', {
        timeout: 15_000,
      });
      await expect(tvPage.locator('main')).toContainText('Consultorio 09');

      // Camada 3 (Web Speech API): aguarda captura da string falada
      await expect
        .poll(
          async () => {
            const spoken = await tvPage.evaluate(
              () =>
                (window as unknown as { __qflowSpokenTexts?: string[] })
                  .__qflowSpokenTexts ?? [],
            );
            return spoken.filter((t) => !t.includes('Teste de áudio')).length;
          },
          { timeout: 15_000 },
        )
        .toBeGreaterThanOrEqual(1);

      // Aguarda evento SSE `call_announced` chegar no leitor SSE
      await expect
        .poll(
          () =>
            sseCapture!.parsedPayloads.some((p) => p.eventName === 'call_announced'),
          { timeout: 10_000 },
        )
        .toBe(true);

      await sseCapture.stop();

      // --- Validação Camada 1: Wire SSE /stream/tv ---
      const sseSnapshot = sseCapture.parsedPayloads.find(
        (p) => p.eventName === 'snapshot',
      )?.data as
        | {
            escopo_ativo?: { labels?: string[] };
            ultimas_chamadas?: Array<{
              codigo?: string;
              fila_nome?: string | null;
              destino_nome?: string | null;
            }>;
          }
        | undefined;
      expect(sseSnapshot).toBeDefined();
      expect(sseSnapshot!.escopo_ativo?.labels ?? []).toEqual([]);
      expect(
        (sseSnapshot!.ultimas_chamadas ?? []).some((item) => item.codigo === 'O-001'),
      ).toBe(false);

      const callEvents = sseCapture.parsedPayloads.filter(
        (p) => p.eventName === 'call_announced' || p.eventName === 'call_recalled',
      );
      expect(callEvents.length).toBeGreaterThanOrEqual(1);
      for (const ev of callEvents) {
        const envelope = ev.data as {
          data?: {
            codigo?: string;
            fila_nome?: string | null;
            destino_nome?: string | null;
            mesa_nome?: string;
          };
        };
        expect(envelope.data?.fila_nome).toBeNull();
        expect(envelope.data?.destino_nome).toBeNull();
      }

      const fullSseWire = normalizeText(sseCapture.rawFrames.join('\n'));
      for (const term of [...FORBIDDEN_LGPD_TERMS, 'pulada']) {
        expect(fullSseWire).not.toContain(term);
      }

      // --- Validação Camada 2: DOM renderizado em /tv ---
      const domText = normalizeText(await tvPage.locator('body').innerText());
      expect(domText).toContain('o-002');
      expect(domText).toContain('consultorio 09');
      expect(domText).not.toContain('o-001');
      for (const term of [...FORBIDDEN_LGPD_TERMS, 'pulada']) {
        expect(domText).not.toContain(term);
      }
      expect(await tvPage.locator('a[href*="noc"], button:has-text("NOC")').count()).toBe(0);

      // --- Validação Camada 3: Strings enviadas à Web Speech API ---
      const spokenTexts = await tvPage.evaluate(
        () =>
          (window as unknown as { __qflowSpokenTexts?: string[] })
            .__qflowSpokenTexts ?? [],
      );
      const callUtterances = spokenTexts.filter((t) => !t.includes('Teste de áudio'));
      expect(callUtterances.length).toBeGreaterThanOrEqual(1);

      const normalizedSpeech = normalizeText(callUtterances.join(' | '));
      expect(normalizedSpeech).toContain('consultorio 09');
      expect(normalizedSpeech).toContain('o zero zero 2');
      for (const term of [...FORBIDDEN_LGPD_TERMS, 'pulada']) {
        expect(normalizedSpeech).not.toContain(term);
      }
    } finally {
      if (sseCapture) {
        await sseCapture.stop();
      }
      await Promise.all([adminCtx.close(), tvCtx.close()]);
    }
  });
});
