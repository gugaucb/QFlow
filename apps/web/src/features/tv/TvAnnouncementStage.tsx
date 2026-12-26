import { Clock, DoorClosed } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { QFlowLocale } from '@qflow/domain';
import type { TvChamadaItem } from '@qflow/contracts';
import { formatTvMesaLabel } from '../../lib/tv-announcement-queue.js';
import type { TvMediaDuckingController, TvMediaSource } from '../../lib/tv-media-ducking.js';
import type { ThemePolarity } from '../../styles/polarity.js';
import { TvMediaStage } from './TvMediaStage.js';
import {
  formatTvCallTime,
  getTvSwatchAccent,
  type TvStageMode,
} from './tv-state.js';

export interface TvAnnouncementStageProps {
  mode: TvStageMode;
  mediaSource: TvMediaSource | null;
  muted: boolean;
  theme: ThemePolarity;
  currentItem: TvChamadaItem | null;
  history: readonly TvChamadaItem[];
  isExpanded: boolean;
  modoPrivacidadeLgpd: boolean;
  recepcaoAberta: boolean;
  clockText: string;
  locale: QFlowLocale;
  timeZone?: string | null;
  duckingController: TvMediaDuckingController;
  onMediaError: () => void;
}

function formatPublicSubtitle(
  item: TvChamadaItem,
  modoPrivacidadeLgpd: boolean,
): string | null {
  if (modoPrivacidadeLgpd) {
    return null;
  }
  const mesaLabel = formatTvMesaLabel(item).toLowerCase();
  const parts: string[] = [];
  const destino = item.destino_nome?.trim();
  const fila = item.fila_nome?.trim();
  if (destino && destino.toLowerCase() !== mesaLabel) {
    parts.push(destino);
  }
  if (fila && fila.toLowerCase() !== destino?.toLowerCase()) {
    parts.push(fila);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

interface HeroCallDisplayProps {
  item: TvChamadaItem;
  theme: ThemePolarity;
  modoPrivacidadeLgpd: boolean;
  variant: 'fullscreen' | 'overlay';
}

function HeroCallDisplay({
  item,
  theme,
  modoPrivacidadeLgpd,
  variant,
}: HeroCallDisplayProps) {
  const subtitle = formatPublicSubtitle(item, modoPrivacidadeLgpd);
  const isOverlay = variant === 'overlay';

  return (
    <div className="flex h-full items-stretch">
      <div
        className="w-3.5 shrink-0"
        style={{
          backgroundColor: getTvSwatchAccent(item.cor_swatch, theme),
        }}
        aria-hidden="true"
      />
      <div
        className={`flex flex-1 flex-col justify-between ${
          isOverlay ? 'px-8 py-8 lg:px-12 lg:py-10' : 'px-8 py-8 lg:px-12 lg:py-12'
        }`}
      >
        <div className="flex flex-1 items-center">
          <h1
            className={`qf-mono font-bold leading-[0.92] tracking-[-0.03em] text-[var(--qf-ink)] ${
              isOverlay
                ? 'text-[clamp(4.25rem,11vw,9.5rem)]'
                : 'text-[clamp(4.75rem,13vw,11.5rem)]'
            }`}
          >
            {item.codigo}
          </h1>
        </div>

        <div
          className={`border-t border-[var(--qf-border)] ${
            isOverlay ? 'pt-6' : 'pt-6 lg:pt-8'
          }`}
        >
          <p
            className={`font-bold leading-[1.08] tracking-[-0.02em] text-[var(--qf-ink)] ${
              isOverlay
                ? 'text-[clamp(2rem,4vw,3.5rem)]'
                : 'text-[clamp(2rem,4.4vw,3.75rem)]'
            }`}
          >
            {formatTvMesaLabel(item)}
          </p>
          {subtitle ? (
            <p className="mt-2.5 text-[clamp(1.125rem,1.8vw,1.625rem)] font-medium text-[var(--qf-ink-muted)]">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

interface CalmEmptyStageProps {
  recepcaoAberta: boolean;
  clockText: string;
  compact?: boolean;
}

function CalmEmptyStage({
  recepcaoAberta,
  clockText,
  compact = false,
}: CalmEmptyStageProps) {
  const { t } = useTranslation('tv');
  return (
    <div
      className={`flex h-full flex-col justify-center ${
        compact ? 'px-6 py-6' : 'px-10 py-12'
      }`}
    >
      <div className="mb-5 flex items-center gap-3 text-[var(--qf-ink-muted)]">
        {recepcaoAberta ? (
          <Clock size={compact ? 24 : 32} strokeWidth={2} aria-hidden="true" />
        ) : (
          <DoorClosed
            size={compact ? 24 : 32}
            strokeWidth={2}
            aria-hidden="true"
          />
        )}
        <span className="qf-tabular-nums text-[length:var(--qf-text-body-lg)] font-semibold">
          {clockText}
        </span>
      </div>
      <h1
        className={`font-bold tracking-[-0.025em] text-[var(--qf-ink)] ${
          compact
            ? 'text-[clamp(1.5rem,2.2vw,2rem)] leading-tight'
            : 'text-[clamp(2.25rem,3.6vw,3.5rem)] leading-[1.08]'
        }`}
      >
        {recepcaoAberta
          ? t('stage.waitingTitle')
          : t('stage.closedTitle')}
      </h1>
      <p className="mt-3 max-w-[46ch] text-[length:var(--qf-text-body-lg)] font-normal text-[var(--qf-ink-muted)]">
        {recepcaoAberta
          ? t('stage.waitingBody')
          : t('stage.closedBody')}
      </p>
    </div>
  );
}

/**
 * Renders the 65%/35% TV de Salão stage:
 * - Fullscreen Mode: 65% giant current Senha + Mesa | 35% last 5 calls
 * - Media Mode: 65% video stage (with ~5s smooth 240ms expansion overlay) | 35% current + last 4 calls
 * Strictly redacts queue/destination names when `modoPrivacidadeLgpd = true`.
 */
export function TvAnnouncementStage({
  mode,
  mediaSource,
  muted,
  theme,
  currentItem,
  history,
  isExpanded,
  modoPrivacidadeLgpd,
  recepcaoAberta,
  clockText,
  locale,
  timeZone,
  duckingController,
  onMediaError,
}: TvAnnouncementStageProps) {
  const { t } = useTranslation('tv');
  const maxHistory = mode === 'media' ? 4 : 5;
  const previousCalls = currentItem
    ? history
        .filter((entry) => entry.passagem_id !== currentItem.passagem_id)
        .slice(0, maxHistory)
    : history.slice(0, maxHistory);

  return (
    <main className="grid min-h-0 flex-1 grid-cols-1 gap-5 px-6 pb-6 pt-3 @4xl:grid-cols-[65fr_35fr] @4xl:gap-6">
      {/* Left 65% Stage */}
      <section
        aria-label={t('stage.currentCallAriaLabel')}
        className="relative flex min-h-[260px] flex-col overflow-hidden rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)]"
      >
        {mode === 'media' && mediaSource ? (
          <>
            <TvMediaStage
              source={mediaSource}
              muted={muted}
              duckingController={duckingController}
              onMediaError={onMediaError}
            />

            {currentItem ? (
              <div
                data-testid={isExpanded ? 'tv-expanded-announcement' : undefined}
                aria-hidden={!isExpanded}
                className={`qf-transition-slow absolute inset-0 z-20 bg-[var(--qf-surface)]/95 backdrop-blur-md ${
                  isExpanded
                    ? 'scale-100 opacity-100 pointer-events-auto'
                    : 'scale-[0.98] opacity-0 pointer-events-none'
                }`}
              >
                <HeroCallDisplay
                  item={currentItem}
                  theme={theme}
                  modoPrivacidadeLgpd={modoPrivacidadeLgpd}
                  variant="overlay"
                />
              </div>
            ) : null}
          </>
        ) : currentItem ? (
          <div
            key={`${currentItem.passagem_id}-${currentItem.total_chamadas}`}
            className="qf-transition-enter h-full"
          >
            <HeroCallDisplay
              item={currentItem}
              theme={theme}
              modoPrivacidadeLgpd={modoPrivacidadeLgpd}
              variant="fullscreen"
            />
          </div>
        ) : (
          <CalmEmptyStage
            recepcaoAberta={recepcaoAberta}
            clockText={clockText}
          />
        )}
      </section>

      {/* Right 35% Panel */}
      <aside
        aria-label={t('stage.historyAriaLabel')}
        className="flex min-h-0 flex-col overflow-hidden rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)]"
      >
        {mode === 'media' ? (
          <div className="border-b border-[var(--qf-border)]">
            {currentItem ? (
              <div className="flex items-stretch">
                <div
                  className="w-2.5 shrink-0"
                  style={{
                    backgroundColor: getTvSwatchAccent(
                      currentItem.cor_swatch,
                      theme,
                    ),
                  }}
                  aria-hidden="true"
                />
                <div className="flex flex-1 flex-col justify-center px-6 py-5">
                  <div className="qf-mono text-[clamp(2.75rem,5vw,4.5rem)] font-bold leading-[0.98] tracking-[-0.03em] text-[var(--qf-ink)]">
                    {currentItem.codigo}
                  </div>
                  <div className="mt-2 text-[clamp(1.25rem,2vw,1.75rem)] font-bold leading-tight text-[var(--qf-ink)]">
                    {formatTvMesaLabel(currentItem)}
                  </div>
                  {formatPublicSubtitle(currentItem, modoPrivacidadeLgpd) ? (
                    <div className="mt-1 text-[length:var(--qf-text-body-base)] font-medium text-[var(--qf-ink-muted)]">
                      {formatPublicSubtitle(currentItem, modoPrivacidadeLgpd)}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <CalmEmptyStage
                recepcaoAberta={recepcaoAberta}
                clockText={clockText}
                compact
              />
            )}
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col px-6 py-5">
          <h2 className="text-[length:var(--qf-text-body-lg)] font-bold tracking-[-0.01em] text-[var(--qf-ink)]">
            {t('stage.recentCallsTitle')}
          </h2>

          {previousCalls.length === 0 ? (
            <div className="flex flex-1 items-center py-6">
              <p className="text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
                {t('stage.noPreviousCalls')}
              </p>
            </div>
          ) : (
            <ul className="mt-3 flex min-h-0 flex-1 flex-col divide-y divide-[var(--qf-border)] overflow-y-auto">
              {previousCalls.map((item) => {
                const publicSub = formatPublicSubtitle(
                  item,
                  modoPrivacidadeLgpd,
                );
                return (
                  <li
                    key={item.passagem_id}
                    data-testid="tv-history-item"
                    className="flex items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-1"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span
                        className="h-9 w-1.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: getTvSwatchAccent(
                            item.cor_swatch,
                            theme,
                          ),
                        }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="qf-mono text-[clamp(1.375rem,2.1vw,1.875rem)] font-bold leading-none tracking-[-0.02em] text-[var(--qf-ink)]">
                          {item.codigo}
                        </div>
                        {publicSub ? (
                          <div className="mt-1 truncate text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                            {publicSub}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
                        {formatTvMesaLabel(item)}
                      </div>
                      <div className="qf-tabular-nums text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                        {formatTvCallTime(item.chamada_em, locale, timeZone)}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </main>
  );
}
