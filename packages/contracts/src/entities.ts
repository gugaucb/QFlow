import { z } from 'zod';
import {
  atendenteAuthModoSchema,
  corSwatchSchema,
  dataOperacionalSchema,
  dicionarioRotulosSchema,
  dispositivoTipoSchema,
  eventoSenhaTipoSchema,
  expedienteEncerradoPorSchema,
  expedienteStatusSchema,
  horaViradaSchema,
  horariosFuncionamentoPorDiaSchema,
  isoDateTimeSchema,
  mesaStatusSchema,
  organizacaoStatusSchema,
  passagemEstadoSchema,
  prefixoFilaSchema,
  qflowLocaleSchema,
  swrrEscopoTipoSchema,
  templateNichoSchema,
  usuarioPapelSchema,
  uuidSchema,
} from './common.js';

export const organizacaoSchema = z.object({
  id: uuidSchema,
  nome: z.string().min(1).max(160),
  slug: z.string().min(1).max(120),
  status: organizacaoStatusSchema,
  criado_em: isoDateTimeSchema,
  atualizado_em: isoDateTimeSchema,
});
export type OrganizacaoDto = z.infer<typeof organizacaoSchema>;

export const organizacaoResumoSchema = z.object({
  id: uuidSchema,
  nome: z.string().min(1).max(160),
  slug: z.string().min(1).max(120),
});
export type OrganizacaoResumoDto = z.infer<typeof organizacaoResumoSchema>;

export const conviteOrganizacaoSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  email: z.string().email(),
  papel: z.enum(['org_admin', 'unit_admin']),
  expira_em: isoDateTimeSchema,
  aceito_em: isoDateTimeSchema.nullable(),
  criado_em: isoDateTimeSchema,
});
export type ConviteOrganizacaoDto = z.infer<typeof conviteOrganizacaoSchema>;

export const unidadeSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  nome: z.string().min(1).max(160),
  slug: z.string().min(1).max(120),
  timezone: z.string().min(1),
  locale: qflowLocaleSchema.optional(),
  hora_virada_expediente: horaViradaSchema,
  recepcao_aberta: z.boolean(),
  horario_funcionamento: z.string().max(240),
  horarios_funcionamento: horariosFuncionamentoPorDiaSchema.nullable().optional(),
  abertura_emergencial: z.boolean().optional(),
  template_nicho: templateNichoSchema,
  modo_multi_etapa: z.boolean(),
  dicionario_rotulos: dicionarioRotulosSchema,
  voz_sintetizada: z.boolean(),
  fonte_extra_grande_padrao: z.boolean(),
  impressao_termica: z.boolean(),
  midia_tv: z.boolean(),
  video_propaganda_url: z.string().url().nullable(),
  modo_privacidade_lgpd: z.boolean(),
  criado_em: isoDateTimeSchema,
  atualizado_em: isoDateTimeSchema,
});
export type UnidadeDto = z.infer<typeof unidadeSchema>;

export const unidadeResumoSchema = z.object({
  id: uuidSchema,
  nome: z.string(),
  slug: z.string(),
  template_nicho: templateNichoSchema,
  recepcao_aberta: z.boolean(),
  expediente_status: expedienteStatusSchema.nullable(),
  aguardando_count: z.number().int().nonnegative(),
  em_atendimento_count: z.number().int().nonnegative(),
  mesas_abertas: z.number().int().nonnegative(),
  dispositivos_offline: z.number().int().nonnegative(),
});
export type UnidadeResumoDto = z.infer<typeof unidadeResumoSchema>;

export const usuarioSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema.nullable(),
  nome: z.string().min(1).max(160),
  email: z.string().email(),
  papel: usuarioPapelSchema,
  locale: qflowLocaleSchema.nullable().optional(),
  ativo: z.boolean(),
  unidade_ids: z.array(uuidSchema),
  criado_em: isoDateTimeSchema,
  atualizado_em: isoDateTimeSchema,
});
export type UsuarioDto = z.infer<typeof usuarioSchema>;

export const atendenteSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  usuario_id: uuidSchema.nullable(),
  nome: z.string().min(1).max(160),
  modo_autenticacao: atendenteAuthModoSchema,
  ativo: z.boolean(),
  criado_em: isoDateTimeSchema,
  atualizado_em: isoDateTimeSchema,
});
export type AtendenteDto = z.infer<typeof atendenteSchema>;

export const etapaSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  nome: z.string().min(1).max(120),
  ordem: z.number().int().min(1),
  rotulo_mesa: z.string().min(1).max(60),
  meta_tma_minutos: z.number().int().min(1).nullable(),
  ativo: z.boolean(),
  criado_em: isoDateTimeSchema,
});
export type EtapaDto = z.infer<typeof etapaSchema>;

export const destinoSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  etapa_id: uuidSchema,
  nome: z.string().min(1).max(120),
  sla_minutos: z.number().int().min(1).nullable(),
  ativo: z.boolean(),
  criado_em: isoDateTimeSchema,
});
export type DestinoDto = z.infer<typeof destinoSchema>;

export const filaSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  nome: z.string().min(1).max(120),
  prefixo: prefixoFilaSchema,
  obrigatoria: z.boolean(),
  peso: z.number().int().min(1),
  sla_minutos: z.number().int().min(1).nullable(),
  encaminha_por_padrao: z.boolean(),
  descricao_curta: z.string().max(180).nullable(),
  icone: z.string().min(1).max(64),
  cor_swatch: corSwatchSchema,
  ativo: z.boolean(),
  criado_em: isoDateTimeSchema,
});
export type FilaDto = z.infer<typeof filaSchema>;

export const mesaSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  etapa_id: uuidSchema,
  destino_id: uuidSchema,
  nome: z.string().min(1).max(80),
  status: mesaStatusSchema,
  atendente_atual_id: uuidSchema.nullable(),
  atendente_atual_nome: z.string().nullable().optional(),
  fila_ids: z.array(uuidSchema),
  pin_tentativas_falhas: z.number().int().nonnegative(),
  pin_bloqueada_ate: isoDateTimeSchema.nullable(),
  ativo: z.boolean(),
  criado_em: isoDateTimeSchema,
  atualizado_em: isoDateTimeSchema,
});
export type MesaDto = z.infer<typeof mesaSchema>;

export const dispositivoEscopoSchema = z.object({
  id: uuidSchema,
  etapa_id: uuidSchema.nullable(),
  destino_id: uuidSchema.nullable(),
});
export type DispositivoEscopoDto = z.infer<typeof dispositivoEscopoSchema>;

export const dispositivoPareadoSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  tipo: dispositivoTipoSchema,
  apelido: z.string().min(1).max(120),
  locale: qflowLocaleSchema.nullable().optional(),
  mesa_padrao_id: uuidSchema.nullable(),
  escopos: z.array(dispositivoEscopoSchema).default([]),
  ultimo_heartbeat_em: isoDateTimeSchema.nullable(),
  revogado_em: isoDateTimeSchema.nullable(),
  criado_em: isoDateTimeSchema,
  organizacao_slug: z.string().min(1).max(120).optional(),
  organizacao_nome: z.string().min(1).max(160).optional(),
  unidade_slug: z.string().min(1).max(120).optional(),
  unidade_nome: z.string().min(1).max(160).optional(),
});
export type DispositivoPareadoDto = z.infer<typeof dispositivoPareadoSchema>;

export const dispositivoPareadoContextoSchema = dispositivoPareadoSchema.extend({
  organizacao_slug: z.string().min(1).max(120),
  organizacao_nome: z.string().min(1).max(160),
  unidade_slug: z.string().min(1).max(120),
  unidade_nome: z.string().min(1).max(160),
});
export type DispositivoPareadoContextoDto = z.infer<typeof dispositivoPareadoContextoSchema>;

export const expedienteSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  data_operacional: dataOperacionalSchema,
  status: expedienteStatusSchema,
  aberto_em: isoDateTimeSchema,
  encerrado_em: isoDateTimeSchema.nullable(),
  encerrado_por: expedienteEncerradoPorSchema.nullable(),
});
export type ExpedienteDto = z.infer<typeof expedienteSchema>;

export const swrrScopeSchema = z.object({
  id: uuidSchema,
  expediente_id: uuidSchema,
  escopo_tipo: swrrEscopoTipoSchema,
  escopo_id: uuidSchema,
  saldos_json: z.record(z.number()),
  atualizado_em: isoDateTimeSchema,
});
export type SwrrScopeDto = z.infer<typeof swrrScopeSchema>;

export const senhaSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  expediente_id: uuidSchema,
  fila_id: uuidSchema,
  codigo: z.string().min(2).max(10),
  numero_sequencial: z.number().int().min(1),
  peso_herdado: z.number().int().min(1),
  emitida_em: isoDateTimeSchema,
});
export type SenhaDto = z.infer<typeof senhaSchema>;

export const passagemSchema = z.object({
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  expediente_id: uuidSchema,
  senha_id: uuidSchema,
  codigo: z.string().min(2).max(10),
  peso_herdado: z.number().int().min(1),
  fila_id: uuidSchema,
  etapa_id: uuidSchema,
  destino_id: uuidSchema,
  ordem: z.number().int().min(1),
  estado: passagemEstadoSchema,
  mesa_id: uuidSchema.nullable(),
  atendente_id: uuidSchema.nullable(),
  sla_minutos_aplicado: z.number().int().min(1).nullable(),
  estourou_sla: z.boolean().nullable(),
  entrada_em: isoDateTimeSchema,
  chamada_em: isoDateTimeSchema.nullable(),
  finalizada_em: isoDateTimeSchema.nullable(),
  total_chamadas: z.number().int().nonnegative(),
  ultima_chamada_em: isoDateTimeSchema.nullable(),
});
export type PassagemDto = z.infer<typeof passagemSchema>;

export const eventoSenhaSchema = z.object({
  seq: z.number().int().positive(),
  id: uuidSchema,
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  expediente_id: uuidSchema,
  senha_id: uuidSchema,
  passagem_id: uuidSchema.nullable(),
  tipo: eventoSenhaTipoSchema,
  mesa_id: uuidSchema.nullable(),
  atendente_id: uuidSchema.nullable(),
  ator_usuario_id: uuidSchema.nullable(),
  payload: z.record(z.unknown()),
  criado_em: isoDateTimeSchema,
});
export type EventoSenhaDto = z.infer<typeof eventoSenhaSchema>;

export const auditoriaPlataformaSchema = z.object({
  seq: z.number().int().positive(),
  id: uuidSchema,
  /** Present when the action was performed by a super admin; null for system actors. */
  ator_super_admin_id: uuidSchema.nullable(),
  /** Present when the action was performed by a module/system actor (e.g. payment webhook). */
  ator_sistema_modulo: z.string().nullable().optional(),
  ator_sistema_motivo: z.string().nullable().optional(),
  organizacao_alvo_id: uuidSchema.nullable(),
  acao: z.string().min(1),
  payload: z.record(z.unknown()),
  ip: z.string(),
  criado_em: isoDateTimeSchema,
});
export type AuditoriaPlataformaDto = z.infer<typeof auditoriaPlataformaSchema>;

export const kpiExpedienteSchema = z.object({
  fila_agora: z.number().int().nonnegative(),
  acima_sla: z.number().int().nonnegative(),
  em_atendimento: z.number().int().nonnegative(),
  mesas_abertas: z.number().int().nonnegative(),
  mesas_pausa: z.number().int().nonnegative(),
  mesas_fechadas: z.number().int().nonnegative(),
  tma_segundos: z.number().nonnegative().nullable(),
  taxa_conclusao: z.number().min(0).max(1).nullable(),
});
export type KpiExpedienteDto = z.infer<typeof kpiExpedienteSchema>;

export const serieHorariaSchema = z.object({
  hora: z.string(),
  entradas: z.number().int().nonnegative(),
  concluidas: z.number().int().nonnegative(),
});
export type SerieHorariaDto = z.infer<typeof serieHorariaSchema>;

export const dispositivoStatusSchema = z.object({
  dispositivo_id: uuidSchema,
  tipo: dispositivoTipoSchema,
  apelido: z.string(),
  online: z.boolean(),
  ultimo_heartbeat_em: isoDateTimeSchema.nullable(),
});
export type DispositivoStatusDto = z.infer<typeof dispositivoStatusSchema>;

export const alertaOperacionalSchema = z.object({
  id: z.string(),
  tipo: z.enum(['dispositivo_offline', 'mesa_pin_travada', 'sla_estourado']),
  titulo: z.string(),
  detalhe: z.string(),
  recurso_id: uuidSchema,
  criado_em: isoDateTimeSchema,
});
export type AlertaOperacionalDto = z.infer<typeof alertaOperacionalSchema>;

export const proximosFilaItemSchema = z.object({
  passagem_id: uuidSchema,
  senha_id: uuidSchema,
  codigo: z.string(),
  fila_id: uuidSchema,
  motivo: z.enum(['sla_urgency', 'swrr']),
  estourou_sla: z.boolean(),
});
export type ProximosFilaItemDto = z.infer<typeof proximosFilaItemSchema>;

export const senhaPublicaBaseSchema = z.object({
  codigo: z.string(),
  fila_cor_swatch: corSwatchSchema,
  estado: passagemEstadoSchema,
  etapa_atual: z.string(),
  destino_atual: z.string(),
  mesa_atual: z.string().nullable(),
  pessoas_a_frente: z.number().int().nonnegative(),
  tem_prioridade_maior: z.boolean(),
  total_chamadas: z.number().int().nonnegative(),
  chamada_em: isoDateTimeSchema.nullable(),
});
export type SenhaPublicaBaseDto = z.infer<typeof senhaPublicaBaseSchema>;
