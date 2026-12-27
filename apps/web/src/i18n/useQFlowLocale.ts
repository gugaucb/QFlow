import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveQFlowLocale, tryResolveQFlowLocale, type QFlowLocale } from '@qflow/domain';
import { syncDocumentMeta } from './document-meta.js';
import { setQFlowLocale } from './instance.js';
import { readUrlLangHint } from './locale-storage.js';

export interface UseQFlowLocaleOptions {
  /** Consume `?lang=` hint from URL once on entry (e.g. from institutional site CTAs). */
  readonly consumeUrlHint?: boolean;
  /** Explicit `?lang=` value from React Router `searchParams.get('lang')` (works in MemoryRouter too). */
  readonly urlLangParam?: string | null;
  /** Optional `document.title` synced whenever locale changes. */
  readonly documentTitle?: string;
}

export function useQFlowLocale(options: UseQFlowLocaleOptions = {}) {
  const { i18n } = useTranslation();
  const locale = resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);
  const appliedHintRef = useRef<string | null>(null);

  useEffect(() => {
    if (!options.consumeUrlHint && options.urlLangParam === undefined) {
      return;
    }
    const rawHint =
      options.urlLangParam !== undefined ? options.urlLangParam : null;
    const resolvedHint = rawHint
      ? tryResolveQFlowLocale(rawHint)
      : readUrlLangHint();
    const hintKey = rawHint ?? resolvedHint ?? '';
    if (!resolvedHint || appliedHintRef.current === hintKey) {
      return;
    }
    appliedHintRef.current = hintKey;
    if (resolvedHint !== locale) {
      void setQFlowLocale(resolvedHint, { persist: true });
    }
  }, [options.consumeUrlHint, options.urlLangParam, locale]);

  useEffect(() => {
    syncDocumentMeta({
      locale,
      ...(options.documentTitle !== undefined ? { title: options.documentTitle } : {}),
    });
  }, [locale, options.documentTitle]);

  const setLocale = useCallback(
    (next: QFlowLocale, persist = true) => setQFlowLocale(next, { persist }),
    [],
  );

  return {
    locale,
    setLocale,
  };
}
