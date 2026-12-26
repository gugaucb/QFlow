import { z } from 'zod';
import { EXPORT_CSV_MAX_DIAS } from '@qflow/domain';
import {
  atendenteAuthModoSchema,
  codigoPareamentoSchema,
  codigoVerificadorSchema,
  corSwatchSchema,
  dataOperacionalSchema,
  dicionarioRotulosSchema,
  dispositivoTipoSchema,
  eventoSenhaTipoSchema,
  expedienteEncerramentoModoSchema,
  forcarPausaDesfechoSchema,
  horaViradaSchema,
  horariosFuncionamentoPorDiaSchema,
  isoDateTimeSchema,
  organizacaoStatusSchema,
  pareamentoStatusSchema,
  passagemEstadoSchema,
  pinEntradaSchema,
  pinNovoAtendenteSchema,
  prefixoFilaSchema,
  qflowLocaleSchema,
  slugSchema,
  templateNichoSchema,
  uuidSchema,
} from './common.js';
import {
  atendenteSchema,
  auditoriaPlataformaSchema,
  conviteOrganizacaoSchema,
  destinoSchema,
  dispositivoPareadoContextoSchema,
  etapaSchema,
  eventoSenhaSchema,
  expedienteSchema,
  filaSchema,
  mesaSchema,
  organizacaoResumoSchema,
  organizacaoSchema,
  passagemSchema,
  senhaPublicaBaseSchema,
  senhaSchema,
  unidadeResumoSchema,
  unidadeSchema,
  usuarioSchema,
} from './entities.js';

// --- Auth (/api/v1/auth/*) ---
export const loginInputSchema = z.object({
  email: z.string().trim().email(),
  senha: z.string().min(8).max(128),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const loginResponseSchema = z.object({
  access_token: z.string().min(1),
  usuario: usuarioSchema,
});
export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const refreshResponseSchema = z.object({
  access_token: z.string().min(1),
});

export const aceitarConviteInputSchema = z.object({
  token: z.string().min(16),
  nome: z.string().trim().min(2).max(160),
  senha: z.string().min(10).max(128),
});
export type AceitarConviteInput = z.infer<typeof aceitarConviteInputSchema>;

export const meResponseSchema = z.object({
  usuario: usuarioSchema,
  organizacao: organizacaoResumoSchema.nullable(),
  unidades: z.array(unidadeSchema),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const atualizarMeuLocaleInputSchema = z.object({
  locale: qflowLocaleSchema.nullable(),
});
export type AtualizarMeuLocaleInput = z.infer<
  typeof atualizarMeuLocaleInputSchema
>;

export const atualizarMeuLocaleResponseSchema = z.object({
  usuario: usuarioSchema,
});
export type AtualizarMeuLocaleResponse = z.infer<
  typeof atualizarMeuLocaleResponseSchema
>;

// --- Pareamento & Dispositivos ---
export const iniciarPareamentoResponseSchema = z.object({
  codigo: codigoPareamentoSchema,
  status: pareamentoStatusSchema,
  expira_em: isoDateTimeSchema,
});

export const statusPareamentoResponseSchema = z.object({
  codigo: codigoPareamentoSchema,
  status: pareamentoStatusSchema,
  expira_em: isoDateTimeSchema,
  dispositivo: dispositivoPareadoContextoSchema.nullable(),
  device_secret: z.string().min(1).nullable(),
});

export const heartbeatDispositivoInputSchema = z.object({
  versao_app: z.string().max(40).optional(),
});

export const heartbeatDispositivoResponseSchema = z.object({
  ok: z.literal(true),
  ultimo_heartbeat_em: isoDateTimeSchema,
});

export const deviceSessionRefreshResponseSchema = z.object({
  ok: z.literal(true),
  dispositivo: dispositivoPareadoContextoSchema,
});

// --- Publico ---
export const publicoSenhaResponseSchema = senhaPublicaBaseSchema.extend({
  organizacao_nome: z.string().min(1),
  organizacao_slug: z.string().min(1),
  unidade_nome: z.string().min(1),
  unidade_slug: z.string().min(1),
});
export type PublicoSenhaResponse = z.infer<typeof publicoSenhaResponseSchema>;

export const consultarSenhaPorCodigoInputSchema = z.object({
  codigo: z.string().trim().min(2).max(10),
  codigo_verificador: codigoVerificadorSchema,
});

export const consultarSenhaPorCodigoResponseSchema = z.object({
  token_publico: z.string().min(16),
});

// --- Totem ---
export const emitirSenhaInputSchema = z.object({
  fila_id: uuidSchema,
});
export type EmitirSenhaInput = z.infer<typeof emitirSenhaInputSchema>;

export const emitirSenhaResponseSchema = z.object({
  senha: senhaSchema,
  passagem: passagemSchema,
  codigo_verificador: codigoVerificadorSchema,
  token_publico: z.string().min(16),
  url_acompanhamento: z.string().min(1),
});
export type EmitirSenhaResponse = z.infer<typeof emitirSenhaResponseSchema>;

// --- Mesa (Atendente) ---
export const entrarPinInputSchema = z.object({
  pin: pinEntradaSchema,
  confirmar_assumir: z.boolean().default(false),
});
export type EntrarPinInput = z.infer<typeof entrarPinInputSchema>;

export const entrarPinResponseSchema = z.object({
  mesa: mesaSchema,
  atendente: atendenteSchema,
});

export const chamarProximoResponseSchema = z.object({
  passagem: passagemSchema,
  passagem_concluida_implicitamente: passagemSchema.nullable(),
  motivo: z.enum(['sla_urgency', 'swrr']),
});

export const previewSenhaResponseSchema = z.object({
  passagem: passagemSchema,
  chamavel: z.boolean(),
  fora_do_filtro_mesa: z.boolean(),
  motivo_bloqueio: z.string().nullable(),
});
export type PreviewSenhaResponse = z.infer<typeof previewSenhaResponseSchema>;

export const chamarEspecificaInputSchema = z.object({
  passagem_id: uuidSchema,
});

export const chamarEspecificaResponseSchema = z.object({
  passagem: passagemSchema,
  passagem_concluida_implicitamente: passagemSchema.nullable(),
});

export const rechamadaResponseSchema = z.object({
  passagem: passagemSchema,
  lembrar_pular: z.boolean(),
});

export const pularInputSchema = z.object({
  motivo: z.string().trim().max(200).optional(),
});

export const pularResponseSchema = z.object({
  passagem: passagemSchema,
});

export const concluirResponseSchema = z.object({
  passagem: passagemSchema,
});

export const encaminharInputSchema = z.object({
  destino_id: uuidSchema,
});

export const encaminharResponseSchema = z.object({
  passagem_concluida: passagemSchema,
  nova_passagem: passagemSchema,
});

export const reencaminharInputSchema = z.object({
  novo_destino_id: uuidSchema,
});

export const reencaminharResponseSchema = z.object({
  passagem: passagemSchema,
});

export const pausaMesaResponseSchema = z.object({
  mesa: mesaSchema,
});

export const retomarMesaResponseSchema = z.object({
  mesa: mesaSchema,
});

// --- Admin Operacao ---
export const toggleRecepcaoInputSchema = z.object({
  recepcao_aberta: z.boolean(),
  abertura_emergencial: z.boolean().optional(),
});

export const toggleRecepcaoResponseSchema = z.object({
  unidade: unidadeSchema,
});

export const encerrarExpedienteInputSchema = z.object({
  modo: expedienteEncerramentoModoSchema,
});

export const encerrarExpedienteResponseSchema = z.object({
  expediente: expedienteSchema,
  recepcao_aberta: z.boolean(),
  passagens_expiradas: z.number().int().nonnegative(),
  passagens_concluidas: z.number().int().nonnegative(),
});

export const forcarPausaInputSchema = z
  .object({
    desfecho: forcarPausaDesfechoSchema.optional(),
    destino_id: uuidSchema.optional(),
  })
  .refine((v) => v.desfecho !== 'encaminhar' || Boolean(v.destino_id), {
    message: 'destino_id e obrigatorio quando desfecho = encaminhar',
  });

export const forcarPausaResponseSchema = z.object({
  mesa: mesaSchema,
});

export const trocarAtendenteInputSchema = z.object({
  novo_atendente_id: uuidSchema,
});

export const trocarAtendenteResponseSchema = z.object({
  mesa: mesaSchema,
});

export const destravarPinResponseSchema = z.object({
  mesa: mesaSchema,
});

export const reinserirResponseSchema = z.object({
  passagem: passagemSchema,
});

// --- Admin Filas / Fluxo / Unidade / Atendentes / Dispositivos ---
export const criarFilaInputSchema = z.object({
  nome: z.string().trim().min(1).max(120),
  prefixo: prefixoFilaSchema,
  peso: z.number().int().min(1).max(100),
  sla_minutos: z.number().int().min(1).max(1440).nullable(),
  encaminha_por_padrao: z.boolean().default(false),
  descricao_curta: z.string().trim().max(180).nullable().default(null),
  icone: z.string().trim().min(1).max(64).default('Users'),
  cor_swatch: corSwatchSchema,
});

// `.strict()` ensures `prefixo` or unknown fields are explicitly rejected on PATCH /filas
export const atualizarFilaInputSchema = z
  .object({
    nome: z.string().trim().min(1).max(120).optional(),
    peso: z.number().int().min(1).max(100).optional(),
    sla_minutos: z.number().int().min(1).max(1440).nullable().optional(),
    encaminha_por_padrao: z.boolean().optional(),
    descricao_curta: z.string().trim().max(180).nullable().optional(),
    icone: z.string().trim().min(1).max(64).optional(),
    cor_swatch: corSwatchSchema.optional(),
    ativo: z.boolean().optional(),
  })
  .strict();

export const criarEtapaInputSchema = z.object({
  nome: z.string().trim().min(1).max(120),
  ordem: z.number().int().min(1).max(50),
  rotulo_mesa: z.string().trim().min(1).max(60),
  meta_tma_minutos: z.number().int().min(1).max(480).nullable().default(null),
});

export const atualizarEtapaInputSchema = z.object({
  nome: z.string().trim().min(1).max(120).optional(),
  ordem: z.number().int().min(1).max(50).optional(),
  rotulo_mesa: z.string().trim().min(1).max(60).optional(),
  meta_tma_minutos: z.number().int().min(1).max(480).nullable().optional(),
  ativo: z.boolean().optional(),
});

export const criarDestinoInputSchema = z.object({
  etapa_id: uuidSchema,
  nome: z.string().trim().min(1).max(120),
  sla_minutos: z.number().int().min(1).max(1440).nullable().default(null),
});

export const atualizarDestinoInputSchema = z.object({
  nome: z.string().trim().min(1).max(120).optional(),
  sla_minutos: z.number().int().min(1).max(1440).nullable().optional(),
  ativo: z.boolean().optional(),
});

export const criarMesaInputSchema = z.object({
  etapa_id: uuidSchema,
  destino_id: uuidSchema,
  nome: z.string().trim().min(1).max(80),
  fila_ids: z.array(uuidSchema).default([]),
});

export const atualizarMesaInputSchema = z.object({
  etapa_id: uuidSchema.optional(),
  destino_id: uuidSchema.optional(),
  nome: z.string().trim().min(1).max(80).optional(),
  fila_ids: z.array(uuidSchema).optional(),
  ativo: z.boolean().optional(),
});

export const reaplicarTemplateInputSchema = z.object({
  template_nicho: templateNichoSchema,
});

export const atualizarConfiguracoesUnidadeInputSchema = z.object({
  nome: z.string().trim().min(1).max(160).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  locale: qflowLocaleSchema.optional(),
  hora_virada_expediente: horaViradaSchema.optional(),
  horario_funcionamento: z.string().trim().max(240).optional(),
  horarios_funcionamento: horariosFuncionamentoPorDiaSchema.nullable().optional(),
  modo_multi_etapa: z.boolean().optional(),
  dicionario_rotulos: dicionarioRotulosSchema.optional(),
  voz_sintetizada: z.boolean().optional(),
  fonte_extra_grande_padrao: z.boolean().optional(),
  impressao_termica: z.boolean().optional(),
  midia_tv: z.boolean().optional(),
  video_propaganda_url: z.string().url().nullable().optional(),
  modo_privacidade_lgpd: z.boolean().optional(),
});

export const criarAtendenteInputSchema = z
  .object({
    nome: z.string().trim().min(2).max(160),
    modo_autenticacao: atendenteAuthModoSchema,
    pin: pinNovoAtendenteSchema.optional(),
    usuario_id: uuidSchema.optional(),
  })
  .refine(
    (v) =>
      (v.modo_autenticacao === 'pin' && Boolean(v.pin)) ||
      (v.modo_autenticacao === 'conta_individual' && Boolean(v.usuario_id)),
    {
      message: 'PIN obrigatorio para modo pin; usuario_id obrigatorio para conta_individual',
    },
  );

export const atualizarAtendenteInputSchema = z.object({
  nome: z.string().trim().min(2).max(160).optional(),
  ativo: z.boolean().optional(),
});

export const redefinirPinResponseSchema = z.object({
  atendente: atendenteSchema,
  pin_gerado: pinNovoAtendenteSchema,
});

export const dispositivoEscopoItemInputSchema = z
  .object({
    etapa_id: uuidSchema.nullable().optional(),
    destino_id: uuidSchema.nullable().optional(),
  })
  .refine((e) => Boolean(e.etapa_id || e.destino_id), {
    message: 'Escopo deve informar etapa_id ou destino_id',
  });

export const confirmarDispositivoInputSchema = z.object({
  codigo: codigoPareamentoSchema,
  tipo: dispositivoTipoSchema,
  apelido: z.string().trim().min(1).max(120),
  locale: qflowLocaleSchema.nullable().optional(),
  mesa_padrao_id: uuidSchema.nullable().optional(),
  escopos: z.array(dispositivoEscopoItemInputSchema).optional(),
});

export const atualizarDispositivoInputSchema = z.object({
  apelido: z.string().trim().min(1).max(120).optional(),
  locale: qflowLocaleSchema.nullable().optional(),
  mesa_padrao_id: uuidSchema.nullable().optional(),
  escopos: z.array(dispositivoEscopoItemInputSchema).optional(),
});

// --- Auditoria & CSV ---
export const pendenciasResponseSchema = z.object({
  puladas: z.array(passagemSchema),
  encaminhadas_aguardando: z.array(passagemSchema),
});

export const listarEventosQuerySchema = z.object({
  cursor_seq: z.coerce.number().int().positive().optional(),
  limite: z.coerce.number().int().min(1).max(200).default(50),
  tipo: eventoSenhaTipoSchema.optional(),
  data_operacional: dataOperacionalSchema.optional(),
});

export const listarEventosResponseSchema = z.object({
  eventos: z.array(eventoSenhaSchema),
  next_cursor_seq: z.number().int().positive().nullable(),
});

export const exportCsvQuerySchema = z
  .object({
    de: dataOperacionalSchema,
    ate: dataOperacionalSchema,
    tipo: eventoSenhaTipoSchema.optional(),
    locale: qflowLocaleSchema.optional(),
  })
  .refine(
    (q) => {
      const inicio = Date.parse(`${q.de}T00:00:00Z`);
      const fim = Date.parse(`${q.ate}T00:00:00Z`);
      if (Number.isNaN(inicio) || Number.isNaN(fim) || fim < inicio) {
        return false;
      }
      const dias = Math.floor((fim - inicio) / 86_400_000) + 1;
      return dias <= EXPORT_CSV_MAX_DIAS;
    },
    {
      message: `Intervalo de exportacao CSV deve ser valido e <= ${EXPORT_CSV_MAX_DIAS} dias (EXPORT_RANGE_EXCEEDED)`,
    },
  );

// --- Organizacao (/api/v1/organizacao/*) ---
export const listarUnidadesResponseSchema = z.object({
  unidades: z.array(unidadeResumoSchema),
});

export const criarUnidadeInputSchema = z.object({
  nome: z.string().trim().min(2).max(160),
  slug: slugSchema,
  template_nicho: templateNichoSchema,
  locale: qflowLocaleSchema.optional(),
  timezone: z.string().trim().min(1).default('America/Sao_Paulo'),
  hora_virada_expediente: horaViradaSchema.default('00:00'),
  horario_funcionamento: z.string().trim().max(240).default('Segunda a Sexta, 08h as 18h'),
  horarios_funcionamento: horariosFuncionamentoPorDiaSchema.nullable().optional(),
});

export const criarUsuarioInputSchema = z.object({
  nome: z.string().trim().min(2).max(160),
  email: z.string().trim().email(),
  senha: z.string().min(10).max(128),
  papel: z.enum(['org_admin', 'unit_admin', 'attendant']),
  locale: qflowLocaleSchema.nullable().optional(),
  unidade_ids: z.array(uuidSchema).default([]),
});

export const atualizarUsuarioInputSchema = z.object({
  nome: z.string().trim().min(2).max(160).optional(),
  papel: z.enum(['org_admin', 'unit_admin', 'attendant']).optional(),
  locale: qflowLocaleSchema.nullable().optional(),
  ativo: z.boolean().optional(),
  unidade_ids: z.array(uuidSchema).optional(),
});

// --- Plataforma (/api/v1/platform/*) ---
export const criarOrganizacaoInputSchema = z.object({
  nome: z.string().trim().min(2).max(160),
  slug: slugSchema,
});

export const listarOrganizacoesResponseSchema = z.object({
  organizacoes: z.array(organizacaoSchema),
});

export const enviarConviteInputSchema = z.object({
  email: z.string().trim().email(),
  papel: z.enum(['org_admin', 'unit_admin']).default('org_admin'),
});

export const enviarConviteResponseSchema = z.object({
  convite: conviteOrganizacaoSchema,
  token_convite: z.string().min(16),
});

export const atualizarOrganizacaoStatusInputSchema = z.object({
  status: organizacaoStatusSchema,
});

export const auditoriaPlataformaQuerySchema = z.object({
  cursor_seq: z.coerce.number().int().positive().optional(),
  limite: z.coerce.number().int().min(1).max(200).default(50),
});

export const auditoriaPlataformaResponseSchema = z.object({
  registros: z.array(auditoriaPlataformaSchema),
  next_cursor_seq: z.number().int().positive().nullable(),
});
