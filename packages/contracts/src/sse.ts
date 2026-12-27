import { z } from 'zod';
import {
  corSwatchSchema,
  dicionarioRotulosSchema,
  eventoSenhaTipoSchema,
  expedienteStatusSchema,
  horariosFuncionamentoPorDiaSchema,
  isoDateTimeSchema,
  passagemEstadoSchema,
  qflowLocaleSchema,
  uuidSchema,
} from './common.js';
import {
  alertaOperacionalSchema,
  destinoSchema,
  dispositivoStatusSchema,
  etapaSchema,
  filaSchema,
  kpiExpedienteSchema,
  mesaSchema,
  passagemSchema,
  senhaPublicaBaseSchema,
  serieHorariaSchema,
  swrrScopeSchema,
} from './entities.js';

export const SSE_STREAM_NAMES = ['totem', 'tv', 'station', 'noc', 'ticket'] as const;
export type SseStreamName = (typeof SSE_STREAM_NAMES)[number];

export const streamOrganizacaoMetaSchema = z.object({
  nome: z.string().min(1),
  slug: z.string().min(1),
});
export type StreamOrganizacaoMeta = z.infer<typeof streamOrganizacaoMetaSchema>;

export const streamUnidadeMetaSchema = z.object({
  nome: z.string().min(1),
  slug: z.string().min(1),
});
export type StreamUnidadeMeta = z.infer<typeof streamUnidadeMetaSchema>;

export const tvStreamUnidadeMetaSchema = streamUnidadeMetaSchema.extend({
  locale: qflowLocaleSchema.optional(),
  timezone: z.string().min(1).optional(),
});
export type TvStreamUnidadeMeta = z.infer<typeof tvStreamUnidadeMetaSchema>;

export const tvEscopoAtivoSchema = z
  .object({
    filtrado: z.boolean(),
    quantidade_filtros: z.number().int().nonnegative(),
    rotulos: z.array(z.string().min(1)),
  })
  .strict();
export type TvEscopoAtivo = z.infer<typeof tvEscopoAtivoSchema>;

/** PostgreSQL LISTEN/NOTIFY payload (< 1 KB) on channel `qflow_events`. */
export const qflowNotifyPayloadSchema = z.object({
  seq: z.number().int().positive(),
  organizacao_id: uuidSchema,
  unidade_id: uuidSchema,
  tipo: z.string().min(1),
  passagem_id: uuidSchema.optional(),
  senha_id: uuidSchema.optional(),
  mesa_id: uuidSchema.optional(),
  dispositivo_id: uuidSchema.optional(),
  criado_em: isoDateTimeSchema,
});
export type QflowNotifyPayload = z.infer<typeof qflowNotifyPayloadSchema>;

function createStreamEventSchema<TType extends string, TData extends z.ZodTypeAny>(
  type: TType,
  dataSchema: TData,
) {
  return z.object({
    type: z.literal(type),
    seq: z.number().int().positive(),
    server_now: isoDateTimeSchema,
    data: dataSchema,
  });
}

// ============================================================================
// 1. /stream/totem (zero ticket/call traffic)
// ============================================================================
export const totemStreamSnapshotSchema = z.object({
  organizacao: streamOrganizacaoMetaSchema.optional(),
  unidade: z.object({
    id: uuidSchema,
    nome: z.string(),
    slug: z.string(),
    recepcao_aberta: z.boolean(),
    horario_funcionamento: z.string().max(240).optional(),
    timezone: z.string().min(1).optional(),
    locale: qflowLocaleSchema.optional(),
    horarios_funcionamento: horariosFuncionamentoPorDiaSchema.nullable().optional(),
    abertura_emergencial: z.boolean().optional(),
    fonte_extra_grande_padrao: z.boolean(),
    impressao_termica: z.boolean(),
    dicionario_rotulos: dicionarioRotulosSchema,
  }),
  filas_ativas: z.array(filaSchema),
  expediente_status: expedienteStatusSchema,
  last_seq: z.number().int().nonnegative(),
  server_now: isoDateTimeSchema,
});
export type TotemStreamSnapshot = z.infer<typeof totemStreamSnapshotSchema>;

export const totemStreamEventSchema = z.discriminatedUnion('type', [
  createStreamEventSchema('filas_updated', z.object({ filas_ativas: z.array(filaSchema) })),
  createStreamEventSchema(
    'unit_config_updated',
    z.object({
      recepcao_aberta: z.boolean(),
      horario_funcionamento: z.string().max(240).optional(),
      timezone: z.string().min(1).optional(),
      locale: qflowLocaleSchema.optional(),
      horarios_funcionamento: horariosFuncionamentoPorDiaSchema.nullable().optional(),
      abertura_emergencial: z.boolean().optional(),
      fonte_extra_grande_padrao: z.boolean(),
      impressao_termica: z.boolean(),
      dicionario_rotulos: dicionarioRotulosSchema,
    }),
  ),
  createStreamEventSchema(
    'expediente_status_changed',
    z.object({
      status: expedienteStatusSchema,
      recepcao_aberta: z.boolean(),
      abertura_emergencial: z.boolean().optional(),
    }),
  ),
  createStreamEventSchema('device_revoked', z.object({ dispositivo_id: uuidSchema })),
]);
export type TotemStreamEvent = z.infer<typeof totemStreamEventSchema>;

// ============================================================================
// 2. /stream/tv (LGPD redaction & zero SLA/TMA metrics enforced by strict schema)
// ============================================================================
export const tvChamadaItemSchema = z
  .object({
    passagem_id: uuidSchema,
    codigo: z.string(),
    fila_nome: z.string().nullable(),
    destino_nome: z.string().nullable(),
    mesa_nome: z.string(),
    rotulo_mesa: z.string(),
    cor_swatch: corSwatchSchema,
    chamada_em: isoDateTimeSchema,
    total_chamadas: z.number().int().min(1),
  })
  .strict();
export type TvChamadaItem = z.infer<typeof tvChamadaItemSchema>;

export const tvStreamSnapshotSchema = z.object({
  organizacao: streamOrganizacaoMetaSchema.optional(),
  unidade: tvStreamUnidadeMetaSchema.optional(),
  escopo_ativo: tvEscopoAtivoSchema.optional(),
  ultimas_chamadas: z.array(tvChamadaItemSchema),
  midia_tv: z.boolean(),
  video_propaganda_url: z.string().url().nullable(),
  voz_sintetizada: z.boolean(),
  modo_privacidade_lgpd: z.boolean(),
  recepcao_aberta: z.boolean(),
  last_seq: z.number().int().nonnegative(),
  server_now: isoDateTimeSchema,
});
export type TvStreamSnapshot = z.infer<typeof tvStreamSnapshotSchema>;

export const tvStreamEventSchema = z.discriminatedUnion('type', [
  createStreamEventSchema('call_announced', tvChamadaItemSchema),
  createStreamEventSchema('call_recalled', tvChamadaItemSchema),
  createStreamEventSchema(
    'passagem_updated',
    z.object({
      passagem_id: uuidSchema,
      estado: passagemEstadoSchema,
    }),
  ),
  createStreamEventSchema(
    'unit_config_updated',
    z.object({
      midia_tv: z.boolean(),
      video_propaganda_url: z.string().url().nullable(),
      voz_sintetizada: z.boolean(),
      modo_privacidade_lgpd: z.boolean(),
      recepcao_aberta: z.boolean(),
      locale: qflowLocaleSchema.optional(),
      timezone: z.string().min(1).optional(),
      escopo_ativo: tvEscopoAtivoSchema.optional(),
    }),
  ),
  createStreamEventSchema('device_revoked', z.object({ dispositivo_id: uuidSchema })),
]);
export type TvStreamEvent = z.infer<typeof tvStreamEventSchema>;

// ============================================================================
// 3. /stream/station
// ============================================================================
export const stationStreamSnapshotSchema = z.object({
  organizacao: streamOrganizacaoMetaSchema.optional(),
  unidade: streamUnidadeMetaSchema.optional(),
  mesas: z.array(mesaSchema),
  filas: z.array(filaSchema),
  etapas: z.array(etapaSchema),
  destinos: z.array(destinoSchema),
  passagens_ativas: z.array(passagemSchema),
  passagens_puladas: z.array(passagemSchema),
  encaminhados_recentes: z.array(passagemSchema),
  swrr_scopes: z.array(swrrScopeSchema),
  last_seq: z.number().int().nonnegative(),
  server_now: isoDateTimeSchema,
});
export type StationStreamSnapshot = z.infer<typeof stationStreamSnapshotSchema>;

export const stationStreamEventSchema = z.discriminatedUnion('type', [
  createStreamEventSchema('passagem_created', z.object({ passagem: passagemSchema })),
  createStreamEventSchema(
    'passagem_updated',
    z.object({ passagem: passagemSchema, tipo_evento: eventoSenhaTipoSchema.optional() }),
  ),
  createStreamEventSchema('mesa_updated', z.object({ mesa: mesaSchema })),
  createStreamEventSchema('fila_updated', z.object({ fila: filaSchema })),
  createStreamEventSchema(
    'etapa_destino_updated',
    z.object({ etapas: z.array(etapaSchema), destinos: z.array(destinoSchema) }),
  ),
  createStreamEventSchema(
    'unit_config_updated',
    z.object({
      recepcao_aberta: z.boolean(),
      modo_multi_etapa: z.boolean(),
      dicionario_rotulos: dicionarioRotulosSchema,
    }),
  ),
  createStreamEventSchema(
    'expediente_status_changed',
    z.object({ status: expedienteStatusSchema, recepcao_aberta: z.boolean() }),
  ),
  createStreamEventSchema('device_revoked', z.object({ dispositivo_id: uuidSchema })),
]);
export type StationStreamEvent = z.infer<typeof stationStreamEventSchema>;

// ============================================================================
// 4. /stream/noc
// ============================================================================
export const nocStreamSnapshotSchema = z.object({
  organizacao: streamOrganizacaoMetaSchema.optional(),
  unidade: streamUnidadeMetaSchema.optional(),
  mesas: z.array(mesaSchema),
  filas: z.array(filaSchema),
  etapas: z.array(etapaSchema),
  destinos: z.array(destinoSchema),
  passagens_ativas: z.array(passagemSchema),
  passagens_expediente: z.array(passagemSchema).optional(),
  expediente_status: expedienteStatusSchema.optional(),
  kpis_expediente: kpiExpedienteSchema,
  series_horarias: z.array(serieHorariaSchema),
  dispositivos_status: z.array(dispositivoStatusSchema),
  alertas_ativos: z.array(alertaOperacionalSchema),
  last_seq: z.number().int().nonnegative(),
  server_now: isoDateTimeSchema,
});
export type NocStreamSnapshot = z.infer<typeof nocStreamSnapshotSchema>;

export const nocStreamEventSchema = z.discriminatedUnion('type', [
  createStreamEventSchema('passagem_created', z.object({ passagem: passagemSchema })),
  createStreamEventSchema('passagem_updated', z.object({ passagem: passagemSchema })),
  createStreamEventSchema('mesa_updated', z.object({ mesa: mesaSchema })),
  createStreamEventSchema('fila_updated', z.object({ fila: filaSchema })),
  createStreamEventSchema(
    'kpis_updated',
    z.object({
      kpis_expediente: kpiExpedienteSchema,
      series_horarias: z.array(serieHorariaSchema),
    }),
  ),
  createStreamEventSchema('device_status_changed', dispositivoStatusSchema),
  createStreamEventSchema(
    'pin_lockout_changed',
    z.object({
      mesa_id: uuidSchema,
      pin_bloqueada_ate: isoDateTimeSchema.nullable(),
    }),
  ),
  createStreamEventSchema(
    'expediente_status_changed',
    z.object({
      status: expedienteStatusSchema,
      recepcao_aberta: z.boolean(),
      abertura_emergencial: z.boolean().optional(),
    }),
  ),
  createStreamEventSchema('device_revoked', z.object({ dispositivo_id: uuidSchema })),
]);
export type NocStreamEvent = z.infer<typeof nocStreamEventSchema>;

// ============================================================================
// 5. /stream/ticket/:token
// ============================================================================
export const ticketPublicProjectionSchema = senhaPublicaBaseSchema.extend({
  organizacao_nome: z.string().min(1).optional(),
  organizacao_slug: z.string().min(1).optional(),
  unidade_nome: z.string().min(1).optional(),
  unidade_slug: z.string().min(1).optional(),
  server_now: isoDateTimeSchema,
});
export type TicketPublicProjection = z.infer<typeof ticketPublicProjectionSchema>;

export const ticketStreamSnapshotSchema = ticketPublicProjectionSchema.extend({
  last_seq: z.number().int().nonnegative(),
});
export type TicketStreamSnapshot = z.infer<typeof ticketStreamSnapshotSchema>;

export const ticketStreamEventSchema = z.discriminatedUnion('type', [
  createStreamEventSchema('ticket_updated', ticketPublicProjectionSchema),
  createStreamEventSchema(
    'token_expired',
    z.object({ motivo: z.enum(['expirado', 'expediente_encerrado']) }),
  ),
]);
export type TicketStreamEvent = z.infer<typeof ticketStreamEventSchema>;

export interface StreamSnapshotMap {
  totem: TotemStreamSnapshot;
  tv: TvStreamSnapshot;
  station: StationStreamSnapshot;
  noc: NocStreamSnapshot;
  ticket: TicketStreamSnapshot;
}

export interface StreamEventMap {
  totem: TotemStreamEvent;
  tv: TvStreamEvent;
  station: StationStreamEvent;
  noc: NocStreamEvent;
  ticket: TicketStreamEvent;
}
