import {
  DEFAULT_QFLOW_LOCALE,
  QFLOW_LOCALES,
  QFLOW_LOCALE_FALLBACK_MAP,
  type QFlowLocale,
} from '@qflow/domain';

export { DEFAULT_QFLOW_LOCALE, QFLOW_LOCALES, QFLOW_LOCALE_FALLBACK_MAP };
export type { QFlowLocale };

export const LOCALE_STORAGE_KEY = 'qflow-locale-v1';
export const CORE_INITIAL_NAMESPACES = ['common', 'auth', 'errors'] as const;
export type CoreInitialNamespace = (typeof CORE_INITIAL_NAMESPACES)[number];

export type I18nResourceModule = { default: Record<string, unknown> } | Record<string, unknown>;
export type I18nNamespaceLoader = (
  language: string,
  namespace: string,
) => Promise<I18nResourceModule>;

/**
 * Vite-compatible dynamic import loader (works with `base: './'` + injected `<base>`).
 * Only resolves known core locales and namespaces so bundlers keep chunks small and predictable.
 */
export async function loadCoreLocaleResource(
  language: string,
  namespace: string,
): Promise<Record<string, unknown>> {
  const safeLng = (QFLOW_LOCALES as readonly string[]).includes(language)
    ? language
    : DEFAULT_QFLOW_LOCALE;
  const mod = (await import(`./locales/${safeLng}/${namespace}.json`)) as I18nResourceModule;
  return 'default' in mod && mod.default && typeof mod.default === 'object'
    ? (mod.default as Record<string, unknown>)
    : (mod as Record<string, unknown>);
}
