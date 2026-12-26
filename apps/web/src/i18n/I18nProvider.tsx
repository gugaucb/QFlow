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
  const nsKey = namespaces ? namespaces.join(',') : '';
  const isReadyNow = () => {
    if (!i18n.isInitialized) {
      return false;
    }
    if (!namespaces || namespaces.length === 0) {
      return true;
    }
    return namespaces.every((ns) => i18n.hasLoadedNamespace(ns));
  };
  const [ready, setReady] = useState(isReadyNow);

  useEffect(() => {
    let active = true;
    const requestedNamespaces = nsKey ? nsKey.split(',') : undefined;

    if (i18n.isInitialized && !initialLocale) {
      if (!requestedNamespaces || requestedNamespaces.length === 0) {
        if (active) {
          setReady(true);
        }
        return () => {
          active = false;
        };
      }
      void i18n.loadNamespaces(requestedNamespaces).then(() => {
        if (active) {
          setReady(true);
        }
      });
      return () => {
        active = false;
      };
    }

    void initQFlowI18n({
      ...(initialLocale ? { lng: initialLocale } : {}),
      ...(requestedNamespaces ? { namespaces: requestedNamespaces } : {}),
    }).then(() => {
      if (active) {
        setReady(true);
      }
    });
    return () => {
      active = false;
    };
  }, [initialLocale, nsKey]);

  if (!ready) {
    return null;
  }

  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}
