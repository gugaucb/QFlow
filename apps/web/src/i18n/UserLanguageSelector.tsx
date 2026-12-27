import { useCallback, useState } from 'react';
import type { QFlowLocale } from '@qflow/domain';
import { useAuthStore } from '../stores/auth-store.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { updateUsuarioLocale } from '../transports/auth-api.js';
import { LanguageSelector } from './LanguageSelector.js';

export interface UserLanguageSelectorProps {
  readonly className?: string;
  readonly onLocaleChange?: (locale: QFlowLocale) => void;
  readonly onPersistError?: (error: unknown) => void;
}

/**
 * Language selector for authenticated human users (NOC, Org, Platform).
 * Immediately updates `i18next`, `<html lang>`, and `useAuthStore`, and persists
 * `usuarios.locale` via `PATCH /api/v1/auth/me/locale` when a human session is active.
 */
export function UserLanguageSelector({
  className = '',
  onLocaleChange,
  onPersistError,
}: UserLanguageSelectorProps) {
  const [saving, setSaving] = useState(false);

  const handleChange = useCallback(
    async (nextLocale: QFlowLocale) => {
      const state = useAuthStore.getState();
      if (state.usuario) {
        state.setUsuarioLocale(nextLocale);
      }
      onLocaleChange?.(nextLocale);

      if (!state.usuario || !state.accessToken) {
        return;
      }

      setSaving(true);
      try {
        const res = await updateUsuarioLocale(nextLocale, {
          onClockSync: (serverNow) =>
            useConnectionStore.getState().syncFromServerNow(serverNow),
        });
        useAuthStore.getState().setUsuarioLocale(res.usuario.locale ?? null);
      } catch (error) {
        onPersistError?.(error);
      } finally {
        setSaving(false);
      }
    },
    [onLocaleChange, onPersistError],
  );

  return (
    <span
      data-saving={saving ? 'true' : 'false'}
      className="inline-flex shrink-0 items-center"
    >
      <LanguageSelector
        className={className}
        persist
        onChange={(next) => {
          void handleChange(next);
        }}
      />
    </span>
  );
}
