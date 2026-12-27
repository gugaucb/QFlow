import type { QFlowLocale } from '@qflow/domain';
import { ApiTransportError } from '../transports/transport-error.js';

type DynamicTFunction = (...args: never[]) => unknown;

function toValidDate(value: Date | string | number): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Formats a date/time value using `Intl.DateTimeFormat` in the active locale,
 * explicitly preserving the Unit's operational timezone when provided.
 */
export function formatDateTime(
  value: Date | string | number,
  locale: QFlowLocale,
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = toValidDate(value);
  if (!date) {
    return '';
  }
  const formatter = new Intl.DateTimeFormat(locale, {
    dateStyle: options?.dateStyle ?? (options?.year || options?.month || options?.day ? undefined : 'short'),
    timeStyle: options?.timeStyle ?? (options?.hour || options?.minute || options?.second ? undefined : 'short'),
    ...options,
  });
  return formatter.format(date);
}

/**
 * Formats only the time component using `Intl.DateTimeFormat` in the active locale,
 * explicitly preserving the Unit's operational timezone when provided.
 */
export function formatTime(
  value: Date | string | number,
  locale: QFlowLocale,
  timeZone?: string,
  options?: Omit<Intl.DateTimeFormatOptions, 'timeZone'>,
): string {
  const date = toValidDate(value);
  if (!date) {
    return '';
  }
  const formatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    ...options,
    ...(timeZone ? { timeZone } : {}),
  });
  return formatter.format(date);
}

/**
 * Formats a numeric value using `Intl.NumberFormat` in the active locale.
 */
export function formatNumber(
  value: number,
  locale: QFlowLocale,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

/**
 * Formats a ratio (0..1) as a localized percentage using `Intl.NumberFormat`.
 */
export function formatPercent(
  value: number,
  locale: QFlowLocale,
  options?: Omit<Intl.NumberFormatOptions, 'style'>,
): string {
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 1,
    ...options,
  }).format(value);
}

/**
 * Translates an API transport error into a localized user-facing message using `error.code`
 * and `error.details`, falling back to `errors:generic` or `errors:network`.
 */
export function translateApiError(
  t: DynamicTFunction | ((key: string, options?: Record<string, unknown>) => string),
  error: unknown,
  fallbackNetworkKey: 'errors:network' | 'auth:login.networkError' | 'auth:invite.networkError' = 'errors:network',
): string {
  const callT = t as (key: string, options?: Record<string, unknown>) => string;
  if (error instanceof ApiTransportError) {
    const codeKey = `errors:codes.${error.code}`;
    const details = error.details ?? {};
    const translated = callT(codeKey, {
      ...details,
      defaultValue: '',
    });
    if (translated && translated !== codeKey) {
      return translated;
    }
    const generic = callT('errors:generic');
    return generic || error.message;
  }
  return callT(fallbackNetworkKey);
}
