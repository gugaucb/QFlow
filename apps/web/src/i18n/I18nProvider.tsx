import { useEffect, useState, type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import type { QFlowLocale } from '@qflow/domain';
import { i18n, initQFlowI18n } from './instance.js';

export interface I18nProviderProps {
  readonly children: ReactNode;
  readonly initialLocale?: QFlowLocale;
  readonly namespaces?: readonly string[];
}

export function I18nProvider({
  children,
  initialLocale,
  namespaces,
}: I18nProviderProps) {
  const [ready, setReady] = useState(i18n.isInitialized);

  useEffect(() => {
    let active = true;
    void initQFlowI18n({
      ...(initialLocale ? { lng: initialLocale } : {}),
      ...(namespaces ? { namespaces } : {}),
    }).then(() => {
      if (active) {
        setReady(true);
      }
    });
    return () => {
      active = false;
    };
  }, [initialLocale, namespaces]);

  if (!ready) {
    return null;
  }

  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}
