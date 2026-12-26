import 'i18next';
import type admin from './locales/en/admin.json';
import type auth from './locales/en/auth.json';
import type celular from './locales/en/celular.json';
import type common from './locales/en/common.json';
import type demo from './locales/en/demo.json';
import type errors from './locales/en/errors.json';
import type mesa from './locales/en/mesa.json';
import type noc from './locales/en/noc.json';
import type org from './locales/en/org.json';
import type platform from './locales/en/platform.json';
import type totem from './locales/en/totem.json';
import type tv from './locales/en/tv.json';

declare module 'i18next' {
  interface ResourceNamespaceMap {
    admin: typeof admin;
    auth: typeof auth;
    celular: typeof celular;
    common: typeof common;
    demo: typeof demo;
    errors: typeof errors;
    mesa: typeof mesa;
    noc: typeof noc;
    org: typeof org;
    platform: typeof platform;
    totem: typeof totem;
    tv: typeof tv;
  }

  interface CustomTypeOptions {
    defaultNS: 'common';
    returnNull: false;
  }
}
