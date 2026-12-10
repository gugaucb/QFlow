import {
  RECHAMADA_COOLDOWN_MS,
  RECHAMADA_LEMBRETE_A_PARTIR_DE,
  type ExpedienteEncerradoPor,
  type ExpedienteEncerramentoModo,
  type ForcarPausaDesfecho,
  type PassagemEstado,
} from './constants.js';
import { DomainError } from './errors.js';
import {
  listarPassagensElegiveisParaMesa,
  obterEscopoSwrr,
  resolverSlaMinutosVigente,
  selecionarProximaPassagem,
} from './swrr.js';
import type {
  Destino,
  Etapa,
  EventoDominio,
  Mesa,
  Passagem,
  Senha,
  SwrrScopeState,
  UnidadeOperacionalState,
} from './types.js';

const TRANSICOES_VALIDAS: Record<PassagemEstado, readonly PassagemEstado[]> = {
  esperando: ['em_atendimento', 'expirada'],
  em_atendimento: ['concluida', 'pulada', 'esperando'],
  pulada: ['em_atendimento', 'esperando'],
  concluida: [],
  expirada: [],
};

export function podeTransicionarEstado(de: PassagemEstado, para: PassagemEstado): boolean {
  return TRANSICOES_VALIDAS[de].includes(para);
}

function exigirMesa(state: UnidadeOperacionalState, mesaId: string): Mesa {
  const mesa = state.mesas.find((m) => m.id === mesaId);
  if (!mesa) {
    throw new DomainError('NOT_FOUND', `Mesa ${mesaId} nao encontrada.`);
  }
  if (!mesa.ativo) {
    throw new DomainError('VALIDATION_ERROR', `Mesa ${mesa.nome} esta inativa.`);
  }
  return mesa;
}

function exigirMesaAbertaComAtendente(state: UnidadeOperacionalState, mesaId: string): Mesa {
  const mesa = exigirMesa(state, mesaId);
  if (mesa.status !== 'aberta') {
    throw new DomainError('VALIDATION_ERROR', `Mesa ${mesa.nome} nao esta aberta.`);
  }
  if (!mesa.atendente_atual_id) {
    throw new DomainError('UNAUTHORIZED', `Mesa ${mesa.nome} nao possui Atendente ativo.`);
  }
  return mesa;
}

function exigirPassagemAtivaDaMesa(state: UnidadeOperacionalState, mesaId: string): Passagem {
  const passagem = state.passagens.find(
    (p) => p.mesa_id === mesaId && p.estado === 'em_atendimento',
  );
  if (!passagem) {
    throw new DomainError(
      'PASSAGEM_INVALID_STATE',
      `Nenhuma Passagem em atendimento na Mesa ${mesaId}.`,
    );
  }
  return passagem;
}

function substituirPassagem(
  passagens: readonly Passagem[],
  atualizada: Passagem,
): Passagem[] {
  return passagens.map((p) => (p.id === atualizada.id ? atualizada : p));
}

function exigirEtapaEDestino(
  state: UnidadeOperacionalState,
  etapaId: string,
  destinoId: string,
): { etapa: Etapa; destino: Destino } {
  const etapa = state.etapas.find((e) => e.id === etapaId);
  const destino = state.destinos.find((d) => d.id === destinoId);
  if (!etapa || !destino) {
    throw new DomainError('NOT_FOUND', 'Etapa ou Destino nao encontrado na Unidade.');
  }
  return { etapa, destino };
}

function exigirTransicaoValida(passagem: Passagem, para: PassagemEstado): void {
  if (!podeTransicionarEstado(passagem.estado, para)) {
    throw new DomainError(
      'PASSAGEM_INVALID_STATE',
      `Transicao invalida de '${passagem.estado}' para '${para}'.`,
      { estado: passagem.estado, destino_estado: para },
    );
  }
}

function exigirExpedienteNaoEncerrado(state: UnidadeOperacionalState): void {
  if (state.expediente.status === 'encerrado') {
    throw new DomainError(
      'PASSAGEM_INVALID_STATE',
      'Nao e permitido movimentar Passagens apos o encerramento do Expediente.',
    );
  }
}

function concluirPassagemAtivaImplicitamente(
  passagens: readonly Passagem[],
  mesa: Mesa,
  serverNow: string,
  eventos: EventoDominio[],
): { passagens: Passagem[]; concluidaImplicitamente: Passagem | null } {
  const ativa = passagens.find(
    (p) => p.mesa_id === mesa.id && p.estado === 'em_atendimento',
  );
  if (!ativa) {
    return { passagens: [...passagens], concluidaImplicitamente: null };
  }
  const concluida = buildConcluidaPassagem(ativa, serverNow);
  eventos.push({
    tipo: 'conclusao',
    senha_id: ativa.senha_id,
    passagem_id: ativa.id,
    mesa_id: mesa.id,
    atendente_id: mesa.atendente_atual_id,
    criado_em: serverNow,
    payload: { motivo: 'conclusao_implicita' },
  });
  return {
    passagens: substituirPassagem(passagens, concluida),
    concluidaImplicitamente: concluida,
  };
}

function aplicarEncaminhamentoDePassagem(params: {
  state: UnidadeOperacionalState;
  ativa: Passagem;
  mesaId: string;
  atendenteId: string | null;
  destinoId: string;
  novaPassagemId: string;
  serverNow: string;
  motivoConclusao: string;
  atorUsuarioId?: string | null;
}): {
  state: UnidadeOperacionalState;
  passagem_concluida: Passagem;
  nova_passagem: Passagem;
  eventos: EventoDominio[];
} {
  const { state, ativa, mesaId, atendenteId, destinoId, novaPassagemId, serverNow } = params;
  const destino = state.destinos.find((d) => d.id === destinoId);
  if (!destino || !destino.ativo) {
    throw new DomainError('VALIDATION_ERROR', 'Destino de encaminhamento invalido ou inativo.');
  }
  if (destino.id === ativa.destino_id) {
    throw new DomainError(
      'VALIDATION_ERROR',
      'Nao e permitido encaminhar imediatamente para o mesmo Destino ativo.',
    );
  }

  const concluida = buildConcluidaPassagem(ativa, serverNow);
  const novaPassagem: Passagem = {
    id: novaPassagemId,
    unidade_id: state.unidade_id,
    expediente_id: state.expediente.id,
    senha_id: ativa.senha_id,
    fila_id: ativa.fila_id,
    etapa_id: destino.etapa_id,
    destino_id: destino.id,
    ordem: ativa.ordem + 1,
    estado: 'esperando',
    mesa_id: null,
    atendente_id: null,
    sla_minutos_aplicado: null,
    estourou_sla: null,
    entrada_em: serverNow,
    chamada_em: null,
    finalizada_em: null,
    total_chamadas: 0,
    ultima_chamada_em: null,
  };

  const extraAtor =
    params.atorUsuarioId !== undefined ? { ator_usuario_id: params.atorUsuarioId } : {};

  return {
    state: {
      ...state,
      passagens: [...substituirPassagem(state.passagens, concluida), novaPassagem],
    },
    passagem_concluida: concluida,
    nova_passagem: novaPassagem,
    eventos: [
      {
        tipo: 'conclusao',
        senha_id: concluida.senha_id,
        passagem_id: concluida.id,
        mesa_id: mesaId,
        atendente_id: atendenteId,
        criado_em: serverNow,
        payload: { motivo: params.motivoConclusao, ...extraAtor },
      },
      {
        tipo: 'encaminhamento',
        senha_id: novaPassagem.senha_id,
        passagem_id: novaPassagem.id,
        mesa_id: mesaId,
        atendente_id: atendenteId,
        criado_em: serverNow,
        payload: {
          origem_destino_id: ativa.destino_id,
          destino_id: destino.id,
          ordem: novaPassagem.ordem,
          ...extraAtor,
        },
      },
    ],
  };
}

function buildConcluidaPassagem(passagem: Passagem, serverNow: string): Passagem {
  return {
    ...passagem,
    estado: 'concluida',
    finalizada_em: serverNow,
  };
}

export interface EmitirSenhaInput {
  fila_id: string;
  senha_id: string;
  passagem_id: string;
  server_now: string;
}

export interface EmitirSenhaResult {
  state: UnidadeOperacionalState;
  senha: Senha;
  passagem: Passagem;
  eventos: EventoDominio[];
}

export function emitirSenha(
  state: UnidadeOperacionalState,
  input: EmitirSenhaInput,
): EmitirSenhaResult {
  if (!state.recepcao_aberta || state.expediente.status !== 'aberto') {
    throw new DomainError(
      'RECEPTION_CLOSED',
      'A recepcao esta fechada para emissao de novas Senhas.',
    );
  }

  const fila = state.filas.find((f) => f.id === input.fila_id);
  if (!fila || !fila.ativo) {
    throw new DomainError('VALIDATION_ERROR', 'Fila invalida ou inativa para emissao.');
  }

  const etapaInicial = [...state.etapas]
    .filter((e) => e.ativo)
    .sort((a, b) => a.ordem - b.ordem)[0];
  if (!etapaInicial) {
    throw new DomainError('VALIDATION_ERROR', 'Unidade nao possui Etapa inicial ativa.');
  }

  const destinoInicial = state.destinos.find(
    (d) => d.etapa_id === etapaInicial.id && d.ativo,
  );
  if (!destinoInicial) {
    throw new DomainError('VALIDATION_ERROR', 'Etapa inicial nao possui Destino ativo.');
  }

  const numeroSequencial = (state.contadores_por_fila[fila.id] ?? 0) + 1;
  const codigo = `${fila.prefixo}-${String(numeroSequencial).padStart(3, '0')}`;

  const senha: Senha = {
    id: input.senha_id,
    unidade_id: state.unidade_id,
    expediente_id: state.expediente.id,
    fila_id: fila.id,
    codigo,
    numero_sequencial: numeroSequencial,
    peso_herdado: fila.peso,
    emitida_em: input.server_now,
  };

  const passagem: Passagem = {
    id: input.passagem_id,
    unidade_id: state.unidade_id,
    expediente_id: state.expediente.id,
    senha_id: senha.id,
    fila_id: fila.id,
    etapa_id: etapaInicial.id,
    destino_id: destinoInicial.id,
    ordem: 1,
    estado: 'esperando',
    mesa_id: null,
    atendente_id: null,
    sla_minutos_aplicado: null,
    estourou_sla: null,
    entrada_em: input.server_now,
    chamada_em: null,
    finalizada_em: null,
    total_chamadas: 0,
    ultima_chamada_em: null,
  };

  const evento: EventoDominio = {
    tipo: 'emissao',
    senha_id: senha.id,
    passagem_id: passagem.id,
    mesa_id: null,
    atendente_id: null,
    criado_em: input.server_now,
    payload: { codigo: senha.codigo, fila_id: fila.id },
  };

  return {
    state: {
      ...state,
      senhas: [...state.senhas, senha],
      passagens: [...state.passagens, passagem],
      contadores_por_fila: {
        ...state.contadores_por_fila,
        [fila.id]: numeroSequencial,
      },
    },
    senha,
    passagem,
    eventos: [evento],
  };
}

export interface ChamarProximoInput {
  mesa_id: string;
  server_now: string;
}

export interface ChamarProximoResult {
  state: UnidadeOperacionalState;
  passagem: Passagem;
  passagem_concluida_implicitamente: Passagem | null;
  motivo: 'sla_urgency' | 'swrr';
  eventos: EventoDominio[];
}

export function chamarProximo(
  state: UnidadeOperacionalState,
  input: ChamarProximoInput,
): ChamarProximoResult {
  const mesa = exigirMesaAbertaComAtendente(state, input.mesa_id);
  const { etapa, destino } = exigirEtapaEDestino(state, mesa.etapa_id, mesa.destino_id);
  const escopo = obterEscopoSwrr(state, mesa, etapa);

  const scopeAtual = state.swrr_scopes.find(
    (s) => s.escopo_tipo === escopo.escopo_tipo && s.escopo_id === escopo.escopo_id,
  );
  const candidatos = listarPassagensElegiveisParaMesa(state, mesa);
  const senhasById = new Map(state.senhas.map((s) => [s.id, s]));
  const filasById = new Map(state.filas.map((f) => [f.id, f]));

  const selecao = selecionarProximaPassagem({
    candidatos,
    senhasById,
    filasById,
    etapa,
    destino,
    saldosAtuais: scopeAtual?.saldos ?? {},
    server_now: input.server_now,
  });

  // Never conclude active passagem if queue is empty!
  if (!selecao) {
    throw new DomainError('QUEUE_EMPTY', 'Nao ha Passagens aguardando no escopo desta Mesa.');
  }

  const eventos: EventoDominio[] = [];
  const { passagens: comConclusao, concluidaImplicitamente } =
    concluirPassagemAtivaImplicitamente(state.passagens, mesa, input.server_now, eventos);

  const chamada: Passagem = {
    ...selecao.passagem,
    estado: 'em_atendimento',
    mesa_id: mesa.id,
    atendente_id: mesa.atendente_atual_id,
    sla_minutos_aplicado: selecao.sla_minutos_aplicado,
    estourou_sla: selecao.estourou_sla,
    chamada_em: input.server_now,
    ultima_chamada_em: input.server_now,
    total_chamadas: selecao.passagem.total_chamadas + 1,
  };
  const passagens = substituirPassagem(comConclusao, chamada);

  const novoScope: SwrrScopeState = {
    escopo_tipo: escopo.escopo_tipo,
    escopo_id: escopo.escopo_id,
    saldos: selecao.novos_saldos,
  };
  const swrrScopes = scopeAtual
    ? state.swrr_scopes.map((s) =>
        s.escopo_tipo === escopo.escopo_tipo && s.escopo_id === escopo.escopo_id
          ? novoScope
          : s,
      )
    : [...state.swrr_scopes, novoScope];

  eventos.push({
    tipo: 'chamada',
    senha_id: chamada.senha_id,
    passagem_id: chamada.id,
    mesa_id: mesa.id,
    atendente_id: mesa.atendente_atual_id,
    criado_em: input.server_now,
    payload: {
      motivo: selecao.motivo,
      estourou_sla: selecao.estourou_sla,
      sla_minutos_aplicado: selecao.sla_minutos_aplicado,
    },
  });

  return {
    state: {
      ...state,
      passagens,
      swrr_scopes: swrrScopes,
    },
    passagem: chamada,
    passagem_concluida_implicitamente: concluidaImplicitamente,
    motivo: selecao.motivo,
    eventos,
  };
}

export interface ChamarSenhaEspecificaInput {
  mesa_id: string;
  passagem_id: string;
  server_now: string;
}

export interface ChamarSenhaEspecificaResult {
  state: UnidadeOperacionalState;
  passagem: Passagem;
  passagem_concluida_implicitamente: Passagem | null;
  eventos: EventoDominio[];
}

export function chamarSenhaEspecifica(
  state: UnidadeOperacionalState,
  input: ChamarSenhaEspecificaInput,
): ChamarSenhaEspecificaResult {
  exigirExpedienteNaoEncerrado(state);
  const mesa = exigirMesaAbertaComAtendente(state, input.mesa_id);
  const { etapa, destino } = exigirEtapaEDestino(state, mesa.etapa_id, mesa.destino_id);

  const alvo = state.passagens.find((p) => p.id === input.passagem_id);
  if (!alvo) {
    throw new DomainError('NOT_FOUND', `Passagem ${input.passagem_id} nao encontrada.`);
  }
  if (alvo.expediente_id !== state.expediente.id) {
    throw new DomainError(
      'PASSAGEM_INVALID_STATE',
      'Passagem pertence a outro Expediente e nao pode ser chamada.',
    );
  }
  exigirTransicaoValida(alvo, 'em_atendimento');
  if (alvo.etapa_id !== mesa.etapa_id || alvo.destino_id !== mesa.destino_id) {
    throw new DomainError(
      'PASSAGEM_INVALID_STATE',
      'Passagem pertence a outro Destino ou Etapa fora do escopo desta Mesa.',
    );
  }

  const eventos: EventoDominio[] = [];
  const { passagens: comConclusao, concluidaImplicitamente } =
    concluirPassagemAtivaImplicitamente(state.passagens, mesa, input.server_now, eventos);

  const fila = state.filas.find((f) => f.id === alvo.fila_id);
  const slaAplicado = fila ? resolverSlaMinutosVigente(etapa, fila, destino) : null;
  const estourouSla =
    slaAplicado !== null
      ? Date.parse(input.server_now) - Date.parse(alvo.entrada_em) >= slaAplicado * 60_000
      : false;

  const chamada: Passagem = {
    ...alvo,
    estado: 'em_atendimento',
    mesa_id: mesa.id,
    atendente_id: mesa.atendente_atual_id,
    sla_minutos_aplicado: slaAplicado,
    estourou_sla: estourouSla,
    chamada_em: input.server_now,
    finalizada_em: null,
    ultima_chamada_em: input.server_now,
    total_chamadas: alvo.total_chamadas + 1,
  };
  const passagens = substituirPassagem(comConclusao, chamada);

  eventos.push({
    tipo: 'chamada',
    senha_id: chamada.senha_id,
    passagem_id: chamada.id,
    mesa_id: mesa.id,
    atendente_id: mesa.atendente_atual_id,
    criado_em: input.server_now,
    payload: { excecao_especifica: true, estado_anterior: alvo.estado },
  });

  // Deliberately leaves swrr_scopes untouched
  return {
    state: {
      ...state,
      passagens,
    },
    passagem: chamada,
    passagem_concluida_implicitamente: concluidaImplicitamente,
    eventos,
  };
}

export interface ChamarNovamenteResult {
  state: UnidadeOperacionalState;
  passagem: Passagem;
  lembrar_pular: boolean;
  eventos: EventoDominio[];
}

export function chamarNovamente(
  state: UnidadeOperacionalState,
  input: { mesa_id: string; server_now: string },
): ChamarNovamenteResult {
  const mesa = exigirMesaAbertaComAtendente(state, input.mesa_id);
  const ativa = exigirPassagemAtivaDaMesa(state, mesa.id);

  const refTimestamp = ativa.ultima_chamada_em ?? ativa.chamada_em;
  if (refTimestamp) {
    const elapsedMs = Date.parse(input.server_now) - Date.parse(refTimestamp);
    if (elapsedMs < RECHAMADA_COOLDOWN_MS) {
      throw new DomainError(
        'RECALL_COOLDOWN',
        'Aguarde 5 segundos entre chamadas consecutivas da mesma Senha.',
        { retry_after_ms: RECHAMADA_COOLDOWN_MS - Math.max(0, elapsedMs) },
      );
    }
  }

  const totalChamadas = ativa.total_chamadas + 1;
  const atualizada: Passagem = {
    ...ativa,
    total_chamadas: totalChamadas,
    ultima_chamada_em: input.server_now,
  };

  return {
    state: {
      ...state,
      passagens: substituirPassagem(state.passagens, atualizada),
    },
    passagem: atualizada,
    lembrar_pular: totalChamadas >= RECHAMADA_LEMBRETE_A_PARTIR_DE,
    eventos: [
      {
        tipo: 'rechamada',
        senha_id: atualizada.senha_id,
        passagem_id: atualizada.id,
        mesa_id: mesa.id,
        atendente_id: mesa.atendente_atual_id,
        criado_em: input.server_now,
        payload: { total_chamadas: totalChamadas },
      },
    ],
  };
}

export function concluirPassagem(
  state: UnidadeOperacionalState,
  input: { mesa_id: string; server_now: string },
): { state: UnidadeOperacionalState; passagem: Passagem; eventos: EventoDominio[] } {
  const mesa = exigirMesaAbertaComAtendente(state, input.mesa_id);
  const ativa = exigirPassagemAtivaDaMesa(state, mesa.id);
  const concluida = buildConcluidaPassagem(ativa, input.server_now);

  return {
    state: {
      ...state,
      passagens: substituirPassagem(state.passagens, concluida),
    },
    passagem: concluida,
    eventos: [
      {
        tipo: 'conclusao',
        senha_id: concluida.senha_id,
        passagem_id: concluida.id,
        mesa_id: mesa.id,
        atendente_id: mesa.atendente_atual_id,
        criado_em: input.server_now,
        payload: { motivo: 'conclusao_explicita' },
      },
    ],
  };
}

export function pularPassagem(
  state: UnidadeOperacionalState,
  input: { mesa_id: string; server_now: string; motivo?: string },
): { state: UnidadeOperacionalState; passagem: Passagem; eventos: EventoDominio[] } {
  const mesa = exigirMesaAbertaComAtendente(state, input.mesa_id);
  const ativa = exigirPassagemAtivaDaMesa(state, mesa.id);

  const pulada: Passagem = {
    ...ativa,
    estado: 'pulada',
    finalizada_em: input.server_now,
  };

  return {
    state: {
      ...state,
      passagens: substituirPassagem(state.passagens, pulada),
    },
    passagem: pulada,
    eventos: [
      {
        tipo: 'pulo',
        senha_id: pulada.senha_id,
        passagem_id: pulada.id,
        mesa_id: mesa.id,
        atendente_id: mesa.atendente_atual_id,
        criado_em: input.server_now,
        payload: input.motivo ? { motivo: input.motivo } : {},
      },
    ],
  };
}

export interface EncaminharPassagemInput {
  mesa_id: string;
  destino_id: string;
  nova_passagem_id: string;
  server_now: string;
}

export function encaminharPassagem(
  state: UnidadeOperacionalState,
  input: EncaminharPassagemInput,
): {
  state: UnidadeOperacionalState;
  passagem_concluida: Passagem;
  nova_passagem: Passagem;
  eventos: EventoDominio[];
} {
  const mesa = exigirMesaAbertaComAtendente(state, input.mesa_id);
  const ativa = exigirPassagemAtivaDaMesa(state, mesa.id);

  return aplicarEncaminhamentoDePassagem({
    state,
    ativa,
    mesaId: mesa.id,
    atendenteId: mesa.atendente_atual_id,
    destinoId: input.destino_id,
    novaPassagemId: input.nova_passagem_id,
    serverNow: input.server_now,
    motivoConclusao: 'encaminhamento',
  });
}

export function reencaminharPassagem(
  state: UnidadeOperacionalState,
  input: {
    passagem_id: string;
    novo_destino_id: string;
    server_now: string;
    atendente_id?: string | null;
    ator_usuario_id?: string | null;
  },
): { state: UnidadeOperacionalState; passagem: Passagem; eventos: EventoDominio[] } {
  const passagem = state.passagens.find((p) => p.id === input.passagem_id);
  if (!passagem) {
    throw new DomainError('NOT_FOUND', `Passagem ${input.passagem_id} nao encontrada.`);
  }
  if (passagem.estado !== 'esperando') {
    throw new DomainError(
      'PASSAGEM_INVALID_STATE',
      'Reencaminhar Destino so e permitido enquanto a Passagem esta esperando.',
      { estado: passagem.estado },
    );
  }

  const novoDestino = state.destinos.find((d) => d.id === input.novo_destino_id);
  if (!novoDestino || !novoDestino.ativo) {
    throw new DomainError('VALIDATION_ERROR', 'Novo Destino invalido ou inativo.');
  }
  if (novoDestino.id === passagem.destino_id) {
    throw new DomainError('VALIDATION_ERROR', 'A Passagem ja esta neste Destino.');
  }

  // Preserves original `entrada_em`
  const atualizada: Passagem = {
    ...passagem,
    etapa_id: novoDestino.etapa_id,
    destino_id: novoDestino.id,
  };

  return {
    state: {
      ...state,
      passagens: substituirPassagem(state.passagens, atualizada),
    },
    passagem: atualizada,
    eventos: [
      {
        tipo: 'reencaminhamento',
        senha_id: atualizada.senha_id,
        passagem_id: atualizada.id,
        mesa_id: null,
        atendente_id: input.atendente_id ?? null,
        criado_em: input.server_now,
        payload: {
          destino_anterior_id: passagem.destino_id,
          novo_destino_id: novoDestino.id,
          ator_usuario_id: input.ator_usuario_id ?? null,
        },
      },
    ],
  };
}

export function reinserirPassagem(
  state: UnidadeOperacionalState,
  input: { passagem_id: string; server_now: string; ator_usuario_id?: string | null },
): { state: UnidadeOperacionalState; passagem: Passagem; eventos: EventoDominio[] } {
  exigirExpedienteNaoEncerrado(state);
  const passagem = state.passagens.find((p) => p.id === input.passagem_id);
  if (!passagem) {
    throw new DomainError('NOT_FOUND', `Passagem ${input.passagem_id} nao encontrada.`);
  }
  if (passagem.expediente_id !== state.expediente.id) {
    throw new DomainError(
      'PASSAGEM_INVALID_STATE',
      'Passagem pertence a outro Expediente e nao pode ser reinserida.',
    );
  }
  if (passagem.estado !== 'pulada') {
    throw new DomainError(
      'PASSAGEM_INVALID_STATE',
      'Apenas Passagens puladas podem ser reinseridas na fila.',
      { estado: passagem.estado },
    );
  }
  exigirTransicaoValida(passagem, 'esperando');

  const possuiOutraAtiva = state.passagens.some(
    (p) =>
      p.id !== passagem.id &&
      p.senha_id === passagem.senha_id &&
      (p.estado === 'esperando' || p.estado === 'em_atendimento'),
  );
  if (possuiOutraAtiva) {
    throw new DomainError(
      'PASSAGEM_INVALID_STATE',
      'A Senha ja possui outra Passagem ativa em andamento.',
    );
  }

  const reinserida: Passagem = {
    ...passagem,
    estado: 'esperando',
    mesa_id: null,
    atendente_id: null,
    sla_minutos_aplicado: null,
    estourou_sla: null,
    entrada_em: input.server_now,
    chamada_em: null,
    finalizada_em: null,
  };

  return {
    state: {
      ...state,
      passagens: substituirPassagem(state.passagens, reinserida),
    },
    passagem: reinserida,
    eventos: [
      {
        tipo: 'reinsercao',
        senha_id: reinserida.senha_id,
        passagem_id: reinserida.id,
        mesa_id: null,
        atendente_id: null,
        criado_em: input.server_now,
        payload: { ator_usuario_id: input.ator_usuario_id ?? null },
      },
    ],
  };
}

export interface ForcarPausaInput {
  mesa_id: string;
  desfecho?: ForcarPausaDesfecho;
  destino_id?: string;
  nova_passagem_id?: string;
  server_now: string;
  ator_usuario_id?: string | null;
}

export function forcarPausaMesa(
  state: UnidadeOperacionalState,
  input: ForcarPausaInput,
): { state: UnidadeOperacionalState; eventos: EventoDominio[] } {
  const mesa = exigirMesa(state, input.mesa_id);
  const ativa = state.passagens.find(
    (p) => p.mesa_id === mesa.id && p.estado === 'em_atendimento',
  );

  let nextState = state;
  let eventos: EventoDominio[] = [];

  if (ativa) {
    const desfecho = input.desfecho;
    if (!desfecho) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'Informe o desfecho da Passagem ativa ao forcar pausa da Mesa.',
      );
    }

    if (desfecho === 'concluir') {
      const concluida = buildConcluidaPassagem(ativa, input.server_now);
      nextState = {
        ...nextState,
        passagens: substituirPassagem(nextState.passagens, concluida),
      };
      eventos = [
        {
          tipo: 'conclusao',
          senha_id: concluida.senha_id,
          passagem_id: concluida.id,
          mesa_id: mesa.id,
          atendente_id: ativa.atendente_id,
          criado_em: input.server_now,
          payload: { motivo: 'forcar_pausa', ator_usuario_id: input.ator_usuario_id ?? null },
        },
      ];
    } else if (desfecho === 'encaminhar') {
      if (!input.destino_id || !input.nova_passagem_id) {
        throw new DomainError(
          'VALIDATION_ERROR',
          'Destino e nova_passagem_id sao obrigatorios para encaminhar ao pausar.',
        );
      }
      const enc = aplicarEncaminhamentoDePassagem({
        state: nextState,
        ativa,
        mesaId: mesa.id,
        atendenteId: ativa.atendente_id,
        destinoId: input.destino_id,
        novaPassagemId: input.nova_passagem_id,
        serverNow: input.server_now,
        motivoConclusao: 'forcar_pausa',
        atorUsuarioId: input.ator_usuario_id ?? null,
      });
      nextState = enc.state;
      eventos = enc.eventos;
    } else {
      // devolver_espera preserves original `entrada_em`
      const devolvida: Passagem = {
        ...ativa,
        estado: 'esperando',
        mesa_id: null,
        atendente_id: null,
        sla_minutos_aplicado: null,
        estourou_sla: null,
        chamada_em: null,
        finalizada_em: null,
      };
      nextState = {
        ...nextState,
        passagens: substituirPassagem(nextState.passagens, devolvida),
      };
      eventos = [
        {
          tipo: 'devolucao_pausa',
          senha_id: devolvida.senha_id,
          passagem_id: devolvida.id,
          mesa_id: mesa.id,
          atendente_id: ativa.atendente_id,
          criado_em: input.server_now,
          payload: {
            entrada_em_preservado: devolvida.entrada_em,
            ator_usuario_id: input.ator_usuario_id ?? null,
          },
        },
      ];
    }
  }

  return {
    state: {
      ...nextState,
      mesas: nextState.mesas.map((m) =>
        m.id === mesa.id ? { ...m, status: 'pausa' } : m,
      ),
    },
    eventos,
  };
}

export function trocarAtendenteMesa(
  state: UnidadeOperacionalState,
  input: {
    mesa_id: string;
    novo_atendente_id: string;
    server_now: string;
    ator_usuario_id?: string | null;
  },
): { state: UnidadeOperacionalState; eventos: EventoDominio[] } {
  const mesa = exigirMesa(state, input.mesa_id);
  const atendenteAnteriorId = mesa.atendente_atual_id;
  const ativa = state.passagens.find(
    (p) => p.mesa_id === mesa.id && p.estado === 'em_atendimento',
  );

  const passagens = ativa
    ? substituirPassagem(state.passagens, {
        ...ativa,
        atendente_id: input.novo_atendente_id,
      })
    : state.passagens;

  const eventos: EventoDominio[] = ativa
    ? [
        {
          tipo: 'troca_atendente',
          senha_id: ativa.senha_id,
          passagem_id: ativa.id,
          mesa_id: mesa.id,
          atendente_id: input.novo_atendente_id,
          criado_em: input.server_now,
          payload: {
            atendente_anterior_id: atendenteAnteriorId,
            novo_atendente_id: input.novo_atendente_id,
            ator_usuario_id: input.ator_usuario_id ?? null,
          },
        },
      ]
    : [];

  return {
    state: {
      ...state,
      mesas: state.mesas.map((m) =>
        m.id === mesa.id ? { ...m, atendente_atual_id: input.novo_atendente_id } : m,
      ),
      passagens,
    },
    eventos,
  };
}

export function encerrarExpediente(
  state: UnidadeOperacionalState,
  input: {
    modo: ExpedienteEncerramentoModo;
    encerrado_por?: ExpedienteEncerradoPor;
    server_now: string;
    ator_usuario_id?: string | null;
  },
): { state: UnidadeOperacionalState; eventos: EventoDominio[] } {
  if (input.modo === 'drenar') {
    return {
      state: {
        ...state,
        recepcao_aberta: false,
        expediente: {
          ...state.expediente,
          status: 'drenando',
        },
      },
      eventos: [],
    };
  }

  const encerradoPor: ExpedienteEncerradoPor = input.encerrado_por ?? 'manual_imediato';
  const isAutoVirada = encerradoPor === 'auto_virada';
  const eventos: EventoDominio[] = [];

  const passagens = state.passagens.map((p) => {
    if (p.estado === 'esperando') {
      const expirada: Passagem = {
        ...p,
        estado: 'expirada',
        finalizada_em: input.server_now,
      };
      eventos.push({
        tipo: isAutoVirada ? 'encerramento_automatico' : 'expiracao',
        senha_id: p.senha_id,
        passagem_id: p.id,
        mesa_id: null,
        atendente_id: null,
        criado_em: input.server_now,
        payload: {
          encerrado_por: encerradoPor,
          ator_usuario_id: input.ator_usuario_id ?? null,
        },
      });
      return expirada;
    }

    if (p.estado === 'em_atendimento') {
      const concluida = buildConcluidaPassagem(p, input.server_now);
      eventos.push({
        tipo: isAutoVirada ? 'encerramento_automatico' : 'conclusao',
        senha_id: p.senha_id,
        passagem_id: p.id,
        mesa_id: p.mesa_id,
        atendente_id: p.atendente_id,
        criado_em: input.server_now,
        payload: {
          encerrado_por: encerradoPor,
          ator_usuario_id: input.ator_usuario_id ?? null,
        },
      });
      return concluida;
    }

    return p;
  });

  return {
    state: {
      ...state,
      recepcao_aberta: false,
      expediente: {
        ...state.expediente,
        status: 'encerrado',
        encerrado_em: input.server_now,
        encerrado_por: encerradoPor,
      },
      passagens,
    },
    eventos,
  };
}
