import { defineConfig } from 'i18next-cli';

/**
 * i18next-cli configuration for the QFlow core monorepo.
 * Primary source locale is `en`, with full parity enforced across
 * `en`, `pt-BR`, `es`, and `zh-CN` by `pnpm check:i18n`.
 */
export default defineConfig({
  locales: ['en', 'pt-BR', 'es', 'zh-CN'],
  extract: {
    input: ['apps/web/src/**/*.{ts,tsx}'],
    ignore: ['apps/web/src/**/*.d.ts', 'apps/web/src/i18n/**'],
    output: 'apps/web/src/i18n/locales/{{language}}/{{namespace}}.json',
    primaryLanguage: 'en',
    defaultNS: 'common',
    outputFormat: 'json',
    keySeparator: '.',
    nsSeparator: ':',
  },
  lint: {
    ignoredAttributes: [
      'data-testid',
      'data-state',
      'data-qf-*',
      'id',
      'className',
      'href',
      'to',
      'src',
      'type',
      'name',
      'role',
      'rel',
      'target',
      'autoComplete',
      'inputMode',
      'viewBox',
      'd',
      'fill',
      'stroke',
      'strokeWidth',
      'strokeLinecap',
      'strokeLinejoin',
      'preserveAspectRatio',
      'xmlns',
    ],
  },
});
