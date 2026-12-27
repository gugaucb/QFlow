import crypto from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  apiRequest,
  appPath,
  loginAsAdminInPage,
  provisionE2eUnit,
} from './support/e2e-fixture.js';

async function expectWcagAaaClean(page: Page, surfaceLabel: string): Promise<void> {
  await page.evaluate(async () => {
    await Promise.all(
      document.getAnimations().map((animation) =>
        animation.finished.catch(() => undefined),
      ),
    );
  });

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag2aaa'])
    .analyze();

  const failing = results.violations.filter(
    (v) =>
      v.impact === 'critical' ||
      v.impact === 'serious' ||
      v.id === 'color-contrast' ||
      v.id === 'color-contrast-enhanced',
  );

  if (failing.length > 0) {
    const summary = failing
      .map((v) => {
        const targets = v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')} :: ${n.failureSummary ?? ''}`)
          .join(' | ');
        return `[${v.impact ?? 'unknown'}] ${v.id} (${v.help}): ${targets}`;
      })
      .join('\n');
    throw new Error(`WCAG AAA audit failed on ${surfaceLabel}:\n${summary}`);
  }
}

test.describe('Auditoria Automatizada WCAG AAA (axe-core)', () => {
  test('zero violações críticas/sérias ou de contraste WCAG AAA em Totem, Celular, Painel da Mesa, TV de Salão, NOC Gerencial e Dashboard Admin', async ({
    browser,
    baseURL,
  }) => {
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:4173';
    const unit = await provisionE2eUnit(resolvedBaseUrl, {
      template: 'saude',
      prefix: 'axe',
      modoPrivacidadeLgpd: true,
      vozSintetizada: false,
      midiaTv: false,
    });

    // Vincula conta individual do org_admin para auditar Mesa sem gastar pareamento
    const me = await apiRequest<{ usuario: { id: string } }>(
      resolvedBaseUrl,
      '/api/v1/auth/me',
      { token: unit.adminToken },
    );
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/atendentes`,
      {
        method: 'POST',
        token: unit.adminToken,
        body: {
          nome: 'Gestora Individual',
          modo_autenticacao: 'conta_individual',
          usuario_id: me.usuario.id,
        },
      },
    );

    // Prepara 1 senha concluída (dados de NOC) e 1 senha em espera
    const filaP = unit.filas.find((f) => f.prefixo === 'P')!;
    await apiRequest<{
      url_acompanhamento: string;
    }>(resolvedBaseUrl, `/api/v1/unidades/${unit.unidade.id}/senhas`, {
      method: 'POST',
      token: unit.adminToken,
      idempotencyKey: crypto.randomUUID(),
      body: { fila_id: filaP.id },
    });

    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas/${unit.recepcaoMesa.id}/entrar`,
      {
        method: 'POST',
        token: unit.adminToken,
        body: { confirmar_assumir: true },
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
      `/api/v1/unidades/${unit.unidade.id}/mesas/${unit.recepcaoMesa.id}/concluir`,
      {
        method: 'POST',
        token: unit.adminToken,
        idempotencyKey: crypto.randomUUID(),
        body: {},
      },
    );
    await apiRequest(
      resolvedBaseUrl,
      `/api/v1/unidades/${unit.unidade.id}/mesas/${unit.recepcaoMesa.id}/sair`,
      {
        method: 'POST',
        token: unit.adminToken,
        body: {},
      },
    );

    // Emite nova senha que ficará em espera para o Celular
    const issuedWaiting = await apiRequest<{
      url_acompanhamento: string;
    }>(resolvedBaseUrl, `/api/v1/unidades/${unit.unidade.id}/senhas`, {
      method: 'POST',
      token: unit.adminToken,
      idempotencyKey: crypto.randomUUID(),
      body: { fila_id: filaP.id },
    });

    const adminCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1366, height: 900 },
    });
    const publicCtx = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 390, height: 844 },
    });

    try {
      const adminPage = await adminCtx.newPage();
      const publicPage = await publicCtx.newPage();

      await loginAsAdminInPage(adminPage, unit);

      // 1. Dashboard Admin (todas as 3 abas)
      await expectWcagAaaClean(adminPage, 'Admin - Operação');

      await adminPage.getByRole('tab', { name: 'Filas e fluxo' }).click();
      await expect(adminPage.getByRole('button', { name: 'Nova fila' })).toBeVisible();
      await expectWcagAaaClean(adminPage, 'Admin - Filas e fluxo');

      await adminPage.getByRole('tab', { name: 'Dispositivos e unidade' }).click();
      await expect(
        adminPage.getByRole('button', { name: 'Parear dispositivo' }),
      ).toBeVisible();
      await expectWcagAaaClean(adminPage, 'Admin - Dispositivos e unidade');

      // 2. Totem (grade de filas + confirmação)
      const totemPage = await adminCtx.newPage();
      await totemPage.setViewportSize({ width: 1280, height: 800 });
      await totemPage.goto(
        appPath(`/o/${unit.organizacao.slug}/u/${unit.unidade.slug}/totem`),
      );
      await expect(totemPage.getByTestId('totem-queue-grid')).toBeVisible();
      await expectWcagAaaClean(totemPage, 'Totem - Seleção de Fila');

      const eIssuePromise = totemPage.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/unidades/${unit.unidade.id}/senhas`) &&
          res.request().method() === 'POST',
      );
      await totemPage.getByTestId('totem-queue-card-E').click();
      const eIssueRes = await eIssuePromise;
      const eIssueJson = (await eIssueRes.json()) as {
        data: { url_acompanhamento: string };
      };
      const eIssuedUrl = eIssueJson.data.url_acompanhamento;
      await expect(totemPage.getByTestId('totem-confirmation')).toBeVisible();
      await expectWcagAaaClean(totemPage, 'Totem - Confirmação');

      // 3. Celular (lookup + espera + alerta "Chegou a sua vez")
      await publicPage.goto(appPath(`/o/${unit.organizacao.slug}/u/${unit.unidade.slug}`));
      await expect(
        publicPage.getByRole('heading', { name: 'Consultar minha senha' }),
      ).toBeVisible();
      await expectWcagAaaClean(publicPage, 'Celular - Lookup');

      await publicPage.goto(appPath(issuedWaiting.url_acompanhamento));
      await expect(publicPage.getByTestId('celular-waiting-card')).toBeVisible();
      await expectWcagAaaClean(publicPage, 'Celular - Em espera');

      // 4. Painel da Mesa (seleção de posto + mesa ativa com senha em atendimento)
      const mesaPage = await adminCtx.newPage();
      await mesaPage.setViewportSize({ width: 1366, height: 768 });
      await mesaPage.goto(
        appPath(`/o/${unit.organizacao.slug}/u/${unit.unidade.slug}/mesa`),
      );
      await expect(
        mesaPage.getByRole('heading', { name: 'Selecionar posto de atendimento' }),
      ).toBeVisible();
      await expectWcagAaaClean(mesaPage, 'Mesa - Seleção de posto');

      await mesaPage
        .getByRole('button', { name: new RegExp(unit.recepcaoMesa.nome) })
        .click();
      await expect(
        mesaPage.getByRole('button', { name: 'Chamar próxima pessoa' }),
      ).toBeVisible();
      await mesaPage.getByRole('button', { name: 'Chamar próxima pessoa' }).click();
      await expect(mesaPage.getByTestId('active-senha-code')).toBeVisible();
      await expectWcagAaaClean(mesaPage, 'Mesa - Atendimento ativo');

      // Verifica Celular em alerta "Chegou a sua vez" (a senha chamada pela Mesa)
      const activeCode = (await mesaPage.getByTestId('active-senha-code').innerText()).trim();
      await publicPage.goto(
        appPath(
          activeCode === 'E-001' ? eIssuedUrl : issuedWaiting.url_acompanhamento,
        ),
      );
      await expect(publicPage.getByTestId('celular-turn-alert')).toBeVisible();
      await expectWcagAaaClean(publicPage, 'Celular - Chegou a sua vez');

      // 5. TV de Salão (Modo Escuro padrão + Modo Claro)
      const tvPage = await adminCtx.newPage();
      await tvPage.setViewportSize({ width: 1280, height: 720 });
      await tvPage.goto(
        appPath(`/o/${unit.organizacao.slug}/u/${unit.unidade.slug}/tv`),
      );
      const autoplayOverlay = tvPage.getByTestId('tv-autoplay-overlay');
      if (await autoplayOverlay.isVisible().catch(() => false)) {
        await tvPage.getByRole('button', { name: 'Ativar som da TV' }).click();
      }
      await expect(tvPage.getByRole('heading', { level: 1 })).toContainText(activeCode);
      await expectWcagAaaClean(tvPage, 'TV de Salão - Modo Escuro');

      await tvPage.mouse.move(640, 360);
      await tvPage.getByRole('button', { name: /Modo claro/i }).click();
      await expect(tvPage.locator('[data-surface="tv"][data-theme="light"]')).toBeVisible();
      await expectWcagAaaClean(tvPage, 'TV de Salão - Modo Claro');

      // 6. NOC Gerencial
      const nocPage = await adminCtx.newPage();
      await nocPage.setViewportSize({ width: 1366, height: 900 });
      await nocPage.goto(
        appPath(`/o/${unit.organizacao.slug}/u/${unit.unidade.slug}/noc`),
      );
      await expect(nocPage.getByTestId('noc-kpi-fila')).toBeVisible();
      await expect(nocPage.getByTestId('noc-flow-svg')).toBeVisible();
      await expectWcagAaaClean(nocPage, 'NOC Gerencial');
    } finally {
      await Promise.all([adminCtx.close(), publicCtx.close()]);
    }
  });
});
