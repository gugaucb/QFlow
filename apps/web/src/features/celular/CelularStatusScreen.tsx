import { CheckCircle2, Clock, SkipForward, WifiOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CURATED_SWATCHES } from '@qflow/domain';
import type { TicketPublicProjection } from '@qflow/contracts';
import { buildCanonicalUnitPath } from '../../routes/canonical-paths.js';

export type CelularTerminalStatusKind =
  | 'pulada'
  | 'concluida'
  | 'expirada'
  | 'token_expired'
  | 'offline_initial';

export interface CelularStatusScreenProps {
  kind: CelularTerminalStatusKind;
  projection: TicketPublicProjection | null;
  tokenExpiredMotivo: 'expirado' | 'expediente_encerrado' | null;
  organizacaoSlug?: string;
  organizacaoNome?: string;
  unidadeSlug?: string;
  unidadeNome?: string;
}

function resolveStatusCopy(
  kind: CelularTerminalStatusKind,
  tokenExpiredMotivo: 'expirado' | 'expediente_encerrado' | null,
): { title: string; body: string } {
  switch (kind) {
    case 'pulada':
      return {
        title: 'Sua senha foi chamada e pulada',
        body: 'Não houve comparecimento durante as chamadas. Procure a recepção para verificar se ainda é possível retornar ao atendimento.',
      };
    case 'concluida':
      return {
        title: 'Atendimento concluído',
        body: 'Todas as etapas previstas para esta senha foram finalizadas. Obrigado pela visita.',
      };
    case 'expirada':
      return {
        title: 'Expediente encerrado',
        body: 'O horário de atendimento da Unidade foi encerrado hoje e esta senha não está mais em espera.',
      };
    case 'token_expired':
      if (tokenExpiredMotivo === 'expediente_encerrado') {
        return {
          title: 'Link encerrado com o fim do expediente',
          body: 'O expediente da Unidade foi finalizado e este link de acompanhamento não está mais ativo.',
        };
      }
      return {
        title: 'Link de acompanhamento expirado',
        body: 'Este link não está mais válido. Caso tenha retirado uma nova senha, consulte pelo código na Unidade.',
      };
    case 'offline_initial':
      return {
        title: 'Sem conexão com a Unidade',
        body: 'Verifique sua internet. Assim que o sinal voltar, sua posição será exibida automaticamente.',
      };
  }
}

function renderStatusIcon(kind: CelularTerminalStatusKind) {
  switch (kind) {
    case 'pulada':
      return (
        <SkipForward
          size={28}
          strokeWidth={2.25}
          className="shrink-0 text-[var(--qf-action-skip-lip)]"
          aria-hidden="true"
        />
      );
    case 'concluida':
      return (
        <CheckCircle2
          size={28}
          strokeWidth={2.25}
          className="shrink-0 text-[var(--qf-action-next)]"
          aria-hidden="true"
        />
      );
    case 'offline_initial':
      return (
        <WifiOff
          size={28}
          strokeWidth={2.25}
          className="shrink-0 text-[var(--qf-ink-muted)]"
          aria-hidden="true"
        />
      );
    case 'expirada':
    case 'token_expired':
      return (
        <Clock
          size={28}
          strokeWidth={2.25}
          className="shrink-0 text-[var(--qf-ink-muted)]"
          aria-hidden="true"
        />
      );
  }
}

/**
 * Calm assistive screen for terminal or exceptional ticket states (`pulada`,
 * `concluida`, `expirada`, `TOKEN_EXPIRED`, and offline before first snapshot).
 */
export function CelularStatusScreen({
  kind,
  projection,
  tokenExpiredMotivo,
  organizacaoSlug,
  organizacaoNome,
  unidadeSlug,
  unidadeNome,
}: CelularStatusScreenProps) {
  const copy = resolveStatusCopy(kind, tokenExpiredMotivo);
  const swatch = projection
    ? (CURATED_SWATCHES[projection.fila_cor_swatch] ?? CURATED_SWATCHES.emerald)
    : null;
  const lookupHref =
    organizacaoSlug && unidadeSlug
      ? buildCanonicalUnitPath(organizacaoSlug, unidadeSlug)
      : unidadeSlug
        ? `/u/${encodeURIComponent(unidadeSlug)}`
        : null;
  const lookupState =
    organizacaoSlug && unidadeSlug
      ? {
          ...(organizacaoNome ? { organizacaoNome } : {}),
          ...(unidadeNome ? { unidadeNome } : {}),
        }
      : undefined;

  return (
    <section
      data-testid={`celular-status-${kind}`}
      aria-live="polite"
      className="qf-transition-enter overflow-hidden rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)]"
    >
      {swatch ? (
        <div
          className="h-2 w-full"
          style={{ backgroundColor: swatch.light_bg }}
          aria-hidden="true"
        />
      ) : null}

      <div className="p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <h1 className="text-[length:var(--qf-text-page-title)] font-bold leading-tight tracking-[-0.02em] text-[var(--qf-ink)]">
            {copy.title}
          </h1>
          {renderStatusIcon(kind)}
        </div>

        {projection?.codigo ? (
          <div className="mt-5 border-t border-[var(--qf-border)] pt-5">
            <p className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
              Senha
            </p>
            <div
              data-testid="celular-senha-code"
              className="qf-mono mt-1 text-[clamp(3rem,12vw,4.5rem)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)]"
            >
              {projection.codigo}
            </div>
          </div>
        ) : null}

        <p className="mt-5 max-w-[60ch] text-[length:var(--qf-text-body-base)] leading-relaxed text-[var(--qf-ink-muted)]">
          {copy.body}
        </p>

        {lookupHref && (kind === 'token_expired' || kind === 'expirada') ? (
          <div className="mt-6 border-t border-[var(--qf-border)] pt-5">
            <Link
              to={lookupHref}
              {...(lookupState ? { state: lookupState } : {})}
              className="qf-transition-transform inline-flex min-h-[44px] items-center justify-center rounded-full border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-5 py-2.5 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)] hover:bg-[var(--qf-surface-hover)]"
            >
              Consultar outra senha
            </Link>
          </div>
        ) : null}
      </div>
    </section>
  );
}
