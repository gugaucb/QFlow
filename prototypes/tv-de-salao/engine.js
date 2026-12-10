/**
 * Protótipo UI descartável — Modo TV de Salão (/tv)
 * Questão: Qual estrutura visual (Palco lateral 65/35, Monólito esquerdo + trilho,
 * ou Placar arquitetural suíço) comunica melhor Senha + Mesa + histórico com
 * mídia institucional 65%/35%, destaque transitório (~5s) e privacidade LGPD?
 *
 * Módulo: Motor local FIFO anti-atropelamento, política LGPD (DOM + Voz pt-BR),
 * Audio Ducking via GainNode, campainha Web Audio 2 tons e fallback silencioso.
 */

export const QUEUE_SWATCHES = {
  crimson: { label: 'Prioridade especial 80+', light: '#991b1b', lightInk: '#ffffff', dark: '#fca5a5' },
  cobalt: { label: 'Prioridade legal 60+', light: '#1e40af', lightInk: '#ffffff', dark: '#93c5fd' },
  emerald: { label: 'Atendimento geral', light: '#065f46', lightInk: '#ffffff', dark: '#34d399' },
  teal: { label: 'Retirada rápida', light: '#115e59', lightInk: '#ffffff', dark: '#2dd4bf' },
  amber: { label: 'Preferencial', light: '#f59e0b', lightInk: '#111318', dark: '#f59e0b' },
  violet: { label: 'Exames agendados', light: '#6d28d9', lightInk: '#ffffff', dark: '#c4b5fd' },
  rose: { label: 'Acolhimento', light: '#9f1239', lightInk: '#ffffff', dark: '#fda4af' },
  slate: { label: 'Informações', light: '#334155', lightInk: '#ffffff', dark: '#cbd5e1' },
};

export const NICHE_CATALOGS = {
  saude: {
    key: 'saude',
    nicheLabel: 'Clínica Médica e Laboratório',
    unidadeNome: 'Clínica Vida Plena · Unidade Centro',
    defaultLgpd: true,
    defaultMediaAsset: './assets/media-saude.jpg',
    defaultMediaCaption: 'Ambiente tranquilo de acolhimento e diagnóstico integrado',
    queues: [
      { id: 'q-e', prefix: 'E', name: 'Prioridade especial 80+', swatch: 'crimson' },
      { id: 'q-p', prefix: 'P', name: 'Prioridade legal 60+', swatch: 'cobalt' },
      { id: 'q-g', prefix: 'G', name: 'Atendimento geral', swatch: 'emerald' },
      { id: 'q-r', prefix: 'R', name: 'Retirada de exames', swatch: 'teal' },
    ],
    desks: [
      { id: 'm-1', label: 'Consultório 04', destino: 'Cardiologia' },
      { id: 'm-2', label: 'Consultório 02', destino: 'Ortopedia' },
      { id: 'm-3', label: 'Sala de exame 01', destino: 'Coleta laboratorial' },
      { id: 'm-4', label: 'Guichê 03', destino: 'Recepção prioritária' },
      { id: 'm-5', label: 'Consultório 07', destino: 'Clínica médica' },
    ],
    seedHistory: [
      {
        passagemId: 'pas-105',
        codigo: 'P-042',
        mesaId: 'm-1',
        mesaLabel: 'Consultório 04',
        filaNome: 'Prioridade legal 60+',
        destinoLabel: 'Cardiologia',
        swatch: 'cobalt',
        callCount: 1,
        calledAt: '19:28',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-104',
        codigo: 'E-011',
        mesaId: 'm-4',
        mesaLabel: 'Guichê 03',
        filaNome: 'Prioridade especial 80+',
        destinoLabel: 'Recepção prioritária',
        swatch: 'crimson',
        callCount: 2,
        calledAt: '19:25',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-103',
        codigo: 'G-118',
        mesaId: 'm-3',
        mesaLabel: 'Sala de exame 01',
        filaNome: 'Atendimento geral',
        destinoLabel: 'Coleta laboratorial',
        swatch: 'emerald',
        callCount: 1,
        calledAt: '19:21',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-102',
        codigo: 'R-029',
        mesaId: 'm-2',
        mesaLabel: 'Consultório 02',
        filaNome: 'Retirada de exames',
        destinoLabel: 'Ortopedia',
        swatch: 'teal',
        callCount: 1,
        calledAt: '19:17',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-101',
        codigo: 'G-117',
        mesaId: 'm-5',
        mesaLabel: 'Consultório 07',
        filaNome: 'Atendimento geral',
        destinoLabel: 'Clínica médica',
        swatch: 'emerald',
        callCount: 1,
        calledAt: '19:12',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-100',
        codigo: 'P-041',
        mesaId: 'm-1',
        mesaLabel: 'Consultório 04',
        filaNome: 'Prioridade legal 60+',
        destinoLabel: 'Cardiologia',
        swatch: 'cobalt',
        callCount: 1,
        calledAt: '19:06',
        estado: 'em_atendimento',
      },
    ],
  },
  varejo: {
    key: 'varejo',
    nicheLabel: 'Varejo e Autopeças',
    unidadeNome: 'AutoCenter Horizonte · Matriz',
    defaultLgpd: false,
    defaultMediaAsset: './assets/media-varejo.jpg',
    defaultMediaCaption: 'Peças originais com separação ágil e garantia de fábrica',
    queues: [
      { id: 'q-e', prefix: 'E', name: 'Prioridade especial 80+', swatch: 'crimson' },
      { id: 'q-p', prefix: 'P', name: 'Prioridade legal 60+', swatch: 'cobalt' },
      { id: 'q-g', prefix: 'G', name: 'Vendas e orçamento', swatch: 'emerald' },
      { id: 'q-r', prefix: 'R', name: 'Retirada rápida', swatch: 'teal' },
    ],
    desks: [
      { id: 'm-1', label: 'Balcão 02', destino: 'Peças e orçamento' },
      { id: 'm-2', label: 'Caixa 01', destino: 'Pagamento e nota fiscal' },
      { id: 'm-3', label: 'Expedição 03', destino: 'Retirada de pedidos' },
      { id: 'm-4', label: 'Balcão 04', destino: 'Atendimento prioritário' },
    ],
    seedHistory: [
      {
        passagemId: 'pas-205',
        codigo: 'G-084',
        mesaId: 'm-1',
        mesaLabel: 'Balcão 02',
        filaNome: 'Vendas e orçamento',
        destinoLabel: 'Peças e orçamento',
        swatch: 'emerald',
        callCount: 1,
        calledAt: '19:29',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-204',
        codigo: 'R-019',
        mesaId: 'm-3',
        mesaLabel: 'Expedição 03',
        filaNome: 'Retirada rápida',
        destinoLabel: 'Retirada de pedidos',
        swatch: 'teal',
        callCount: 1,
        calledAt: '19:26',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-203',
        codigo: 'P-014',
        mesaId: 'm-4',
        mesaLabel: 'Balcão 04',
        filaNome: 'Prioridade legal 60+',
        destinoLabel: 'Atendimento prioritário',
        swatch: 'cobalt',
        callCount: 2,
        calledAt: '19:22',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-202',
        codigo: 'G-083',
        mesaId: 'm-2',
        mesaLabel: 'Caixa 01',
        filaNome: 'Vendas e orçamento',
        destinoLabel: 'Pagamento e nota fiscal',
        swatch: 'emerald',
        callCount: 1,
        calledAt: '19:18',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-201',
        codigo: 'E-005',
        mesaId: 'm-1',
        mesaLabel: 'Balcão 02',
        filaNome: 'Prioridade especial 80+',
        destinoLabel: 'Peças e orçamento',
        swatch: 'crimson',
        callCount: 1,
        calledAt: '19:14',
        estado: 'em_atendimento',
      },
      {
        passagemId: 'pas-200',
        codigo: 'R-018',
        mesaId: 'm-3',
        mesaLabel: 'Expedição 03',
        filaNome: 'Retirada rápida',
        destinoLabel: 'Retirada de pedidos',
        swatch: 'teal',
        callCount: 1,
        calledAt: '19:08',
        estado: 'em_atendimento',
      },
    ],
  },
};

/**
 * Soletra dígitos com clareza para TTS pt-BR sem expor fila ou especialidade quando LGPD está ativo.
 */
function spellDigitsForSpeech(text) {
  return String(text || '')
    .replace(/-/g, ' ')
    .replace(/(\d)/g, ' $1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Gera exatamente a string enviada à Web Speech API e exibida no inspetor de estado.
 * Nunca inclui SLA, TMA ou status internos.
 */
export function buildAnnouncementSpeech(call, lgpdEnabled) {
  if (!call) return '';
  const spokenCode = spellDigitsForSpeech(call.codigo);
  const spokenMesa = spellDigitsForSpeech(call.mesaLabel);

  if (lgpdEnabled) {
    return `Senha ${spokenCode}, ${spokenMesa}`;
  }
  return `Senha ${spokenCode}, ${spokenMesa}, ${call.destinoLabel}`;
}

/**
 * Projeta os campos seguros de exibição para o DOM da TV de Salão.
 * Com LGPD ativo, filaNome e destinoLabel são redigidos antes de chegar à camada visual.
 */
export function projectPublicCall(call, lgpdEnabled) {
  if (!call) return null;
  return {
    passagemId: call.passagemId,
    codigo: call.codigo,
    mesaId: call.mesaId,
    mesaLabel: call.mesaLabel,
    swatch: call.swatch,
    callCount: call.callCount,
    calledAt: call.calledAt,
    secondaryLabel: lgpdEnabled ? null : call.destinoLabel,
  };
}

/**
 * Promove uma chamada existente ao topo sem duplicar no histórico.
 */
export function upsertHistoryCall(history, incomingCall) {
  const withoutSame = history.filter(
    (item) => item.passagemId !== incomingCall.passagemId && item.codigo !== incomingCall.codigo
  );
  return [incomingCall, ...withoutSame].slice(0, 8);
}

/**
 * Detecta se uma URL informada aponta para YouTube, vídeo direto ou está vazia.
 */
export function parseMediaSource(url, fallbackImage) {
  const trimmed = (url || '').trim();
  if (!trimmed) {
    return { kind: 'empty', src: '' };
  }
  if (trimmed.startsWith('preset:image')) {
    return { kind: 'image', src: fallbackImage };
  }
  const ytMatch = trimmed.match(
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{6,})/
  );
  if (ytMatch) {
    return { kind: 'youtube', videoId: ytMatch[1], src: trimmed };
  }
  return { kind: 'video', src: trimmed };
}

/**
 * Fila local FIFO anti-atropelamento:
 * - Teto estrito de 1 item pendente por mesaId (substitui se a mesma mesa chamar novamente)
 * - Verifica isPassagemActive antes de executar (descarta se deixou em_atendimento)
 * - Garante mínimo 4s de permanência e ~5s de destaque visual por anúncio
 */
export class TvAnnouncementQueue {
  constructor({ minDurationMs = 4000, highlightDurationMs = 5000, isPassagemActive, onDispatch, onQueueChange }) {
    this.minDurationMs = minDurationMs;
    this.highlightDurationMs = highlightDurationMs;
    this.isPassagemActive = isPassagemActive;
    this.onDispatch = onDispatch;
    this.onQueueChange = onQueueChange;
    this.pending = [];
    this.processing = false;
    this.activeItem = null;
    this.lastDiscarded = null;
  }

  enqueue(call) {
    const existingIndex = this.pending.findIndex((item) => item.mesaId === call.mesaId);
    if (existingIndex !== -1) {
      this.pending[existingIndex] = call;
    } else {
      this.pending.push(call);
    }
    this.notify();
    if (!this.processing) {
      this.drain();
    }
  }

  clear() {
    this.pending = [];
    this.activeItem = null;
    this.notify();
  }

  notify() {
    if (typeof this.onQueueChange === 'function') {
      this.onQueueChange({
        pendingCount: this.pending.length,
        pendingCodes: this.pending.map((item) => `${item.codigo} (${item.mesaLabel})`),
        activeCode: this.activeItem ? this.activeItem.codigo : null,
        lastDiscarded: this.lastDiscarded,
      });
    }
  }

  async drain() {
    if (this.processing) return;
    this.processing = true;

    while (this.pending.length > 0) {
      const next = this.pending.shift();
      this.notify();

      if (typeof this.isPassagemActive === 'function' && !this.isPassagemActive(next.passagemId)) {
        this.lastDiscarded = `${next.codigo} (descartada: não está em atendimento)`;
        this.notify();
        continue;
      }

      this.activeItem = next;
      this.notify();

      const startedAt = Date.now();
      try {
        await this.onDispatch(next, this.highlightDurationMs);
      } catch {
        // Falha de fala nunca interrompe o ciclo da fila visual.
      }

      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, this.minDurationMs - elapsed);
      if (remaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, remaining));
      }
    }

    this.activeItem = null;
    this.processing = false;
    this.notify();
  }
}

/**
 * Motor de áudio da TV:
 * - Testa desbloqueio do AudioContext (autoplay)
 * - Ducking de mídia para 15% (200ms) -> Campainha Web Audio 2 tons -> Voz pt-BR (watchdog 8s) -> 100% (300ms)
 */
export class TvAudioEngine {
  constructor({ onStateChange }) {
    this.onStateChange = onStateChange;
    this.audioCtx = null;
    this.videoEl = null;
    this.videoSource = null;
    this.videoGain = null;
    this.ytPlayer = null;
    this.muted = false;
    this.voiceEnabled = true;
    this.autoplayBlocked = false;
    this.duckLevel = 100;
    this.lastSpeechText = '';
    this.voices = [];
    this.currentUtterance = null;
    this.setupVoices();
  }

  setupVoices() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      this.voices = window.speechSynthesis.getVoices() || [];
    };
    loadVoices();
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    }
  }

  pickPtBrVoice() {
    const ptVoices = this.voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('pt-br'));
    const localPt = ptVoices.find((v) => v.localService);
    if (localPt) return localPt;
    if (ptVoices.length > 0) return ptVoices[0];
    return this.voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt')) || null;
  }

  emitState() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange({
        muted: this.muted,
        voiceEnabled: this.voiceEnabled,
        autoplayBlocked: this.autoplayBlocked,
        duckLevel: this.duckLevel,
        lastSpeechText: this.lastSpeechText,
      });
    }
  }

  async probeAutoplay() {
    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCtor) {
        this.autoplayBlocked = false;
        this.emitState();
        return true;
      }
      if (!this.audioCtx) {
        this.audioCtx = new AudioContextCtor();
      }
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume().catch(() => {});
      }
      this.autoplayBlocked = this.audioCtx.state !== 'running';
    } catch {
      this.autoplayBlocked = true;
    }
    this.emitState();
    return !this.autoplayBlocked;
  }

  async unlockAutoplay() {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (AudioContextCtor && !this.audioCtx) {
      this.audioCtx = new AudioContextCtor();
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume().catch(() => {});
    }
    this.autoplayBlocked = false;
    this.emitState();
  }

  forceAutoplayBlockForTest() {
    this.autoplayBlocked = true;
    this.emitState();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.videoEl) {
      this.videoEl.muted = this.muted;
    }
    if (this.ytPlayer && typeof this.ytPlayer.mute === 'function') {
      if (this.muted) this.ytPlayer.mute();
      else this.ytPlayer.unMute();
    }
    if (this.muted && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.emitState();
  }

  setVoiceEnabled(enabled) {
    this.voiceEnabled = Boolean(enabled);
    this.emitState();
  }

  attachVideoElement(videoEl) {
    if (!videoEl || this.videoEl === videoEl) return;
    this.videoEl = videoEl;
    this.videoEl.muted = this.muted;

    try {
      if (this.audioCtx && !this.videoSource) {
        this.videoSource = this.audioCtx.createMediaElementSource(videoEl);
        this.videoGain = this.audioCtx.createGain();
        this.videoGain.gain.value = 1;
        this.videoSource.connect(this.videoGain);
        this.videoGain.connect(this.audioCtx.destination);
      }
    } catch {
      // Fallback para controle direto em video.volume caso CORS impeça MediaElementAudioSourceNode
      this.videoSource = null;
      this.videoGain = null;
    }
  }

  attachYtPlayer(player) {
    this.ytPlayer = player;
  }

  async setMediaVolume(targetRatio, durationMs) {
    this.duckLevel = Math.round(targetRatio * 100);
    this.emitState();

    if (this.videoGain && this.audioCtx) {
      const now = this.audioCtx.currentTime;
      this.videoGain.gain.cancelScheduledValues(now);
      this.videoGain.gain.setValueAtTime(this.videoGain.gain.value, now);
      this.videoGain.gain.linearRampToValueAtTime(targetRatio, now + durationMs / 1000);
    } else if (this.videoEl) {
      this.videoEl.volume = targetRatio;
    }

    if (this.ytPlayer && typeof this.ytPlayer.setVolume === 'function') {
      try {
        this.ytPlayer.setVolume(Math.round(targetRatio * 100));
      } catch {
        // YouTube best-effort
      }
    }

    await new Promise((resolve) => setTimeout(resolve, durationMs));
  }

  async playChime() {
    if (this.muted) return;
    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCtor) return;
      if (!this.audioCtx) {
        this.audioCtx = new AudioContextCtor();
      }
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume().catch(() => {});
      }
      if (this.audioCtx.state !== 'running') {
        this.autoplayBlocked = true;
        this.emitState();
        return;
      }

      const now = this.audioCtx.currentTime;
      const playTone = (freq, startOffset, duration) => {
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.18, now + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(this.audioCtx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };

      // Campainha hospitalar calma de 2 tons (Sol5 -> Mi5)
      playTone(783.99, 0, 0.24);
      playTone(659.25, 0.22, 0.42);
      await new Promise((resolve) => setTimeout(resolve, 680));
    } catch {
      // Ignora bloqueios de áudio sem interromper exibição visual
    }
  }

  async speak(text) {
    this.lastSpeechText = text;
    this.emitState();

    if (this.muted || !this.voiceEnabled) {
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }

    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        this.currentUtterance = null;
        resolve();
      };

      const watchdog = setTimeout(() => {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // noop
        }
        finish();
      }, 8000);

      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'pt-BR';
        utterance.rate = 0.94;
        utterance.pitch = 1.0;
        const selectedVoice = this.pickPtBrVoice();
        if (selectedVoice) {
          utterance.voice = selectedVoice;
        }
        utterance.onend = finish;
        utterance.onerror = finish;
        this.currentUtterance = utterance;
        window.speechSynthesis.speak(utterance);
      } catch {
        finish();
      }
    });
  }

  async announce(speechText) {
    this.lastSpeechText = speechText;
    this.emitState();

    await this.setMediaVolume(0.15, 200);
    await this.playChime();
    await this.speak(speechText);
    await this.setMediaVolume(1.0, 300);
  }
}
