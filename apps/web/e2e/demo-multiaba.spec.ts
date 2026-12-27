import { expect, test } from '@playwright/test';
import { appPath } from './support/e2e-fixture.js';

test.describe('Modo Demonstração (/demo): Split-Screen 2x2 e Sincronização Multi-Aba BroadcastChannel', () => {
  test('exibe Split-Screen 2x2 em >= 1280px, alterna para abas abaixo de 1280px e não faz chamadas ao backend', async ({
    page,
  }) => {
    const apiRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/')) {
        apiRequests.push(`${req.method()} ${req.url()}`);
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(appPath('/demo'));

    const grid = page.getByTestId('demo-split-grid');
    await expect(grid).toBeVisible();

    const q1 = page.getByTestId('demo-quadrant-visao1');
    const q2 = page.getByTestId('demo-quadrant-visao2');
    const q3 = page.getByTestId('demo-quadrant-visao3');
    const q4 = page.getByTestId('demo-quadrant-visao4');

    await expect(q1).toBeVisible();
    await expect(q2).toBeVisible();
    await expect(q3).toBeVisible();
    await expect(q4).toBeVisible();

    // Verifica geometria real 2x2
    const boxes = await Promise.all([
      q1.boundingBox(),
      q2.boundingBox(),
      q3.boundingBox(),
      q4.boundingBox(),
    ]);
    const [b1, b2, b3, b4] = boxes;
    expect(b1 && b2 && b3 && b4).toBeTruthy();
    expect(b2!.x).toBeGreaterThan(b1!.x);
    expect(Math.abs(b1!.y - b2!.y)).toBeLessThan(15);
    expect(b3!.y).toBeGreaterThan(b1!.y);
    expect(b4!.x).toBeGreaterThan(b3!.x);

    // Emissão manual de senha de teste atualiza o NOC localmente
    const nocFilaBefore = await q3.getByTestId('noc-kpi-fila').innerText();
    const beforeMatch = nocFilaBefore.match(/Fila agora\s*(\d+)/i);
    const initialWaiting = beforeMatch ? Number(beforeMatch[1]) : 0;

    await page.getByRole('button', { name: 'Emitir senha de teste' }).click();
    await expect(q3.getByTestId('noc-kpi-fila')).toContainText(
      String(initialWaiting + 1),
    );

    // Expandir quadrante e retornar ao Split-Screen
    await q1.getByRole('button', { name: /Expandir/i }).click();
    await expect(grid).toBeHidden();
    await page.getByRole('button', { name: 'Voltar ao Split-Screen' }).click();
    await expect(grid).toBeVisible();

    // Abaixo de 1280px recolhe para abas em tela cheia
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(grid).toBeHidden();
    await expect(page.getByRole('tab', { name: 'Totem / Celular' })).toBeVisible();

    expect(apiRequests).toEqual([]);
  });

  test('sincroniza estado em tempo real entre duas abas via BroadcastChannel sem backend', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      locale: 'pt-BR',
      viewport: { width: 1440, height: 900 },
    });

    const apiRequests: string[] = [];

    try {
      const tabA = await context.newPage();
      const tabB = await context.newPage();

      for (const tab of [tabA, tabB]) {
        tab.on('request', (req) => {
          if (req.url().includes('/api/')) {
            apiRequests.push(`${req.method()} ${req.url()}`);
          }
        });
      }

      await tabA.goto(appPath('/demo'));
      await tabB.goto(appPath('/demo'));

      await expect(tabA.getByTestId('demo-split-grid')).toBeVisible();
      await expect(tabB.getByTestId('demo-split-grid')).toBeVisible();

      const tabBNocFila = tabB.getByTestId('demo-quadrant-visao3').getByTestId('noc-kpi-fila');
      const initialText = await tabBNocFila.innerText();
      const match = initialText.match(/Fila agora\s*(\d+)/i);
      const baselineCount = match ? Number(match[1]) : 0;

      // Emite senha no Totem da Aba A -> Aba B deve atualizar via BroadcastChannel
      await tabA
        .getByTestId('demo-quadrant-visao1')
        .getByTestId('totem-queue-card-P')
        .click();
      await expect(
        tabA
          .getByTestId('demo-quadrant-visao1')
          .getByTestId('totem-confirmation'),
      ).toBeVisible();

      await expect(tabBNocFila).toContainText(String(baselineCount + 1), {
        timeout: 10_000,
      });

      // Resetar cenário na Aba A também propaga para a Aba B
      await tabA.getByRole('button', { name: 'Resetar cenário' }).click();
      await expect(tabBNocFila).toContainText(String(baselineCount), {
        timeout: 10_000,
      });

      expect(apiRequests).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
