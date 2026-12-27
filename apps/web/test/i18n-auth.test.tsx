import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App.js';
import {
  clearStoredLocale,
  formatDateTime,
  formatNumber,
  formatPercent,
  formatTime,
  i18n,
  initQFlowI18n,
  registerI18nBackendLoader,
  registerI18nResourceBundle,
  resolveLocalePrecedence,
  setQFlowLocale,
} from '../src/i18n/index.js';

describe('i18n runtime, precedence, pluralization, Intl formatters & auth screens', () => {
  beforeEach(async () => {
    clearStoredLocale();
    await setQFlowLocale('en', { persist: false });
  });

  afterEach(async () => {
    cleanup();
    clearStoredLocale();
    vi.restoreAllMocks();
    await setQFlowLocale('pt-BR', { persist: false });
  });

  it('resolves locale precedence per surface with safe fallback to en', () => {
    expect(
      resolveLocalePrecedence({
        surface: 'totem',
        explicitOverride: 'zh-CN',
        dispositivoLocale: 'es',
        unidadeLocale: 'pt-BR',
      }),
    ).toBe('zh-CN');

    expect(
      resolveLocalePrecedence({
        surface: 'tv',
        explicitOverride: 'zh-CN',
        dispositivoLocale: 'es',
        unidadeLocale: 'pt-BR',
      }),
    ).toBe('es');

    expect(
      resolveLocalePrecedence({
        surface: 'celular',
        browserLocales: ['es-MX'],
        urlLangHint: 'pt-BR',
        unidadeLocale: 'zh-CN',
      }),
    ).toBe('es');

    expect(
      resolveLocalePrecedence({
        surface: 'workspace',
        usuarioLocale: 'zh-CN',
        urlLangHint: 'es',
        unidadeLocale: 'pt-BR',
        browserLocales: ['en-US'],
      }),
    ).toBe('zh-CN');

    expect(
      resolveLocalePrecedence({
        surface: 'auth',
        browserLocales: ['fr-FR', 'zh-TW'],
      }),
    ).toBe('en');

    expect(
      resolveLocalePrecedence({
        surface: 'auth',
        urlLangHint: 'pt_BR',
        browserLocales: ['en-US'],
      }),
    ).toBe('pt-BR');
  });

  it('handles pt-BR _zero pluralization without rendering "0 senha"', async () => {
    await setQFlowLocale('pt-BR', { persist: false });
    expect(i18n.t('common:ticketCount', { count: 0 })).toBe('Nenhuma senha');
    expect(i18n.t('common:ticketCount', { count: 1 })).toBe('1 senha');
    expect(i18n.t('common:ticketCount', { count: 3 })).toBe('3 senhas');

    await setQFlowLocale('en', { persist: false });
    expect(i18n.t('common:ticketCount', { count: 0 })).toBe('No tickets');
    expect(i18n.t('common:ticketCount', { count: 1 })).toBe('1 ticket');
    expect(i18n.t('common:ticketCount', { count: 3 })).toBe('3 tickets');

    await setQFlowLocale('zh-CN', { persist: false });
    expect(i18n.t('common:ticketCount', { count: 0 })).toBe('暂无号码');
    expect(i18n.t('common:ticketCount', { count: 4 })).toBe('4 个号码');
  });

  it('formats dates/times preserving explicit unit timezone and formats numbers/percentages', () => {
    const sampleIso = '2026-12-10T15:30:00.000Z';
    const spTime = formatTime(sampleIso, 'pt-BR', 'America/Sao_Paulo');
    const tokyoTimeEn = formatTime(sampleIso, 'en', 'Asia/Tokyo');
    const tokyoTime24 = formatTime(sampleIso, 'en', 'Asia/Tokyo', { hour12: false });
    expect(spTime).toContain('12:30');
    expect(tokyoTimeEn).toMatch(/12:30\s*AM/i);
    expect(tokyoTime24).toContain('00:30');

    const dateText = formatDateTime(sampleIso, 'en', {
      timeZone: 'America/Sao_Paulo',
    });
    expect(dateText.length).toBeGreaterThan(0);

    expect(formatNumber(1234.5, 'en')).toBe('1,234.5');
    expect(formatNumber(1234.5, 'pt-BR')).toBe('1.234,5');
    expect(formatPercent(0.75, 'en')).toBe('75%');
  });

  it('supports runtime namespace registration and lazy loaders for private editions without patching core', async () => {
    registerI18nResourceBundle('en', 'privateTestStatic', {
      heading: 'Billing overview',
    });
    expect(i18n.t('heading' as never, { ns: 'privateTestStatic' } as never)).toBe(
      'Billing overview',
    );

    registerI18nBackendLoader('privateTestLazy', async (lng) => ({
      greeting: lng === 'es' ? 'Hola privado' : 'Hello private',
    }));
    await i18n.loadNamespaces('privateTestLazy');
    expect(i18n.t('greeting' as never, { ns: 'privateTestLazy' } as never)).toBe(
      'Hello private',
    );
    await setQFlowLocale('es', { persist: false, namespaces: ['privateTestLazy'] });
    expect(i18n.t('greeting' as never, { ns: 'privateTestLazy' } as never)).toBe(
      'Hola privado',
    );
  });

  it('falls back to en when initialized with unsupported locale', async () => {
    await initQFlowI18n({ lng: 'fr-FR', useBrowserDetection: false });
    expect(i18n.resolvedLanguage).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('renders /login with ?lang= hint, allows manual switching via LanguageSelector, syncs html lang/title, and translates error.code', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'ORG_SUSPENDED',
              message: 'Organization is suspended. Contact platform support.',
              request_id: 'req-susp-1',
            },
            server_now: '2026-12-10T15:00:00.000Z',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={['/login?lang=es']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Entrar a QFlow' })).toBeInTheDocument();
      expect(document.documentElement.lang).toBe('es');
      expect(document.title).toBe('Iniciar sesión — QFlow');
    });

    // Submit invalid/suspended login -> localized message from error.code (not raw English message)
    fireEvent.change(screen.getByLabelText('Correo electrónico'), {
      target: { value: 'ops@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'Password123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Esta organización está suspendida. Contacta con soporte.',
      );
    });

    // Switch manually to zh-CN via LanguageSelector and confirm ?lang=es does NOT snap back
    fireEvent.change(screen.getByTestId('language-selector'), {
      target: { value: 'zh-CN' },
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '登录 QFlow' })).toBeInTheDocument();
      expect(document.documentElement.lang).toBe('zh-CN');
      expect(document.title).toBe('登录 — QFlow');
    });
  });

  it('renders /convites/:token and /parear in all supported locales with translated states', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/pareamento/iniciar')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many requests.',
              request_id: 'req-rate-1',
            },
            server_now: '2026-12-10T15:00:00.000Z',
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/convites/short?lang=en']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Accept invite' })).toBeInTheDocument();
      expect(document.documentElement.lang).toBe('en');
    });

    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Jane Doe' } });
    fireEvent.change(screen.getByLabelText('Password (minimum 10 characters)'), {
      target: { value: 'ValidPass123' },
    });
    fireEvent.change(screen.getByLabelText('Confirm password'), {
      target: { value: 'ValidPass123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Activate account and sign in' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Invalid or incomplete invite link.',
      );
    });

    unmount();

    render(
      <MemoryRouter initialEntries={['/parear?lang=zh-CN']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '配对设备' })).toBeInTheDocument();
      expect(document.documentElement.lang).toBe('zh-CN');
      expect(screen.getByRole('alert')).toHaveTextContent(
        '请求过于频繁，请稍后重试。',
      );
    });
  });
});
