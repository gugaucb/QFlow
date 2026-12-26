import '@testing-library/jest-dom/vitest';
import { initQFlowI18n } from '../src/i18n/index.js';

// Initialize legacy pt-BR baseline for existing route/component suites.
// Dedicated i18n tests explicitly verify en fallback, precedence, and all 4 locales.
await initQFlowI18n({ lng: 'pt-BR', useBrowserDetection: false });
