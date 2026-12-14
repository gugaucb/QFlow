import { MonitorSmartphone, User } from 'lucide-react';

export type SurfaceSessionMode =
  | { readonly kind: 'device'; readonly apelido: string }
  | { readonly kind: 'human'; readonly nome?: string | null };

export interface SurfaceContextLockupProps {
  readonly testId: string;
  readonly organizacaoNome?: string | null;
  readonly unidadeNome?: string | null;
  readonly variant?: 'plain' | 'divided';
  readonly tone?: 'default' | 'alert';
}

/**
 * Accessible `Organização · Unidade` context lockup for operational surface headers.
 * Uses pure typographic hierarchy (`--qf-ink` / `--qf-ink-muted` on `--qf-surface`,
 * or `--qf-alert-turn-ink` on `#ecfdf5` alert backgrounds) without non-interactive
 * badge/pill chrome, preserving WCAG AAA (>= 7:1) contrast.
 */
export function SurfaceContextLockup({
  testId,
  organizacaoNome,
  unidadeNome,
  variant = 'plain',
  tone = 'default',
}: SurfaceContextLockupProps) {
  const org = organizacaoNome?.trim() || null;
  const unit = unidadeNome?.trim() || null;

  if (!org && !unit) {
    return null;
  }

  const orgTextClass =
    tone === 'alert' ? 'text-[var(--qf-alert-turn-ink)]' : 'text-[var(--qf-ink)]';
  const unitTextClass =
    tone === 'alert'
      ? 'text-[var(--qf-alert-turn-ink)]'
      : 'text-[var(--qf-ink-muted)]';

  return (
    <div
      data-testid={testId}
      className={`flex min-w-0 max-w-full items-center gap-1.5 leading-snug ${
        variant === 'divided'
          ? 'border-l border-[var(--qf-border-strong)] pl-3 text-[length:var(--qf-text-body-sm)]'
          : 'gap-2 text-[length:var(--qf-text-body-base)]'
      }`}
    >
      {org ? (
        <span className={`min-w-0 truncate font-semibold ${orgTextClass}`}>
          {org}
        </span>
      ) : null}
      {org && unit ? (
        <span aria-hidden="true" className={`shrink-0 ${unitTextClass}`}>
          ·
        </span>
      ) : null}
      {unit ? (
        <span className={`min-w-0 truncate font-medium ${unitTextClass}`}>
          {unit}
        </span>
      ) : null}
    </div>
  );
}

export interface SurfaceSessionModeIndicatorProps {
  readonly testId: string;
  readonly sessionMode?: SurfaceSessionMode | null;
}

/**
 * Discreet single-line indicator distinguishing Paired Device vs. Human Session
 * on team-facing operational surfaces (Painel da Mesa and NOC Gerencial).
 */
export function SurfaceSessionModeIndicator({
  testId,
  sessionMode,
}: SurfaceSessionModeIndicatorProps) {
  if (!sessionMode) {
    return null;
  }

  if (sessionMode.kind === 'device') {
    const apelido = sessionMode.apelido.trim();
    const label = apelido ? `Dispositivo pareado · ${apelido}` : 'Dispositivo pareado';
    return (
      <div
        data-testid={testId}
        title={label}
        className="inline-flex min-w-0 max-w-[30ch] items-center gap-1.5 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]"
      >
        <MonitorSmartphone
          size={14}
          strokeWidth={2.25}
          aria-hidden="true"
          className="shrink-0"
        />
        <span className="truncate">{label}</span>
      </div>
    );
  }

  const nome = sessionMode.nome?.trim();
  const label = nome ? `Sessão humana · ${nome}` : 'Sessão humana';
  return (
    <div
      data-testid={testId}
      title={label}
      className="inline-flex min-w-0 max-w-[30ch] items-center gap-1.5 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]"
    >
      <User size={14} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{label}</span>
    </div>
  );
}
