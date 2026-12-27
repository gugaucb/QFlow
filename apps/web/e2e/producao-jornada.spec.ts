import { expect, test } from '@playwright/test';
import {
  appPath,
  describeNocState,
  enterPinOnMesaPage,
  loginAsAdminInPage,
  pairDeviceViaUi,
  provisionE2eUnit,
} from './support/e2e-fixture.js';

test.describe('Produção E2E: Jornada Completa, Multi-Etapa, PIN Lockout e Revogação', () => {
  test('jornada ponta a ponta: pareamento, Totem, /s/:token e /u/:slug, Mesa Etapa 1 (1366x768 XL sem scroll) e Etapa 2+ (360px), NOC e revogação remota', async ({
    browser,
    baseURL,
  }) => {
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:4173';
    const unit = await provisionE2eUnit(resolvedBaseUrl, {
      template: 'saude',
      prefix: 'jornada',
      modoPrivacidadeLgpd: true,
      vozSintetizada: false,
      impressaoTermica: false,
      midiaTv: false,
    });

    const adminCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1366, height: 900 },
    });
    const totemCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1280, height: 800 },
    });
    const stationCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1366, height: 768 },
    });
    const tvCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1280, height: 720 },
    });
    const mobileQrCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 390, height: 844 },
    });
    const mobileFallbackCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 390, height: 844 },
    });

    try {
      const adminPage = await adminCtx.newPage();
      const totemPage = await totemCtx.newPage();
      const stationPage = await stationCtx.newPage();
      const tvPage = await tvCtx.newPage();
      const mobileQrPage = await mobileQrCtx.newPage();
      const mobileFallbackPage = await mobileFallbackCtx.newPage();

      await loginAsAdminInPage(adminPage, unit);

      // 1. Pareamento dos 3 dispositivos dedicados via /parear + Admin
      await pairDeviceViaUi({
        devicePage: totemPage,
        adminPage,
        unit,
        tipo: 'totem',
        apelido: 'Totem Recepção E2E',
      });
      await expect(totemPage.getByTestId('totem-context-lockup')).toContainText(
        unit.organizacao.nome,
      );
      await expect(totemPage.getByTestId('totem-context-lockup')).toContainText(
        unit.unidade.nome,
      );

      await pairDeviceViaUi({
        devicePage: stationPage,
        adminPage,
        unit,
        tipo: 'station',
        apelido: 'Estação Guichê 01 E2E',
        mesaPadraoId: unit.recepcaoMesa.id,
      });
      await expect(
        stationPage.getByRole('heading', { name: unit.recepcaoMesa.nome }),
      ).toBeVisible();

      await pairDeviceViaUi({
        devicePage: tvPage,
        adminPage,
        unit,
        tipo: 'tv',
        apelido: 'TV Salão Principal E2E',
      });
      await expect(tvPage.getByTestId('tv-context-lockup')).toContainText(
        unit.organizacao.nome,
      );
      await expect(tvPage.getByTestId('tv-context-lockup')).toContainText(
        unit.unidade.nome,
      );

      // 2. Totem: E e P fixadas no topo + emissão de senha Prioridade Legal (P-001)
      const queueCards = totemPage
        .getByTestId('totem-queue-grid')
        .locator('[data-queue-prefix]');
      await expect(queueCards.nth(0)).toHaveAttribute('data-queue-prefix', 'E');
      await expect(queueCards.nth(1)).toHaveAttribute('data-queue-prefix', 'P');

      const issueResponsePromise = totemPage.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/unidades/${unit.unidade.id}/senhas`) &&
          res.request().method() === 'POST',
      );
      await totemPage.getByTestId('totem-queue-card-P').click();
      const issueResponse = await issueResponsePromise;
      expect(issueResponse.status()).toBe(201);
      const issueJson = (await issueResponse.json()) as {
        data: {
          senha: { codigo: string };
          codigo_verificador: string;
          url_acompanhamento: string;
        };
      };

      await expect(totemPage.getByTestId('totem-confirmation')).toBeVisible();
      const issuedCode = issueJson.data.senha.codigo;
      const verifierCode = issueJson.data.codigo_verificador;
      const trackingPath = issueJson.data.url_acompanhamento;

      expect(issuedCode).toBe('P-001');
      await expect(totemPage.getByTestId('totem-issued-code')).toHaveText('P-001');
      await expect(totemPage.getByTestId('totem-verifier-code')).toHaveText(
        verifierCode,
      );
      await expect(totemPage.getByTestId('totem-short-url')).toContainText(
        `/o/${unit.organizacao.slug}/u/${unit.unidade.slug}`,
      );

      // 3. Celular: acesso direto via /s/:token e fallback via /u/:slug
      await mobileQrPage.goto(appPath(trackingPath));
      await expect(mobileQrPage.getByTestId('celular-waiting-card')).toBeVisible();
      await expect(mobileQrPage.getByTestId('celular-senha-code')).toHaveText('P-001');

      await mobileFallbackPage.goto(appPath(`/u/${unit.unidade.slug}`));
      await mobileFallbackPage.getByLabel('Número da senha').fill(issuedCode);
      await mobileFallbackPage.getByLabel('Código verificador').fill(verifierCode);
      await mobileFallbackPage
        .getByRole('button', { name: 'Acompanhar minha senha' })
        .click();
      await mobileFallbackPage.waitForURL(/\/s\/.+/);
      await expect(mobileFallbackPage.getByTestId('celular-senha-code')).toHaveText(
        'P-001',
      );

      // 4. Painel da Mesa (Etapa 1): login por PIN na estação, Fonte Extra Grande em 1366x768 sem scroll
      await enterPinOnMesaPage(stationPage, '2580');
      await expect(
        stationPage.getByRole('button', { name: 'Chamar próxima pessoa' }),
      ).toBeVisible();

      const textScaleButton = stationPage.getByRole('button', {
        name: 'Fonte extra grande',
      });
      await textScaleButton.click();
      await expect(textScaleButton).toHaveAttribute('aria-pressed', 'true');
      await expect(
        stationPage.locator(
          '[data-surface="mesa"][data-assistive-surface="true"][data-text-scale="xl"]',
        ),
      ).toBeVisible();

      await stationPage.getByRole('button', { name: 'Chamar próxima pessoa' }).click();
      await expect(stationPage.getByTestId('active-senha-code')).toHaveText('P-001');

      const layoutMetrics = await stationPage.evaluate(() => {
        const zone = document.querySelector('[data-testid="mesa-command-zone"]');
        const rect = zone?.getBoundingClientRect();
        return {
          docScrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          zoneBottom: rect ? rect.bottom : 9999,
        };
      });
      expect(layoutMetrics.docScrollWidth).toBeLessThanOrEqual(
        layoutMetrics.innerWidth,
      );
      expect(layoutMetrics.zoneBottom).toBeLessThanOrEqual(layoutMetrics.innerHeight);

      // SSE em tempo real no Celular e na TV de Salão
      await expect(mobileQrPage.getByTestId('celular-turn-alert')).toBeVisible();
      await expect(mobileQrPage.getByTestId('celular-senha-code')).toHaveText('P-001');
      await expect(tvPage.getByRole('heading', { level: 1 })).toContainText('P-001');

      // 5. Encaminhamento Multi-Etapa em 1 toque (após trava de 2s)
      const forwardPrimaryBtn = stationPage.getByRole('button', {
        name: 'Concluir e encaminhar',
      });
      await expect(forwardPrimaryBtn).toBeEnabled({ timeout: 8_000 });
      await forwardPrimaryBtn.click();

      const forwardDialog = stationPage.getByRole('dialog');
      await expect(forwardDialog).toBeVisible();
      await forwardDialog.getByRole('button', { name: /Consultorio/i }).first().click();

      // Celular volta automaticamente para espera da Etapa 2
      await expect(mobileQrPage.getByTestId('celular-waiting-card')).toBeVisible({
        timeout: 15_000,
      });
      await expect(mobileQrPage.getByTestId('celular-waiting-card')).toContainText(
        'Consultorio',
      );

      // 6. Painel da Mesa Etapa 2+ em viewport estreito 360px
      await stationPage.getByRole('button', { name: 'Sair da mesa' }).click();
      await stationPage.getByRole('button', { name: /Trocar de/i }).click();
      await stationPage
        .getByRole('button', { name: new RegExp(unit.consultorioMesa.nome) })
        .click();
      await enterPinOnMesaPage(stationPage, '3691');

      await stationPage.setViewportSize({ width: 360, height: 780 });
      await expect(stationPage.getByTestId('mesa-etapa2-compact')).toBeVisible();
      const compactOverflow = await stationPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(compactOverflow.scrollWidth).toBeLessThanOrEqual(
        compactOverflow.innerWidth,
      );

      await stationPage.getByRole('button', { name: 'Chamar próximo' }).click();
      await expect(stationPage.getByTestId('active-senha-code')).toHaveText('P-001');

      await expect(mobileQrPage.getByTestId('celular-turn-alert')).toBeVisible({
        timeout: 15_000,
      });
      await expect(mobileQrPage.getByTestId('celular-turn-alert')).toContainText(
        unit.consultorioMesa.nome,
      );

      // 7. NOC Gerencial em tempo real
      const nocPage = await adminCtx.newPage();
      await nocPage.goto(
        appPath(`/o/${unit.organizacao.slug}/u/${unit.unidade.slug}/noc`),
      );
      await expect(nocPage.locator('[data-surface="noc"][data-theme="dark"]')).toBeVisible();
      await expect(nocPage.getByTestId('noc-kpi-fila')).toBeVisible();
      try {
        await expect(nocPage.getByTestId('noc-kpi-atendimento')).toContainText('1 /');
      } catch (error) {
        const kpiText = await nocPage
          .getByTestId('noc-kpi-atendimento')
          .innerText()
          .catch(() => '<unavailable>');
        const clientState = await nocPage
          .locator('[data-surface="noc"]')
          .getAttribute('data-noc-state')
          .catch(() => null);
        const diagnostics = await describeNocState(resolvedBaseUrl, unit);
        throw new Error(
          `${error instanceof Error ? error.message : String(error)}\n` +
            `E2E-DIAG noc-kpi-atendimento="${kpiText.replace(/\s+/g, ' ').trim()}" state=${diagnostics} client=${clientState ?? '<unavailable>'}`,
        );
      }
      await expect(nocPage.getByTestId('noc-kpi-tma')).toBeVisible();
      await expect(nocPage.getByTestId('noc-kpi-conclusao')).toBeVisible();
      await expect(nocPage.getByTestId('noc-flow-svg')).toBeVisible();

      // 8. Revogação remota instantânea (`device_revoked`) na TV de Salão
      await adminPage.getByRole('tab', { name: 'Dispositivos e unidade' }).click();
      const tvRow = adminPage
        .locator('[data-testid^="device-row-"]')
        .filter({ hasText: 'TV Salão Principal E2E' });
      await expect(tvRow).toBeVisible();
      await tvRow.getByRole('button', { name: 'Revogar' }).click();
      await adminPage.getByRole('button', { name: 'Confirmar revogação' }).click();

      await tvPage.waitForURL(/\/parear\?revoked=1/, { timeout: 15_000 });
      await expect(tvPage.getByRole('alert')).toContainText(
        'O vínculo anterior deste dispositivo foi revogado pelo administrador.',
      );
    } finally {
      await Promise.all([
        adminCtx.close(),
        totemCtx.close(),
        stationCtx.close(),
        tvCtx.close(),
        mobileQrCtx.close(),
        mobileFallbackCtx.close(),
      ]);
    }
  });

  test('bloqueio de PIN após 5 tentativas inválidas na Mesa + alerta em tempo real e destrave em 1 clique no Admin', async ({
    browser,
    baseURL,
  }) => {
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:4173';
    const unit = await provisionE2eUnit(resolvedBaseUrl, {
      template: 'saude',
      prefix: 'pinlock',
      vozSintetizada: false,
    });

    const adminCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1366, height: 900 },
    });
    const stationCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1280, height: 800 },
    });

    try {
      const adminPage = await adminCtx.newPage();
      const stationPage = await stationCtx.newPage();

      await loginAsAdminInPage(adminPage, unit);

      await pairDeviceViaUi({
        devicePage: stationPage,
        adminPage,
        unit,
        tipo: 'station',
        apelido: 'Estação Lockout E2E',
        mesaPadraoId: unit.recepcaoMesa.id,
      });

      // Mantém Admin na aba Operação para receber o alerta em tempo real via SSE
      await adminPage.getByRole('tab', { name: 'Operação' }).click();

      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await enterPinOnMesaPage(stationPage, '9472');
        if (attempt < 5) {
          await expect(stationPage.getByRole('alert')).toBeVisible();
        }
      }

      await expect(stationPage.getByRole('alert')).toContainText(
        'Mesa bloqueada após 5 tentativas inválidas de PIN.',
      );

      // Alerta aparece em tempo real no Admin com botão de destrave em 1 clique
      const unlockButton = adminPage
        .getByRole('button', { name: 'Destravar PIN' })
        .first();
      await expect(unlockButton).toBeVisible({ timeout: 15_000 });
      await unlockButton.click();

      await expect(adminPage.getByText('Bloqueio de PIN removido.')).toBeVisible();

      // Estação entra imediatamente com o PIN válido após o destrave
      await enterPinOnMesaPage(stationPage, '2580');
      await expect(
        stationPage.getByRole('button', { name: 'Chamar próxima pessoa' }),
      ).toBeVisible({ timeout: 15_000 });
    } finally {
      await Promise.all([adminCtx.close(), stationCtx.close()]);
    }
  });
});
