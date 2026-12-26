import 'i18next';
import type auth from './locales/en/auth.json';
import type celular from './locales/en/celular.json';
import type common from './locales/en/common.json';
import type errors from './locales/en/errors.json';
import type mesa from './locales/en/mesa.json';
import type totem from './locales/en/totem.json';
import type tv from './locales/en/tv.json';

declare module 'i18next' {
  interface ResourceNamespaceMap {
    auth: typeof auth;
    celular: typeof celular;
    common: typeof common;
    errors: typeof errors;
    mesa: typeof mesa;
    totem: typeof totem;
    tv: typeof tv;
  }

  interface CustomTypeOptions {
    defaultNS: 'common';
    returnNull: false;
  }
}
