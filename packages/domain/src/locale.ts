export const QFLOW_LOCALES = ['en', 'pt-BR', 'es', 'zh-CN'] as const;

export type QFlowLocale = (typeof QFLOW_LOCALES)[number];

export const DEFAULT_QFLOW_LOCALE: QFlowLocale = 'en';

export const QFLOW_LOCALE_LABELS: Record<QFlowLocale, string> = {
  en: 'English',
  'pt-BR': 'Português (Brasil)',
  es: 'Español',
  'zh-CN': '简体中文',
};

/**
 * Explicit regional fallback map for i18next v27 (where `fallbackLng` defaults to `false`).
 * Traditional Chinese tags (`zh-TW`, `zh-HK`, `zh-Hant`) intentionally fall back to `en`
 * instead of silently mapping to Simplified Chinese (`zh-CN`).
 */
export const QFLOW_LOCALE_FALLBACK_MAP: Record<string, readonly string[]> = {
  'pt-BR': ['pt', 'en'],
  pt: ['pt-BR', 'en'],
  es: ['en'],
  'zh-CN': ['zh', 'en'],
  zh: ['en'],
  'zh-TW': ['en'],
  'zh-HK': ['en'],
  'zh-MO': ['en'],
  'zh-Hant': ['en'],
  default: ['en'],
};

const TRADITIONAL_CHINESE_SUBTAGS = new Set(['tw', 'hk', 'mo', 'hant']);

export function isQFlowLocale(value: unknown): value is QFlowLocale {
  return (
    typeof value === 'string' &&
    (QFLOW_LOCALES as readonly string[]).includes(value)
  );
}

/**
 * Normalizes separators (`_` -> `-`) and canonical BCP 47 casing (e.g. `pt_br` -> `pt-BR`, `zh-hans` -> `zh-Hans`).
 */
export function normalizeLocaleTag(raw: string): string {
  const cleaned = raw.trim().replace(/_/g, '-');
  if (!cleaned) {
    return '';
  }
  const parts = cleaned.split('-').filter(Boolean);
  return parts
    .map((part, index) => {
      if (index === 0) {
        return part.toLowerCase();
      }
      if (part.length === 4) {
        return part[0]!.toUpperCase() + part.slice(1).toLowerCase();
      }
      if (part.length === 2 || part.length === 3) {
        return part.toUpperCase();
      }
      return part.toLowerCase();
    })
    .join('-');
}

function matchSingleLocale(raw: string | null | undefined): QFlowLocale | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = normalizeLocaleTag(raw);
  if (!normalized) {
    return null;
  }
  if (isQFlowLocale(normalized)) {
    return normalized;
  }

  const lower = normalized.toLowerCase();
  const segments = lower.split('-');
  const language = segments[0];

  if (language === 'en') {
    return 'en';
  }
  if (language === 'pt') {
    return 'pt-BR';
  }
  if (language === 'es') {
    return 'es';
  }
  if (language === 'zh') {
    const hasTraditionalSubtag = segments
      .slice(1)
      .some((seg) => TRADITIONAL_CHINESE_SUBTAGS.has(seg));
    if (hasTraditionalSubtag) {
      return null;
    }
    return 'zh-CN';
  }

  return null;
}

/**
 * Resolves a raw locale tag or ordered list of candidates into a canonical QFlowLocale.
 * Falls back to `en` when no candidate matches a supported language.
 */
export function resolveQFlowLocale(
  input?: string | null | readonly (string | null | undefined)[],
): QFlowLocale {
  if (!input) {
    return DEFAULT_QFLOW_LOCALE;
  }
  const candidates = typeof input === 'string' ? [input] : input;
  for (const candidate of candidates) {
    const matched = matchSingleLocale(candidate);
    if (matched) {
      return matched;
    }
  }
  return DEFAULT_QFLOW_LOCALE;
}

/**
 * Attempts to resolve a raw tag without falling back to `en` on unsupported tags.
 * Returns `null` when the candidate does not map to any supported QFlow locale.
 */
export function tryResolveQFlowLocale(
  raw: string | null | undefined,
): QFlowLocale | null {
  return matchSingleLocale(raw);
}

/**
 * Returns the explicit regional fallback chain ending in `en`:
 * - `pt-BR` / `pt-*` -> `['pt-BR', 'pt', 'en']`
 * - `zh-CN` / `zh-Hans` / `zh-SG` / `zh` -> `['zh-CN', 'zh', 'en']`
 * - `zh-TW` / `zh-HK` / `zh-MO` / `zh-Hant` -> `['en']`
 * - `es` / `es-*` -> `['es', 'en']`
 * - everything else -> `['en']`
 */
export function getLocaleFallbackChain(
  raw?: string | null,
): readonly string[] {
  if (!raw) {
    return [DEFAULT_QFLOW_LOCALE];
  }
  const matched = matchSingleLocale(raw);
  if (!matched) {
    return [DEFAULT_QFLOW_LOCALE];
  }
  switch (matched) {
    case 'pt-BR':
      return ['pt-BR', 'pt', 'en'];
    case 'zh-CN':
      return ['zh-CN', 'zh', 'en'];
    case 'es':
      return ['es', 'en'];
    case 'en':
      return ['en'];
  }
}
