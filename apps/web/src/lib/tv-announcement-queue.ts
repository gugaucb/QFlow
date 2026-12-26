import type { QFlowLocale } from '@qflow/domain';
import type { TvChamadaItem } from '@qflow/contracts';
import { formatTicketCodeForSpeech } from './speech.js';

export const TV_MIN_ANNOUNCEMENT_MS = 4_000;
export const TV_STAGE_EXPANSION_MS = 5_000;
export const TV_MAX_HISTORY_ITEMS = 6;

function normalizeFold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Builds the canonical display and spoken label for a **Mesa** on the TV,
 * avoiding duplicated prefixes such as `"Consultório Consultório 04"`.
 */
export function formatTvMesaLabel(
  item: Pick<TvChamadaItem, 'mesa_nome' | 'rotulo_mesa'>,
): string {
  const mesa = item.mesa_nome.trim();
  const rotulo = item.rotulo_mesa.trim();
  if (!rotulo) {
    return mesa;
  }
  if (!mesa) {
    return rotulo;
  }
  const mesaNorm = normalizeFold(mesa);
  const rotuloNorm = normalizeFold(rotulo);
  if (mesaNorm === rotuloNorm || mesaNorm.startsWith(`${rotuloNorm} `)) {
    return mesa;
  }
  return `${rotulo} ${mesa}`;
}

export function getTvMesaKey(
  item: Pick<TvChamadaItem, 'mesa_nome' | 'rotulo_mesa'>,
): string {
  return `${normalizeFold(item.rotulo_mesa)}::${normalizeFold(item.mesa_nome)}`;
}

/**
 * Promotes a called or recalled **Senha** to the top of the TV history list,
 * removing any previous entry for the same `passagem_id` so recalls never duplicate.
 */
export function promoteTvHistoryItem(
  history: readonly TvChamadaItem[],
  item: TvChamadaItem,
  maxItems = TV_MAX_HISTORY_ITEMS,
): TvChamadaItem[] {
  const filtered = history.filter((entry) => entry.passagem_id !== item.passagem_id);
  return [item, ...filtered].slice(0, maxItems);
}

/**
 * Formats the announcement sentence for `Web Speech API` in the active TV locale
 * (`en`, `pt-BR`, `es`, `zh-CN`). Under `modoPrivacidadeLgpd = true`, omits queue
 * and destination names completely in every language.
 */
export function buildTvSpeechText(
  item: TvChamadaItem,
  modoPrivacidadeLgpd: boolean,
  locale: QFlowLocale = 'pt-BR',
): string {
  const codigoFalado = formatTicketCodeForSpeech(item.codigo, locale);
  const mesaLabel = formatTvMesaLabel(item);
  const destino = item.destino_nome?.trim();
  const includeDestino =
    !modoPrivacidadeLgpd &&
    Boolean(destino) &&
    normalizeFold(destino!) !== normalizeFold(mesaLabel);

  switch (locale) {
    case 'en':
      return includeDestino
        ? `Ticket ${codigoFalado}, ${mesaLabel}, ${destino}.`
        : `Ticket ${codigoFalado}, ${mesaLabel}.`;
    case 'es':
      return includeDestino
        ? `Turno ${codigoFalado}, ${mesaLabel}, ${destino}.`
        : `Turno ${codigoFalado}, ${mesaLabel}.`;
    case 'zh-CN':
      return includeDestino
        ? `号码 ${codigoFalado}，${mesaLabel}，${destino}。`
        : `号码 ${codigoFalado}，${mesaLabel}。`;
    case 'pt-BR':
    default:
      return includeDestino
        ? `Senha ${codigoFalado}, ${mesaLabel}, ${destino}.`
        : `Senha ${codigoFalado}, ${mesaLabel}.`;
  }
}

export interface TvAnnouncementEntry {
  item: TvChamadaItem;
  recalled: boolean;
}

export interface TvAnnouncementQueueOptions {
  minDisplayMs?: number;
  expansionMs?: number;
  nowFn?: () => number;
  onActivate: (entry: TvAnnouncementEntry) => void;
  onExpansionChange?: (expanded: boolean) => void;
  runAudioSequence: (item: TvChamadaItem) => Promise<void>;
}

export interface TvAnnouncementQueue {
  seedActivePassagens: (passagemIds: Iterable<string>) => void;
  enqueue: (item: TvChamadaItem, options?: { recalled?: boolean }) => void;
  markPassagemNotInService: (passagemId: string) => void;
  clear: () => void;
  dispose: () => void;
  getPendingCount: () => number;
}

/**
 * Local FIFO announcement queue for TV de Salão:
 * - Minimum 4s per call (or until audio/speech completes, whichever is longer)
 * - Caps pending calls at 1 per **Mesa** (newer call from the same Mesa supersedes pending one)
 * - Discards pending calls whose **Passagem** leaves `em_atendimento` before playback
 * - Holds the stage expansion overlay for ~5s after activation
 */
export function createTvAnnouncementQueue(
  options: TvAnnouncementQueueOptions,
): TvAnnouncementQueue {
  const minDisplayMs = options.minDisplayMs ?? TV_MIN_ANNOUNCEMENT_MS;
  const expansionMs = options.expansionMs ?? TV_STAGE_EXPANSION_MS;
  const nowFn = options.nowFn ?? (() => Date.now());

  const activePassagemIds = new Set<string>();
  let pending: TvAnnouncementEntry[] = [];
  let activeEntry: TvAnnouncementEntry | null = null;
  let activeRunToken = 0;
  let minDisplayTimer: ReturnType<typeof setTimeout> | null = null;
  let expansionTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearTimers = () => {
    if (minDisplayTimer !== null) {
      clearTimeout(minDisplayTimer);
      minDisplayTimer = null;
    }
    if (expansionTimer !== null) {
      clearTimeout(expansionTimer);
      expansionTimer = null;
    }
  };

  const clearExpansionTimer = () => {
    if (expansionTimer !== null) {
      clearTimeout(expansionTimer);
      expansionTimer = null;
    }
  };

  const waitMinimumSlot = (): Promise<void> =>
    new Promise((resolve) => {
      minDisplayTimer = setTimeout(() => {
        minDisplayTimer = null;
        resolve();
      }, minDisplayMs);
    });

  const safeRunAudio = async (item: TvChamadaItem): Promise<void> => {
    try {
      await options.runAudioSequence(item);
    } catch {
      // Never stall FIFO queue on audio/speech exceptions
    }
  };

  const popNextValidPending = (): TvAnnouncementEntry | null => {
    while (pending.length > 0) {
      const next = pending.shift()!;
      if (activePassagemIds.has(next.item.passagem_id)) {
        return next;
      }
    }
    return null;
  };

  const startEntry = (entry: TvAnnouncementEntry) => {
    if (disposed) {
      return;
    }
    clearExpansionTimer();
    if (minDisplayTimer !== null) {
      clearTimeout(minDisplayTimer);
      minDisplayTimer = null;
    }

    const token = ++activeRunToken;
    activeEntry = entry;
    const startedAt = nowFn();

    options.onActivate(entry);
    options.onExpansionChange?.(true);

    void Promise.all([waitMinimumSlot(), safeRunAudio(entry.item)]).then(() => {
      if (disposed || token !== activeRunToken) {
        return;
      }

      const next = popNextValidPending();
      if (next) {
        startEntry(next);
        return;
      }

      activeEntry = null;
      const elapsed = Math.max(0, nowFn() - startedAt);
      const remainingExpansion = Math.max(0, expansionMs - elapsed);
      if (remainingExpansion === 0) {
        options.onExpansionChange?.(false);
        return;
      }

      expansionTimer = setTimeout(() => {
        expansionTimer = null;
        if (!disposed && activeEntry === null) {
          options.onExpansionChange?.(false);
        }
      }, remainingExpansion);
    });
  };

  const seedActivePassagens = (passagemIds: Iterable<string>) => {
    activePassagemIds.clear();
    for (const id of passagemIds) {
      activePassagemIds.add(id);
    }
    pending = pending.filter((entry) =>
      activePassagemIds.has(entry.item.passagem_id),
    );
  };

  const enqueue = (item: TvChamadaItem, enqueueOptions?: { recalled?: boolean }) => {
    if (disposed) {
      return;
    }
    const entry: TvAnnouncementEntry = {
      item,
      recalled: Boolean(enqueueOptions?.recalled),
    };
    activePassagemIds.add(item.passagem_id);

    if (activeEntry === null) {
      startEntry(entry);
      return;
    }

    const existingSameIndex = pending.findIndex(
      (p) => p.item.passagem_id === item.passagem_id,
    );
    if (existingSameIndex >= 0) {
      pending[existingSameIndex] = entry;
      return;
    }

    const mesaKey = getTvMesaKey(item);
    pending = pending.filter((p) => getTvMesaKey(p.item) !== mesaKey);
    pending.push(entry);
  };

  const markPassagemNotInService = (passagemId: string) => {
    activePassagemIds.delete(passagemId);
    pending = pending.filter((p) => p.item.passagem_id !== passagemId);
  };

  const clear = () => {
    activeRunToken += 1;
    clearTimers();
    activeEntry = null;
    pending = [];
    activePassagemIds.clear();
    options.onExpansionChange?.(false);
  };

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    activeRunToken += 1;
    clearTimers();
    activeEntry = null;
    pending = [];
    activePassagemIds.clear();
  };

  return {
    seedActivePassagens,
    enqueue,
    markPassagemNotInService,
    clear,
    dispose,
    getPendingCount: () => pending.length,
  };
}
