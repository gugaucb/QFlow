import 'i18next';
import type common from './locales/en/common.json';
import type auth from './locales/en/auth.json';
import type errors from './locales/en/errors.json';

declare module 'i18next' {
  interface ResourceNamespaceMap {
    common: typeof common;
    auth: typeof auth;
    errors: typeof errors;
  }

  interface CustomTypeOptions {
    defaultNS: 'common';
    returnNull: false;
  }
}
