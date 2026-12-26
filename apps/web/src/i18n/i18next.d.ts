import 'i18next';
import type auth from './locales/en/auth.json';
import type celular from './locales/en/celular.json';
import type common from './locales/en/common.json';
import type errors from './locales/en/errors.json';
import type totem from './locales/en/totem.json';

declare module 'i18next' {
  interface ResourceNamespaceMap {
    auth: typeof auth;
    celular: typeof celular;
    common: typeof common;
    errors: typeof errors;
    totem: typeof totem;
  }

  interface CustomTypeOptions {
    defaultNS: 'common';
    returnNull: false;
  }
}
