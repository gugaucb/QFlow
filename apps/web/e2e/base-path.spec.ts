import { expect, test, type Page } from '@playwright/test';
import {
  E2E_APP_BASE_PATH,
  provisionE2eUnit,
} from './support/e2e-fixture.js';

const BASE_NOTE =
  E2E_APP_BASE_PATH === '/'
    ? 'root base (/)'
    : `custom base (${E2E_APP_BASE_PATH})`;

function prefixPath(prefix: string, pathname: string): string {
  const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return prefix === '/' ? normalized : `${prefix}${normalized}`;
}

async function runLoginFlow(params: {
  page: Page;
  prefix: string;
  adminEmail: string;
  adminPassword: string;
  orgSlug: string;
  unitSlug: string;
  origin: string;
}): Promise<void> {
  const { page, prefix, adminEmail, adminPassword, orgSlug, unitSlug, origin } = params;
  const assetPaths: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.includes('/assets/')) {
      assetPaths.push(url.pathname);
    }
  });

  const loginPath = prefixPath(prefix, '/login');
  await page.goto(prefixPath(prefix, '/'));
  await page.waitForURL((url) => url.pathname === loginPath);
  expect(new URL(page.url()).pathname).toBe(loginPath);
  await expect(page.getByRole('heading', { name: 'Entrar no QFlow' })).toBeVisible();

  await page.locator('#login-email').fill(adminEmail);
  await page.locator('#login-senha').fill(adminPassword);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();

  const adminPath = prefixPath(prefix, `/o/${orgSlug}/u/${unitSlug}/admin`);
  await page.waitForURL((url) => url.pathname === adminPath);
  expect(new URL(page.url()).pathname).toBe(adminPath);
  await expect(page.getByRole('heading', { name: 'Painel administrativo' })).toBeVisible();

  // Deep link reload while already authenticated must keep the base and hydrate the session.
  await page.goto(adminPath);
  await page.waitForURL((url) => url.pathname === adminPath);
  expect(new URL(page.url()).pathname).toBe(adminPath);
  await expect(page.getByRole('heading', { name: 'Painel administrativo' })).toBeVisible();

  const expectedAssetPrefix = prefixPath(prefix, '/assets/');
  expect(assetPaths.length).toBeGreaterThan(0);
  for (const assetPath of assetPaths) {
    expect(assetPath.startsWith(expectedAssetPrefix)).toBe(true);
  }
}

const TESTED_PREFIXES =
  E2E_APP_BASE_PATH === '/' ? ['/', '/app'] : [E2E_APP_BASE_PATH];

test.describe(`SPA base path routing — ${BASE_NOTE}`, () => {
  for (const prefix of TESTED_PREFIXES) {
    test(`redireciona a raiz para o login e preserva o prefixo ${prefix} após autenticar`, async ({
      browser,
      baseURL,
    }) => {
      const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:4173';
      const origin = new URL(resolvedBaseUrl).origin;
      const unit = await provisionE2eUnit(resolvedBaseUrl, {
        template: 'saude',
        prefix: 'base',
        modoPrivacidadeLgpd: true,
        vozSintetizada: false,
        impressaoTermica: false,
        midiaTv: false,
      });

      const context = await browser.newContext({
        locale: 'pt-BR',
        viewport: { width: 1366, height: 900 },
      });
      try {
        const page = await context.newPage();
        await runLoginFlow({
          page,
          prefix,
          adminEmail: unit.adminEmail,
          adminPassword: unit.adminPassword,
          orgSlug: unit.organizacao.slug,
          unitSlug: unit.unidade.slug,
          origin,
        });
      } finally {
        await context.close();
      }
    });
  }
});
