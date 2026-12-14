import { MonitorSmartphone, User } from 'lucide-react';

export type SurfaceSessionMode =
  | { readonly kind: 'device'; readonly apelido: string }
  | { readonly kind: 'human'; readonly nome?: string | null };

export interface SurfaceContextLockupProps {
  readonly testId: string;
  readonly organizacaoNome?: string | null;
  readonly unidadeNome?: string | null;
  readonly variant?: 'plain' | 'pill';
}

/**
 * Accessible `Organização · Unidade` context lockup for operational surface headers.
 * Plain variant uses primary/muted ink on `--qf-surface`; pill variant uses `--qf-ink`
 * on `--qf-surface-recessed` so contrast stays WCAG AAA (>= 7:1) in both polarities.
 */
export function SurfaceContextLockup({
  testId,
  organizacaoNome,
  unidadeNome,
  variant = 'plain',
}: SurfaceContextLockupProps) {
  const org = organizacaoNome?.trim() || null;
  const unit = unidadeNome?.trim() || null;

  if (!org && !unit) {
    return null;
  }

  if (variant === 'pill') {
    return (
      <div
        data-testid={testId}
        className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-[var(--qf-surface-recessed)] px-3 py-1 text-[length:var(--qf-text-body-sm)] leading-snug text-[var(--qf-ink)]"
      >
        {org ? <span className="min-w-0 truncate font-semibold">{org}</span> : null}
        {org && unit ? (
          <span aria-hidden="true" className="shrink-0">
            ·
          </span>
        ) : null}
        {unit ? <span className="min-w-0 truncate font-medium">{unit}</span> : null}
      </div>
    );
  }

  return (
    <div
      data-testid={testId}
      className="flex min-w-0 items-center gap-2 text-[length:var(--qf-text-body-base)] leading-snug"
    >
      {org ? (
        <span className="truncate font-semibold text-[var(--qf-ink)]">{org}</span>
      ) : null}
      {org && unit ? (
        <span aria-hidden="true" className="shrink-0 text-[var(--qf-ink-muted)]">
          ·
        </span>
      ) : null}
      {unit ? (
        <span className="truncate font-medium text-[var(--qf-ink-muted)]">{unit}</span>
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
