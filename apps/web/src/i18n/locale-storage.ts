import { tryResolveQFlowLocale, type QFlowLocale } from '@qflow/domain';
import { LOCALE_STORAGE_KEY } from './config.js';

export function readStoredLocale(): QFlowLocale | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return tryResolveQFlowLocale(raw);
  } catch {
    return null;
  }
}

export function writeStoredLocale(locale: QFlowLocale): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearStoredLocale(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function readUrlLangHint(search?: string): QFlowLocale | null {
  try {
    const rawSearch =
      search !== undefined
        ? search
        : typeof window !== 'undefined'
          ? window.location.search
          : '';
    if (!rawSearch) {
      return null;
    }
    const params = new URLSearchParams(rawSearch);
    return tryResolveQFlowLocale(params.get('lang'));
  } catch {
    return null;
  }
}

export function readNavigatorLocales(): readonly string[] {
  if (typeof navigator === 'undefined') {
    return [];
  }
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return navigator.languages;
  }
  return navigator.language ? [navigator.language] : [];
}
