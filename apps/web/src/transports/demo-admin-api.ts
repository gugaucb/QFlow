import type {
  DispositivoPareadoDto,
  PassagemDto,
  UnidadeDto,
} from '@qflow/contracts';
import {
  CSV_UTF8_BOM,
  DomainError,
  formatHorariosFuncionamentoResumo,
  formatarLinhaCsv,
  isPinTrivial,
  validarConfiguracaoFilas,
  validarEdicaoFila,
  validarPinAtendente,
  validarPrefixoFila,
  validarReaplicacaoTemplateNicho,
  type Fila,
  type Mesa,
  type Passagem,
  type TemplateNichoKey,
} from '@qflow/domain';
import type { AdminUnitApi, DispositivoEscopoPayload } from './admin-api.js';
import {
  DEMO_ORG_ID,
  buildDemoSeedState,
  stripPinFromAtendente,
  type DemoAtendenteRecord,
  type DemoPersistedState,
} from './demo-seed.js';

export interface DemoMutationHints {
  updatedMesaIds?: readonly string[];
  unitConfigUpdated?: boolean;
  filasUpdated?: boolean;
  fullReset?: boolean;
}

export interface DemoAdminAdapterHost {
  getState: () => DemoPersistedState;
  nextUuid: () => string;
  nowIso: () => string;
  nowMs: () => number;
  commit: (next: DemoPersistedState, hints?: DemoMutationHints) => void;
  mapPassagemDto: (p: Passagem) => PassagemDto;
  mapMesaDto: (m: Mesa) => Awaited<ReturnType<AdminUnitApi['atualizarMesa']>>['mesa'];
  mapFilasDto: () => Awaited<ReturnType<AdminUnitApi['listarFilas']>>['filas'];
  mapEtapasDto: () => Awaited<ReturnType<AdminUnitApi['listarEtapas']>>['etapas'];
  mapDestinosDto: () => Awaited<ReturnType<AdminUnitApi['listarDestinos']>>['destinos'];
}

function findOrThrow<T extends { id: string }>(
  list: readonly T[],
  id: string,
  label: string,
): T {
  const item = list.find((entry) => entry.id === id);
  if (!item) {
    throw new DomainError('NOT_FOUND', `${label} não encontrada.`);
  }
  return item;
}

function withOrgMeta<T extends object>(
  entity: T,
  state: DemoPersistedState,
): T & { organizacao_id: string; criado_em: string } {
  return {
    ...entity,
    organizacao_id: DEMO_ORG_ID,
    criado_em: state.unidade.criado_em,
  };
}

function mapEscopos(
  host: DemoAdminAdapterHost,
  escopos: readonly DispositivoEscopoPayload[],
) {
  return escopos.map((esc) => ({
    id: host.nextUuid(),
    etapa_id: esc.etapa_id ?? null,
    destino_id: esc.destino_id ?? null,
  }));
}

function pickUniqueNonTrivialPin(
  atendentes: readonly DemoAtendenteRecord[],
  excludeId: string,
): string {
  const usedPins = new Set(
    atendentes.filter((a) => a.ativo && a.id !== excludeId).map((a) => a.pin),
  );
  for (let candidate = 1357; candidate <= 9753; candidate += 113) {
    const str = String(candidate).padStart(4, '0');
    if (!isPinTrivial(str) && !usedPins.has(str)) {
      return str;
    }
  }
  return '7391';
}

export function createDemoAdminApiAdapter(host: DemoAdminAdapterHost): AdminUnitApi {
  return {
    listarFilas: async () => ({ filas: host.mapFilasDto() }),

    criarFila: async (_unidadeId, input) => {
      const state = host.getState();
      const prefixo = input.prefixo.trim().toUpperCase();
      validarPrefixoFila(prefixo);
      const novaFila: Fila = {
        id: host.nextUuid(),
        unidade_id: state.unidade.id,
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
      const nextFilas = [...state.domainState.filas, novaFila];
      validarConfiguracaoFilas(nextFilas);
      host.commit(
        {
          ...state,
          domainState: { ...state.domainState, filas: nextFilas },
        },
        { filasUpdated: true },
      );
      return { fila: withOrgMeta(novaFila, state) };
    },

    atualizarFila: async (_unidadeId, filaId, input) => {
      const state = host.getState();
      const atual = findOrThrow(state.domainState.filas, filaId, 'Fila');
      const atualizada = validarEdicaoFila(atual, input, state.domainState.filas);
      host.commit(
        {
          ...state,
          domainState: {
            ...state.domainState,
            filas: state.domainState.filas.map((f) =>
              f.id === filaId ? atualizada : f,
            ),
          },
        },
        { filasUpdated: true },
      );
      return { fila: withOrgMeta(atualizada, state) };
    },

    listarEtapas: async () => ({ etapas: host.mapEtapasDto() }),

    criarEtapa: async (_unidadeId, input) => {
      const state = host.getState();
      const nova = {
        id: host.nextUuid(),
        unidade_id: state.unidade.id,
        nome: input.nome.trim(),
        ordem: input.ordem,
        rotulo_mesa: input.rotulo_mesa.trim(),
        meta_tma_minutos: input.meta_tma_minutos,
        ativo: true,
      };
      host.commit({
        ...state,
        domainState: {
          ...state.domainState,
          etapas: [...state.domainState.etapas, nova],
        },
      });
      return { etapa: withOrgMeta(nova, state) };
    },

    atualizarEtapa: async (_unidadeId, etapaId, input) => {
      const state = host.getState();
      const atual = findOrThrow(state.domainState.etapas, etapaId, 'Etapa');
      const atualizada = { ...atual, ...input };
      host.commit({
        ...state,
        domainState: {
          ...state.domainState,
          etapas: state.domainState.etapas.map((e) =>
            e.id === etapaId ? atualizada : e,
          ),
        },
      });
      return { etapa: withOrgMeta(atualizada, state) };
    },

    listarDestinos: async () => ({ destinos: host.mapDestinosDto() }),

    criarDestino: async (_unidadeId, input) => {
      const state = host.getState();
      const novo = {
        id: host.nextUuid(),
        unidade_id: state.unidade.id,
        etapa_id: input.etapa_id,
        nome: input.nome.trim(),
        sla_minutos: input.sla_minutos,
        ativo: true,
      };
      host.commit({
        ...state,
        domainState: {
          ...state.domainState,
          destinos: [...state.domainState.destinos, novo],
        },
      });
      return { destino: withOrgMeta(novo, state) };
    },

    atualizarDestino: async (_unidadeId, destinoId, input) => {
      const state = host.getState();
      const atual = findOrThrow(state.domainState.destinos, destinoId, 'Destino');
      const atualizado = { ...atual, ...input };
      host.commit({
        ...state,
        domainState: {
          ...state.domainState,
          destinos: state.domainState.destinos.map((d) =>
            d.id === destinoId ? atualizado : d,
          ),
        },
      });
      return { destino: withOrgMeta(atualizado, state) };
    },

    listarMesas: async () => ({
      mesas: host.getState().domainState.mesas.map((m) => host.mapMesaDto(m)),
    }),

    criarMesa: async (_unidadeId, input) => {
      const state = host.getState();
      const nova: Mesa = {
        id: host.nextUuid(),
        unidade_id: state.unidade.id,
        etapa_id: input.etapa_id,
        destino_id: input.destino_id,
        nome: input.nome.trim(),
        status: 'fechada',
        atendente_atual_id: null,
        fila_ids: [...input.fila_ids],
        ativo: true,
      };
      host.commit(
        {
          ...state,
          domainState: {
            ...state.domainState,
            mesas: [...state.domainState.mesas, nova],
          },
        },
        { updatedMesaIds: [nova.id] },
      );
      return { mesa: host.mapMesaDto(nova) };
    },

    atualizarMesa: async (_unidadeId, mesaId, input) => {
      const state = host.getState();
      const atual = findOrThrow(state.domainState.mesas, mesaId, 'Mesa');
      const atualizada: Mesa = { ...atual, ...input };
      host.commit(
        {
          ...state,
          domainState: {
            ...state.domainState,
            mesas: state.domainState.mesas.map((m) =>
              m.id === mesaId ? atualizada : m,
            ),
          },
        },
        { updatedMesaIds: [mesaId] },
      );
      return { mesa: host.mapMesaDto(atualizada) };
    },

    atualizarConfiguracoes: async (_unidadeId, input) => {
      const state = host.getState();
      const nextHorarioResumo =
        input.horarios_funcionamento !== undefined &&
        input.horarios_funcionamento !== null
          ? formatHorariosFuncionamentoResumo(input.horarios_funcionamento)
          : (input.horario_funcionamento ?? state.unidade.horario_funcionamento);
      const updatedUnidade: UnidadeDto = {
        ...state.unidade,
        ...input,
        horario_funcionamento: nextHorarioResumo,
        atualizado_em: host.nowIso(),
      };
      host.commit(
        {
          ...state,
          unidade: updatedUnidade,
          domainState: {
            ...state.domainState,
            modo_multi_etapa: updatedUnidade.modo_multi_etapa,
          },
        },
        { unitConfigUpdated: true },
      );
      return { unidade: updatedUnidade };
    },

    reaplicarTemplate: async (_unidadeId, templateNicho: TemplateNichoKey) => {
      const state = host.getState();
      validarReaplicacaoTemplateNicho(state.domainState);
      const fresh = buildDemoSeedState(
        templateNicho,
        host.nowMs(),
        state.unidade.locale,
      );
      const nextUnidade: UnidadeDto = {
        ...fresh.unidade,
        recepcao_aberta: state.domainState.recepcao_aberta,
      };
      host.commit(
        {
          ...state,
          unidade: nextUnidade,
          domainState: {
            ...state.domainState,
            modo_multi_etapa: fresh.domainState.modo_multi_etapa,
            etapas: fresh.domainState.etapas,
            destinos: fresh.domainState.destinos,
            filas: fresh.domainState.filas,
            mesas: fresh.domainState.mesas,
            swrr_scopes: [],
          },
        },
        { unitConfigUpdated: true, filasUpdated: true, fullReset: true },
      );
      return {
        unidade: nextUnidade,
        etapas: host.mapEtapasDto(),
        destinos: host.mapDestinosDto(),
        filas: host.mapFilasDto(),
        mesas: host.getState().domainState.mesas.map((m) => host.mapMesaDto(m)),
      };
    },

    listarAtendentes: async () => ({
      atendentes: host.getState().atendentes.map(stripPinFromAtendente),
    }),

    criarAtendente: async (_unidadeId, input) => {
      const state = host.getState();
      let pin = input.pin ?? '';
      if (input.modo_autenticacao === 'pin') {
        validarPinAtendente(pin);
        if (state.atendentes.some((a) => a.ativo && a.pin === pin)) {
          throw new DomainError(
            'PIN_DUPLICATE',
            'Este PIN já está em uso por outro Atendente ativo.',
          );
        }
      } else {
        pin = '0000';
      }
      const nowIso = host.nowIso();
      const novo: DemoAtendenteRecord = {
        id: host.nextUuid(),
        organizacao_id: DEMO_ORG_ID,
        unidade_id: state.unidade.id,
        usuario_id: input.usuario_id ?? null,
        nome: input.nome.trim(),
        modo_autenticacao: input.modo_autenticacao,
        ativo: true,
        pin,
        criado_em: nowIso,
        atualizado_em: nowIso,
      };
      host.commit({
        ...state,
        atendentes: [...state.atendentes, novo],
      });
      return { atendente: stripPinFromAtendente(novo) };
    },

    atualizarAtendente: async (_unidadeId, atendenteId, input) => {
      const state = host.getState();
      const atual = findOrThrow(state.atendentes, atendenteId, 'Atendente');
      const atualizado: DemoAtendenteRecord = {
        ...atual,
        ...input,
        atualizado_em: host.nowIso(),
      };
      host.commit({
        ...state,
        atendentes: state.atendentes.map((a) =>
          a.id === atendenteId ? atualizado : a,
        ),
      });
      return { atendente: stripPinFromAtendente(atualizado) };
    },

    redefinirPinAtendente: async (_unidadeId, atendenteId) => {
      const state = host.getState();
      const atual = findOrThrow(state.atendentes, atendenteId, 'Atendente');
      const generatedPin = pickUniqueNonTrivialPin(state.atendentes, atendenteId);
      const atualizado: DemoAtendenteRecord = {
        ...atual,
        pin: generatedPin,
        atualizado_em: host.nowIso(),
      };
      host.commit({
        ...state,
        atendentes: state.atendentes.map((a) =>
          a.id === atendenteId ? atualizado : a,
        ),
      });
      return { atendente: stripPinFromAtendente(atualizado), pin_gerado: generatedPin };
    },

    listarDispositivos: async () => ({
      dispositivos: host.getState().dispositivos.filter((d) => d.revogado_em === null),
    }),

    confirmarDispositivo: async (_unidadeId, input) => {
      const state = host.getState();
      const nowIso = host.nowIso();
      const novo: DispositivoPareadoDto = {
        id: host.nextUuid(),
        organizacao_id: DEMO_ORG_ID,
        unidade_id: state.unidade.id,
        tipo: input.tipo,
        apelido: input.apelido.trim(),
        mesa_padrao_id: input.mesa_padrao_id ?? null,
        escopos: mapEscopos(host, input.escopos ?? []),
        ultimo_heartbeat_em: nowIso,
        revogado_em: null,
        criado_em: nowIso,
      };
      host.commit({
        ...state,
        dispositivos: [...state.dispositivos, novo],
      });
      return { dispositivo: novo };
    },

    atualizarDispositivo: async (_unidadeId, dispositivoId, input) => {
      const state = host.getState();
      const atual = findOrThrow(state.dispositivos, dispositivoId, 'Dispositivo');
      const atualizado: DispositivoPareadoDto = {
        ...atual,
        ...(input.apelido !== undefined ? { apelido: input.apelido.trim() } : {}),
        ...(input.mesa_padrao_id !== undefined
          ? { mesa_padrao_id: input.mesa_padrao_id }
          : {}),
        ...(input.escopos !== undefined
          ? { escopos: mapEscopos(host, input.escopos) }
          : {}),
      };
      host.commit({
        ...state,
        dispositivos: state.dispositivos.map((d) =>
          d.id === dispositivoId ? atualizado : d,
        ),
      });
      return { dispositivo: atualizado };
    },

    revogarDispositivo: async (_unidadeId, dispositivoId) => {
      const state = host.getState();
      const atual = findOrThrow(state.dispositivos, dispositivoId, 'Dispositivo');
      const revogado: DispositivoPareadoDto = {
        ...atual,
        revogado_em: host.nowIso(),
      };
      host.commit({
        ...state,
        dispositivos: state.dispositivos.map((d) =>
          d.id === dispositivoId ? revogado : d,
        ),
      });
      return { dispositivo: revogado };
    },

    listarPendencias: async () => {
      const passagens = host.getState().domainState.passagens;
      return {
        puladas: passagens
          .filter((p) => p.estado === 'pulada')
          .map((p) => host.mapPassagemDto(p)),
        encaminhadas_aguardando: passagens
          .filter((p) => p.estado === 'esperando' && p.ordem > 1)
          .map((p) => host.mapPassagemDto(p)),
      };
    },

    listarEventos: async (_unidadeId, query = {}) => {
      const filtered = host
        .getState()
        .eventos.filter((ev) => (query.tipo ? ev.tipo === query.tipo : true))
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
      const state = host.getState();
      const d = state.domainState;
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
      const rows = state.eventos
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
