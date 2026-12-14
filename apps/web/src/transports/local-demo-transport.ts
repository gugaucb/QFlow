import type {
  AlertaOperacionalDto,
  AtendenteDto,
  DestinoDto,
  DispositivoPareadoDto,
  DispositivoStatusDto,
  EmitirSenhaInput,
  EmitirSenhaResponse,
  EntrarPinInput,
  EtapaDto,
  EventoSenhaDto,
  FilaDto,
  IdempotentMutationOptions,
  KpiExpedienteDto,
  MesaDto,
  NocStreamEvent,
  NocStreamSnapshot,
  PassagemDto,
  PreviewSenhaResponse,
  QueueTransport,
  SerieHorariaDto,
  SseStreamName,
  StationStreamEvent,
  StationStreamSnapshot,
  StreamEventMap,
  StreamHandlers,
  StreamParamsMap,
  StreamSnapshotMap,
  StreamSubscription,
  TicketStreamEvent,
  TicketStreamSnapshot,
  TotemStreamEvent,
  TotemStreamSnapshot,
  TvChamadaItem,
  TvStreamEvent,
  TvStreamSnapshot,
  UnidadeDto,
} from '@qflow/contracts';
import type { DemoTransportControls } from '@qflow/contracts/demo';
import {
  CSV_UTF8_BOM,
  DomainError,
  PIN_BLOQUEIO_MS,
  PIN_MAX_TENTATIVAS,
  calcularPosicaoSenha,
  calcularTaxaConclusao,
  calcularTmaSegundos,
  chamarNovamente,
  chamarProximo,
  chamarSenhaEspecifica,
  concluirPassagem,
  emitirSenha,
  encaminharPassagem,
  encerrarExpediente,
  forcarPausaMesa,
  formatarLinhaCsv,
  isPinTrivial,
  pularPassagem,
  reencaminharPassagem,
  reinserirPassagem,
  resolverSlaMinutosVigente,
  trocarAtendenteMesa,
  validarConfiguracaoFilas,
  validarEdicaoFila,
  validarPinAtendente,
  validarPrefixoFila,
  validarReaplicacaoTemplateNicho,
  type EventoDominio,
  type ExpedienteEncerramentoModo,
  type Fila,
  type ForcarPausaDesfecho,
  type Mesa,
  type Passagem,
  type TemplateNichoKey,
} from '@qflow/domain';
import type { AdminUnitApi, DispositivoEscopoPayload } from './admin-api.js';
import {
  DEMO_ORG_ID,
  buildDemoSeedState,
  generateSafeVerifierCode,
  makeDemoUuid,
  type DemoAtendenteRecord,
  type DemoPersistedState,
} from './demo-seed.js';

export const DEMO_BROADCAST_CHANNEL = 'qflow-demo-v1';
export const DEMO_STORAGE_KEY = 'qflow-demo-state-v1';

export type {
  DemoAtendenteRecord,
  DemoMesaLockMeta,
  DemoPersistedState,
  DemoSenhaMeta,
} from './demo-seed.js';

export interface DemoSenhaSummary {
  readonly senhaId: string;
  readonly codigo: string;
  readonly tokenPublico: string;
  readonly codigoVerificador: string;
  readonly estado: Passagem['estado'];
  readonly filaNome: string;
}

interface DemoBroadcastMessage {
  type: 'state_sync';
  state: DemoPersistedState;
}

export interface LocalDemoTransportOptions {
  storage?: Storage | null;
  broadcastChannelFactory?: (name: string) => BroadcastChannel;
  nowFn?: () => number;
  initialTemplate?: TemplateNichoKey;
}

interface ActiveSub {
  stream: SseStreamName;
  params: StreamParamsMap[SseStreamName];
  handlers: StreamHandlers<SseStreamName>;
}

interface MutationDispatchHints {
  eventos?: readonly EventoDominio[];
  updatedMesaIds?: readonly string[];
  unitConfigUpdated?: boolean;
  expedienteStatusChanged?: boolean;
  filasUpdated?: boolean;
}

const WEIGHTED_DEMO_PREFIXES = ['G', 'P', 'G', 'E', 'R', 'G', 'P', 'G'] as const;

function stripPin(atendente: DemoAtendenteRecord): AtendenteDto {
  const { pin: _pin, ...dto } = atendente;
  return dto;
}

function isValidPersistedState(parsed: unknown): parsed is DemoPersistedState {
  if (!parsed || typeof parsed !== 'object') {
    return false;
  }
  const candidate = parsed as Partial<DemoPersistedState>;
  return (
    candidate.version === 1 &&
    Array.isArray(candidate.eventos) &&
    Array.isArray(candidate.dispositivos) &&
    Boolean(candidate.domainState) &&
    Boolean(candidate.unidade)
  );
}

/**
 * Offline demonstration transport implementing both `QueueTransport` and
 * `DemoTransportControls` using `@qflow/domain` + `localStorage` +
 * `BroadcastChannel('qflow-demo-v1')`. Imported exclusively by `/demo`.
 */
export class LocalDemoTransport implements QueueTransport, DemoTransportControls {
  private readonly storage: Storage | null;
  private readonly channel: BroadcastChannel | null;
  private readonly nowFn: () => number;
  private readonly subs = new Set<ActiveSub>();
  private readonly demoStateListeners = new Set<() => void>();
  private state: DemoPersistedState;

  constructor(options: LocalDemoTransportOptions = {}) {
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.storage =
      options.storage !== undefined
        ? options.storage
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : null;

    const restored = this.readFromStorage();
    if (restored && !options.initialTemplate) {
      this.state = {
        ...restored,
        mesaLockById: restored.mesaLockById ?? {},
      };
    } else {
      this.state = buildDemoSeedState(
        options.initialTemplate ?? 'saude',
        this.nowFn(),
      );
      this.writeToStorage();
    }

    if (options.broadcastChannelFactory) {
      this.channel = options.broadcastChannelFactory(DEMO_BROADCAST_CHANNEL);
    } else if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(DEMO_BROADCAST_CHANNEL);
    } else {
      this.channel = null;
    }

    if (this.channel) {
      this.channel.onmessage = (event: MessageEvent<DemoBroadcastMessage>) => {
        const msg = event.data;
        if (msg && msg.type === 'state_sync' && isValidPersistedState(msg.state)) {
          this.state = {
            ...msg.state,
            mesaLockById: msg.state.mesaLockById ?? {},
          };
          this.pushSnapshotsToAll();
          this.notifyDemoListeners();
        }
      };
    }
  }

  getUnidadeId(): string {
    return this.state.unidade.id;
  }

  getUnidade(): UnidadeDto {
    return this.state.unidade;
  }

  getDemoSenhasSummary(): readonly DemoSenhaSummary[] {
    const d = this.state.domainState;
    const filasById = new Map(d.filas.map((f) => [f.id, f]));
    return [...d.senhas].reverse().map((s) => {
      const meta = this.state.senhasMetaById[s.id];
      const latest = [...d.passagens]
        .filter((p) => p.senha_id === s.id)
        .sort((a, b) => b.ordem - a.ordem)[0];
      return {
        senhaId: s.id,
        codigo: s.codigo,
        tokenPublico: meta?.token_publico ?? `demo-token-${s.id}`,
        codigoVerificador: meta?.codigo_verificador ?? '2B4C',
        estado: latest?.estado ?? 'esperando',
        filaNome: filasById.get(s.fila_id)?.nome ?? 'Fila',
      };
    });
  }

  subscribeDemoState(listener: () => void): () => void {
    this.demoStateListeners.add(listener);
    return () => {
      this.demoStateListeners.delete(listener);
    };
  }

  private notifyDemoListeners(): void {
    for (const listener of this.demoStateListeners) {
      listener();
    }
  }

  private readFromStorage(): DemoPersistedState | null {
    if (!this.storage) {
      return null;
    }
    try {
      const raw = this.storage.getItem(DEMO_STORAGE_KEY);
      if (!raw) {
        return null;
      }
      const parsed: unknown = JSON.parse(raw);
      return isValidPersistedState(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  private writeToStorage(): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota issues in demo mode
    }
  }

  private commitState(
    next: DemoPersistedState,
    hints?: MutationDispatchHints,
  ): void {
    let nextSeq = next.seq + 1;
    let nextIdCounter = next.idCounter;
    let nextEventos = next.eventos;

    if (hints?.eventos && hints.eventos.length > 0) {
      const appended: EventoSenhaDto[] = hints.eventos.map((ev) => {
        nextSeq += 1;
        nextIdCounter += 1;
        return {
          seq: nextSeq,
          id: makeDemoUuid(nextIdCounter),
          organizacao_id: DEMO_ORG_ID,
          unidade_id: next.unidade.id,
          expediente_id: next.domainState.expediente.id,
          senha_id: ev.senha_id,
          passagem_id: ev.passagem_id,
          tipo: ev.tipo,
          mesa_id: ev.mesa_id,
          atendente_id: ev.atendente_id,
          ator_usuario_id: null,
          payload: { ...ev.payload },
          criado_em: ev.criado_em,
        };
      });
      nextEventos = [...nextEventos, ...appended];
    }

    this.state = {
      ...next,
      seq: nextSeq,
      idCounter: nextIdCounter,
      eventos: nextEventos,
    };
    this.writeToStorage();
    try {
      this.channel?.postMessage({
        type: 'state_sync',
        state: this.state,
      } satisfies DemoBroadcastMessage);
    } catch {
      // Ignore BroadcastChannel InvalidStateError if disposed during StrictMode remount
    }
    this.pushSnapshotsToAll();
    if (hints) {
      this.pushEventsToAll(hints);
    }
    this.notifyDemoListeners();
  }

  private nextUuid(): string {
    this.state.idCounter += 1;
    return makeDemoUuid(this.state.idCounter);
  }

  private nowIso(): string {
    return new Date(this.nowFn()).toISOString();
  }

  private mapPassagemDto(p: Passagem): PassagemDto {
    const senha = this.state.domainState.senhas.find((s) => s.id === p.senha_id);
    return {
      id: p.id,
      organizacao_id: DEMO_ORG_ID,
      unidade_id: p.unidade_id,
      expediente_id: p.expediente_id,
      senha_id: p.senha_id,
      codigo: senha?.codigo ?? '',
      peso_herdado: senha?.peso_herdado ?? 1,
      fila_id: p.fila_id,
      etapa_id: p.etapa_id,
      destino_id: p.destino_id,
      ordem: p.ordem,
      estado: p.estado,
      mesa_id: p.mesa_id,
      atendente_id: p.atendente_id,
      sla_minutos_aplicado: p.sla_minutos_aplicado,
      estourou_sla: p.estourou_sla,
      entrada_em: p.entrada_em,
      chamada_em: p.chamada_em,
      finalizada_em: p.finalizada_em,
      total_chamadas: p.total_chamadas,
      ultima_chamada_em: p.ultima_chamada_em,
    };
  }

  private mapMesaDto(m: Mesa): MesaDto {
    const atendente = m.atendente_atual_id
      ? this.state.atendentes.find((a) => a.id === m.atendente_atual_id)
      : undefined;
    const lockMeta = this.state.mesaLockById[m.id];
    return {
      id: m.id,
      organizacao_id: DEMO_ORG_ID,
      unidade_id: m.unidade_id,
      etapa_id: m.etapa_id,
      destino_id: m.destino_id,
      nome: m.nome,
      status: m.status,
      atendente_atual_id: m.atendente_atual_id,
      atendente_atual_nome: atendente?.nome ?? null,
      fila_ids: [...m.fila_ids],
      pin_tentativas_falhas: lockMeta?.pin_tentativas_falhas ?? 0,
      pin_bloqueada_ate: lockMeta?.pin_bloqueada_ate ?? null,
      ativo: m.ativo,
      criado_em: this.state.unidade.criado_em,
      atualizado_em: this.nowIso(),
    };
  }

  private mapFilasDto(): FilaDto[] {
    return this.state.domainState.filas.map((f) => ({
      ...f,
      organizacao_id: DEMO_ORG_ID,
      criado_em: this.state.unidade.criado_em,
    }));
  }

  private mapEtapasDto(): EtapaDto[] {
    return this.state.domainState.etapas.map((e) => ({
      ...e,
      organizacao_id: DEMO_ORG_ID,
      criado_em: this.state.unidade.criado_em,
    }));
  }

  private mapDestinosDto(): DestinoDto[] {
    return this.state.domainState.destinos.map((d) => ({
      ...d,
      organizacao_id: DEMO_ORG_ID,
      criado_em: this.state.unidade.criado_em,
    }));
  }

  private mapDispositivosStatus(): DispositivoStatusDto[] {
    return this.state.dispositivos
      .filter((disp) => disp.revogado_em === null)
      .map((disp) => ({
        dispositivo_id: disp.id,
        tipo: disp.tipo,
        apelido: disp.apelido,
        online: true,
        ultimo_heartbeat_em: this.nowIso(),
      }));
  }

  private buildTvChamadaItem(p: Passagem, serverNow: string): TvChamadaItem {
    const d = this.state.domainState;
    const senha = d.senhas.find((s) => s.id === p.senha_id);
    const fila = d.filas.find((f) => f.id === p.fila_id);
    const etapa = d.etapas.find((e) => e.id === p.etapa_id);
    const destino = d.destinos.find((dest) => dest.id === p.destino_id);
    const mesa = d.mesas.find((m) => m.id === p.mesa_id);
    return {
      passagem_id: p.id,
      codigo: senha?.codigo ?? '',
      fila_nome: this.state.unidade.modo_privacidade_lgpd
        ? null
        : (fila?.nome ?? null),
      destino_nome: this.state.unidade.modo_privacidade_lgpd
        ? null
        : (destino?.nome ?? null),
      mesa_nome: mesa?.nome ?? '',
      rotulo_mesa: etapa?.rotulo_mesa ?? 'Mesa',
      cor_swatch: fila?.cor_swatch ?? 'emerald',
      chamada_em: p.chamada_em ?? serverNow,
      total_chamadas: Math.max(1, p.total_chamadas),
    };
  }

  private buildNocAnalytics(serverNow: string): {
    kpis: KpiExpedienteDto;
    series: SerieHorariaDto[];
  } {
    const d = this.state.domainState;
    const esperando = d.passagens.filter((p) => p.estado === 'esperando');
    const nowMs = Date.parse(serverNow);
    const acimaSla = esperando.filter((p) => {
      const etapa = d.etapas.find((e) => e.id === p.etapa_id);
      const fila = d.filas.find((f) => f.id === p.fila_id);
      const destino = d.destinos.find((dest) => dest.id === p.destino_id);
      if (!etapa || !fila || !destino) return false;
      const sla = resolverSlaMinutosVigente(etapa, fila, destino);
      if (sla === null) return false;
      return nowMs - Date.parse(p.entrada_em) >= sla * 60_000;
    }).length;

    const kpis: KpiExpedienteDto = {
      fila_agora: esperando.length,
      acima_sla: acimaSla,
      em_atendimento: d.passagens.filter((p) => p.estado === 'em_atendimento').length,
      mesas_abertas: d.mesas.filter((m) => m.ativo && m.status === 'aberta').length,
      mesas_pausa: d.mesas.filter((m) => m.ativo && m.status === 'pausa').length,
      mesas_fechadas: d.mesas.filter((m) => m.ativo && m.status === 'fechada').length,
      tma_segundos: calcularTmaSegundos(d.passagens),
      taxa_conclusao: calcularTaxaConclusao(d.passagens),
    };

    const seriesMap = new Map<string, SerieHorariaDto>();
    for (const s of d.senhas) {
      const hora = `${String(new Date(s.emitida_em).getHours()).padStart(2, '0')}:00`;
      const current = seriesMap.get(hora) ?? { hora, entradas: 0, concluidas: 0 };
      current.entradas += 1;
      seriesMap.set(hora, current);
    }
    for (const p of d.passagens) {
      if (p.estado === 'concluida' && p.finalizada_em) {
        const hora = `${String(new Date(p.finalizada_em).getHours()).padStart(2, '0')}:00`;
        const current = seriesMap.get(hora) ?? { hora, entradas: 0, concluidas: 0 };
        current.concluidas += 1;
        seriesMap.set(hora, current);
      }
    }

    return {
      kpis,
      series: [...seriesMap.values()].sort((a, b) => a.hora.localeCompare(b.hora)),
    };
  }

  private buildTicketProjection(tokenParam: string, serverNow: string) {
    const d = this.state.domainState;
    const entry = Object.entries(this.state.senhasMetaById).find(
      ([, meta]) => meta.token_publico === tokenParam,
    );
    const senhaId = entry?.[0];
    const senha = senhaId ? d.senhas.find((s) => s.id === senhaId) : undefined;
    const latestPassagem = senhaId
      ? d.passagens
          .filter((p) => p.senha_id === senhaId)
          .sort((a, b) => b.ordem - a.ordem)[0]
      : undefined;
    const fila = senha ? d.filas.find((f) => f.id === senha.fila_id) : undefined;
    const etapa = latestPassagem
      ? d.etapas.find((e) => e.id === latestPassagem.etapa_id)
      : undefined;
    const destino = latestPassagem
      ? d.destinos.find((dest) => dest.id === latestPassagem.destino_id)
      : undefined;
    const mesa = latestPassagem?.mesa_id
      ? d.mesas.find((m) => m.id === latestPassagem.mesa_id)
      : undefined;
    const proj = senhaId ? calcularPosicaoSenha(d, senhaId, serverNow) : null;

    return {
      codigo: senha?.codigo ?? '',
      fila_cor_swatch: fila?.cor_swatch ?? 'emerald',
      estado: latestPassagem?.estado ?? 'expirada',
      etapa_atual: etapa?.nome ?? '',
      destino_atual: destino?.nome ?? '',
      mesa_atual: mesa?.nome ?? null,
      pessoas_a_frente: proj?.pessoas_a_frente ?? 0,
      tem_prioridade_maior: proj?.tem_prioridade_maior ?? false,
      total_chamadas: latestPassagem?.total_chamadas ?? 0,
      chamada_em: latestPassagem?.chamada_em ?? null,
      server_now: serverNow,
    };
  }

  private buildSnapshot<K extends SseStreamName>(
    stream: K,
    params: StreamParamsMap[K],
  ): StreamSnapshotMap[K] {
    const serverNow = this.nowIso();
    const d = this.state.domainState;

    if (stream === 'totem') {
      const snap: TotemStreamSnapshot = {
        unidade: {
          id: this.state.unidade.id,
          nome: this.state.unidade.nome,
          slug: this.state.unidade.slug,
          recepcao_aberta: d.recepcao_aberta,
          horario_funcionamento: this.state.unidade.horario_funcionamento,
          fonte_extra_grande_padrao: this.state.unidade.fonte_extra_grande_padrao,
          impressao_termica: this.state.unidade.impressao_termica,
          dicionario_rotulos: this.state.unidade.dicionario_rotulos,
        },
        filas_ativas: this.mapFilasDto().filter((f) => f.ativo),
        expediente_status: d.expediente.status,
        last_seq: this.state.seq,
        server_now: serverNow,
      };
      return snap as StreamSnapshotMap[K];
    }

    if (stream === 'tv') {
      const chamadas: TvChamadaItem[] = d.passagens
        .filter((p) => p.estado === 'em_atendimento' && p.ultima_chamada_em !== null)
        .sort((a, b) =>
          (b.ultima_chamada_em ?? '').localeCompare(a.ultima_chamada_em ?? ''),
        )
        .slice(0, 5)
        .map((p) => this.buildTvChamadaItem(p, serverNow));

      const snap: TvStreamSnapshot = {
        ultimas_chamadas: chamadas,
        midia_tv: this.state.unidade.midia_tv,
        video_propaganda_url: this.state.unidade.video_propaganda_url,
        voz_sintetizada: this.state.unidade.voz_sintetizada,
        modo_privacidade_lgpd: this.state.unidade.modo_privacidade_lgpd,
        recepcao_aberta: d.recepcao_aberta,
        last_seq: this.state.seq,
        server_now: serverNow,
      };
      return snap as StreamSnapshotMap[K];
    }

    if (stream === 'station') {
      const snap: StationStreamSnapshot = {
        mesas: d.mesas.map((m) => this.mapMesaDto(m)),
        filas: this.mapFilasDto(),
        etapas: this.mapEtapasDto(),
        destinos: this.mapDestinosDto(),
        passagens_ativas: d.passagens
          .filter((p) => p.estado === 'esperando' || p.estado === 'em_atendimento')
          .map((p) => this.mapPassagemDto(p)),
        passagens_puladas: d.passagens
          .filter((p) => p.estado === 'pulada')
          .map((p) => this.mapPassagemDto(p)),
        encaminhados_recentes: d.passagens
          .filter((p) => p.estado === 'esperando' && p.ordem > 1)
          .map((p) => this.mapPassagemDto(p)),
        swrr_scopes: d.swrr_scopes.map((s, idx) => ({
          id: makeDemoUuid(9000 + idx),
          expediente_id: d.expediente.id,
          escopo_tipo: s.escopo_tipo,
          escopo_id: s.escopo_id,
          saldos_json: { ...s.saldos },
          atualizado_em: serverNow,
        })),
        last_seq: this.state.seq,
        server_now: serverNow,
      };
      return snap as StreamSnapshotMap[K];
    }

    if (stream === 'noc') {
      const { kpis, series } = this.buildNocAnalytics(serverNow);
      const nowMs = Date.parse(serverNow);
      const alertasAtivos: AlertaOperacionalDto[] = [];
      for (const mesa of d.mesas) {
        if (!mesa.ativo) continue;
        const lockMeta = this.state.mesaLockById[mesa.id];
        if (lockMeta?.pin_bloqueada_ate && Date.parse(lockMeta.pin_bloqueada_ate) > nowMs) {
          alertasAtivos.push({
            id: `mesa_pin_travada:${mesa.id}`,
            tipo: 'mesa_pin_travada',
            titulo: `PIN bloqueado: ${mesa.nome}`,
            detalhe: 'Bloqueio automático após 5 tentativas inválidas',
            recurso_id: mesa.id,
            criado_em: serverNow,
          });
        }
      }
      const snap: NocStreamSnapshot = {
        mesas: d.mesas.map((m) => this.mapMesaDto(m)),
        filas: this.mapFilasDto(),
        etapas: this.mapEtapasDto(),
        destinos: this.mapDestinosDto(),
        passagens_ativas: d.passagens
          .filter((p) => p.estado === 'esperando' || p.estado === 'em_atendimento')
          .map((p) => this.mapPassagemDto(p)),
        passagens_expediente: d.passagens.map((p) => this.mapPassagemDto(p)),
        kpis_expediente: kpis,
        series_horarias: series,
        dispositivos_status: this.mapDispositivosStatus(),
        alertas_ativos: alertasAtivos,
        last_seq: this.state.seq,
        server_now: serverNow,
      };
      return snap as StreamSnapshotMap[K];
    }

    const tokenParam = (params as StreamParamsMap['ticket']).token;
    const snap: TicketStreamSnapshot = {
      ...this.buildTicketProjection(tokenParam, serverNow),
      last_seq: this.state.seq,
    };
    return snap as StreamSnapshotMap[K];
  }

  private pushSnapshotsToAll(): void {
    for (const sub of this.subs) {
      sub.handlers.onSnapshot(this.buildSnapshot(sub.stream, sub.params));
    }
  }

  private pushEventsToAll(hints: MutationDispatchHints): void {
    const serverNow = this.nowIso();
    const seq = this.state.seq;
    const d = this.state.domainState;

    for (const sub of this.subs) {
      if (sub.stream === 'totem') {
        const emitTotem = (ev: TotemStreamEvent) =>
          (sub.handlers as StreamHandlers<'totem'>).onEvent(ev);
        if (hints.filasUpdated) {
          emitTotem({
            type: 'filas_updated',
            seq,
            server_now: serverNow,
            data: { filas_ativas: this.mapFilasDto().filter((f) => f.ativo) },
          });
        }
        if (hints.unitConfigUpdated) {
          emitTotem({
            type: 'unit_config_updated',
            seq,
            server_now: serverNow,
            data: {
              recepcao_aberta: d.recepcao_aberta,
              horario_funcionamento: this.state.unidade.horario_funcionamento,
              fonte_extra_grande_padrao: this.state.unidade.fonte_extra_grande_padrao,
              impressao_termica: this.state.unidade.impressao_termica,
              dicionario_rotulos: this.state.unidade.dicionario_rotulos,
            },
          });
        }
        if (hints.expedienteStatusChanged) {
          emitTotem({
            type: 'expediente_status_changed',
            seq,
            server_now: serverNow,
            data: {
              status: d.expediente.status,
              recepcao_aberta: d.recepcao_aberta,
            },
          });
        }
      } else if (sub.stream === 'tv') {
        const emitTv = (ev: TvStreamEvent) =>
          (sub.handlers as StreamHandlers<'tv'>).onEvent(ev);
        for (const ev of hints.eventos ?? []) {
          if (!ev.passagem_id) continue;
          const p = d.passagens.find((item) => item.id === ev.passagem_id);
          if (!p) continue;
          if (ev.tipo === 'chamada' || ev.tipo === 'rechamada') {
            emitTv({
              type: ev.tipo === 'chamada' ? 'call_announced' : 'call_recalled',
              seq,
              server_now: serverNow,
              data: this.buildTvChamadaItem(p, serverNow),
            });
          } else if (
            ev.tipo === 'pulo' ||
            ev.tipo === 'conclusao' ||
            ev.tipo === 'expiracao' ||
            ev.tipo === 'devolucao_pausa' ||
            ev.tipo === 'encerramento_automatico'
          ) {
            emitTv({
              type: 'passagem_updated',
              seq,
              server_now: serverNow,
              data: { passagem_id: p.id, estado: p.estado },
            });
          }
        }
        if (hints.unitConfigUpdated || hints.expedienteStatusChanged) {
          emitTv({
            type: 'unit_config_updated',
            seq,
            server_now: serverNow,
            data: {
              midia_tv: this.state.unidade.midia_tv,
              video_propaganda_url: this.state.unidade.video_propaganda_url,
              voz_sintetizada: this.state.unidade.voz_sintetizada,
              modo_privacidade_lgpd: this.state.unidade.modo_privacidade_lgpd,
              recepcao_aberta: d.recepcao_aberta,
            },
          });
        }
      } else if (sub.stream === 'station') {
        const emitStation = (ev: StationStreamEvent) =>
          (sub.handlers as StreamHandlers<'station'>).onEvent(ev);
        for (const ev of hints.eventos ?? []) {
          if (!ev.passagem_id) continue;
          const p = d.passagens.find((item) => item.id === ev.passagem_id);
          if (!p) continue;
          const created = ev.tipo === 'emissao' || ev.tipo === 'encaminhamento';
          emitStation(
            created
              ? {
                  type: 'passagem_created',
                  seq,
                  server_now: serverNow,
                  data: { passagem: this.mapPassagemDto(p) },
                }
              : {
                  type: 'passagem_updated',
                  seq,
                  server_now: serverNow,
                  data: { passagem: this.mapPassagemDto(p), tipo_evento: ev.tipo },
                },
          );
        }
        for (const mesaId of hints.updatedMesaIds ?? []) {
          const mesa = d.mesas.find((m) => m.id === mesaId);
          if (mesa) {
            emitStation({
              type: 'mesa_updated',
              seq,
              server_now: serverNow,
              data: { mesa: this.mapMesaDto(mesa) },
            });
          }
        }
        if (hints.unitConfigUpdated) {
          emitStation({
            type: 'unit_config_updated',
            seq,
            server_now: serverNow,
            data: {
              recepcao_aberta: d.recepcao_aberta,
              modo_multi_etapa: d.modo_multi_etapa,
              dicionario_rotulos: this.state.unidade.dicionario_rotulos,
            },
          });
        }
        if (hints.expedienteStatusChanged) {
          emitStation({
            type: 'expediente_status_changed',
            seq,
            server_now: serverNow,
            data: {
              status: d.expediente.status,
              recepcao_aberta: d.recepcao_aberta,
            },
          });
        }
      } else if (sub.stream === 'noc') {
        const emitNoc = (ev: NocStreamEvent) =>
          (sub.handlers as StreamHandlers<'noc'>).onEvent(ev);
        for (const ev of hints.eventos ?? []) {
          if (!ev.passagem_id) continue;
          const p = d.passagens.find((item) => item.id === ev.passagem_id);
          if (!p) continue;
          const created = ev.tipo === 'emissao' || ev.tipo === 'encaminhamento';
          emitNoc({
            type: created ? 'passagem_created' : 'passagem_updated',
            seq,
            server_now: serverNow,
            data: { passagem: this.mapPassagemDto(p) },
          });
        }
        for (const mesaId of hints.updatedMesaIds ?? []) {
          const mesa = d.mesas.find((m) => m.id === mesaId);
          if (mesa) {
            emitNoc({
              type: 'mesa_updated',
              seq,
              server_now: serverNow,
              data: { mesa: this.mapMesaDto(mesa) },
            });
          }
        }
        if ((hints.eventos?.length ?? 0) > 0 || (hints.updatedMesaIds?.length ?? 0) > 0) {
          const { kpis, series } = this.buildNocAnalytics(serverNow);
          emitNoc({
            type: 'kpis_updated',
            seq,
            server_now: serverNow,
            data: { kpis_expediente: kpis, series_horarias: series },
          });
        }
      } else if (sub.stream === 'ticket') {
        const emitTicket = (ev: TicketStreamEvent) =>
          (sub.handlers as StreamHandlers<'ticket'>).onEvent(ev);
        const tokenParam = (sub.params as StreamParamsMap['ticket']).token;
        if ((hints.eventos?.length ?? 0) > 0) {
          emitTicket({
            type: 'ticket_updated',
            seq,
            server_now: serverNow,
            data: this.buildTicketProjection(tokenParam, serverNow),
          });
        }
      }
    }
  }

  connect<K extends SseStreamName>(
    stream: K,
    params: StreamParamsMap[K],
    handlers: StreamHandlers<K>,
  ): StreamSubscription {
    const entry: ActiveSub = {
      stream,
      params,
      handlers: handlers as StreamHandlers<SseStreamName>,
    };
    this.subs.add(entry);
    handlers.onStatusChange?.('connected');
    handlers.onSnapshot(this.buildSnapshot(stream, params));
    return {
      close: () => {
        this.subs.delete(entry);
      },
    };
  }

  // --- DemoTransportControls ---

  async emitirSenhaTeste(filaId?: string): Promise<EmitirSenhaResponse> {
    const activeFilas = this.state.domainState.filas.filter((f) => f.ativo);
    const targetPrefix =
      WEIGHTED_DEMO_PREFIXES[
        this.state.domainState.senhas.length % WEIGHTED_DEMO_PREFIXES.length
      ];
    const chosenFila =
      (filaId ? activeFilas.find((f) => f.id === filaId) : undefined) ??
      activeFilas.find((f) => f.prefixo === targetPrefix) ??
      activeFilas[this.state.seq % activeFilas.length];
    if (!chosenFila) {
      throw new DomainError('VALIDATION_ERROR', 'Nenhuma Fila ativa para emissão.');
    }
    return this.emitirSenha(this.state.unidade.id, { fila_id: chosenFila.id });
  }

  async resetarCenario(template?: TemplateNichoKey): Promise<void> {
    const next = buildDemoSeedState(
      template ?? this.state.unidade.template_nicho,
      this.nowFn(),
    );
    this.commitState(next);
  }

  async trocarTemplateDemo(template: TemplateNichoKey): Promise<void> {
    await this.resetarCenario(template);
  }

  // --- Offline AdminUnitApi for /demo ---

  createDemoAdminApi(): AdminUnitApi {
    return {
      listarFilas: async () => ({ filas: this.mapFilasDto() }),

      criarFila: async (_unidadeId, input) => {
        const prefixo = input.prefixo.trim().toUpperCase();
        validarPrefixoFila(prefixo);
        const novaFila: Fila = {
          id: this.nextUuid(),
          unidade_id: this.state.unidade.id,
          nome: input.nome.trim(),
          prefixo,
          obrigatoria: false,
          peso: input.peso,
          sla_minutos: input.sla_minutos,
          encaminha_por_padrao: input.encaminha_por_padrao,
          descricao_curta: input.descricao_curta,
          icone: input.icone,
          cor_swatch: input.cor_swatch,
          ativo: true,
        };
        const nextFilas = [...this.state.domainState.filas, novaFila];
        validarConfiguracaoFilas(nextFilas);
        this.commitState(
          {
            ...this.state,
            domainState: { ...this.state.domainState, filas: nextFilas },
          },
          { filasUpdated: true },
        );
        return {
          fila: {
            ...novaFila,
            organizacao_id: DEMO_ORG_ID,
            criado_em: this.state.unidade.criado_em,
          },
        };
      },

      atualizarFila: async (_unidadeId, filaId, input) => {
        const atual = this.state.domainState.filas.find((f) => f.id === filaId);
        if (!atual) {
          throw new DomainError('NOT_FOUND', 'Fila não encontrada.');
        }
        const atualizada = validarEdicaoFila(
          atual,
          input,
          this.state.domainState.filas,
        );
        const nextFilas = this.state.domainState.filas.map((f) =>
          f.id === filaId ? atualizada : f,
        );
        this.commitState(
          {
            ...this.state,
            domainState: { ...this.state.domainState, filas: nextFilas },
          },
          { filasUpdated: true },
        );
        return {
          fila: {
            ...atualizada,
            organizacao_id: DEMO_ORG_ID,
            criado_em: this.state.unidade.criado_em,
          },
        };
      },

      listarEtapas: async () => ({ etapas: this.mapEtapasDto() }),

      criarEtapa: async (_unidadeId, input) => {
        const nova = {
          id: this.nextUuid(),
          unidade_id: this.state.unidade.id,
          nome: input.nome.trim(),
          ordem: input.ordem,
          rotulo_mesa: input.rotulo_mesa.trim(),
          meta_tma_minutos: input.meta_tma_minutos,
          ativo: true,
        };
        this.commitState({
          ...this.state,
          domainState: {
            ...this.state.domainState,
            etapas: [...this.state.domainState.etapas, nova],
          },
        });
        return {
          etapa: {
            ...nova,
            organizacao_id: DEMO_ORG_ID,
            criado_em: this.state.unidade.criado_em,
          },
        };
      },

      atualizarEtapa: async (_unidadeId, etapaId, input) => {
        const atual = this.state.domainState.etapas.find((e) => e.id === etapaId);
        if (!atual) {
          throw new DomainError('NOT_FOUND', 'Etapa não encontrada.');
        }
        const atualizada = { ...atual, ...input };
        this.commitState({
          ...this.state,
          domainState: {
            ...this.state.domainState,
            etapas: this.state.domainState.etapas.map((e) =>
              e.id === etapaId ? atualizada : e,
            ),
          },
        });
        return {
          etapa: {
            ...atualizada,
            organizacao_id: DEMO_ORG_ID,
            criado_em: this.state.unidade.criado_em,
          },
        };
      },

      listarDestinos: async () => ({ destinos: this.mapDestinosDto() }),

      criarDestino: async (_unidadeId, input) => {
        const novo = {
          id: this.nextUuid(),
          unidade_id: this.state.unidade.id,
          etapa_id: input.etapa_id,
          nome: input.nome.trim(),
          sla_minutos: input.sla_minutos,
          ativo: true,
        };
        this.commitState({
          ...this.state,
          domainState: {
            ...this.state.domainState,
            destinos: [...this.state.domainState.destinos, novo],
          },
        });
        return {
          destino: {
            ...novo,
            organizacao_id: DEMO_ORG_ID,
            criado_em: this.state.unidade.criado_em,
          },
        };
      },

      atualizarDestino: async (_unidadeId, destinoId, input) => {
        const atual = this.state.domainState.destinos.find((d) => d.id === destinoId);
        if (!atual) {
          throw new DomainError('NOT_FOUND', 'Destino não encontrado.');
        }
        const atualizado = { ...atual, ...input };
        this.commitState({
          ...this.state,
          domainState: {
            ...this.state.domainState,
            destinos: this.state.domainState.destinos.map((d) =>
              d.id === destinoId ? atualizado : d,
            ),
          },
        });
        return {
          destino: {
            ...atualizado,
            organizacao_id: DEMO_ORG_ID,
            criado_em: this.state.unidade.criado_em,
          },
        };
      },

      listarMesas: async () => ({
        mesas: this.state.domainState.mesas.map((m) => this.mapMesaDto(m)),
      }),

      criarMesa: async (_unidadeId, input) => {
        const nova: Mesa = {
          id: this.nextUuid(),
          unidade_id: this.state.unidade.id,
          etapa_id: input.etapa_id,
          destino_id: input.destino_id,
          nome: input.nome.trim(),
          status: 'fechada',
          atendente_atual_id: null,
          fila_ids: [...input.fila_ids],
          ativo: true,
        };
        this.commitState(
          {
            ...this.state,
            domainState: {
              ...this.state.domainState,
              mesas: [...this.state.domainState.mesas, nova],
            },
          },
          { updatedMesaIds: [nova.id] },
        );
        return { mesa: this.mapMesaDto(nova) };
      },

      atualizarMesa: async (_unidadeId, mesaId, input) => {
        const atual = this.state.domainState.mesas.find((m) => m.id === mesaId);
        if (!atual) {
          throw new DomainError('NOT_FOUND', 'Mesa não encontrada.');
        }
        const atualizada: Mesa = { ...atual, ...input };
        this.commitState(
          {
            ...this.state,
            domainState: {
              ...this.state.domainState,
              mesas: this.state.domainState.mesas.map((m) =>
                m.id === mesaId ? atualizada : m,
              ),
            },
          },
          { updatedMesaIds: [mesaId] },
        );
        return { mesa: this.mapMesaDto(atualizada) };
      },

      atualizarConfiguracoes: async (_unidadeId, input) => {
        const updatedUnidade: UnidadeDto = {
          ...this.state.unidade,
          ...input,
          atualizado_em: this.nowIso(),
        };
        this.commitState(
          {
            ...this.state,
            unidade: updatedUnidade,
            domainState: {
              ...this.state.domainState,
              modo_multi_etapa: updatedUnidade.modo_multi_etapa,
            },
          },
          { unitConfigUpdated: true },
        );
        return { unidade: updatedUnidade };
      },

      reaplicarTemplate: async (_unidadeId, templateNicho) => {
        validarReaplicacaoTemplateNicho(this.state.domainState);
        const fresh = buildDemoSeedState(templateNicho, this.nowFn());
        const nextUnidade: UnidadeDto = {
          ...fresh.unidade,
          recepcao_aberta: this.state.domainState.recepcao_aberta,
        };
        this.commitState(
          {
            ...this.state,
            unidade: nextUnidade,
            domainState: {
              ...this.state.domainState,
              modo_multi_etapa: fresh.domainState.modo_multi_etapa,
              etapas: fresh.domainState.etapas,
              destinos: fresh.domainState.destinos,
              filas: fresh.domainState.filas,
              mesas: fresh.domainState.mesas,
              swrr_scopes: [],
            },
          },
          { unitConfigUpdated: true, filasUpdated: true },
        );
        return {
          unidade: nextUnidade,
          etapas: this.mapEtapasDto(),
          destinos: this.mapDestinosDto(),
          filas: this.mapFilasDto(),
          mesas: this.state.domainState.mesas.map((m) => this.mapMesaDto(m)),
        };
      },

      listarAtendentes: async () => ({
        atendentes: this.state.atendentes.map(stripPin),
      }),

      criarAtendente: async (_unidadeId, input) => {
        let pin = input.pin ?? '';
        if (input.modo_autenticacao === 'pin') {
          validarPinAtendente(pin);
          const duplicate = this.state.atendentes.some(
            (a) => a.ativo && a.pin === pin,
          );
          if (duplicate) {
            throw new DomainError(
              'PIN_DUPLICATE',
              'Este PIN já está em uso por outro Atendente ativo.',
            );
          }
        } else {
          pin = '0000';
        }
        const nowIso = this.nowIso();
        const novo: DemoAtendenteRecord = {
          id: this.nextUuid(),
          organizacao_id: DEMO_ORG_ID,
          unidade_id: this.state.unidade.id,
          usuario_id: input.usuario_id ?? null,
          nome: input.nome.trim(),
          modo_autenticacao: input.modo_autenticacao,
          ativo: true,
          pin,
          criado_em: nowIso,
          atualizado_em: nowIso,
        };
        this.commitState({
          ...this.state,
          atendentes: [...this.state.atendentes, novo],
        });
        return { atendente: stripPin(novo) };
      },

      atualizarAtendente: async (_unidadeId, atendenteId, input) => {
        const atual = this.state.atendentes.find((a) => a.id === atendenteId);
        if (!atual) {
          throw new DomainError('NOT_FOUND', 'Atendente não encontrado.');
        }
        const atualizado: DemoAtendenteRecord = {
          ...atual,
          ...input,
          atualizado_em: this.nowIso(),
        };
        this.commitState({
          ...this.state,
          atendentes: this.state.atendentes.map((a) =>
            a.id === atendenteId ? atualizado : a,
          ),
        });
        return { atendente: stripPin(atualizado) };
      },

      redefinirPinAtendente: async (_unidadeId, atendenteId) => {
        const atual = this.state.atendentes.find((a) => a.id === atendenteId);
        if (!atual) {
          throw new DomainError('NOT_FOUND', 'Atendente não encontrado.');
        }
        const usedPins = new Set(
          this.state.atendentes
            .filter((a) => a.ativo && a.id !== atendenteId)
            .map((a) => a.pin),
        );
        let generatedPin = '7391';
        for (let candidate = 1357; candidate <= 9753; candidate += 113) {
          const str = String(candidate).padStart(4, '0');
          if (!isPinTrivial(str) && !usedPins.has(str)) {
            generatedPin = str;
            break;
          }
        }
        const atualizado: DemoAtendenteRecord = {
          ...atual,
          pin: generatedPin,
          atualizado_em: this.nowIso(),
        };
        this.commitState({
          ...this.state,
          atendentes: this.state.atendentes.map((a) =>
            a.id === atendenteId ? atualizado : a,
          ),
        });
        return { atendente: stripPin(atualizado), pin_gerado: generatedPin };
      },

      listarDispositivos: async () => ({
        dispositivos: this.state.dispositivos.filter((d) => d.revogado_em === null),
      }),

      confirmarDispositivo: async (_unidadeId, input) => {
        const escopos = (input.escopos ?? []).map((esc: DispositivoEscopoPayload) => ({
          id: this.nextUuid(),
          etapa_id: esc.etapa_id ?? null,
          destino_id: esc.destino_id ?? null,
        }));
        const nowIso = this.nowIso();
        const novo: DispositivoPareadoDto = {
          id: this.nextUuid(),
          organizacao_id: DEMO_ORG_ID,
          unidade_id: this.state.unidade.id,
          tipo: input.tipo,
          apelido: input.apelido.trim(),
          mesa_padrao_id: input.mesa_padrao_id ?? null,
          escopos,
          ultimo_heartbeat_em: nowIso,
          revogado_em: null,
          criado_em: nowIso,
        };
        this.commitState({
          ...this.state,
          dispositivos: [...this.state.dispositivos, novo],
        });
        return { dispositivo: novo };
      },

      atualizarDispositivo: async (_unidadeId, dispositivoId, input) => {
        const atual = this.state.dispositivos.find((d) => d.id === dispositivoId);
        if (!atual) {
          throw new DomainError('NOT_FOUND', 'Dispositivo não encontrado.');
        }
        const atualizado: DispositivoPareadoDto = {
          ...atual,
          ...(input.apelido !== undefined ? { apelido: input.apelido.trim() } : {}),
          ...(input.mesa_padrao_id !== undefined
            ? { mesa_padrao_id: input.mesa_padrao_id }
            : {}),
          ...(input.escopos !== undefined
            ? {
                escopos: input.escopos.map((esc: DispositivoEscopoPayload) => ({
                  id: this.nextUuid(),
                  etapa_id: esc.etapa_id ?? null,
                  destino_id: esc.destino_id ?? null,
                })),
              }
            : {}),
        };
        this.commitState({
          ...this.state,
          dispositivos: this.state.dispositivos.map((d) =>
            d.id === dispositivoId ? atualizado : d,
          ),
        });
        return { dispositivo: atualizado };
      },

      revogarDispositivo: async (_unidadeId, dispositivoId) => {
        const atual = this.state.dispositivos.find((d) => d.id === dispositivoId);
        if (!atual) {
          throw new DomainError('NOT_FOUND', 'Dispositivo não encontrado.');
        }
        const revogado: DispositivoPareadoDto = {
          ...atual,
          revogado_em: this.nowIso(),
        };
        this.commitState({
          ...this.state,
          dispositivos: this.state.dispositivos.map((d) =>
            d.id === dispositivoId ? revogado : d,
          ),
        });
        return { dispositivo: revogado };
      },

      listarPendencias: async () => {
        const passagens = this.state.domainState.passagens;
        return {
          puladas: passagens
            .filter((p) => p.estado === 'pulada')
            .map((p) => this.mapPassagemDto(p)),
          encaminhadas_aguardando: passagens
            .filter((p) => p.estado === 'esperando' && p.ordem > 1)
            .map((p) => this.mapPassagemDto(p)),
        };
      },

      listarEventos: async (_unidadeId, query = {}) => {
        const filtered = this.state.eventos
          .filter((ev) => (query.tipo ? ev.tipo === query.tipo : true))
          .filter((ev) =>
            query.cursor_seq !== undefined ? ev.seq < query.cursor_seq : true,
          )
          .sort((a, b) => b.seq - a.seq);
        const limite = query.limite ?? 50;
        const page = filtered.slice(0, limite);
        const nextCursor =
          filtered.length > limite ? page[page.length - 1]!.seq : null;
        return { eventos: page, next_cursor_seq: nextCursor };
      },

      exportarCsvAuditoria: async (_unidadeId, query) => {
        const d = this.state.domainState;
        const senhasById = new Map(d.senhas.map((s) => [s.id, s]));
        const filasById = new Map(d.filas.map((f) => [f.id, f]));
        const mesasById = new Map(d.mesas.map((m) => [m.id, m]));

        const header = formatarLinhaCsv([
          'Seq',
          'Data/Hora',
          'Tipo',
          'Senha',
          'Fila',
          'Mesa',
        ]);
        const rows = this.state.eventos
          .filter((ev) => (query.tipo ? ev.tipo === query.tipo : true))
          .map((ev) => {
            const senha = senhasById.get(ev.senha_id);
            const fila = senha ? filasById.get(senha.fila_id) : undefined;
            const mesa = ev.mesa_id ? mesasById.get(ev.mesa_id) : undefined;
            return formatarLinhaCsv([
              ev.seq,
              ev.criado_em,
              ev.tipo,
              senha?.codigo ?? '',
              fila ? `${fila.prefixo} - ${fila.nome}` : '',
              mesa?.nome ?? '',
            ]);
          });
        return {
          filename: `qflow-auditoria-demo-${query.de}-a-${query.ate}.csv`,
          content: `${CSV_UTF8_BOM}${[header, ...rows].join('\n')}`,
        };
      },
    };
  }

  // --- QueueTransport Methods ---

  async emitirSenha(
    _unidadeId: string,
    input: EmitirSenhaInput,
    _options?: IdempotentMutationOptions,
  ): Promise<EmitirSenhaResponse> {
    const nowIso = this.nowIso();
    const senhaId = this.nextUuid();
    const passagemId = this.nextUuid();
    const res = emitirSenha(this.state.domainState, {
      fila_id: input.fila_id,
      senha_id: senhaId,
      passagem_id: passagemId,
      server_now: nowIso,
    });
    const tokenPublico = `demo-token-${senhaId}`;
    const codigoVerificador = generateSafeVerifierCode(
      this.state.domainState.senhas.length,
    );
    this.commitState(
      {
        ...this.state,
        domainState: res.state,
        senhasMetaById: {
          ...this.state.senhasMetaById,
          [senhaId]: {
            token_publico: tokenPublico,
            codigo_verificador: codigoVerificador,
          },
        },
      },
      { eventos: res.eventos },
    );
    return {
      senha: {
        ...res.senha,
        organizacao_id: DEMO_ORG_ID,
      },
      passagem: this.mapPassagemDto(res.passagem),
      codigo_verificador: codigoVerificador,
      token_publico: tokenPublico,
      url_acompanhamento: `/s/${tokenPublico}`,
    };
  }

  async entrarPinMesa(
    _unidadeId: string,
    mesaId: string,
    input: EntrarPinInput,
  ): Promise<{ mesa: MesaDto; atendente: AtendenteDto }> {
    const mesa = this.state.domainState.mesas.find((m) => m.id === mesaId);
    if (!mesa) {
      throw new DomainError('NOT_FOUND', 'Mesa não encontrada.');
    }

    const nowMs = this.nowFn();
    const currentLock = this.state.mesaLockById[mesaId] ?? {
      pin_tentativas_falhas: 0,
      pin_bloqueada_ate: null,
    };

    if (
      currentLock.pin_bloqueada_ate &&
      Date.parse(currentLock.pin_bloqueada_ate) > nowMs
    ) {
      throw new DomainError(
        'DESK_PIN_LOCKED',
        'Mesa temporariamente bloqueada após 5 tentativas inválidas de PIN.',
      );
    }

    const atendente = this.state.atendentes.find(
      (a) => a.ativo && a.pin === input.pin,
    );
    if (!atendente) {
      const nextAttempts = currentLock.pin_tentativas_falhas + 1;
      const lockedUntil =
        nextAttempts >= PIN_MAX_TENTATIVAS
          ? new Date(nowMs + PIN_BLOQUEIO_MS).toISOString()
          : null;
      this.commitState(
        {
          ...this.state,
          mesaLockById: {
            ...this.state.mesaLockById,
            [mesaId]: {
              pin_tentativas_falhas: nextAttempts,
              pin_bloqueada_ate: lockedUntil,
            },
          },
        },
        { updatedMesaIds: [mesaId] },
      );
      if (lockedUntil) {
        throw new DomainError(
          'DESK_PIN_LOCKED',
          'Mesa temporariamente bloqueada após 5 tentativas inválidas de PIN.',
        );
      }
      throw new DomainError('PIN_INVALID', 'PIN incorreto.');
    }

    if (
      mesa.status !== 'fechada' &&
      mesa.atendente_atual_id &&
      mesa.atendente_atual_id !== atendente.id &&
      !input.confirmar_assumir
    ) {
      throw new DomainError(
        'MESA_OCCUPIED_CONFIRM_REQUIRED',
        'Mesa ocupada por outro Atendente.',
      );
    }

    const nextMesas = this.state.domainState.mesas.map((m) =>
      m.id === mesaId
        ? { ...m, status: 'aberta' as const, atendente_atual_id: atendente.id }
        : m,
    );
    this.commitState(
      {
        ...this.state,
        mesaLockById: {
          ...this.state.mesaLockById,
          [mesaId]: { pin_tentativas_falhas: 0, pin_bloqueada_ate: null },
        },
        domainState: { ...this.state.domainState, mesas: nextMesas },
      },
      { updatedMesaIds: [mesaId] },
    );
    const updatedMesa = nextMesas.find((m) => m.id === mesaId)!;
    return { mesa: this.mapMesaDto(updatedMesa), atendente: stripPin(atendente) };
  }

  async entrarMesa(
    _unidadeId: string,
    mesaId: string,
    input?: { confirmar_assumir?: boolean },
  ): Promise<{ mesa: MesaDto; atendente: AtendenteDto }> {
    const mesa = this.state.domainState.mesas.find((m) => m.id === mesaId);
    if (!mesa) {
      throw new DomainError('NOT_FOUND', 'Mesa não encontrada.');
    }
    if (!mesa.ativo) {
      throw new DomainError('VALIDATION_ERROR', `Mesa ${mesa.nome} está inativa.`);
    }
    const atendente = this.state.atendentes.find((a) => a.ativo);
    if (!atendente) {
      throw new DomainError('FORBIDDEN', 'Nenhum atendente ativo disponível.');
    }
    if (
      mesa.status !== 'fechada' &&
      mesa.atendente_atual_id &&
      mesa.atendente_atual_id !== atendente.id &&
      !input?.confirmar_assumir
    ) {
      throw new DomainError(
        'MESA_OCCUPIED_CONFIRM_REQUIRED',
        'Mesa ocupada por outro Atendente. Confirme para assumir o posto.',
      );
    }

    const nextMesas = this.state.domainState.mesas.map((m) =>
      m.id === mesaId
        ? { ...m, status: 'aberta' as const, atendente_atual_id: atendente.id }
        : m,
    );
    this.commitState(
      {
        ...this.state,
        domainState: { ...this.state.domainState, mesas: nextMesas },
      },
      { updatedMesaIds: [mesaId] },
    );
    const updatedMesa = nextMesas.find((m) => m.id === mesaId)!;
    return { mesa: this.mapMesaDto(updatedMesa), atendente: stripPin(atendente) };
  }

  async sairMesa(_unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }> {
    const hasActive = this.state.domainState.passagens.some(
      (p) => p.mesa_id === mesaId && p.estado === 'em_atendimento',
    );
    if (hasActive) {
      throw new DomainError(
        'PASSAGEM_INVALID_STATE',
        'Conclua, pule ou encaminhe a Passagem ativa antes de sair da Mesa.',
      );
    }
    const nextMesas = this.state.domainState.mesas.map((m) =>
      m.id === mesaId
        ? { ...m, status: 'fechada' as const, atendente_atual_id: null }
        : m,
    );
    this.commitState(
      {
        ...this.state,
        domainState: { ...this.state.domainState, mesas: nextMesas },
      },
      { updatedMesaIds: [mesaId] },
    );
    return { mesa: this.mapMesaDto(nextMesas.find((m) => m.id === mesaId)!) };
  }

  async chamarProximo(
    _unidadeId: string,
    mesaId: string,
  ): Promise<{
    passagem: PassagemDto;
    passagem_concluida_implicitamente: PassagemDto | null;
    motivo: 'sla_urgency' | 'swrr';
  }> {
    const res = chamarProximo(this.state.domainState, {
      mesa_id: mesaId,
      server_now: this.nowIso(),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos },
    );
    return {
      passagem: this.mapPassagemDto(res.passagem),
      passagem_concluida_implicitamente: res.passagem_concluida_implicitamente
        ? this.mapPassagemDto(res.passagem_concluida_implicitamente)
        : null,
      motivo: res.motivo,
    };
  }

  async previewSenha(
    _unidadeId: string,
    mesaId: string,
    codigo: string,
  ): Promise<PreviewSenhaResponse> {
    const normalized = codigo.trim().toUpperCase();
    const senha = this.state.domainState.senhas.find((s) => s.codigo === normalized);
    const passagem = senha
      ? [...this.state.domainState.passagens]
          .filter((p) => p.senha_id === senha.id)
          .sort((a, b) => b.ordem - a.ordem)[0]
      : undefined;
    const mesa = this.state.domainState.mesas.find((m) => m.id === mesaId);
    if (!passagem || !mesa) {
      throw new DomainError('NOT_FOUND', 'Senha não encontrada.');
    }
    const etapa = this.state.domainState.etapas.find((e) => e.id === mesa.etapa_id);
    let chamavel = false;
    let motivoBloqueio: string | null = null;
    if (this.state.domainState.expediente.status === 'encerrado') {
      motivoBloqueio = 'Expediente encerrado.';
    } else if (passagem.estado === 'em_atendimento') {
      motivoBloqueio = 'Senha já está em atendimento em uma Mesa.';
    } else if (passagem.estado === 'concluida' || passagem.estado === 'expirada') {
      motivoBloqueio = `Passagem já finalizada (${passagem.estado}).`;
    } else if (
      passagem.etapa_id !== mesa.etapa_id ||
      passagem.destino_id !== mesa.destino_id
    ) {
      motivoBloqueio = 'Passagem pertence a outro Destino ou Etapa.';
    } else {
      chamavel = true;
    }
    return {
      passagem: this.mapPassagemDto(passagem),
      chamavel,
      fora_do_filtro_mesa:
        etapa?.ordem === 1 ? !mesa.fila_ids.includes(passagem.fila_id) : false,
      motivo_bloqueio: motivoBloqueio,
    };
  }

  async chamarEspecifica(
    _unidadeId: string,
    mesaId: string,
    passagemId: string,
  ): Promise<{
    passagem: PassagemDto;
    passagem_concluida_implicitamente: PassagemDto | null;
  }> {
    const res = chamarSenhaEspecifica(this.state.domainState, {
      mesa_id: mesaId,
      passagem_id: passagemId,
      server_now: this.nowIso(),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos },
    );
    return {
      passagem: this.mapPassagemDto(res.passagem),
      passagem_concluida_implicitamente: res.passagem_concluida_implicitamente
        ? this.mapPassagemDto(res.passagem_concluida_implicitamente)
        : null,
    };
  }

  async chamarNovamente(
    _unidadeId: string,
    mesaId: string,
  ): Promise<{ passagem: PassagemDto; lembrar_pular: boolean }> {
    const res = chamarNovamente(this.state.domainState, {
      mesa_id: mesaId,
      server_now: this.nowIso(),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos },
    );
    return {
      passagem: this.mapPassagemDto(res.passagem),
      lembrar_pular: res.lembrar_pular,
    };
  }

  async pularPassagem(
    _unidadeId: string,
    mesaId: string,
    motivo?: string,
  ): Promise<{ passagem: PassagemDto }> {
    const res = pularPassagem(this.state.domainState, {
      mesa_id: mesaId,
      server_now: this.nowIso(),
      ...(motivo !== undefined ? { motivo } : {}),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos },
    );
    return { passagem: this.mapPassagemDto(res.passagem) };
  }

  async concluirPassagem(
    _unidadeId: string,
    mesaId: string,
  ): Promise<{ passagem: PassagemDto }> {
    const res = concluirPassagem(this.state.domainState, {
      mesa_id: mesaId,
      server_now: this.nowIso(),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos },
    );
    return { passagem: this.mapPassagemDto(res.passagem) };
  }

  async encaminharPassagem(
    _unidadeId: string,
    mesaId: string,
    destinoId: string,
  ): Promise<{ passagem_concluida: PassagemDto; nova_passagem: PassagemDto }> {
    const res = encaminharPassagem(this.state.domainState, {
      mesa_id: mesaId,
      destino_id: destinoId,
      nova_passagem_id: this.nextUuid(),
      server_now: this.nowIso(),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos },
    );
    return {
      passagem_concluida: this.mapPassagemDto(res.passagem_concluida),
      nova_passagem: this.mapPassagemDto(res.nova_passagem),
    };
  }

  async reencaminharPassagem(
    _unidadeId: string,
    passagemId: string,
    novoDestinoId: string,
  ): Promise<{ passagem: PassagemDto }> {
    const res = reencaminharPassagem(this.state.domainState, {
      passagem_id: passagemId,
      novo_destino_id: novoDestinoId,
      server_now: this.nowIso(),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos },
    );
    return { passagem: this.mapPassagemDto(res.passagem) };
  }

  async pausarMesa(_unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }> {
    const hasActive = this.state.domainState.passagens.some(
      (p) => p.mesa_id === mesaId && p.estado === 'em_atendimento',
    );
    if (hasActive) {
      throw new DomainError(
        'PASSAGEM_INVALID_STATE',
        'Conclua ou encaminhe a Passagem ativa antes de pausar a Mesa.',
      );
    }
    const nextMesas = this.state.domainState.mesas.map((m) =>
      m.id === mesaId ? { ...m, status: 'pausa' as const } : m,
    );
    this.commitState(
      {
        ...this.state,
        domainState: { ...this.state.domainState, mesas: nextMesas },
      },
      { updatedMesaIds: [mesaId] },
    );
    return { mesa: this.mapMesaDto(nextMesas.find((m) => m.id === mesaId)!) };
  }

  async retomarMesa(_unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }> {
    const nextMesas = this.state.domainState.mesas.map((m) =>
      m.id === mesaId ? { ...m, status: 'aberta' as const } : m,
    );
    this.commitState(
      {
        ...this.state,
        domainState: { ...this.state.domainState, mesas: nextMesas },
      },
      { updatedMesaIds: [mesaId] },
    );
    return { mesa: this.mapMesaDto(nextMesas.find((m) => m.id === mesaId)!) };
  }

  async toggleRecepcao(
    _unidadeId: string,
    recepcaoAberta: boolean,
  ): Promise<{ unidade: UnidadeDto }> {
    const nextUnidade: UnidadeDto = {
      ...this.state.unidade,
      recepcao_aberta: recepcaoAberta,
      atualizado_em: this.nowIso(),
    };
    this.commitState(
      {
        ...this.state,
        unidade: nextUnidade,
        domainState: {
          ...this.state.domainState,
          recepcao_aberta: recepcaoAberta,
        },
      },
      { unitConfigUpdated: true },
    );
    return { unidade: nextUnidade };
  }

  async encerrarExpediente(
    _unidadeId: string,
    modo: ExpedienteEncerramentoModo,
  ): Promise<{ recepcao_aberta: boolean }> {
    const res = encerrarExpediente(this.state.domainState, {
      modo,
      server_now: this.nowIso(),
    });
    this.commitState(
      {
        ...this.state,
        unidade: {
          ...this.state.unidade,
          recepcao_aberta: res.state.recepcao_aberta,
          atualizado_em: this.nowIso(),
        },
        domainState: res.state,
      },
      {
        eventos: res.eventos,
        unitConfigUpdated: true,
        expedienteStatusChanged: true,
      },
    );
    return { recepcao_aberta: res.state.recepcao_aberta };
  }

  async forcarPausaMesa(
    _unidadeId: string,
    mesaId: string,
    desfecho?: ForcarPausaDesfecho,
    destinoId?: string,
  ): Promise<{ mesa: MesaDto }> {
    const res = forcarPausaMesa(this.state.domainState, {
      mesa_id: mesaId,
      ...(desfecho !== undefined ? { desfecho } : {}),
      ...(destinoId !== undefined ? { destino_id: destinoId } : {}),
      nova_passagem_id: this.nextUuid(),
      server_now: this.nowIso(),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos, updatedMesaIds: [mesaId] },
    );
    return {
      mesa: this.mapMesaDto(res.state.mesas.find((m) => m.id === mesaId)!),
    };
  }

  async trocarAtendenteMesa(
    _unidadeId: string,
    mesaId: string,
    novoAtendenteId: string,
  ): Promise<{ mesa: MesaDto }> {
    const res = trocarAtendenteMesa(this.state.domainState, {
      mesa_id: mesaId,
      novo_atendente_id: novoAtendenteId,
      server_now: this.nowIso(),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos, updatedMesaIds: [mesaId] },
    );
    return {
      mesa: this.mapMesaDto(res.state.mesas.find((m) => m.id === mesaId)!),
    };
  }

  async destravarPinMesa(
    _unidadeId: string,
    mesaId: string,
  ): Promise<{ mesa: MesaDto }> {
    const mesa = this.state.domainState.mesas.find((m) => m.id === mesaId);
    if (!mesa) {
      throw new DomainError('NOT_FOUND', 'Mesa não encontrada.');
    }
    this.commitState(
      {
        ...this.state,
        mesaLockById: {
          ...this.state.mesaLockById,
          [mesaId]: { pin_tentativas_falhas: 0, pin_bloqueada_ate: null },
        },
      },
      { updatedMesaIds: [mesaId] },
    );
    return { mesa: this.mapMesaDto(mesa) };
  }

  async reinserirPassagem(
    _unidadeId: string,
    passagemId: string,
  ): Promise<{ passagem: PassagemDto }> {
    const res = reinserirPassagem(this.state.domainState, {
      passagem_id: passagemId,
      server_now: this.nowIso(),
    });
    this.commitState(
      { ...this.state, domainState: res.state },
      { eventos: res.eventos },
    );
    return { passagem: this.mapPassagemDto(res.passagem) };
  }

  dispose(): void {
    this.subs.clear();
    this.demoStateListeners.clear();
    this.channel?.close();
  }
}
