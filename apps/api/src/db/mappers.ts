import type {
  AtendenteDto,
  AuditoriaPlataformaDto,
  ConviteOrganizacaoDto,
  DestinoDto,
  DispositivoEscopoDto,
  DispositivoPareadoContextoDto,
  DispositivoPareadoDto,
  EtapaDto,
  EventoSenhaDto,
  ExpedienteDto,
  FilaDto,
  MesaDto,
  OrganizacaoDto,
  PassagemDto,
  SenhaDto,
  SwrrScopeDto,
  UnidadeDto,
  UsuarioDto,
} from '@qflow/contracts';
import type {
  AtendenteAuthModo,
  CorSwatchKey,
  DispositivoTipo,
  EventoSenhaTipo,
  ExpedienteEncerradoPor,
  HorariosFuncionamentoPorDia,
  ExpedienteStatus,
  MesaStatus,
  OrganizacaoStatus,
  PassagemEstado,
  QFlowLocale,
  SwrrEscopoTipo,
  TemplateNichoKey,
  UsuarioPapel,
} from '@qflow/domain';
import { toIsoString } from '../http/error-envelope.js';

export interface OrganizacaoDbRow {
  id: string;
  nome: string;
  slug: string;
  status: OrganizacaoStatus;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

export interface ConviteOrganizacaoDbRow {
  id: string;
  organizacao_id: string;
  email: string;
  papel: 'org_admin' | 'unit_admin';
  expira_em: Date | string;
  aceito_em: Date | string | null;
  criado_em: Date | string;
}

export interface UnidadeDbRow {
  id: string;
  organizacao_id: string;
  nome: string;
  slug: string;
  timezone: string;
  locale?: QFlowLocale;
  hora_virada_expediente: string;
  recepcao_aberta: boolean;
  horario_funcionamento: string;
  horarios_funcionamento: HorariosFuncionamentoPorDia | string | null;
  abertura_emergencial: boolean;
  template_nicho: TemplateNichoKey;
  modo_multi_etapa: boolean;
  dicionario_rotulos: { rotulo_pessoa: string } | string;
  voz_sintetizada: boolean;
  fonte_extra_grande_padrao: boolean;
  impressao_termica: boolean;
  midia_tv: boolean;
  video_propaganda_url: string | null;
  modo_privacidade_lgpd: boolean;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

export interface UsuarioDbRow {
  id: string;
  organizacao_id: string | null;
  nome: string;
  email: string;
  papel: UsuarioPapel;
  locale?: QFlowLocale | null;
  ativo: boolean;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

export interface DispositivoDbRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  tipo: DispositivoTipo;
  apelido: string;
  locale?: QFlowLocale | null;
  mesa_padrao_id: string | null;
  ultimo_heartbeat_em: Date | string | null;
  revogado_em: Date | string | null;
  criado_em: Date | string;
}

export interface DispositivoContextoDbRow extends DispositivoDbRow {
  organizacao_slug: string;
  organizacao_nome: string;
  unidade_slug: string;
  unidade_nome: string;
}

export interface DispositivoEscopoDbRow {
  id: string;
  dispositivo_id: string;
  etapa_id: string | null;
  destino_id: string | null;
}

export interface AuditoriaPlataformaDbRow {
  seq: number | string;
  id: string;
  ator_super_admin_id: string | null;
  ator_sistema_modulo?: string | null;
  ator_sistema_motivo?: string | null;
  organizacao_alvo_id: string | null;
  acao: string;
  payload: Record<string, unknown> | string;
  ip: string;
  criado_em: Date | string;
}

export function mapOrganizacaoRow(row: OrganizacaoDbRow): OrganizacaoDto {
  return {
    id: row.id,
    nome: row.nome,
    slug: row.slug,
    status: row.status,
    criado_em: toIsoString(row.criado_em),
    atualizado_em: toIsoString(row.atualizado_em),
  };
}

export function mapConviteRow(row: ConviteOrganizacaoDbRow): ConviteOrganizacaoDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    email: row.email,
    papel: row.papel,
    expira_em: toIsoString(row.expira_em),
    aceito_em: row.aceito_em ? toIsoString(row.aceito_em) : null,
    criado_em: toIsoString(row.criado_em),
  };
}

export function mapUnidadeRow(row: UnidadeDbRow): UnidadeDto {
  const rotulos =
    typeof row.dicionario_rotulos === 'string'
      ? (JSON.parse(row.dicionario_rotulos) as { rotulo_pessoa: string })
      : row.dicionario_rotulos;

  const horarios =
    typeof row.horarios_funcionamento === 'string'
      ? (JSON.parse(row.horarios_funcionamento) as HorariosFuncionamentoPorDia)
      : (row.horarios_funcionamento ?? null);

  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    nome: row.nome,
    slug: row.slug,
    timezone: row.timezone,
    locale: row.locale ?? 'en',
    hora_virada_expediente: row.hora_virada_expediente,
    recepcao_aberta: row.recepcao_aberta,
    horario_funcionamento: row.horario_funcionamento,
    horarios_funcionamento: horarios,
    abertura_emergencial: Boolean(row.abertura_emergencial),
    template_nicho: row.template_nicho,
    modo_multi_etapa: row.modo_multi_etapa,
    dicionario_rotulos: rotulos,
    voz_sintetizada: row.voz_sintetizada,
    fonte_extra_grande_padrao: row.fonte_extra_grande_padrao,
    impressao_termica: row.impressao_termica,
    midia_tv: row.midia_tv,
    video_propaganda_url: row.video_propaganda_url,
    modo_privacidade_lgpd: row.modo_privacidade_lgpd,
    criado_em: toIsoString(row.criado_em),
    atualizado_em: toIsoString(row.atualizado_em),
  };
}

export function mapUsuarioRow(
  row: UsuarioDbRow,
  unidadeIds: readonly string[],
): UsuarioDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    nome: row.nome,
    email: row.email,
    papel: row.papel,
    locale: row.locale ?? null,
    ativo: row.ativo,
    unidade_ids: [...unidadeIds],
    criado_em: toIsoString(row.criado_em),
    atualizado_em: toIsoString(row.atualizado_em),
  };
}

export function mapDispositivoEscopos(
  rows: readonly DispositivoEscopoDbRow[],
): DispositivoEscopoDto[] {
  return rows.map((e) => ({
    id: e.id,
    etapa_id: e.etapa_id,
    destino_id: e.destino_id,
  }));
}

export function mapDispositivoRow(
  row: DispositivoDbRow,
  escopos: readonly DispositivoEscopoDto[] = [],
): DispositivoPareadoDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    tipo: row.tipo,
    apelido: row.apelido,
    locale: row.locale ?? null,
    mesa_padrao_id: row.mesa_padrao_id,
    escopos: [...escopos],
    ultimo_heartbeat_em: row.ultimo_heartbeat_em
      ? toIsoString(row.ultimo_heartbeat_em)
      : null,
    revogado_em: row.revogado_em ? toIsoString(row.revogado_em) : null,
    criado_em: toIsoString(row.criado_em),
  };
}

export function mapDispositivoContextoRow(
  row: DispositivoContextoDbRow,
  escopos: readonly DispositivoEscopoDto[] = [],
): DispositivoPareadoContextoDto {
  return {
    ...mapDispositivoRow(row, escopos),
    organizacao_slug: row.organizacao_slug,
    organizacao_nome: row.organizacao_nome,
    unidade_slug: row.unidade_slug,
    unidade_nome: row.unidade_nome,
  };
}

export function mapAuditoriaPlataformaRow(
  row: AuditoriaPlataformaDbRow,
): AuditoriaPlataformaDto {
  const payload =
    typeof row.payload === 'string'
      ? (JSON.parse(row.payload) as Record<string, unknown>)
      : row.payload;

  return {
    seq: Number(row.seq),
    id: row.id,
    ator_super_admin_id: row.ator_super_admin_id,
    ator_sistema_modulo: row.ator_sistema_modulo ?? null,
    ator_sistema_motivo: row.ator_sistema_motivo ?? null,
    organizacao_alvo_id: row.organizacao_alvo_id,
    acao: row.acao,
    payload,
    ip: String(row.ip),
    criado_em: toIsoString(row.criado_em),
  };
}

export interface EtapaDbRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  nome: string;
  ordem: number;
  rotulo_mesa: string;
  meta_tma_minutos: number | null;
  ativo: boolean;
  criado_em: Date | string;
}

export interface DestinoDbRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  etapa_id: string;
  nome: string;
  sla_minutos: number | null;
  ativo: boolean;
  criado_em: Date | string;
}

export interface FilaDbRow {
  id: string;
  organizacao_id: string;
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
  criado_em: Date | string;
}

export interface MesaDbRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  etapa_id: string;
  destino_id: string;
  nome: string;
  status: MesaStatus;
  atendente_atual_id: string | null;
  atendente_atual_nome?: string | null;
  pin_tentativas_falhas: number;
  pin_bloqueada_ate: Date | string | null;
  ativo: boolean;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

export interface AtendenteDbRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  usuario_id: string | null;
  nome: string;
  modo_autenticacao: AtendenteAuthModo;
  ativo: boolean;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

export interface ExpedienteDbRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  data_operacional: Date | string;
  status: ExpedienteStatus;
  aberto_em: Date | string;
  encerrado_em: Date | string | null;
  encerrado_por: ExpedienteEncerradoPor | null;
}

export interface SwrrScopeDbRow {
  id: string;
  expediente_id: string;
  escopo_tipo: SwrrEscopoTipo;
  escopo_id: string;
  saldos_json: Record<string, number> | string;
  atualizado_em: Date | string;
}

export interface SenhaDbRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  expediente_id: string;
  fila_id: string;
  codigo: string;
  numero_sequencial: number;
  peso_herdado: number;
  emitida_em: Date | string;
}

export interface PassagemDbRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  expediente_id: string;
  senha_id: string;
  codigo: string;
  peso_herdado: number;
  fila_id: string;
  etapa_id: string;
  destino_id: string;
  ordem: number;
  estado: PassagemEstado;
  mesa_id: string | null;
  atendente_id: string | null;
  sla_minutos_aplicado: number | null;
  estourou_sla: boolean | null;
  entrada_em: Date | string;
  chamada_em: Date | string | null;
  finalizada_em: Date | string | null;
  total_chamadas: number;
  ultima_chamada_em: Date | string | null;
}

export interface EventoSenhaDbRow {
  seq: number | string;
  id: string;
  organizacao_id: string;
  unidade_id: string;
  expediente_id: string;
  senha_id: string;
  passagem_id: string | null;
  tipo: EventoSenhaTipo;
  mesa_id: string | null;
  atendente_id: string | null;
  ator_usuario_id: string | null;
  payload: Record<string, unknown> | string;
  criado_em: Date | string;
}

export function mapEtapaRow(row: EtapaDbRow): EtapaDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    nome: row.nome,
    ordem: row.ordem,
    rotulo_mesa: row.rotulo_mesa,
    meta_tma_minutos: row.meta_tma_minutos,
    ativo: row.ativo,
    criado_em: toIsoString(row.criado_em),
  };
}

export function mapDestinoRow(row: DestinoDbRow): DestinoDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    etapa_id: row.etapa_id,
    nome: row.nome,
    sla_minutos: row.sla_minutos,
    ativo: row.ativo,
    criado_em: toIsoString(row.criado_em),
  };
}

export function mapFilaRow(row: FilaDbRow): FilaDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    nome: row.nome,
    prefixo: row.prefixo,
    obrigatoria: row.obrigatoria,
    peso: row.peso,
    sla_minutos: row.sla_minutos,
    encaminha_por_padrao: row.encaminha_por_padrao,
    descricao_curta: row.descricao_curta,
    icone: row.icone,
    cor_swatch: row.cor_swatch,
    ativo: row.ativo,
    criado_em: toIsoString(row.criado_em),
  };
}

export function mapMesaRow(
  row: MesaDbRow,
  filaIds: readonly string[],
  atendenteAtualNome?: string | null,
): MesaDto {
  const resolvedNome =
    atendenteAtualNome !== undefined
      ? atendenteAtualNome
      : row.atendente_atual_nome ?? null;
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    etapa_id: row.etapa_id,
    destino_id: row.destino_id,
    nome: row.nome,
    status: row.status,
    atendente_atual_id: row.atendente_atual_id,
    atendente_atual_nome: resolvedNome,
    fila_ids: [...filaIds],
    pin_tentativas_falhas: row.pin_tentativas_falhas,
    pin_bloqueada_ate: row.pin_bloqueada_ate
      ? toIsoString(row.pin_bloqueada_ate)
      : null,
    ativo: row.ativo,
    criado_em: toIsoString(row.criado_em),
    atualizado_em: toIsoString(row.atualizado_em),
  };
}

export function mapAtendenteRow(row: AtendenteDbRow): AtendenteDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    usuario_id: row.usuario_id,
    nome: row.nome,
    modo_autenticacao: row.modo_autenticacao,
    ativo: row.ativo,
    criado_em: toIsoString(row.criado_em),
    atualizado_em: toIsoString(row.atualizado_em),
  };
}

export function toOperationalDateString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

export function mapExpedienteRow(row: ExpedienteDbRow): ExpedienteDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    data_operacional: toOperationalDateString(row.data_operacional),
    status: row.status,
    aberto_em: toIsoString(row.aberto_em),
    encerrado_em: row.encerrado_em ? toIsoString(row.encerrado_em) : null,
    encerrado_por: row.encerrado_por,
  };
}

export function mapSwrrScopeRow(row: SwrrScopeDbRow): SwrrScopeDto {
  const saldos =
    typeof row.saldos_json === 'string'
      ? (JSON.parse(row.saldos_json) as Record<string, number>)
      : row.saldos_json;
  return {
    id: row.id,
    expediente_id: row.expediente_id,
    escopo_tipo: row.escopo_tipo,
    escopo_id: row.escopo_id,
    saldos_json: saldos,
    atualizado_em: toIsoString(row.atualizado_em),
  };
}

export function mapSenhaRow(row: SenhaDbRow): SenhaDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    expediente_id: row.expediente_id,
    fila_id: row.fila_id,
    codigo: row.codigo,
    numero_sequencial: row.numero_sequencial,
    peso_herdado: row.peso_herdado,
    emitida_em: toIsoString(row.emitida_em),
  };
}

export function mapPassagemRow(row: PassagemDbRow): PassagemDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    expediente_id: row.expediente_id,
    senha_id: row.senha_id,
    codigo: row.codigo,
    peso_herdado: row.peso_herdado,
    fila_id: row.fila_id,
    etapa_id: row.etapa_id,
    destino_id: row.destino_id,
    ordem: row.ordem,
    estado: row.estado,
    mesa_id: row.mesa_id,
    atendente_id: row.atendente_id,
    sla_minutos_aplicado: row.sla_minutos_aplicado,
    estourou_sla: row.estourou_sla,
    entrada_em: toIsoString(row.entrada_em),
    chamada_em: row.chamada_em ? toIsoString(row.chamada_em) : null,
    finalizada_em: row.finalizada_em ? toIsoString(row.finalizada_em) : null,
    total_chamadas: row.total_chamadas,
    ultima_chamada_em: row.ultima_chamada_em
      ? toIsoString(row.ultima_chamada_em)
      : null,
  };
}

export function mapEventoSenhaRow(row: EventoSenhaDbRow): EventoSenhaDto {
  const payload =
    typeof row.payload === 'string'
      ? (JSON.parse(row.payload) as Record<string, unknown>)
      : row.payload;
  return {
    seq: Number(row.seq),
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    expediente_id: row.expediente_id,
    senha_id: row.senha_id,
    passagem_id: row.passagem_id,
    tipo: row.tipo,
    mesa_id: row.mesa_id,
    atendente_id: row.atendente_id,
    ator_usuario_id: row.ator_usuario_id,
    payload,
    criado_em: toIsoString(row.criado_em),
  };
}
