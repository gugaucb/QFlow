import { CURATED_SWATCHES, type CorSwatchKey, type QFlowLocale } from '@qflow/domain';
import type {
  StreamOrganizacaoMeta,
  TvChamadaItem,
  TvEscopoAtivo,
  TvStreamSnapshot,
  TvStreamUnidadeMeta,
} from '@qflow/contracts';
import {
  parseTvMediaSource,
  type TvMediaSource,
} from '../../lib/tv-media-ducking.js';
import type { ThemePolarity } from '../../styles/polarity.js';

export type TvStageMode = 'media' | 'fullscreen';

export interface TvUnitConfigState {
  midia_tv: boolean;
  video_propaganda_url: string | null;
  voz_sintetizada: boolean;
  modo_privacidade_lgpd: boolean;
  recepcao_aberta: boolean;
  locale?: QFlowLocale;
  timezone?: string;
  escopo_ativo?: TvEscopoAtivo;
}

export interface TvViewState {
  organizacao: StreamOrganizacaoMeta | null;
  unidade: TvStreamUnidadeMeta | null;
  escopoAtivo: TvEscopoAtivo | null;
  history: TvChamadaItem[];
  displayedCurrent: TvChamadaItem | null;
  isExpanded: boolean;
  config: TvUnitConfigState;
  mediaFailed: boolean;
  localStageOverride: TvStageMode | null;
}

export function createInitialTvState(): TvViewState {
  return {
    organizacao: null,
    unidade: null,
    escopoAtivo: null,
    history: [],
    displayedCurrent: null,
    isExpanded: false,
    config: {
      midia_tv: false,
      video_propaganda_url: null,
      voz_sintetizada: true,
      modo_privacidade_lgpd: true,
      recepcao_aberta: true,
    },
    mediaFailed: false,
    localStageOverride: null,
  };
}

export function applyTvSnapshot(
  state: TvViewState,
  snapshot: TvStreamSnapshot,
): TvViewState {
  const urlChanged =
    snapshot.video_propaganda_url !== state.config.video_propaganda_url;
  const current = snapshot.ultimas_chamadas[0] ?? null;

  return {
    ...state,
    organizacao: snapshot.organizacao ?? state.organizacao,
    unidade: snapshot.unidade ?? state.unidade,
    escopoAtivo: snapshot.escopo_ativo ?? state.escopoAtivo,
    history: [...snapshot.ultimas_chamadas],
    displayedCurrent: current,
    isExpanded: false,
    config: {
      midia_tv: snapshot.midia_tv,
      video_propaganda_url: snapshot.video_propaganda_url,
      voz_sintetizada: snapshot.voz_sintetizada,
      modo_privacidade_lgpd: snapshot.modo_privacidade_lgpd,
      recepcao_aberta: snapshot.recepcao_aberta,
      ...(snapshot.unidade?.locale ? { locale: snapshot.unidade.locale } : {}),
      ...(snapshot.unidade?.timezone ? { timezone: snapshot.unidade.timezone } : {}),
    },
    mediaFailed: urlChanged ? false : state.mediaFailed,
  };
}

export function applyTvUnitConfig(
  state: TvViewState,
  config: TvUnitConfigState,
): TvViewState {
  const urlChanged =
    config.video_propaganda_url !== state.config.video_propaganda_url;
  const nextLocale = config.locale ?? state.config.locale;
  const nextTimezone = config.timezone ?? state.config.timezone;
  const nextUnidade =
    (config.locale || config.timezone) && state.unidade
      ? {
          ...state.unidade,
          ...(config.locale ? { locale: config.locale } : {}),
          ...(config.timezone ? { timezone: config.timezone } : {}),
        }
      : state.unidade;

  return {
    ...state,
    unidade: nextUnidade,
    escopoAtivo: config.escopo_ativo ?? state.escopoAtivo,
    config: {
      midia_tv: config.midia_tv,
      video_propaganda_url: config.video_propaganda_url,
      voz_sintetizada: config.voz_sintetizada,
      modo_privacidade_lgpd: config.modo_privacidade_lgpd,
      recepcao_aberta: config.recepcao_aberta,
      ...(nextLocale ? { locale: nextLocale } : {}),
      ...(nextTimezone ? { timezone: nextTimezone } : {}),
    },
    mediaFailed: urlChanged ? false : state.mediaFailed,
  };
}

export interface TvScopeLabelStrings {
  readonly filteredGeneric: string;
  readonly filteredLabels: (labels: string) => string;
}

export function formatTvScopeLabel(
  escopoAtivo: TvEscopoAtivo | null,
  modoPrivacidadeLgpd: boolean,
  strings?: TvScopeLabelStrings,
): string | null {
  if (!escopoAtivo || !escopoAtivo.filtrado) {
    return null;
  }
  if (modoPrivacidadeLgpd || escopoAtivo.rotulos.length === 0) {
    return strings?.filteredGeneric ?? 'Painel filtrado por área';
  }
  const joined = escopoAtivo.rotulos.join(', ');
  return strings?.filteredLabels ? strings.filteredLabels(joined) : `Filtro: ${joined}`;
}

export function resolveEffectiveStageMode(state: TvViewState): {
  mode: TvStageMode;
  mediaSource: TvMediaSource | null;
  canUseMedia: boolean;
} {
  const mediaSource = state.config.midia_tv
    ? parseTvMediaSource(state.config.video_propaganda_url)
    : null;
  const canUseMedia = mediaSource !== null && !state.mediaFailed;

  if (!canUseMedia) {
    return {
      mode: 'fullscreen',
      mediaSource: null,
      canUseMedia: false,
    };
  }

  const mode: TvStageMode =
    state.localStageOverride === 'fullscreen' ? 'fullscreen' : 'media';

  return {
    mode,
    mediaSource,
    canUseMedia: true,
  };
}

/**
 * Resolves a WCAG 2.1 AAA accent color calibrated for the active TV polarity.
 * - Dark theme (`#18181b` card): uses `dark_accent` (`>= 8.25:1`)
 * - Light theme (`#ffffff` card): uses `light_bg` (`>= 7.10:1`)
 */
export function getTvSwatchAccent(
  key: CorSwatchKey,
  theme: ThemePolarity,
): string {
  const swatch = CURATED_SWATCHES[key] ?? CURATED_SWATCHES.emerald;
  return theme === 'dark' ? swatch.dark_accent : swatch.light_bg;
}

export function formatTvServerTime(
  serverNowMs: number,
  locale: QFlowLocale = 'pt-BR',
  timeZone?: string | null,
): {
  clock: string;
  dateLabel: string;
} {
  const date = new Date(serverNowMs);
  if (Number.isNaN(date.getTime())) {
    return { clock: '--:--', dateLabel: '' };
  }
  const tzOption = timeZone ? { timeZone } : {};
  try {
    const clock = new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...tzOption,
    }).format(date);
    const dateLabel = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      ...tzOption,
    })
      .format(date)
      .replace(/\.$/, '');
    return { clock, dateLabel };
  } catch {
    const clock = new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
    const dateLabel = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
    })
      .format(date)
      .replace(/\.$/, '');
    return { clock, dateLabel };
  }
}

export function formatTvCallTime(
  isoTimestamp: string,
  locale: QFlowLocale = 'pt-BR',
  timeZone?: string | null,
): string {
  const ms = Date.parse(isoTimestamp);
  if (Number.isNaN(ms)) {
    return '--:--';
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  }
}
