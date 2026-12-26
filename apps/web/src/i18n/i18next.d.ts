import 'i18next';
import type common from './locales/en/common.json';
import type auth from './locales/en/auth.json';
import type errors from './locales/en/errors.json';
import type mesa from './locales/en/mesa.json';

declare module 'i18next' {
  interface ResourceNamespaceMap {
    common: typeof common;
    auth: typeof auth;
    errors: typeof errors;
    mesa: typeof mesa;
  }

  interface CustomTypeOptions {
    defaultNS: 'common';
    returnNull: false;
  }
}
