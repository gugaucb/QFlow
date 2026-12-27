import type { QFlowLocale } from '@qflow/domain';

export interface SyncDocumentMetaOptions {
  readonly locale?: QFlowLocale;
  readonly title?: string;
}

/**
 * Synchronizes `<html lang="...">` and `document.title` with the active locale and route.
 */
export function syncDocumentMeta({ locale, title }: SyncDocumentMetaOptions): void {
  if (typeof document === 'undefined') {
    return;
  }
  if (locale) {
    document.documentElement.lang = locale;
  }
  if (title !== undefined) {
    document.title = title;
  }
}
