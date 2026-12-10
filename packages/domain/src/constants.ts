export const PASSAGEM_ESTADOS = [
  'esperando',
  'em_atendimento',
  'concluida',
  'pulada',
  'expirada',
] as const;

export type PassagemEstado = (typeof PASSAGEM_ESTADOS)[number];

export const EXPEDIENTE_STATUS = ['aberto', 'drenando', 'encerrado'] as const;
export type ExpedienteStatus = (typeof EXPEDIENTE_STATUS)[number];

export const EXPEDIENTE_ENCERRAMENTO_MODOS = ['drenar', 'imediato'] as const;
export type ExpedienteEncerramentoModo = (typeof EXPEDIENTE_ENCERRAMENTO_MODOS)[number];

export const EXPEDIENTE_ENCERRADO_POR = [
  'manual_drenagem',
  'manual_imediato',
  'auto_virada',
] as const;
export type ExpedienteEncerradoPor = (typeof EXPEDIENTE_ENCERRADO_POR)[number];

export const MESA_STATUS = ['aberta', 'pausa', 'fechada'] as const;
export type MesaStatus = (typeof MESA_STATUS)[number];

export const ORGANIZACAO_STATUS = ['ativa', 'suspensa'] as const;
export type OrganizacaoStatus = (typeof ORGANIZACAO_STATUS)[number];

export const USUARIO_PAPEIS = [
  'super_admin',
  'org_admin',
  'unit_admin',
  'attendant',
] as const;
export type UsuarioPapel = (typeof USUARIO_PAPEIS)[number];

export const ATENDENTE_AUTH_MODOS = ['pin', 'conta_individual'] as const;
export type AtendenteAuthModo = (typeof ATENDENTE_AUTH_MODOS)[number];

export const DISPOSITIVO_TIPOS = ['totem', 'tv', 'station', 'noc'] as const;
export type DispositivoTipo = (typeof DISPOSITIVO_TIPOS)[number];

export const PAREAMENTO_STATUS = ['pendente', 'pareado', 'expirado'] as const;
export type PareamentoStatus = (typeof PAREAMENTO_STATUS)[number];

export const SWRR_ESCOPO_TIPOS = ['unidade', 'destino'] as const;
export type SwrrEscopoTipo = (typeof SWRR_ESCOPO_TIPOS)[number];

export const TEMPLATE_NICHO_KEYS = ['saude', 'varejo', 'direto'] as const;
export type TemplateNichoKey = (typeof TEMPLATE_NICHO_KEYS)[number];

export const EVENTO_SENHA_TIPOS = [
  'emissao',
  'chamada',
  'rechamada',
  'pulo',
  'reinsercao',
  'encaminhamento',
  'reencaminhamento',
  'conclusao',
  'expiracao',
  'devolucao_pausa',
  'troca_atendente',
  'encerramento_automatico',
] as const;
export type EventoSenhaTipo = (typeof EVENTO_SENHA_TIPOS)[number];

export const FORCAR_PAUSA_DESFECHOS = [
  'concluir',
  'encaminhar',
  'devolver_espera',
] as const;
export type ForcarPausaDesfecho = (typeof FORCAR_PAUSA_DESFECHOS)[number];

export const COR_SWATCH_KEYS = [
  'crimson',
  'cobalt',
  'emerald',
  'teal',
  'amber',
  'violet',
  'rose',
  'slate',
] as const;
export type CorSwatchKey = (typeof COR_SWATCH_KEYS)[number];

export interface SwatchTokens {
  readonly key: CorSwatchKey;
  readonly light_bg: string;
  readonly light_ink: string;
  readonly dark_accent: string;
}

export const CURATED_SWATCHES: Record<CorSwatchKey, SwatchTokens> = {
  crimson: { key: 'crimson', light_bg: '#991b1b', light_ink: '#ffffff', dark_accent: '#fca5a5' },
  cobalt: { key: 'cobalt', light_bg: '#1e40af', light_ink: '#ffffff', dark_accent: '#93c5fd' },
  emerald: { key: 'emerald', light_bg: '#065f46', light_ink: '#ffffff', dark_accent: '#34d399' },
  teal: { key: 'teal', light_bg: '#115e59', light_ink: '#ffffff', dark_accent: '#2dd4bf' },
  amber: { key: 'amber', light_bg: '#f59e0b', light_ink: '#111318', dark_accent: '#f59e0b' },
  violet: { key: 'violet', light_bg: '#6d28d9', light_ink: '#ffffff', dark_accent: '#c4b5fd' },
  rose: { key: 'rose', light_bg: '#9f1239', light_ink: '#ffffff', dark_accent: '#fda4af' },
  slate: { key: 'slate', light_bg: '#334155', light_ink: '#ffffff', dark_accent: '#cbd5e1' },
};

export const QFLOW_ERROR_CODES = [
  'QUEUE_EMPTY',
  'RECEPTION_CLOSED',
  'DESK_PIN_LOCKED',
  'PIN_INVALID',
  'PIN_TRIVIAL',
  'PIN_DUPLICATE',
  'RECALL_COOLDOWN',
  'PASSAGEM_INVALID_STATE',
  'MESA_OCCUPIED_CONFIRM_REQUIRED',
  'PREFIX_IMMUTABLE',
  'QUEUE_MANDATORY_PROTECTED',
  'TEMPLATE_REAPPLY_BLOCKED',
  'IDEMPOTENCY_CONFLICT',
  'IDEMPOTENCY_IN_PROGRESS',
  'DEVICE_REVOKED',
  'ORG_SUSPENDED',
  'TOKEN_EXPIRED',
  'EXPORT_RANGE_EXCEEDED',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export type QFlowErrorCode = (typeof QFLOW_ERROR_CODES)[number];

/** Safe visual alphabet excluding visually ambiguous 0/O/1/I/L characters. */
export const CODIGO_SEGURO_ALFABETO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export const RECHAMADA_COOLDOWN_MS = 5_000;
export const RECHAMADA_LEMBRETE_A_PARTIR_DE = 3;
export const PIN_MAX_TENTATIVAS = 5;
export const PIN_BLOQUEIO_MS = 300_000;
export const EXPORT_CSV_MAX_DIAS = 90;
export const CSV_UTF8_BOM = '\uFEFF';
