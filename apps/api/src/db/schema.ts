import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type { HorariosFuncionamentoPorDia } from '@qflow/domain';
/**
 * Generates an RFC 9562 UUIDv7 string with a 48-bit Unix millisecond timestamp
 * prefix so PostgreSQL B-tree primary keys remain append-friendly.
 */
export function generateUuidV7(): string {
  const bytes = crypto.randomBytes(16);
  const timestampMs = BigInt(Date.now());

  bytes[0] = Number((timestampMs >> 40n) & 0xffn);
  bytes[1] = Number((timestampMs >> 32n) & 0xffn);
  bytes[2] = Number((timestampMs >> 24n) & 0xffn);
  bytes[3] = Number((timestampMs >> 16n) & 0xffn);
  bytes[4] = Number((timestampMs >> 8n) & 0xffn);
  bytes[5] = Number(timestampMs & 0xffn);

  // Version 7 (0111xxxx) and RFC 4122/9562 variant (10xxxxxx)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function pkUuid() {
  return uuid('id').primaryKey().$defaultFn(generateUuidV7);
}

// 1. organizacoes
export const organizacoes = pgTable(
  'organizacoes',
  {
    id: pkUuid(),
    nome: text('nome').notNull(),
    slug: text('slug').notNull().unique(),
    status: text('status').notNull().default('ativa'),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    atualizado_em: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('chk_organizacoes_status', sql`${t.status} IN ('ativa', 'suspensa')`),
  ],
);

// 2. unidades
export const unidades = pgTable(
  'unidades',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    nome: text('nome').notNull(),
    slug: text('slug').notNull(),
    timezone: text('timezone').notNull().default('America/Sao_Paulo'),
    locale: text('locale').notNull().default('en'),
    hora_virada_expediente: time('hora_virada_expediente').notNull().default('00:00:00'),
    recepcao_aberta: boolean('recepcao_aberta').notNull().default(false),
    horario_funcionamento: text('horario_funcionamento').notNull().default(''),
    horarios_funcionamento: jsonb('horarios_funcionamento').$type<HorariosFuncionamentoPorDia | null>(),
    abertura_emergencial: boolean('abertura_emergencial').notNull().default(false),
    template_nicho: text('template_nicho').notNull(),
    modo_multi_etapa: boolean('modo_multi_etapa').notNull().default(false),
    dicionario_rotulos: jsonb('dicionario_rotulos')
      .$type<{ rotulo_pessoa: string }>()
      .notNull(),
    voz_sintetizada: boolean('voz_sintetizada').notNull().default(true),
    fonte_extra_grande_padrao: boolean('fonte_extra_grande_padrao').notNull().default(false),
    impressao_termica: boolean('impressao_termica').notNull().default(false),
    midia_tv: boolean('midia_tv').notNull().default(false),
    video_propaganda_url: text('video_propaganda_url'),
    modo_privacidade_lgpd: boolean('modo_privacidade_lgpd').notNull().default(false),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    atualizado_em: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('uq_unidades_organizacao_slug').on(t.organizacao_id, t.slug),
    index('idx_unidades_organizacao_id').on(t.organizacao_id),
    check(
      'chk_unidades_template_nicho',
      sql`${t.template_nicho} IN ('saude', 'varejo', 'direto')`,
    ),
    check(
      'chk_unidades_locale',
      sql`${t.locale} IN ('en', 'pt-BR', 'es', 'zh-CN')`,
    ),
  ],
);

// 3. usuarios
export const usuarios = pgTable(
  'usuarios',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id').references(() => organizacoes.id, {
      onDelete: 'restrict',
    }),
    nome: text('nome').notNull(),
    email: text('email').notNull(),
    senha_hash: text('senha_hash').notNull(),
    papel: text('papel').notNull(),
    locale: text('locale'),
    ativo: boolean('ativo').notNull().default(true),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    atualizado_em: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_usuarios_email_lower').on(sql`lower(${t.email})`),
    index('idx_usuarios_organizacao_id').on(t.organizacao_id),
    check(
      'chk_usuarios_papel',
      sql`${t.papel} IN ('super_admin', 'org_admin', 'unit_admin', 'attendant')`,
    ),
    check(
      'chk_usuarios_super_admin_org_null',
      sql`(${t.papel} = 'super_admin' AND ${t.organizacao_id} IS NULL) OR (${t.papel} <> 'super_admin' AND ${t.organizacao_id} IS NOT NULL)`,
    ),
    check(
      'chk_usuarios_locale',
      sql`${t.locale} IS NULL OR ${t.locale} IN ('en', 'pt-BR', 'es', 'zh-CN')`,
    ),
  ],
);

// 4. convites_organizacao
export const convites_organizacao = pgTable(
  'convites_organizacao',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    token_hash: text('token_hash').notNull().unique(),
    papel: text('papel').notNull(),
    expira_em: timestamp('expira_em', { withTimezone: true }).notNull(),
    aceito_em: timestamp('aceito_em', { withTimezone: true }),
    criado_por_usuario_id: uuid('criado_por_usuario_id').references(
      () => usuarios.id,
      { onDelete: 'restrict' },
    ),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_convites_organizacao_org_expira').on(t.organizacao_id, t.expira_em),
    check(
      'chk_convites_organizacao_papel',
      sql`${t.papel} IN ('org_admin', 'unit_admin')`,
    ),
  ],
);

// 5. usuario_unidades
export const usuario_unidades = pgTable(
  'usuario_unidades',
  {
    usuario_id: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.usuario_id, t.unidade_id], name: 'pk_usuario_unidades' }),
    index('idx_usuario_unidades_org_unidade').on(t.organizacao_id, t.unidade_id),
  ],
);

// 6. sessoes
export const sessoes = pgTable(
  'sessoes',
  {
    id: pkUuid(),
    usuario_id: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    organizacao_id: uuid('organizacao_id').references(() => organizacoes.id, {
      onDelete: 'cascade',
    }),
    refresh_token_hash: text('refresh_token_hash').notNull().unique(),
    familia_id: uuid('familia_id').notNull(),
    user_agent: text('user_agent').notNull().default(''),
    ip: inet('ip').notNull(),
    expira_em: timestamp('expira_em', { withTimezone: true }).notNull(),
    revogada_em: timestamp('revogada_em', { withTimezone: true }),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_sessoes_usuario_familia').on(t.usuario_id, t.familia_id),
    index('idx_sessoes_expira_em').on(t.expira_em),
  ],
);

// 7. atendentes
export const atendentes = pgTable(
  'atendentes',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    usuario_id: uuid('usuario_id').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    nome: text('nome').notNull(),
    modo_autenticacao: text('modo_autenticacao').notNull(),
    pin_lookup_hmac: text('pin_lookup_hmac'),
    pin_pepper_version: smallint('pin_pepper_version').notNull().default(1),
    pin_hash: text('pin_hash'),
    ativo: boolean('ativo').notNull().default(true),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    atualizado_em: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_atendentes_unidade_pin_ativo')
      .on(t.unidade_id, t.pin_lookup_hmac)
      .where(sql`${t.ativo} = true AND ${t.pin_lookup_hmac} IS NOT NULL`),
    index('idx_atendentes_org_unidade_ativo').on(t.organizacao_id, t.unidade_id, t.ativo),
    check(
      'chk_atendentes_modo_autenticacao',
      sql`${t.modo_autenticacao} IN ('pin', 'conta_individual')`,
    ),
    check('chk_atendentes_pin_pepper_version', sql`${t.pin_pepper_version} >= 1`),
  ],
);

// 8. etapas
export const etapas = pgTable(
  'etapas',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    nome: text('nome').notNull(),
    ordem: integer('ordem').notNull(),
    rotulo_mesa: text('rotulo_mesa').notNull(),
    meta_tma_minutos: integer('meta_tma_minutos'),
    ativo: boolean('ativo').notNull().default(true),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_etapas_unidade_ordem').on(t.unidade_id, t.ordem),
    check('chk_etapas_ordem', sql`${t.ordem} >= 1`),
    check(
      'chk_etapas_meta_tma_minutos',
      sql`${t.meta_tma_minutos} IS NULL OR ${t.meta_tma_minutos} >= 1`,
    ),
  ],
);

// 9. destinos
export const destinos = pgTable(
  'destinos',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    etapa_id: uuid('etapa_id')
      .notNull()
      .references(() => etapas.id, { onDelete: 'cascade' }),
    nome: text('nome').notNull(),
    sla_minutos: integer('sla_minutos'),
    ativo: boolean('ativo').notNull().default(true),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_destinos_unidade_etapa').on(t.unidade_id, t.etapa_id, t.ativo),
    check(
      'chk_destinos_sla_minutos',
      sql`${t.sla_minutos} IS NULL OR ${t.sla_minutos} >= 1`,
    ),
  ],
);

// 10. filas
export const filas = pgTable(
  'filas',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    nome: text('nome').notNull(),
    prefixo: varchar('prefixo', { length: 2 }).notNull(),
    obrigatoria: boolean('obrigatoria').notNull().default(false),
    peso: integer('peso').notNull(),
    sla_minutos: integer('sla_minutos'),
    encaminha_por_padrao: boolean('encaminha_por_padrao').notNull().default(false),
    descricao_curta: text('descricao_curta'),
    icone: text('icone').notNull(),
    cor_swatch: text('cor_swatch').notNull(),
    ativo: boolean('ativo').notNull().default(true),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('uq_filas_unidade_prefixo').on(t.unidade_id, t.prefixo),
    index('idx_filas_unidade_ativo').on(t.unidade_id, t.ativo),
    check('chk_filas_prefixo', sql`${t.prefixo} ~ '^[A-Z]{1,2}$'`),
    check('chk_filas_peso', sql`${t.peso} >= 1`),
    check(
      'chk_filas_sla_minutos',
      sql`${t.sla_minutos} IS NULL OR ${t.sla_minutos} >= 1`,
    ),
    check(
      'chk_filas_cor_swatch',
      sql`${t.cor_swatch} IN ('crimson', 'cobalt', 'emerald', 'teal', 'amber', 'violet', 'rose', 'slate')`,
    ),
  ],
);

// 11. mesas
export const mesas = pgTable(
  'mesas',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    etapa_id: uuid('etapa_id')
      .notNull()
      .references(() => etapas.id, { onDelete: 'restrict' }),
    destino_id: uuid('destino_id')
      .notNull()
      .references(() => destinos.id, { onDelete: 'restrict' }),
    nome: text('nome').notNull(),
    status: text('status').notNull().default('fechada'),
    atendente_atual_id: uuid('atendente_atual_id').references(() => atendentes.id, {
      onDelete: 'set null',
    }),
    pin_tentativas_falhas: integer('pin_tentativas_falhas').notNull().default(0),
    pin_bloqueada_ate: timestamp('pin_bloqueada_ate', { withTimezone: true }),
    ativo: boolean('ativo').notNull().default(true),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    atualizado_em: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_mesas_unidade_etapa_destino').on(
      t.unidade_id,
      t.etapa_id,
      t.destino_id,
      t.ativo,
    ),
    check(
      'chk_mesas_status',
      sql`${t.status} IN ('aberta', 'pausa', 'fechada')`,
    ),
    check('chk_mesas_pin_tentativas_falhas', sql`${t.pin_tentativas_falhas} >= 0`),
  ],
);

// 12. mesa_filas
export const mesa_filas = pgTable(
  'mesa_filas',
  {
    mesa_id: uuid('mesa_id')
      .notNull()
      .references(() => mesas.id, { onDelete: 'cascade' }),
    fila_id: uuid('fila_id')
      .notNull()
      .references(() => filas.id, { onDelete: 'restrict' }),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.mesa_id, t.fila_id], name: 'pk_mesa_filas' }),
    index('idx_mesa_filas_org_fila').on(t.organizacao_id, t.fila_id),
  ],
);

// 13. dispositivos_pareados
export const dispositivos_pareados = pgTable(
  'dispositivos_pareados',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    tipo: text('tipo').notNull(),
    apelido: text('apelido').notNull(),
    locale: text('locale'),
    mesa_padrao_id: uuid('mesa_padrao_id').references(() => mesas.id, {
      onDelete: 'set null',
    }),
    device_secret_hash: text('device_secret_hash').notNull().unique(),
    ultimo_heartbeat_em: timestamp('ultimo_heartbeat_em', { withTimezone: true }),
    revogado_em: timestamp('revogado_em', { withTimezone: true }),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_dispositivos_pareados_unidade_tipo').on(
      t.unidade_id,
      t.tipo,
      t.revogado_em,
    ),
    check(
      'chk_dispositivos_pareados_tipo',
      sql`${t.tipo} IN ('totem', 'tv', 'station', 'noc')`,
    ),
    check(
      'chk_dispositivos_pareados_mesa_padrao_station',
      sql`${t.mesa_padrao_id} IS NULL OR ${t.tipo} = 'station'`,
    ),
    check(
      'chk_dispositivos_pareados_locale',
      sql`${t.locale} IS NULL OR ${t.locale} IN ('en', 'pt-BR', 'es', 'zh-CN')`,
    ),
  ],
);

// 14. dispositivo_escopos
export const dispositivo_escopos = pgTable(
  'dispositivo_escopos',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'cascade' }),
    dispositivo_id: uuid('dispositivo_id')
      .notNull()
      .references(() => dispositivos_pareados.id, { onDelete: 'cascade' }),
    etapa_id: uuid('etapa_id').references(() => etapas.id, { onDelete: 'cascade' }),
    destino_id: uuid('destino_id').references(() => destinos.id, {
      onDelete: 'cascade',
    }),
  },
  (t) => [
    index('idx_dispositivo_escopos_dispositivo').on(t.dispositivo_id),
    check(
      'chk_dispositivo_escopos_non_empty',
      sql`${t.etapa_id} IS NOT NULL OR ${t.destino_id} IS NOT NULL`,
    ),
  ],
);

// 15. codigos_pareamento
export const codigos_pareamento = pgTable(
  'codigos_pareamento',
  {
    id: pkUuid(),
    codigo: varchar('codigo', { length: 6 }).notNull().unique(),
    status: text('status').notNull().default('pendente'),
    organizacao_id: uuid('organizacao_id').references(() => organizacoes.id, {
      onDelete: 'cascade',
    }),
    unidade_id: uuid('unidade_id').references(() => unidades.id, {
      onDelete: 'cascade',
    }),
    dispositivo_id: uuid('dispositivo_id').references(() => dispositivos_pareados.id, {
      onDelete: 'cascade',
    }),
    device_secret_entregue_em: timestamp('device_secret_entregue_em', {
      withTimezone: true,
    }),
    expira_em: timestamp('expira_em', { withTimezone: true }).notNull(),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_codigos_pareamento_expira_em').on(t.expira_em),
    check(
      'chk_codigos_pareamento_status',
      sql`${t.status} IN ('pendente', 'pareado', 'expirado')`,
    ),
  ],
);

// 16. expedientes
export const expedientes = pgTable(
  'expedientes',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    data_operacional: date('data_operacional', { mode: 'string' }).notNull(),
    status: text('status').notNull().default('aberto'),
    aberto_em: timestamp('aberto_em', { withTimezone: true }).notNull().defaultNow(),
    encerrado_em: timestamp('encerrado_em', { withTimezone: true }),
    encerrado_por: text('encerrado_por'),
  },
  (t) => [
    unique('uq_expedientes_unidade_data').on(t.unidade_id, t.data_operacional),
    index('idx_expedientes_unidade_status').on(t.unidade_id, t.status),
    check(
      'chk_expedientes_status',
      sql`${t.status} IN ('aberto', 'drenando', 'encerrado')`,
    ),
    check(
      'chk_expedientes_encerrado_por',
      sql`${t.encerrado_por} IS NULL OR ${t.encerrado_por} IN ('manual_drenagem', 'manual_imediato', 'auto_virada')`,
    ),
  ],
);

// 17. contadores_senha
export const contadores_senha = pgTable(
  'contadores_senha',
  {
    expediente_id: uuid('expediente_id')
      .notNull()
      .references(() => expedientes.id, { onDelete: 'cascade' }),
    fila_id: uuid('fila_id')
      .notNull()
      .references(() => filas.id, { onDelete: 'restrict' }),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'cascade' }),
    ultimo_numero: integer('ultimo_numero').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.expediente_id, t.fila_id], name: 'pk_contadores_senha' }),
    check('chk_contadores_senha_ultimo_numero', sql`${t.ultimo_numero} >= 0`),
  ],
);

// 18. swrr_scopes
export const swrr_scopes = pgTable(
  'swrr_scopes',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    expediente_id: uuid('expediente_id')
      .notNull()
      .references(() => expedientes.id, { onDelete: 'cascade' }),
    escopo_tipo: text('escopo_tipo').notNull(),
    escopo_id: uuid('escopo_id').notNull(),
    saldos_json: jsonb('saldos_json')
      .$type<Record<string, number>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    atualizado_em: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('uq_swrr_scopes_expediente_escopo').on(
      t.expediente_id,
      t.escopo_tipo,
      t.escopo_id,
    ),
    check(
      'chk_swrr_scopes_escopo_tipo',
      sql`${t.escopo_tipo} IN ('unidade', 'destino')`,
    ),
  ],
);

// 19. senhas
export const senhas = pgTable(
  'senhas',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    expediente_id: uuid('expediente_id')
      .notNull()
      .references(() => expedientes.id, { onDelete: 'cascade' }),
    fila_id: uuid('fila_id')
      .notNull()
      .references(() => filas.id, { onDelete: 'restrict' }),
    codigo: varchar('codigo', { length: 10 }).notNull(),
    numero_sequencial: integer('numero_sequencial').notNull(),
    peso_herdado: integer('peso_herdado').notNull(),
    codigo_verificador: varchar('codigo_verificador', { length: 4 }).notNull(),
    token_publico: text('token_publico').unique(),
    token_expira_em: timestamp('token_expira_em', { withTimezone: true }),
    emitida_em: timestamp('emitida_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('uq_senhas_expediente_codigo').on(t.expediente_id, t.codigo),
    index('idx_senhas_unidade_token_expira').on(t.unidade_id, t.token_expira_em),
    check('chk_senhas_numero_sequencial', sql`${t.numero_sequencial} >= 1`),
    check('chk_senhas_peso_herdado', sql`${t.peso_herdado} >= 1`),
  ],
);

// 20. passagens
export const passagens = pgTable(
  'passagens',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    expediente_id: uuid('expediente_id')
      .notNull()
      .references(() => expedientes.id, { onDelete: 'cascade' }),
    senha_id: uuid('senha_id')
      .notNull()
      .references(() => senhas.id, { onDelete: 'cascade' }),
    fila_id: uuid('fila_id')
      .notNull()
      .references(() => filas.id, { onDelete: 'restrict' }),
    etapa_id: uuid('etapa_id')
      .notNull()
      .references(() => etapas.id, { onDelete: 'restrict' }),
    destino_id: uuid('destino_id')
      .notNull()
      .references(() => destinos.id, { onDelete: 'restrict' }),
    ordem: integer('ordem').notNull(),
    estado: text('estado').notNull().default('esperando'),
    mesa_id: uuid('mesa_id').references(() => mesas.id, { onDelete: 'set null' }),
    atendente_id: uuid('atendente_id').references(() => atendentes.id, {
      onDelete: 'set null',
    }),
    sla_minutos_aplicado: integer('sla_minutos_aplicado'),
    estourou_sla: boolean('estourou_sla'),
    entrada_em: timestamp('entrada_em', { withTimezone: true }).notNull().defaultNow(),
    chamada_em: timestamp('chamada_em', { withTimezone: true }),
    finalizada_em: timestamp('finalizada_em', { withTimezone: true }),
    total_chamadas: integer('total_chamadas').notNull().default(0),
    ultima_chamada_em: timestamp('ultima_chamada_em', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('uq_passagens_mesa_ativa')
      .on(t.mesa_id)
      .where(sql`${t.estado} = 'em_atendimento'`),
    uniqueIndex('uq_passagens_senha_ativa')
      .on(t.senha_id)
      .where(sql`${t.estado} IN ('esperando', 'em_atendimento')`),
    index('idx_passagens_destino_estado_entrada').on(
      t.unidade_id,
      t.expediente_id,
      t.destino_id,
      t.estado,
      t.entrada_em,
    ),
    index('idx_passagens_fila_estado_entrada').on(
      t.unidade_id,
      t.expediente_id,
      t.fila_id,
      t.estado,
      t.entrada_em,
    ),
    index('idx_passagens_senha_ordem').on(t.senha_id, t.ordem),
    check('chk_passagens_ordem', sql`${t.ordem} >= 1`),
    check(
      'chk_passagens_estado',
      sql`${t.estado} IN ('esperando', 'em_atendimento', 'concluida', 'pulada', 'expirada')`,
    ),
    check(
      'chk_passagens_sla_minutos_aplicado',
      sql`${t.sla_minutos_aplicado} IS NULL OR ${t.sla_minutos_aplicado} >= 1`,
    ),
    check('chk_passagens_total_chamadas', sql`${t.total_chamadas} >= 0`),
  ],
);

// 21. eventos_senha (append-only)
export const eventos_senha = pgTable(
  'eventos_senha',
  {
    seq: bigint('seq', { mode: 'number' })
      .generatedAlwaysAsIdentity()
      .primaryKey(),
    id: uuid('id').notNull().unique().$defaultFn(generateUuidV7),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'restrict' }),
    unidade_id: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id, { onDelete: 'cascade' }),
    expediente_id: uuid('expediente_id')
      .notNull()
      .references(() => expedientes.id, { onDelete: 'cascade' }),
    senha_id: uuid('senha_id')
      .notNull()
      .references(() => senhas.id, { onDelete: 'cascade' }),
    passagem_id: uuid('passagem_id').references(() => passagens.id, {
      onDelete: 'set null',
    }),
    tipo: text('tipo').notNull(),
    mesa_id: uuid('mesa_id').references(() => mesas.id, { onDelete: 'set null' }),
    atendente_id: uuid('atendente_id').references(() => atendentes.id, {
      onDelete: 'set null',
    }),
    ator_usuario_id: uuid('ator_usuario_id').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_eventos_senha_unidade_exp_seq').on(
      t.unidade_id,
      t.expediente_id,
      sql`${t.seq} DESC`,
    ),
    index('idx_eventos_senha_unidade_criado').on(
      t.unidade_id,
      sql`${t.criado_em} DESC`,
    ),
    index('idx_eventos_senha_senha_seq').on(t.senha_id, t.seq),
    check(
      'chk_eventos_senha_tipo',
      sql`${t.tipo} IN ('emissao', 'chamada', 'rechamada', 'pulo', 'reinsercao', 'encaminhamento', 'reencaminhamento', 'conclusao', 'expiracao', 'devolucao_pausa', 'troca_atendente', 'encerramento_automatico')`,
    ),
  ],
);

// 22. chaves_idempotencia
export const chaves_idempotencia = pgTable(
  'chaves_idempotencia',
  {
    id: pkUuid(),
    organizacao_id: uuid('organizacao_id')
      .notNull()
      .references(() => organizacoes.id, { onDelete: 'cascade' }),
    ator_chave: text('ator_chave').notNull(),
    metodo: varchar('metodo', { length: 10 }).notNull(),
    rota: text('rota').notNull(),
    chave: text('chave').notNull(),
    payload_hash: text('payload_hash').notNull(),
    status: text('status').notNull(),
    status_http: integer('status_http'),
    resposta_json: jsonb('resposta_json').$type<unknown>(),
    expira_em: timestamp('expira_em', { withTimezone: true }).notNull(),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('uq_chaves_idempotencia_escopo').on(
      t.organizacao_id,
      t.ator_chave,
      t.metodo,
      t.rota,
      t.chave,
    ),
    index('idx_chaves_idempotencia_expira_em').on(t.expira_em),
    check(
      'chk_chaves_idempotencia_status',
      sql`${t.status} IN ('em_andamento', 'concluida')`,
    ),
  ],
);

// 23. auditoria_plataforma (append-only)
export const auditoria_plataforma = pgTable(
  'auditoria_plataforma',
  {
    seq: bigint('seq', { mode: 'number' })
      .generatedAlwaysAsIdentity()
      .primaryKey(),
    id: uuid('id').notNull().unique().$defaultFn(generateUuidV7),
    ator_super_admin_id: uuid('ator_super_admin_id').references(() => usuarios.id, {
      onDelete: 'restrict',
    }),
    ator_sistema_modulo: text('ator_sistema_modulo'),
    ator_sistema_motivo: text('ator_sistema_motivo'),
    organizacao_alvo_id: uuid('organizacao_alvo_id').references(() => organizacoes.id, {
      onDelete: 'set null',
    }),
    acao: text('acao').notNull(),
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    ip: inet('ip').notNull(),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_auditoria_plataforma_org_seq').on(
      t.organizacao_alvo_id,
      sql`${t.seq} DESC`,
    ),
    check(
      'chk_auditoria_plataforma_ator_unico',
      sql`(((${t.ator_super_admin_id} IS NOT NULL)::int + (${t.ator_sistema_modulo} IS NOT NULL)::int) = 1)`,
    ),
  ],
);

// 24. outbox_eventos (transactional outbox for module integration)
export const outbox_eventos = pgTable(
  'outbox_eventos',
  {
    id: uuid('id').notNull().primaryKey().$defaultFn(generateUuidV7),
    tipo: text('tipo').notNull(),
    agregado_id: uuid('agregado_id').notNull(),
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    criado_em: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    processado_em: timestamp('processado_em', { withTimezone: true }),
    tentativas: integer('tentativas').notNull().default(0),
    proxima_tentativa_em: timestamp('proxima_tentativa_em', { withTimezone: true })
      .notNull()
      .defaultNow(),
    reservado_ate: timestamp('reservado_ate', { withTimezone: true }),
    ultimo_erro: text('ultimo_erro'),
  },
  (t) => [
    index('idx_outbox_eventos_pendentes').on(t.proxima_tentativa_em, t.criado_em),
    check('chk_outbox_eventos_tentativas', sql`${t.tentativas} >= 0`),
  ],
);

export const qflowSchema = {
  organizacoes,
  unidades,
  usuarios,
  convites_organizacao,
  usuario_unidades,
  sessoes,
  atendentes,
  etapas,
  destinos,
  filas,
  mesas,
  mesa_filas,
  dispositivos_pareados,
  dispositivo_escopos,
  codigos_pareamento,
  expedientes,
  contadores_senha,
  swrr_scopes,
  senhas,
  passagens,
  eventos_senha,
  chaves_idempotencia,
  auditoria_plataforma,
  outbox_eventos,
};
