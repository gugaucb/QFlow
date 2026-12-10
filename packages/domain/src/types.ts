import type {
  CorSwatchKey,
  EventoSenhaTipo,
  ExpedienteEncerradoPor,
  ExpedienteStatus,
  MesaStatus,
  PassagemEstado,
  SwrrEscopoTipo,
} from './constants.js';

export interface DicionarioRotulos {
  rotulo_pessoa: string;
}

export interface Fila {
  id: string;
  unidade_id: string;
  nome: string;
  prefixo: string;
  obrigatoria: boolean;
  peso: number;
  sla_minutos: number | null;
  encaminha_por_padrao: boolean;
  descricao_curta: string | null;
  icone: string;
  cor_swatch: CorSwatchKey;
  ativo: boolean;
}

export interface Etapa {
  id: string;
  unidade_id: string;
  nome: string;
  ordem: number;
  rotulo_mesa: string;
  meta_tma_minutos: number | null;
  ativo: boolean;
}

export interface Destino {
  id: string;
  unidade_id: string;
  etapa_id: string;
  nome: string;
  sla_minutos: number | null;
  ativo: boolean;
}

export interface Mesa {
  id: string;
  unidade_id: string;
  etapa_id: string;
  destino_id: string;
  nome: string;
  status: MesaStatus;
  atendente_atual_id: string | null;
  fila_ids: string[];
  ativo: boolean;
}

export interface Senha {
  id: string;
  unidade_id: string;
  expediente_id: string;
  fila_id: string;
  codigo: string;
  numero_sequencial: number;
  peso_herdado: number;
  emitida_em: string;
}

export interface Passagem {
  id: string;
  unidade_id: string;
  expediente_id: string;
  senha_id: string;
  fila_id: string;
  etapa_id: string;
  destino_id: string;
  ordem: number;
  estado: PassagemEstado;
  mesa_id: string | null;
  atendente_id: string | null;
  sla_minutos_aplicado: number | null;
  estourou_sla: boolean | null;
  entrada_em: string;
  chamada_em: string | null;
  finalizada_em: string | null;
  total_chamadas: number;
  ultima_chamada_em: string | null;
}

export interface SwrrScopeState {
  escopo_tipo: SwrrEscopoTipo;
  escopo_id: string;
  saldos: Record<string, number>;
}

export interface Expediente {
  id: string;
  unidade_id: string;
  data_operacional: string;
  status: ExpedienteStatus;
  aberto_em: string;
  encerrado_em: string | null;
  encerrado_por: ExpedienteEncerradoPor | null;
}

export interface EventoDominio {
  tipo: EventoSenhaTipo;
  senha_id: string;
  passagem_id: string | null;
  mesa_id: string | null;
  atendente_id: string | null;
  criado_em: string;
  payload: Record<string, unknown>;
}

export interface UnidadeOperacionalState {
  unidade_id: string;
  recepcao_aberta: boolean;
  modo_multi_etapa: boolean;
  expediente: Expediente;
  etapas: Etapa[];
  destinos: Destino[];
  filas: Fila[];
  mesas: Mesa[];
  senhas: Senha[];
  passagens: Passagem[];
  swrr_scopes: SwrrScopeState[];
  contadores_por_fila: Record<string, number>;
}

export interface ProximaPassagemSelecao {
  passagem: Passagem;
  motivo: 'sla_urgency' | 'swrr';
  sla_minutos_aplicado: number | null;
  estourou_sla: boolean;
  novos_saldos: Record<string, number>;
}

export interface PosicaoSenhaProjecao {
  passagem_id: string;
  estado: 'esperando' | 'em_atendimento';
  pessoas_a_frente: number;
  tem_prioridade_maior: boolean;
}
