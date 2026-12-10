/**
 * Protótipo UI descartável — Visão 3: Modo TV de Salão (/tv)
 * Três variantes estruturalmente distintas alternáveis por ?variant=A|B|C:
 *   A: Palco lateral 65/35
 *   B: Monólito esquerdo + trilho
 *   C: Placar arquitetural suíço
 */

import {
  NICHE_CATALOGS,
  TvAnnouncementQueue,
  TvAudioEngine,
  buildAnnouncementSpeech,
  parseMediaSource,
  projectPublicCall,
  upsertHistoryCall,
} from './engine.js';

const VARIANTS = [
  { key: 'A', name: 'Palco lateral 65/35' },
  { key: 'B', name: 'Monólito esquerdo + trilho' },
  { key: 'C', name: 'Placar arquitetural suíço' },
];

const ICONS = {
  tv: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="15" x="2" y="7" rx="2" ry="2"/><polyline points="17 2 12 7 7 2"/></svg>',
  maximize: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>',
  moon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  sun: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
  volume2: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
  volumeX: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/></svg>',
  arrowLeft: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  arrowRight: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  sliders: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>',
  shield: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>',
};

function renderBrandMark() {
  return `
    <span class="qf-brand">
      <svg class="qf-brand-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <rect x="2" y="2" width="28" height="28" rx="8" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-width="2"/>
        <path d="M10 16h12M17 11l5 5-5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <span class="qf-brand-wordmark">QFlow</span>
    </span>
  `;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getVariantFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const v = (params.get('variant') || 'A').toUpperCase();
  return VARIANTS.some((item) => item.key === v) ? v : 'A';
}

function formatClockParts(date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const dateLabel = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  }).format(date);
  return { time: `${hh}:${mm}`, timeFull: `${hh}:${mm}:${ss}`, dateLabel };
}

/* ==========================================================================
   Estado central em memória do protótipo (sem persistência)
   ========================================================================== */
const initialCatalog = NICHE_CATALOGS.saude;

const state = {
  variant: getVariantFromUrl(),
  theme: 'dark',
  midiaTvRequested: true,
  mediaUrl: 'preset:image',
  mediaFailed: false,
  nicheKey: 'saude',
  lgpdEnabled: initialCatalog.defaultLgpd,
  operationalStatus: 'operando', // 'operando' | 'pre_chamada' | 'encerrado'
  history: [...initialCatalog.seedHistory],
  spotlightActive: false,
  spotlightCall: null,
  seqCounter: 43,
  drawerOpen: false,
  localBarVisible: false,
  serverNowOffsetMs: 0,
  audioState: {
    muted: false,
    voiceEnabled: true,
    autoplayBlocked: false,
    duckLevel: 100,
    lastSpeechText: buildAnnouncementSpeech(initialCatalog.seedHistory[0], initialCatalog.defaultLgpd),
  },
  queueState: {
    pendingCount: 0,
    pendingCodes: [],
    activeCode: null,
    lastDiscarded: null,
  },
};

const activePassagens = new Map(state.history.map((item) => [item.passagemId, item.estado]));
let spotlightTimer = null;
let localBarHideTimer = null;

const audioEngine = new TvAudioEngine({
  onStateChange(nextAudioState) {
    state.audioState = nextAudioState;
    renderOverlay();
    renderLocalBar();
    renderProtoDock();
  },
});

const announcementQueue = new TvAnnouncementQueue({
  minDurationMs: 4000,
  highlightDurationMs: 5000,
  isPassagemActive: (passagemId) => activePassagens.get(passagemId) === 'em_atendimento',
  onQueueChange(nextQueueState) {
    state.queueState = nextQueueState;
    renderProtoDock();
  },
  async onDispatch(call, highlightDurationMs) {
    state.operationalStatus = 'operando';
    state.history = upsertHistoryCall(state.history, call);
    state.spotlightCall = call;
    state.spotlightActive = true;
    renderTvStage();
    renderProtoDock();

    clearTimeout(spotlightTimer);
    spotlightTimer = setTimeout(() => {
      state.spotlightActive = false;
      renderTvStage();
    }, highlightDurationMs);

    const speechText = buildAnnouncementSpeech(call, state.lgpdEnabled);
    await audioEngine.announce(speechText);
  },
});

function isMediaEffective() {
  if (!state.midiaTvRequested) return false;
  if (state.operationalStatus === 'encerrado') return false;
  if (state.mediaFailed) return false;
  const parsed = parseMediaSource(state.mediaUrl, NICHE_CATALOGS[state.nicheKey].defaultMediaAsset);
  return parsed.kind !== 'empty';
}

function getSafeCurrentAndHistory(maxHistoryRows) {
  if (state.operationalStatus !== 'operando' || state.history.length === 0) {
    return { current: null, recent: [] };
  }
  const current = projectPublicCall(state.history[0], state.lgpdEnabled);
  const recent = state.history
    .slice(1, 1 + maxHistoryRows)
    .map((item) => projectPublicCall(item, state.lgpdEnabled));
  return { current, recent };
}

/* ==========================================================================
   Renderização de mídia (Imagem padrão / Vídeo HTML5 / YouTube) com fallback
   ========================================================================== */
function renderMediaSlot(catalog) {
  const parsed = parseMediaSource(state.mediaUrl, catalog.defaultMediaAsset);
  if (parsed.kind === 'video') {
    return `
      <div class="media-frame">
        <video
          id="tv-media-video"
          src="${escapeHtml(parsed.src)}"
          crossorigin="anonymous"
          autoplay
          loop
          playsinline
        ></video>
      </div>
    `;
  }
  if (parsed.kind === 'youtube') {
    const embedUrl = `https://www.youtube.com/embed/${encodeURIComponent(parsed.videoId)}?autoplay=1&mute=1&loop=1&playlist=${encodeURIComponent(parsed.videoId)}&controls=0&enablejsapi=1`;
    return `
      <div class="media-frame">
        <iframe
          id="tv-media-yt"
          src="${embedUrl}"
          title="Mídia institucional"
          allow="autoplay; encrypted-media"
        ></iframe>
      </div>
    `;
  }
  return `
    <div class="media-frame">
      <img src="${escapeHtml(catalog.defaultMediaAsset)}" alt="Ambiente institucional da unidade" />
      <div class="media-caption-bar">${escapeHtml(catalog.defaultMediaCaption)}</div>
    </div>
  `;
}

function wireMediaFallbackAndAudio() {
  const video = document.getElementById('tv-media-video');
  if (video) {
    audioEngine.attachVideoElement(video);
    video.addEventListener(
      'error',
      () => {
        // Fallback automático silencioso para Modo Tela Cheia sem exibir erro ao público
        state.mediaFailed = true;
        renderTvStage();
        renderLocalBar();
        renderProtoDock();
      },
      { once: true }
    );
  }
  const img = document.querySelector('#tv-root .media-frame img');
  if (img) {
    img.addEventListener(
      'error',
      () => {
        state.mediaFailed = true;
        renderTvStage();
        renderLocalBar();
        renderProtoDock();
      },
      { once: true }
    );
  }
}

/* ==========================================================================
   Renderizador Variante A: Palco Lateral 65/35
   ========================================================================== */
function renderVariantA(ctx) {
  const { catalog, mediaActive, clock, current, recent, spotlight } = ctx;
  const maxRows = mediaActive ? 4 : 5;
  const rows = recent.slice(0, maxRows);

  const renderPrimaryContent = () => {
    if (mediaActive) {
      return `
        ${renderMediaSlot(catalog)}
        <div class="va-transient-spotlight ${spotlight ? 'is-active' : ''}" data-swatch="${escapeHtml((spotlight || current)?.swatch || 'cobalt')}">
          ${
            spotlight
              ? `
                <h2 class="va-ticket-huge ticket-code">${escapeHtml(spotlight.codigo)}</h2>
                <p class="va-desk-huge">${escapeHtml(spotlight.mesaLabel)}</p>
                ${spotlight.callCount > 1 ? `<p class="va-secondary-line">${spotlight.callCount}ª chamada</p>` : ''}
                ${spotlight.secondaryLabel ? `<p class="va-secondary-line">${escapeHtml(spotlight.secondaryLabel)}</p>` : ''}
              `
              : ''
          }
        </div>
      `;
    }

    if (!current) {
      const heading =
        state.operationalStatus === 'encerrado'
          ? 'Atendimento encerrado'
          : 'Aguardando próxima chamada';
      const detail =
        state.operationalStatus === 'encerrado'
          ? 'O expediente desta unidade foi concluído. Agradecemos a sua visita.'
          : 'Acompanhe o painel. Sua senha será exibida e anunciada aqui assim que chamada.';
      return `
        <div class="calm-empty-state">
          <h2>${heading}</h2>
          <p>${detail}</p>
        </div>
      `;
    }

    return `
      <div class="va-fullscreen-current" data-swatch="${escapeHtml(current.swatch)}">
        <h2 class="va-ticket-huge ticket-code">${escapeHtml(current.codigo)}</h2>
        <p class="va-desk-huge">${escapeHtml(current.mesaLabel)}</p>
        ${current.callCount > 1 ? `<p class="va-secondary-line">${current.callCount}ª chamada</p>` : ''}
        ${current.secondaryLabel ? `<p class="va-secondary-line">${escapeHtml(current.secondaryLabel)}</p>` : ''}
      </div>
    `;
  };

  return `
    <div class="va-shell">
      <header class="va-header">
        <div class="va-unit-group">
          ${renderBrandMark()}
          <h1 class="va-unit-name">${escapeHtml(catalog.unidadeNome)}</h1>
        </div>
        <div class="va-clock-group">
          <span class="va-date">${escapeHtml(clock.dateLabel)}</span>
          <span class="va-clock tabular">${escapeHtml(clock.time)}</span>
        </div>
      </header>

      <section class="va-stage" aria-label="Painel de chamadas">
        <div class="va-primary-pane">
          ${renderPrimaryContent()}
        </div>

        <aside class="va-sidebar" aria-label="Chamada atual e últimas chamadas">
          ${
            mediaActive && current
              ? `
                <div class="va-sidebar-current" data-swatch="${escapeHtml(current.swatch)}">
                  <p class="va-sidebar-code ticket-code">${escapeHtml(current.codigo)}</p>
                  <p class="va-sidebar-desk">${escapeHtml(current.mesaLabel)}</p>
                  ${current.callCount > 1 ? `<p class="va-row-sub">${current.callCount}ª chamada</p>` : ''}
                  ${current.secondaryLabel ? `<p class="va-row-sub">${escapeHtml(current.secondaryLabel)}</p>` : ''}
                </div>
              `
              : ''
          }
          <h2 class="va-history-heading">Últimas chamadas</h2>
          ${
            rows.length > 0
              ? `
                <ul class="va-history-list">
                  ${rows
                    .map(
                      (item) => `
                        <li class="va-history-row" data-swatch="${escapeHtml(item.swatch)}">
                          <span class="va-stripe" aria-hidden="true"></span>
                          <div class="va-row-main">
                            <div class="va-row-top">
                              <span class="va-row-code ticket-code">${escapeHtml(item.codigo)}</span>
                              <span class="va-row-desk">${escapeHtml(item.mesaLabel)}</span>
                            </div>
                            ${item.secondaryLabel ? `<span class="va-row-sub">${escapeHtml(item.secondaryLabel)}</span>` : ''}
                          </div>
                          <span class="va-row-time tabular">${escapeHtml(item.calledAt)}</span>
                        </li>
                      `
                    )
                    .join('')}
                </ul>
              `
              : `<p class="va-row-sub">Nenhuma chamada anterior registrada neste momento.</p>`
          }
        </aside>
      </section>
    </div>
  `;
}

/* ==========================================================================
   Renderizador Variante B: Monólito Esquerdo + Trilho Horizontal Inferior
   ========================================================================== */
function renderVariantB(ctx) {
  const { catalog, mediaActive, clock, current, recent, spotlight } = ctx;
  const activeSwatch = (spotlight || current)?.swatch || 'slate';
  const rows = recent.slice(0, mediaActive ? 4 : 5);

  const monolithCenter = current
    ? `
      <div class="vb-monolith-center">
        ${current.callCount > 1 ? `<p class="vb-call-ordinal">${current.callCount}ª chamada</p>` : ''}
        <h1 class="vb-code-display ticket-code">${escapeHtml(current.codigo)}</h1>
        <p class="vb-desk-display">${escapeHtml(current.mesaLabel)}</p>
        ${current.secondaryLabel ? `<p class="vb-sub-display">${escapeHtml(current.secondaryLabel)}</p>` : ''}
      </div>
    `
    : `
      <div class="vb-monolith-center">
        <h1 class="vb-desk-display">${state.operationalStatus === 'encerrado' ? 'Atendimento encerrado' : 'Aguardando próxima chamada'}</h1>
        <p class="vb-sub-display">${
          state.operationalStatus === 'encerrado'
            ? 'Expediente concluído.'
            : 'Fique atento ao painel de chamadas.'
        }</p>
      </div>
    `;

  const rightSide = mediaActive
    ? `
      <div class="vb-right-column">
        <div class="vb-media-stage">
          ${renderMediaSlot(catalog)}
          <div class="vb-curtain ${spotlight ? 'is-active' : ''}" data-swatch="${escapeHtml(activeSwatch)}">
            ${
              spotlight
                ? `
                  <h2 class="va-ticket-huge ticket-code">${escapeHtml(spotlight.codigo)}</h2>
                  <p class="va-desk-huge">${escapeHtml(spotlight.mesaLabel)}</p>
                  ${spotlight.callCount > 1 ? `<p class="va-secondary-line">${spotlight.callCount}ª chamada</p>` : ''}
                  ${spotlight.secondaryLabel ? `<p class="va-secondary-line">${escapeHtml(spotlight.secondaryLabel)}</p>` : ''}
                `
                : ''
            }
          </div>
        </div>
        <section class="vb-rail" aria-label="Últimas 4 chamadas">
          ${rows
            .map(
              (item) => `
                <article class="vb-rail-slot" data-swatch="${escapeHtml(item.swatch)}">
                  <div class="vb-rail-top">
                    <span class="vb-rail-code ticket-code">${escapeHtml(item.codigo)}</span>
                    <span class="vb-rail-time tabular">${escapeHtml(item.calledAt)}</span>
                  </div>
                  <span class="vb-rail-desk">${escapeHtml(item.mesaLabel)}</span>
                  ${item.secondaryLabel ? `<span class="vb-rail-sub">${escapeHtml(item.secondaryLabel)}</span>` : ''}
                </article>
              `
            )
            .join('')}
        </section>
      </div>
    `
    : `
      <section class="vb-fullscreen-list" aria-label="Últimas 5 chamadas">
        <h2>Últimas chamadas</h2>
        <ul class="va-history-list">
          ${rows
            .map(
              (item) => `
                <li class="va-history-row" data-swatch="${escapeHtml(item.swatch)}">
                  <span class="va-stripe" aria-hidden="true"></span>
                  <div class="va-row-main">
                    <div class="va-row-top">
                      <span class="va-row-code ticket-code">${escapeHtml(item.codigo)}</span>
                      <span class="va-row-desk">${escapeHtml(item.mesaLabel)}</span>
                    </div>
                    ${item.secondaryLabel ? `<span class="va-row-sub">${escapeHtml(item.secondaryLabel)}</span>` : ''}
                  </div>
                  <span class="va-row-time tabular">${escapeHtml(item.calledAt)}</span>
                </li>
              `
            )
            .join('')}
        </ul>
      </section>
    `;

  return `
    <div class="vb-shell ${mediaActive ? '' : 'is-fullscreen-mode'}">
      <aside class="vb-monolith" data-swatch="${escapeHtml(activeSwatch)}" aria-label="Chamada em destaque">
        <div class="vb-monolith-top">
          ${renderBrandMark()}
          <p class="vb-unit-title">${escapeHtml(catalog.unidadeNome)}</p>
        </div>
        ${monolithCenter}
        <footer class="vb-monolith-footer">
          <span class="va-date">${escapeHtml(clock.dateLabel)}</span>
          <span class="vb-clock-big tabular">${escapeHtml(clock.time)}</span>
        </footer>
      </aside>
      ${rightSide}
    </div>
  `;
}

/* ==========================================================================
   Renderizador Variante C: Placar Arquitetural Suíço
   ========================================================================== */
function renderVariantC(ctx) {
  const { catalog, mediaActive, clock, current, recent, spotlight } = ctx;
  const activeSwatch = (spotlight || current)?.swatch || 'slate';

  if (!mediaActive) {
    const rows5 = recent.slice(0, 5);
    return `
      <div class="vc-fullscreen-shell">
        <section class="vc-fullscreen-hero" data-swatch="${escapeHtml(activeSwatch)}">
          <div class="vc-fullscreen-toprow">
            <div class="va-unit-group">
              ${renderBrandMark()}
              <span class="vc-banner-unit">${escapeHtml(catalog.unidadeNome)}</span>
            </div>
            <div class="va-clock-group">
              <span class="va-date">${escapeHtml(clock.dateLabel)}</span>
              <span class="vc-banner-clock tabular">${escapeHtml(clock.time)}</span>
            </div>
          </div>

          ${
            current
              ? `
                <div class="vc-fullscreen-main">
                  <h1 class="va-ticket-huge ticket-code">${escapeHtml(current.codigo)}</h1>
                  <div>
                    <p class="va-desk-huge">${escapeHtml(current.mesaLabel)}</p>
                    ${current.callCount > 1 ? `<p class="va-secondary-line">${current.callCount}ª chamada</p>` : ''}
                    ${current.secondaryLabel ? `<p class="va-secondary-line">${escapeHtml(current.secondaryLabel)}</p>` : ''}
                  </div>
                </div>
              `
              : `
                <div class="calm-empty-state" style="padding:0;">
                  <h2>${state.operationalStatus === 'encerrado' ? 'Atendimento encerrado' : 'Aguardando próxima chamada'}</h2>
                  <p>${state.operationalStatus === 'encerrado' ? 'O expediente foi encerrado.' : 'Acompanhe sua senha neste painel.'}</p>
                </div>
              `
          }
        </section>

        <section class="vc-fullscreen-5grid" aria-label="Últimas 5 chamadas">
          ${rows5
            .map(
              (item) => `
                <article class="vc-grid-slot" data-swatch="${escapeHtml(item.swatch)}">
                  <div class="vb-rail-top">
                    <span class="vb-rail-code ticket-code">${escapeHtml(item.codigo)}</span>
                    <span class="vb-rail-time tabular">${escapeHtml(item.calledAt)}</span>
                  </div>
                  <div>
                    <p class="vb-rail-desk" style="margin:0;">${escapeHtml(item.mesaLabel)}</p>
                    ${item.secondaryLabel ? `<p class="vb-rail-sub" style="margin:4px 0 0;">${escapeHtml(item.secondaryLabel)}</p>` : ''}
                  </div>
                </article>
              `
            )
            .join('')}
        </section>
      </div>
    `;
  }

  const rows4 = recent.slice(0, 4);
  return `
    <div class="vc-shell">
      <div class="vc-top-grid">
        <div class="vc-media-cell">
          ${renderMediaSlot(catalog)}
          <div class="vc-spotlight-sheet ${spotlight ? 'is-active' : ''}" data-swatch="${escapeHtml(activeSwatch)}">
            ${
              spotlight
                ? `
                  <h2 class="va-ticket-huge ticket-code">${escapeHtml(spotlight.codigo)}</h2>
                  <p class="va-desk-huge">${escapeHtml(spotlight.mesaLabel)}</p>
                  ${spotlight.callCount > 1 ? `<p class="va-secondary-line">${spotlight.callCount}ª chamada</p>` : ''}
                  ${spotlight.secondaryLabel ? `<p class="va-secondary-line">${escapeHtml(spotlight.secondaryLabel)}</p>` : ''}
                `
                : ''
            }
          </div>
        </div>

        <aside class="vc-history-cell" aria-label="Últimas 4 chamadas">
          <div class="vc-history-header">
            <h2>Últimas chamadas</h2>
            ${renderBrandMark()}
          </div>
          <ul class="va-history-list">
            ${rows4
              .map(
                (item) => `
                  <li class="va-history-row" data-swatch="${escapeHtml(item.swatch)}">
                    <span class="va-stripe" aria-hidden="true"></span>
                    <div class="va-row-main">
                      <div class="va-row-top">
                        <span class="va-row-code ticket-code">${escapeHtml(item.codigo)}</span>
                        <span class="va-row-desk">${escapeHtml(item.mesaLabel)}</span>
                      </div>
                      ${item.secondaryLabel ? `<span class="va-row-sub">${escapeHtml(item.secondaryLabel)}</span>` : ''}
                    </div>
                    <span class="va-row-time tabular">${escapeHtml(item.calledAt)}</span>
                  </li>
                `
              )
              .join('')}
          </ul>
        </aside>
      </div>

      <footer class="vc-bottom-banner" data-swatch="${escapeHtml(activeSwatch)}" aria-label="Senha atual em atendimento">
        ${
          current
            ? `
              <div class="vc-banner-code-wrap">
                <span class="vc-banner-stripe" aria-hidden="true"></span>
                <h1 class="vc-banner-code ticket-code">${escapeHtml(current.codigo)}</h1>
              </div>
              <div class="vc-banner-center">
                <p class="vc-banner-desk">${escapeHtml(current.mesaLabel)}</p>
                ${
                  current.callCount > 1 || current.secondaryLabel
                    ? `<p class="vc-banner-sub">${[current.callCount > 1 ? `${current.callCount}ª chamada` : '', current.secondaryLabel || ''].filter(Boolean).join(' · ')}</p>`
                    : ''
                }
              </div>
            `
            : `
              <div class="vc-banner-code-wrap">
                <span class="vc-banner-stripe" aria-hidden="true"></span>
                <h1 class="vc-banner-desk">${state.operationalStatus === 'encerrado' ? 'Atendimento encerrado' : 'Aguardando próxima chamada'}</h1>
              </div>
              <div></div>
            `
        }
        <div class="vc-banner-meta">
          <span class="vc-banner-clock tabular">${escapeHtml(clock.time)}</span>
          <span class="vc-banner-unit">${escapeHtml(catalog.unidadeNome)}</span>
        </div>
      </footer>
    </div>
  `;
}

/* ==========================================================================
   Orquestração de renderização e controles
   ========================================================================== */
function renderTvStage() {
  const root = document.getElementById('tv-root');
  if (!root) return;

  document.documentElement.setAttribute('data-theme', state.theme);
  const catalog = NICHE_CATALOGS[state.nicheKey];
  const mediaActive = isMediaEffective();
  const clock = formatClockParts(new Date(Date.now() + state.serverNowOffsetMs));
  const { current, recent } = getSafeCurrentAndHistory(mediaActive ? 4 : 5);
  const spotlight =
    state.spotlightActive && state.spotlightCall
      ? projectPublicCall(state.spotlightCall, state.lgpdEnabled)
      : null;

  const ctx = { catalog, mediaActive, clock, current, recent, spotlight };

  if (state.variant === 'A') {
    root.innerHTML = renderVariantA(ctx);
  } else if (state.variant === 'B') {
    root.innerHTML = renderVariantB(ctx);
  } else {
    root.innerHTML = renderVariantC(ctx);
  }

  wireMediaFallbackAndAudio();
}

function renderLocalBar() {
  const bar = document.getElementById('tv-local-bar');
  if (!bar) return;

  bar.classList.toggle('is-visible', state.localBarVisible);
  const mediaEffective = isMediaEffective();

  bar.innerHTML = `
    <div class="segmented-group" role="group" aria-label="Modo de exibição">
      <button type="button" class="segmented-btn" data-action="mode-media" aria-pressed="${mediaEffective ? 'true' : 'false'}">
        ${ICONS.tv}<span>Modo mídia</span>
      </button>
      <button type="button" class="segmented-btn" data-action="mode-fullscreen" aria-pressed="${!mediaEffective ? 'true' : 'false'}">
        ${ICONS.maximize}<span>Tela cheia</span>
      </button>
    </div>

    <div class="segmented-group" role="group" aria-label="Polaridade da tela">
      <button type="button" class="segmented-btn" data-action="theme-dark" aria-pressed="${state.theme === 'dark' ? 'true' : 'false'}">
        ${ICONS.moon}<span>Escuro</span>
      </button>
      <button type="button" class="segmented-btn" data-action="theme-light" aria-pressed="${state.theme === 'light' ? 'true' : 'false'}">
        ${ICONS.sun}<span>Claro</span>
      </button>
    </div>

    <button type="button" class="bar-action-btn" data-action="test-audio">
      ${ICONS.volume2}<span>Testar áudio</span>
    </button>

    <button type="button" class="bar-action-btn" data-action="toggle-mute" aria-pressed="${state.audioState.muted ? 'true' : 'false'}">
      ${state.audioState.muted ? ICONS.volumeX : ICONS.volume2}
      <span>${state.audioState.muted ? 'Áudio silenciado' : 'Silenciar'}</span>
    </button>
  `;
}

function renderOverlay() {
  const overlay = document.getElementById('autoplay-overlay');
  if (!overlay) return;

  if (!state.audioState.autoplayBlocked) {
    overlay.hidden = true;
    overlay.innerHTML = '';
    return;
  }

  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="autoplay-card" role="dialog" aria-modal="true" aria-labelledby="autoplay-title">
      <h2 id="autoplay-title">Ativar som e voz da TV</h2>
      <p>O navegador bloqueou a reprodução automática de áudio. Toque uma vez abaixo para liberar a campainha e os anúncios em português.</p>
      <button type="button" class="autoplay-cta" data-action="unlock-autoplay">
        ${ICONS.volume2}<span>Clique ou toque na tela para ativar o áudio da TV</span>
      </button>
    </div>
  `;
}

function renderProtoDock() {
  const dock = document.getElementById('proto-dock');
  if (!dock) return;

  const currentMeta = VARIANTS.find((v) => v.key === state.variant) || VARIANTS[0];
  const mediaEffective = isMediaEffective();
  const parsed = parseMediaSource(state.mediaUrl, NICHE_CATALOGS[state.nicheKey].defaultMediaAsset);

  dock.innerHTML = `
    <section class="proto-drawer ${state.drawerOpen ? 'is-open' : ''}" aria-label="Simulador de eventos e estado do protótipo">
      <div>
        <h3 class="proto-section-title">Simular eventos da TV</h3>
        <div class="proto-controls-grid">
          <button type="button" class="proto-sim-btn is-primary" data-sim="new-call">Nova chamada</button>
          <button type="button" class="proto-sim-btn" data-sim="burst-3">Rajada 3 mesas (FIFO)</button>
          <button type="button" class="proto-sim-btn" data-sim="recall">Rechamar atual</button>
          <button type="button" class="proto-sim-btn" data-sim="discard-stale">Simular descarte obsoleto</button>
          <button type="button" class="proto-sim-btn" data-sim="media-fail">Simular falha de mídia</button>
          <button type="button" class="proto-sim-btn" data-sim="force-autoplay-block">Simular bloqueio autoplay</button>
        </div>

        <div class="proto-field-row">
          <label for="sim-niche" class="proto-state-key">Nicho:</label>
          <select id="sim-niche" class="proto-select" data-sim-select="niche">
            <option value="saude" ${state.nicheKey === 'saude' ? 'selected' : ''}>Saúde (Clínica / Lab)</option>
            <option value="varejo" ${state.nicheKey === 'varejo' ? 'selected' : ''}>Varejo e Autopeças</option>
          </select>

          <label for="sim-status" class="proto-state-key">Expediente:</label>
          <select id="sim-status" class="proto-select" data-sim-select="status">
            <option value="operando" ${state.operationalStatus === 'operando' ? 'selected' : ''}>Operando</option>
            <option value="pre_chamada" ${state.operationalStatus === 'pre_chamada' ? 'selected' : ''}>Pré-chamada</option>
            <option value="encerrado" ${state.operationalStatus === 'encerrado' ? 'selected' : ''}>Recepção encerrada</option>
          </select>
        </div>

        <div class="proto-field-row">
          <button type="button" class="proto-sim-btn" data-sim="toggle-lgpd">
            ${ICONS.shield}<span>Privacidade LGPD: ${state.lgpdEnabled ? 'Ativa' : 'Desligada'}</span>
          </button>
          <button type="button" class="proto-sim-btn" data-sim="toggle-voice">
            <span>Voz pt-BR: ${state.audioState.voiceEnabled ? 'Ativa' : 'Apenas campainha'}</span>
          </button>
        </div>

        <div class="proto-field-row">
          <input
            id="sim-media-url"
            class="proto-input"
            type="text"
            value="${escapeHtml(state.mediaUrl)}"
            placeholder="URL MP4/WebM, YouTube ou preset:image"
            aria-label="URL de mídia institucional"
          />
          <button type="button" class="proto-sim-btn" data-sim="apply-media">Aplicar mídia</button>
          <button type="button" class="proto-sim-btn" data-sim="reset-media">Restaurar imagem</button>
        </div>
      </div>

      <div>
        <h3 class="proto-section-title">Estado ao vivo</h3>
        <div class="proto-state-box">
          <div class="proto-state-row">
            <span class="proto-state-key">Variante ativa</span>
            <span class="proto-state-val">${currentMeta.key} (${escapeHtml(currentMeta.name)})</span>
          </div>
          <div class="proto-state-row">
            <span class="proto-state-key">Palco efetivo</span>
            <span class="proto-state-val">${mediaEffective ? `65/35 Mídia (${parsed.kind})` : 'Tela cheia (65/35 Senha)'}${state.mediaFailed ? ' · fallback ativo' : ''}</span>
          </div>
          <div class="proto-state-row">
            <span class="proto-state-key">Privacidade LGPD</span>
            <span class="proto-state-val">${state.lgpdEnabled ? 'Ativa (fila/destino ocultos)' : 'Desligada (destino visível)'}</span>
          </div>
          <div class="proto-state-row">
            <span class="proto-state-key">Ducking / Áudio</span>
            <span class="proto-state-val tabular">Mídia ${state.audioState.duckLevel}% · ${state.audioState.muted ? 'Silenciado' : 'Ativo'}</span>
          </div>
          <div class="proto-state-row">
            <span class="proto-state-key">Fila FIFO</span>
            <span class="proto-state-val tabular">${state.queueState.pendingCount} pendente(s)${state.queueState.activeCode ? ` · Tocando ${state.queueState.activeCode}` : ''}</span>
          </div>
          <div class="proto-state-row">
            <span class="proto-state-key">Último descarte</span>
            <span class="proto-state-val">${escapeHtml(state.queueState.lastDiscarded || 'Nenhum')}</span>
          </div>
          <div class="proto-state-row">
            <span class="proto-state-key">String Web Speech</span>
            <span class="proto-state-val">${escapeHtml(state.audioState.lastSpeechText)}</span>
          </div>
        </div>
      </div>
    </section>

    <div class="proto-pill">
      <button type="button" class="proto-arrow-btn" data-nav="prev" aria-label="Variante anterior">${ICONS.arrowLeft}</button>
      <span class="proto-variant-label">${currentMeta.key} (${escapeHtml(currentMeta.name)})</span>
      <button type="button" class="proto-arrow-btn" data-nav="next" aria-label="Próxima variante">${ICONS.arrowRight}</button>
      <button type="button" class="proto-drawer-toggle" data-action="toggle-drawer" aria-expanded="${state.drawerOpen ? 'true' : 'false'}">
        ${ICONS.sliders}<span>Simular e estado</span>
      </button>
    </div>
  `;
}

function setVariant(nextKey) {
  state.variant = nextKey;
  const url = new URL(window.location.href);
  url.searchParams.set('variant', nextKey);
  window.history.replaceState({}, '', url);
  renderTvStage();
  renderProtoDock();
}

function cycleVariant(delta) {
  const idx = VARIANTS.findIndex((v) => v.key === state.variant);
  const nextIdx = (idx + delta + VARIANTS.length) % VARIANTS.length;
  setVariant(VARIANTS[nextIdx].key);
}

function setLocalBarVisibility(visible) {
  state.localBarVisible = visible;
  const bar = document.getElementById('tv-local-bar');
  if (bar) {
    bar.classList.toggle('is-visible', visible);
  }
}

function revealLocalBarTemporarily() {
  if (!state.localBarVisible) {
    setLocalBarVisibility(true);
  }
  clearTimeout(localBarHideTimer);
  localBarHideTimer = setTimeout(() => {
    setLocalBarVisibility(false);
  }, 5000);
}

/* ==========================================================================
   Simulações operacionais
   ========================================================================== */
function createSimulatedCall(deskIndexOffset = 0) {
  const catalog = NICHE_CATALOGS[state.nicheKey];
  const qIndex = state.seqCounter % catalog.queues.length;
  const dIndex = (state.seqCounter + deskIndexOffset) % catalog.desks.length;
  const queue = catalog.queues[qIndex];
  const desk = catalog.desks[dIndex];
  state.seqCounter += 1;
  const padded = String(state.seqCounter).padStart(3, '0');
  const clock = formatClockParts(new Date(Date.now() + state.serverNowOffsetMs));
  const passagemId = `pas-sim-${Date.now()}-${state.seqCounter}`;
  activePassagens.set(passagemId, 'em_atendimento');

  return {
    passagemId,
    codigo: `${queue.prefix}-${padded}`,
    mesaId: desk.id,
    mesaLabel: desk.label,
    filaNome: queue.name,
    destinoLabel: desk.destino,
    swatch: queue.swatch,
    callCount: 1,
    calledAt: clock.time,
    estado: 'em_atendimento',
  };
}

function handleSimulation(action) {
  if (action === 'new-call') {
    const call = createSimulatedCall(0);
    announcementQueue.enqueue(call);
    return;
  }

  if (action === 'burst-3') {
    // 3 mesas chamando ao mesmo tempo -> entram na fila local FIFO respeitando 4s mínimos
    announcementQueue.enqueue(createSimulatedCall(0));
    announcementQueue.enqueue(createSimulatedCall(1));
    announcementQueue.enqueue(createSimulatedCall(2));
    return;
  }

  if (action === 'recall') {
    const current = state.history[0];
    if (!current) return;
    const clock = formatClockParts(new Date(Date.now() + state.serverNowOffsetMs));
    const recalled = {
      ...current,
      callCount: (current.callCount || 1) + 1,
      calledAt: clock.time,
    };
    announcementQueue.enqueue(recalled);
    return;
  }

  if (action === 'discard-stale') {
    const first = createSimulatedCall(0);
    const stale = createSimulatedCall(1);
    announcementQueue.enqueue(first);
    // Marca a segunda passagem como concluída antes dela ser despachada na fila FIFO
    activePassagens.set(stale.passagemId, 'concluida');
    announcementQueue.enqueue(stale);
    return;
  }

  if (action === 'media-fail') {
    state.mediaFailed = true;
    renderTvStage();
    renderLocalBar();
    renderProtoDock();
    return;
  }

  if (action === 'force-autoplay-block') {
    audioEngine.forceAutoplayBlockForTest();
    return;
  }

  if (action === 'toggle-lgpd') {
    state.lgpdEnabled = !state.lgpdEnabled;
    if (state.history[0]) {
      audioEngine.lastSpeechText = buildAnnouncementSpeech(state.history[0], state.lgpdEnabled);
    }
    renderTvStage();
    renderProtoDock();
    return;
  }

  if (action === 'toggle-voice') {
    audioEngine.setVoiceEnabled(!state.audioState.voiceEnabled);
    renderProtoDock();
    return;
  }

  if (action === 'apply-media') {
    const input = document.getElementById('sim-media-url');
    state.mediaUrl = input ? input.value : '';
    state.mediaFailed = false;
    state.midiaTvRequested = true;
    renderTvStage();
    renderLocalBar();
    renderProtoDock();
    return;
  }

  if (action === 'reset-media') {
    state.mediaUrl = 'preset:image';
    state.mediaFailed = false;
    state.midiaTvRequested = true;
    renderTvStage();
    renderLocalBar();
    renderProtoDock();
  }
}

/* ==========================================================================
   Eventos globais
   ========================================================================== */
document.addEventListener('click', (event) => {
  const target = event.target.closest('button');
  if (!target) return;

  const nav = target.getAttribute('data-nav');
  if (nav === 'prev') {
    cycleVariant(-1);
    return;
  }
  if (nav === 'next') {
    cycleVariant(1);
    return;
  }

  const action = target.getAttribute('data-action');
  if (action === 'toggle-drawer') {
    state.drawerOpen = !state.drawerOpen;
    renderProtoDock();
    return;
  }
  if (action === 'unlock-autoplay') {
    audioEngine.unlockAutoplay();
    return;
  }
  if (action === 'mode-media') {
    state.midiaTvRequested = true;
    state.mediaFailed = false;
    if (!state.mediaUrl.trim()) state.mediaUrl = 'preset:image';
    revealLocalBarTemporarily();
    renderTvStage();
    renderLocalBar();
    renderProtoDock();
    return;
  }
  if (action === 'mode-fullscreen') {
    state.midiaTvRequested = false;
    revealLocalBarTemporarily();
    renderTvStage();
    renderLocalBar();
    renderProtoDock();
    return;
  }
  if (action === 'theme-dark') {
    state.theme = 'dark';
    revealLocalBarTemporarily();
    renderTvStage();
    renderLocalBar();
    return;
  }
  if (action === 'theme-light') {
    state.theme = 'light';
    revealLocalBarTemporarily();
    renderTvStage();
    renderLocalBar();
    return;
  }
  if (action === 'test-audio') {
    revealLocalBarTemporarily();
    const targetCall = state.history[0] || createSimulatedCall(0);
    audioEngine.announce(buildAnnouncementSpeech(targetCall, state.lgpdEnabled));
    return;
  }
  if (action === 'toggle-mute') {
    revealLocalBarTemporarily();
    audioEngine.setMuted(!state.audioState.muted);
    return;
  }

  const sim = target.getAttribute('data-sim');
  if (sim) {
    handleSimulation(sim);
  }
});

document.addEventListener('change', (event) => {
  const select = event.target;
  const kind = select.getAttribute('data-sim-select');
  if (!kind) return;

  if (kind === 'niche') {
    state.nicheKey = select.value;
    const cat = NICHE_CATALOGS[state.nicheKey];
    state.lgpdEnabled = cat.defaultLgpd;
    state.history = [...cat.seedHistory];
    activePassagens.clear();
    cat.seedHistory.forEach((item) => activePassagens.set(item.passagemId, item.estado));
    state.spotlightActive = false;
    state.spotlightCall = null;
    announcementQueue.clear();
    audioEngine.lastSpeechText = buildAnnouncementSpeech(state.history[0], state.lgpdEnabled);
    renderTvStage();
    renderProtoDock();
  } else if (kind === 'status') {
    state.operationalStatus = select.value;
    renderTvStage();
    renderLocalBar();
    renderProtoDock();
  }
});

document.addEventListener('keydown', (event) => {
  const active = document.activeElement;
  const isEditing =
    active &&
    (active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.tagName === 'SELECT' ||
      active.isContentEditable);
  if (isEditing) return;

  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    cycleVariant(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    cycleVariant(1);
  }
});

window.addEventListener('mousemove', revealLocalBarTemporarily, { passive: true });
window.addEventListener('touchstart', revealLocalBarTemporarily, { passive: true });

// Atualização do relógio sincronizado (1x/min visual, checagem a cada 15s)
setInterval(() => {
  renderTvStage();
}, 15000);

// Boot inicial
renderTvStage();
renderLocalBar();
renderOverlay();
renderProtoDock();
audioEngine.probeAutoplay();
