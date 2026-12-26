import '@testing-library/jest-dom/vitest';
import { beforeEach } from 'vitest';
import { initQFlowI18n, setQFlowLocale } from '../src/i18n/index.js';

// Node 26 + JSDOM can leave window.localStorage undefined unless --localstorage-file is passed.
if (typeof window !== 'undefined' && typeof window.localStorage === 'undefined') {
  const store = new Map<string, string>();
  const memoryStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(window, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  });
}

// Initialize legacy pt-BR baseline for existing route/component suites.
// Dedicated i18n tests explicitly verify en fallback, precedence, and all 4 locales.
await initQFlowI18n({
  lng: 'pt-BR',
  useBrowserDetection: false,
  namespaces: ['common', 'auth', 'errors'],
});

beforeEach(async () => {
  if (typeof window !== 'undefined') {
    window.localStorage.clear();
  }
  await setQFlowLocale('pt-BR', { persist: false });
});
