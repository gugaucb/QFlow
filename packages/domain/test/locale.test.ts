import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QFLOW_LOCALE,
  QFLOW_LOCALES,
  QFLOW_LOCALE_FALLBACK_MAP,
  getLocaleFallbackChain,
  isQFlowLocale,
  normalizeLocaleTag,
  resolveQFlowLocale,
  tryResolveQFlowLocale,
} from '../src/index.js';

describe('Canonical QFlow Locale helpers', () => {
  it('exports the 4 canonical BCP 47 locales with en as global default', () => {
    expect(QFLOW_LOCALES).toEqual(['en', 'pt-BR', 'es', 'zh-CN']);
    expect(DEFAULT_QFLOW_LOCALE).toBe('en');
    expect(QFLOW_LOCALE_FALLBACK_MAP.default).toEqual(['en']);
    expect(QFLOW_LOCALE_FALLBACK_MAP['pt-BR']).toEqual(['pt', 'en']);
    expect(QFLOW_LOCALE_FALLBACK_MAP['zh-CN']).toEqual(['zh', 'en']);
    expect(QFLOW_LOCALE_FALLBACK_MAP['zh-TW']).toEqual(['en']);
  });

  it('normalizes underscores and casing to canonical BCP 47 tags', () => {
    expect(normalizeLocaleTag('pt_br')).toBe('pt-BR');
    expect(normalizeLocaleTag('  zh_CN ')).toBe('zh-CN');
    expect(normalizeLocaleTag('zh_hans_sg')).toBe('zh-Hans-SG');
    expect(normalizeLocaleTag('ES-mx')).toBe('es-MX');
    expect(normalizeLocaleTag('en_us')).toBe('en-US');
    expect(normalizeLocaleTag('   ')).toBe('');
  });

  it('checks strict canonical membership with isQFlowLocale', () => {
    for (const loc of QFLOW_LOCALES) {
      expect(isQFlowLocale(loc)).toBe(true);
    }
    for (const invalid of ['pt', 'pt_BR', 'pt-br', 'es-ES', 'zh', 'zh-TW', 'fr', '']) {
      expect(isQFlowLocale(invalid)).toBe(false);
    }
  });

  it('resolves regional variants and never silently maps Traditional Chinese to zh-CN', () => {
    expect(resolveQFlowLocale('pt_BR')).toBe('pt-BR');
    expect(resolveQFlowLocale('pt-PT')).toBe('pt-BR');
    expect(resolveQFlowLocale('pt')).toBe('pt-BR');
    expect(resolveQFlowLocale('es-MX')).toBe('es');
    expect(resolveQFlowLocale('es_AR')).toBe('es');
    expect(resolveQFlowLocale('zh-CN')).toBe('zh-CN');
    expect(resolveQFlowLocale('zh_SG')).toBe('zh-CN');
    expect(resolveQFlowLocale('zh-Hans')).toBe('zh-CN');
    expect(resolveQFlowLocale('zh-Hans-CN')).toBe('zh-CN');
    expect(resolveQFlowLocale('zh')).toBe('zh-CN');
    expect(resolveQFlowLocale('en-GB')).toBe('en');

    // Traditional Chinese falls back safely to en (or next supported candidate)
    expect(tryResolveQFlowLocale('zh-TW')).toBeNull();
    expect(tryResolveQFlowLocale('zh-HK')).toBeNull();
    expect(tryResolveQFlowLocale('zh-Hant')).toBeNull();
    expect(resolveQFlowLocale('zh-TW')).toBe('en');
    expect(resolveQFlowLocale(['zh-TW', 'es-CL'])).toBe('es');

    // Unknown / empty tags fall back to en
    expect(resolveQFlowLocale('fr-FR')).toBe('en');
    expect(resolveQFlowLocale(['de-DE', 'ja-JP'])).toBe('en');
    expect(resolveQFlowLocale(null)).toBe('en');
    expect(resolveQFlowLocale(undefined)).toBe('en');
  });

  it('returns explicit regional fallback chains ending in en', () => {
    expect(getLocaleFallbackChain('pt-BR')).toEqual(['pt-BR', 'pt', 'en']);
    expect(getLocaleFallbackChain('pt_PT')).toEqual(['pt-BR', 'pt', 'en']);
    expect(getLocaleFallbackChain('zh-CN')).toEqual(['zh-CN', 'zh', 'en']);
    expect(getLocaleFallbackChain('zh-SG')).toEqual(['zh-CN', 'zh', 'en']);
    expect(getLocaleFallbackChain('zh-TW')).toEqual(['en']);
    expect(getLocaleFallbackChain('es-MX')).toEqual(['es', 'en']);
    expect(getLocaleFallbackChain('en-US')).toEqual(['en']);
    expect(getLocaleFallbackChain('fr-FR')).toEqual(['en']);
  });
});
