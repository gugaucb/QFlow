import { Coffee, Info, LogOut, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { TactileButton } from '../../components/ui/index.js';
import type { RemoteAdminNotice } from './mesa-state.js';

export interface MesaPausedScreenProps {
  readonly mesaNome: string;
  readonly atendenteNome: string | null;
  readonly remoteNotice: RemoteAdminNotice | null;
  readonly busy: boolean;
  readonly onResume: () => void;
  readonly onLeave: () => void;
}

export function MesaPausedScreen({
  mesaNome,
  atendenteNome,
  remoteNotice,
  busy,
  onResume,
  onLeave,
}: MesaPausedScreenProps) {
  const { t } = useTranslation('mesa');
  const atendenteSuffix = atendenteNome ? ` · ${atendenteNome}` : '';

  return (
    <section className="mx-auto my-auto w-full max-w-xl rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-8 text-center">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--qf-surface-recessed)] text-[var(--qf-ink)]">
        <Coffee size={32} strokeWidth={2} aria-hidden="true" />
      </div>

      <h1 className="mt-5 text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
        {t('paused.title')}
      </h1>
      <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        {t('paused.body', { mesaNome, atendenteSuffix })}
      </p>

      {remoteNotice ? (
        <div
          role="status"
          className="mt-5 flex items-start gap-2.5 rounded-2xl border-2 border-[var(--qf-action-skip-lip)] bg-[var(--qf-surface-low)] px-4 py-3 text-left text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]"
        >
          <Info
            size={20}
            strokeWidth={2.25}
            className="mt-0.5 shrink-0 text-[var(--qf-action-skip-text)]"
            aria-hidden="true"
          />
          <span>{remoteNotice.message}</span>
        </div>
      ) : null}

      <div className="mt-7 space-y-3">
        <TactileButton
          variant="next"
          disabled={busy}
          onClick={onResume}
          className="w-full"
          icon={<Play size={32} strokeWidth={2} />}
        >
          {busy ? t('paused.resuming') : t('paused.resume')}
        </TactileButton>

        <button
          type="button"
          disabled={busy}
          onClick={onLeave}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink-muted)] underline underline-offset-4 cursor-pointer hover:text-[var(--qf-ink)] disabled:opacity-50"
        >
          <LogOut size={16} strokeWidth={2} aria-hidden="true" />
          <span>{t('paused.leave')}</span>
        </button>
      </div>
    </section>
  );
}
