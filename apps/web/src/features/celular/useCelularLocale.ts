import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveQFlowLocale, type QFlowLocale } from '@qflow/domain';
import {
  isBrowserDetectionEnabled,
  readNavigatorLocales,
  readStoredLocale,
  readUrlLangHint,
  resolveLocalePrecedence,
  setQFlowLocale,
  syncDocumentMeta,
} from '../../i18n/index.js';

export interface UseCelularLocaleOptions {
  /** Explicit in-memory override chosen during the current render/session. */
  readonly explicitOverride?: string | null;
  /** Optional `?lang=` hint forwarded from Totem QR/URL. */
  readonly urlLangHint?: string | null;
  /** Optional `unidades.locale` returned by the public API. */
  readonly unidadeLocale?: string | null;
  /** Localized `document.title` synced on every locale change. */
  readonly documentTitle?: string;
}

/**
 * Pure precedence resolver for the public Celular surface (`/s/:token`, `/u/:slug`):
 * explicit local preference -> `navigator.languages` -> optional `?lang=` hint ->
 * `unidades.locale` -> `en`.
 */
export function resolveCelularLocale(options: {
  readonly explicitOverride?: string | null;
  readonly storedLocale?: string | null;
  readonly browserLocales?: readonly string[];
  readonly urlLangHint?: string | null;
  readonly unidadeLocale?: string | null;
}): QFlowLocale {
  return resolveLocalePrecedence({
    surface: 'celular',
    explicitOverride: options.explicitOverride,
    storedLocale: options.storedLocale ?? null,
    browserLocales: options.browserLocales ?? [],
    urlLangHint: options.urlLangHint ?? null,
    unidadeLocale: options.unidadeLocale ?? null,
  });
}

/**
 * Manages lazy loading of ONLY the `celular` namespace, surface-specific locale
 * precedence resolution, and `<html lang>` / `document.title` synchronization.
 *
 * Manual user selections persist locally in `localStorage` without modifying the
 * Unit configuration or changing `/s/:token` / `/u/:slug` route slugs.
 */
export function useCelularLocale(options: UseCelularLocaleOptions = {}) {
  const { i18n, t } = useTranslation('celular');
  const activeLocale = resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);
  const appliedKeyRef = useRef<string | null>(null);

  // Lazy-load ONLY the `celular` namespace (never admin/noc/org/platform/totem/tv/mesa/demo).
  useEffect(() => {
    if (!i18n.hasResourceBundle(activeLocale, 'celular')) {
      void i18n.loadNamespaces('celular');
    }
  }, [i18n, activeLocale]);

  // Apply Celular-specific precedence on entry or when unidadeLocale / urlLangHint arrives.
  useEffect(() => {
    if (!isBrowserDetectionEnabled() && !options.explicitOverride) {
      return;
    }

    const storedLocale = readStoredLocale();
    const browserLocales = readNavigatorLocales();
    const urlLangHint =
      options.urlLangHint !== undefined ? options.urlLangHint : readUrlLangHint();
    const unidadeLocale = options.unidadeLocale ?? null;

    const targetLocale = resolveCelularLocale({
      explicitOverride: options.explicitOverride,
      storedLocale,
      browserLocales,
      urlLangHint,
      unidadeLocale,
    });

    const resolutionKey = [
      options.explicitOverride ?? '',
      storedLocale ?? '',
      browserLocales.join(','),
      urlLangHint ?? '',
      unidadeLocale ?? '',
    ].join('|');

    if (appliedKeyRef.current === resolutionKey) {
      return;
    }
    appliedKeyRef.current = resolutionKey;

    if (targetLocale !== activeLocale) {
      // Do NOT persist auto-detected browser/URL/unit locales so later manual selection
      // always stays independent from automatic defaults.
      void setQFlowLocale(targetLocale, { persist: false, namespaces: ['celular'] });
    }
  }, [
    options.explicitOverride,
    options.urlLangHint,
    options.unidadeLocale,
    activeLocale,
  ]);

  // Keep `<html lang>` and `document.title` synchronized with active locale.
  useEffect(() => {
    syncDocumentMeta({
      locale: activeLocale,
      ...(options.documentTitle !== undefined ? { title: options.documentTitle } : {}),
    });
  }, [activeLocale, options.documentTitle]);

  return { locale: activeLocale, t, i18n };
}
