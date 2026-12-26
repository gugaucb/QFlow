import i18next, { type i18n as I18nInstance } from 'i18next';
import resourcesToBackend from 'i18next-resources-to-backend';
import { initReactI18next } from 'react-i18next';
import {
  DEFAULT_QFLOW_LOCALE,
  QFLOW_LOCALES,
  QFLOW_LOCALE_FALLBACK_MAP,
  resolveQFlowLocale,
  tryResolveQFlowLocale,
  type QFlowLocale,
} from '@qflow/domain';
import {
  CORE_INITIAL_NAMESPACES,
  loadCoreLocaleResource,
  type I18nNamespaceLoader,
} from './config.js';
import { syncDocumentMeta } from './document-meta.js';
import {
  readNavigatorLocales,
  readStoredLocale,
  readUrlLangHint,
  writeStoredLocale,
} from './locale-storage.js';

const customBackendLoaders = new Map<string, I18nNamespaceLoader>();

function resolveDynamicResource(
  language: string,
  namespace: string,
): Promise<Record<string, unknown>> {
  const customLoader = customBackendLoaders.get(namespace);
  if (customLoader) {
    return customLoader(language, namespace).then((mod) =>
      'default' in mod && mod.default && typeof mod.default === 'object'
        ? (mod.default as Record<string, unknown>)
        : (mod as Record<string, unknown>),
    );
  }
  return loadCoreLocaleResource(language, namespace);
}

/**
 * Shared singleton i18next v27 instance for `@qflow/web` and private editions (`@qflow-pro/web`).
 */
export const i18n: I18nInstance = i18next.createInstance();

i18n
  .use(initReactI18next)
  .use(
    resourcesToBackend(
      (language: string, namespace: string, callback: (err: Error | null, res: Record<string, unknown> | null) => void) => {
        resolveDynamicResource(language, namespace)
          .then((res) => callback(null, res))
          .catch((err: unknown) =>
            callback(err instanceof Error ? err : new Error(String(err)), null),
          );
      },
    ),
  );

let initPromise: Promise<I18nInstance> | null = null;
let browserDetectionEnabled = true;

/**
 * Reports whether the latest `initQFlowI18n()` call enabled browser locale detection.
 * Surfaces with surface-specific detection (e.g. Celular) respect this flag so test suites
 * initialized with `useBrowserDetection: false` keep their deterministic baseline locale.
 */
export function isBrowserDetectionEnabled(): boolean {
  return browserDetectionEnabled;
}

export interface ResolveLocalePrecedenceInput {
  readonly explicitOverride?: string | null;
  readonly usuarioLocale?: string | null;
  readonly dispositivoLocale?: string | null;
  readonly unidadeLocale?: string | null;
  readonly urlLangHint?: string | null;
  readonly storedLocale?: string | null;
  readonly browserLocales?: readonly string[];
  readonly surface?: 'auth' | 'totem' | 'tv' | 'celular' | 'workspace';
}

/**
 * Pure precedence resolver following the QFlow i18n specification per surface.
 */
export function resolveLocalePrecedence(
  input: ResolveLocalePrecedenceInput = {},
): QFlowLocale {
  const surface = input.surface ?? 'workspace';
  const browserCandidates = input.browserLocales ?? [];

  if (surface === 'totem') {
    return resolveQFlowLocale([
      input.explicitOverride,
      input.dispositivoLocale,
      input.unidadeLocale,
      DEFAULT_QFLOW_LOCALE,
    ]);
  }

  if (surface === 'tv') {
    return resolveQFlowLocale([
      input.dispositivoLocale,
      input.unidadeLocale,
      DEFAULT_QFLOW_LOCALE,
    ]);
  }

  if (surface === 'celular') {
    return resolveQFlowLocale([
      input.explicitOverride,
      input.storedLocale,
      ...browserCandidates,
      input.urlLangHint,
      input.unidadeLocale,
      DEFAULT_QFLOW_LOCALE,
    ]);
  }

  // auth / workspace (Mesa, Admin, NOC, Org, Platform, Login, Convites, Parear)
  return resolveQFlowLocale([
    input.explicitOverride,
    input.usuarioLocale,
    input.urlLangHint,
    input.storedLocale,
    input.unidadeLocale,
    ...browserCandidates,
    DEFAULT_QFLOW_LOCALE,
  ]);
}

export interface InitQFlowI18nOptions {
  readonly lng?: string | null;
  readonly useBrowserDetection?: boolean;
  readonly namespaces?: readonly string[];
  readonly preloadFallback?: boolean;
}

/**
 * Initializes the shared `i18n` instance idempotently.
 * Safe to call multiple times in browsers or tests.
 */
export async function initQFlowI18n(
  options: InitQFlowI18nOptions = {},
): Promise<I18nInstance> {
  browserDetectionEnabled = options.useBrowserDetection !== false;

  const targetLng = options.lng
    ? resolveQFlowLocale(options.lng)
    : options.useBrowserDetection === false
      ? DEFAULT_QFLOW_LOCALE
      : resolveLocalePrecedence({
          surface: 'auth',
          urlLangHint: readUrlLangHint(),
          storedLocale: readStoredLocale(),
          browserLocales: readNavigatorLocales(),
        });

  const namespaces = options.namespaces ?? CORE_INITIAL_NAMESPACES;

  if (!i18n.isInitialized) {
    if (!initPromise) {
      initPromise = i18n
        .init({
          lng: targetLng,
          // Explicit fallbackLng map required on i18next v27 (default changed to false)
          fallbackLng: Object.fromEntries(
            Object.entries(QFLOW_LOCALE_FALLBACK_MAP).map(([key, chain]) => [key, [...chain]]),
          ),
          supportedLngs: [...QFLOW_LOCALES, 'pt', 'zh'],
          load: 'currentOnly',
          returnEmptyString: false,
          returnNull: false,
          ns: [...namespaces],
          defaultNS: 'common',
          partialBundledLanguages: true,
          interpolation: {
            escapeValue: false,
          },
          react: {
            useSuspense: false,
          },
        })
        .then(() => i18n);
    }
    await initPromise;
  }

  if (options.preloadFallback !== false) {
    await i18n.loadNamespaces([...namespaces]);
  }
  if (i18n.language !== targetLng) {
    await i18n.changeLanguage(targetLng);
  }
  syncDocumentMeta({ locale: resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language) });
  return i18n;
}

/**
 * Registers a static resource bundle on the shared i18next instance.
 * Intended for private editions (e.g. `@qflow-pro/web`) without patching the core submodule.
 */
export function registerI18nResourceBundle(
  language: QFlowLocale,
  namespace: string,
  resources: Record<string, unknown>,
  deep = true,
  overwrite = true,
): void {
  i18n.addResourceBundle(language, namespace, resources, deep, overwrite);
}

/**
 * Registers a lazy-loading backend loader for an extra namespace (e.g. `billing`, `checkout`).
 * Intended for private editions (`@qflow-pro/web`) without patching the core submodule.
 */
export function registerI18nBackendLoader(
  namespace: string,
  loader: I18nNamespaceLoader,
): void {
  customBackendLoaders.set(namespace, loader);
}

/**
 * Convenience alias to register a namespace either with static bundles per locale or a lazy loader.
 */
export function registerI18nNamespace(
  namespace: string,
  registration:
    | { readonly loader: I18nNamespaceLoader }
    | { readonly bundles: Partial<Record<QFlowLocale, Record<string, unknown>>> },
): void {
  if ('loader' in registration) {
    registerI18nBackendLoader(namespace, registration.loader);
    return;
  }
  for (const [lng, bundle] of Object.entries(registration.bundles)) {
    const resolved = tryResolveQFlowLocale(lng);
    if (resolved && bundle) {
      registerI18nResourceBundle(resolved, namespace, bundle, true, true);
    }
  }
}

/**
 * Changes the active QFlow locale, loads required namespaces, updates `<html lang>`,
 * and optionally persists the explicit choice in `localStorage`.
 */
export async function setQFlowLocale(
  rawLocale: string,
  options: { readonly persist?: boolean; readonly namespaces?: readonly string[] } = {},
): Promise<QFlowLocale> {
  const nextLocale = resolveQFlowLocale(rawLocale);
  if (options.persist !== false) {
    writeStoredLocale(nextLocale);
  }
  await i18n.changeLanguage(nextLocale);
  if (options.namespaces && options.namespaces.length > 0) {
    await i18n.loadNamespaces([...options.namespaces]);
  }
  syncDocumentMeta({ locale: nextLocale });
  return nextLocale;
}

/**
 * Reads the currently active canonical QFlow locale from the shared i18n instance.
 */
export function getActiveQFlowLocale(): QFlowLocale {
  return resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);
}
