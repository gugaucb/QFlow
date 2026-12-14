import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { z } from 'zod';
import { assertLeastPrivilegeDbRole } from '../db/client.js';
import { generateUuidV7 } from '../db/schema.js';
import { toIsoString } from '../http/error-envelope.js';

const uuidSchema = z.string().uuid();
const emailSchema = z.string().trim().email();

export type TitularSelector =
  | { readonly usuarioId: string }
  | { readonly email: string }
  | { readonly atendenteId: string };

export interface PrivacyCliArgs {
  readonly command: 'export-titular' | 'anonimizar-titular';
  readonly selector: TitularSelector;
  readonly actorId?: string;
  readonly outputPath?: string;
}

export interface PrivacyOperationOptions {
  readonly selector: TitularSelector;
  readonly actorSuperAdminId?: string;
  readonly ip?: string;
}

export interface TitularExportPackage {
  readonly schema_version: '1.0';
  readonly base_legal: 'LGPD Art. 18';
  readonly gerado_em: string;
  readonly criterio: Record<string, string>;
  readonly titular: {
    readonly usuario: {
      readonly id: string;
      readonly organizacao_id: string | null;
      readonly organizacao_nome: string | null;
      readonly nome: string;
      readonly email: string;
      readonly papel: string;
      readonly ativo: boolean;
      readonly criado_em: string;
      readonly atualizado_em: string;
    } | null;
    readonly atendentes: ReadonlyArray<{
      readonly id: string;
      readonly organizacao_id: string;
      readonly unidade_id: string;
      readonly unidade_nome: string;
      readonly usuario_id: string | null;
      readonly nome: string;
      readonly modo_autenticacao: string;
      readonly pin_configurado: boolean;
      readonly pin_pepper_version: number;
      readonly ativo: boolean;
      readonly criado_em: string;
      readonly atualizado_em: string;
    }>;
  };
  readonly usuario_unidades: ReadonlyArray<{
    readonly unidade_id: string;
    readonly unidade_nome: string;
    readonly unidade_slug: string;
    readonly organizacao_id: string;
  }>;
  readonly sessoes: ReadonlyArray<{
    readonly id: string;
    readonly familia_id: string;
    readonly user_agent: string;
    readonly ip: string;
    readonly ativa: boolean;
    readonly expira_em: string;
    readonly revogada_em: string | null;
    readonly criado_em: string;
  }>;
  readonly eventos_senha_resumo: {
    readonly total: number;
    readonly por_tipo: Readonly<Record<string, number>>;
    readonly primeiro_evento_em: string | null;
    readonly ultimo_evento_em: string | null;
    readonly unidades_envolvidas: readonly string[];
    readonly ultimos_eventos: ReadonlyArray<{
      readonly seq: number;
      readonly tipo: string;
      readonly unidade_id: string;
      readonly senha_id: string;
      readonly passagem_id: string | null;
      readonly criado_em: string;
    }>;
  };
}

export interface TitularAnonimizacaoResult {
  readonly status: 'anonimizado';
  readonly criterio: Record<string, string>;
  readonly usuario_id: string | null;
  readonly atendente_ids: readonly string[];
  readonly nome_anonimizado: string;
  readonly email_anonimizado: string | null;
  readonly sessoes_revogadas: number;
  readonly atendentes_anonimizados: number;
  readonly eventos_preservados: number;
  readonly auditoria_registrada: true;
}

interface UsuarioPrivacyRow {
  id: string;
  organizacao_id: string | null;
  organizacao_nome: string | null;
  nome: string;
  email: string;
  papel: string;
  ativo: boolean;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

interface AtendentePrivacyRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  unidade_nome: string;
  usuario_id: string | null;
  nome: string;
  modo_autenticacao: string;
  has_pin: boolean;
  pin_pepper_version: number;
  ativo: boolean;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

interface UsuarioUnidadeRow {
  unidade_id: string;
  unidade_nome: string;
  unidade_slug: string;
  organizacao_id: string;
}

interface SessaoPrivacyRow {
  id: string;
  familia_id: string;
  user_agent: string;
  ip: string;
  expira_em: Date | string;
  revogada_em: Date | string | null;
  criado_em: Date | string;
  ativa: boolean;
}

interface EventoResumoRow {
  seq: number | string;
  tipo: string;
  unidade_id: string;
  senha_id: string;
  passagem_id: string | null;
  criado_em: Date | string;
}

interface EventoTipoCountRow {
  tipo: string;
  total: number | string;
}

interface EventoBoundsRow {
  total: number | string;
  primeiro_evento_em: Date | string | null;
  ultimo_evento_em: Date | string | null;
  unidades_envolvidas: string[] | null;
}

export class PrivacyCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrivacyCliError';
  }
}

function selectorSummary(selector: TitularSelector): {
  readonly tipo: 'usuario_id' | 'email' | 'atendente_id';
  readonly record: Record<string, string>;
} {
  if ('usuarioId' in selector) {
    return { tipo: 'usuario_id', record: { usuario_id: selector.usuarioId } };
  }
  if ('email' in selector) {
    return { tipo: 'email', record: { email: selector.email.trim().toLowerCase() } };
  }
  return { tipo: 'atendente_id', record: { atendente_id: selector.atendenteId } };
}

async function beginPlatformAdminTx<T>(
  sql: postgres.Sql,
  fn: (tx: postgres.Sql) => Promise<T>,
): Promise<T> {
  return sql.begin(async (txRaw) => {
    const tx = txRaw as unknown as postgres.Sql;
    await tx`SELECT set_config('app.organizacao_id', '', true)`;
    await tx`SELECT set_config('app.rls_mode', 'platform_admin', true)`;
    return fn(tx);
  }) as Promise<T>;
}

async function resolveAuditActorId(
  tx: postgres.Sql,
  explicitActorId?: string,
  excludeUsuarioId?: string,
): Promise<string> {
  if (explicitActorId) {
    const validId = uuidSchema.parse(explicitActorId);
    const rows = await tx<{ id: string }[]>`
      SELECT id
      FROM usuarios
      WHERE id = ${validId} AND papel = 'super_admin' AND ativo = true
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) {
      throw new PrivacyCliError(
        `Actor super_admin "${validId}" not found or inactive.`,
      );
    }
    return row.id;
  }

  const rows = excludeUsuarioId
    ? await tx<{ id: string }[]>`
        SELECT id
        FROM usuarios
        WHERE papel = 'super_admin' AND ativo = true AND id <> ${excludeUsuarioId}
        ORDER BY criado_em ASC
        LIMIT 1
      `
    : await tx<{ id: string }[]>`
        SELECT id
        FROM usuarios
        WHERE papel = 'super_admin' AND ativo = true
        ORDER BY criado_em ASC
        LIMIT 1
      `;

  const actor = rows[0];
  if (!actor) {
    throw new PrivacyCliError(
      'No eligible active super_admin found to sign auditoria_plataforma. Run bootstrap-admin first or pass --actor-id.',
    );
  }
  return actor.id;
}

async function resolveTitular(
  tx: postgres.Sql,
  selector: TitularSelector,
): Promise<{
  readonly usuario: UsuarioPrivacyRow | null;
  readonly atendentes: readonly AtendentePrivacyRow[];
  readonly organizacaoAlvoId: string | null;
}> {
  let usuario: UsuarioPrivacyRow | null = null;
  let atendentes: AtendentePrivacyRow[] = [];

  if ('usuarioId' in selector) {
    const usuarioId = uuidSchema.parse(selector.usuarioId);
    const uRows = await tx<UsuarioPrivacyRow[]>`
      SELECT
        u.id,
        u.organizacao_id,
        o.nome AS organizacao_nome,
        u.nome,
        u.email,
        u.papel,
        u.ativo,
        u.criado_em,
        u.atualizado_em
      FROM usuarios u
      LEFT JOIN organizacoes o ON o.id = u.organizacao_id
      WHERE u.id = ${usuarioId}
      LIMIT 1
    `;
    usuario = uRows[0] ?? null;
    if (!usuario) {
      throw new PrivacyCliError(`Usuário não encontrado: ${usuarioId}`);
    }
    atendentes = await tx<AtendentePrivacyRow[]>`
      SELECT
        a.id,
        a.organizacao_id,
        a.unidade_id,
        un.nome AS unidade_nome,
        a.usuario_id,
        a.nome,
        a.modo_autenticacao,
        (a.pin_hash IS NOT NULL OR a.pin_lookup_hmac IS NOT NULL) AS has_pin,
        a.pin_pepper_version,
        a.ativo,
        a.criado_em,
        a.atualizado_em
      FROM atendentes a
      INNER JOIN unidades un ON un.id = a.unidade_id
      WHERE a.usuario_id = ${usuario.id}
      ORDER BY a.criado_em ASC
    `;
  } else if ('email' in selector) {
    const email = emailSchema.parse(selector.email).toLowerCase();
    const uRows = await tx<UsuarioPrivacyRow[]>`
      SELECT
        u.id,
        u.organizacao_id,
        o.nome AS organizacao_nome,
        u.nome,
        u.email,
        u.papel,
        u.ativo,
        u.criado_em,
        u.atualizado_em
      FROM usuarios u
      LEFT JOIN organizacoes o ON o.id = u.organizacao_id
      WHERE lower(u.email) = ${email}
      LIMIT 1
    `;
    usuario = uRows[0] ?? null;
    if (!usuario) {
      throw new PrivacyCliError(`Usuário não encontrado para o e-mail: ${email}`);
    }
    atendentes = await tx<AtendentePrivacyRow[]>`
      SELECT
        a.id,
        a.organizacao_id,
        a.unidade_id,
        un.nome AS unidade_nome,
        a.usuario_id,
        a.nome,
        a.modo_autenticacao,
        (a.pin_hash IS NOT NULL OR a.pin_lookup_hmac IS NOT NULL) AS has_pin,
        a.pin_pepper_version,
        a.ativo,
        a.criado_em,
        a.atualizado_em
      FROM atendentes a
      INNER JOIN unidades un ON un.id = a.unidade_id
      WHERE a.usuario_id = ${usuario.id}
      ORDER BY a.criado_em ASC
    `;
  } else {
    const atendenteId = uuidSchema.parse(selector.atendenteId);
    const aRows = await tx<AtendentePrivacyRow[]>`
      SELECT
        a.id,
        a.organizacao_id,
        a.unidade_id,
        un.nome AS unidade_nome,
        a.usuario_id,
        a.nome,
        a.modo_autenticacao,
        (a.pin_hash IS NOT NULL OR a.pin_lookup_hmac IS NOT NULL) AS has_pin,
        a.pin_pepper_version,
        a.ativo,
        a.criado_em,
        a.atualizado_em
      FROM atendentes a
      INNER JOIN unidades un ON un.id = a.unidade_id
      WHERE a.id = ${atendenteId}
      LIMIT 1
    `;
    const primary = aRows[0];
    if (!primary) {
      throw new PrivacyCliError(`Atendente não encontrado: ${atendenteId}`);
    }

    if (primary.usuario_id) {
      const uRows = await tx<UsuarioPrivacyRow[]>`
        SELECT
          u.id,
          u.organizacao_id,
          o.nome AS organizacao_nome,
          u.nome,
          u.email,
          u.papel,
          u.ativo,
          u.criado_em,
          u.atualizado_em
        FROM usuarios u
        LEFT JOIN organizacoes o ON o.id = u.organizacao_id
        WHERE u.id = ${primary.usuario_id}
        LIMIT 1
      `;
      usuario = uRows[0] ?? null;
      atendentes = await tx<AtendentePrivacyRow[]>`
        SELECT
          a.id,
          a.organizacao_id,
          a.unidade_id,
          un.nome AS unidade_nome,
          a.usuario_id,
          a.nome,
          a.modo_autenticacao,
          (a.pin_hash IS NOT NULL OR a.pin_lookup_hmac IS NOT NULL) AS has_pin,
          a.pin_pepper_version,
          a.ativo,
          a.criado_em,
          a.atualizado_em
        FROM atendentes a
        INNER JOIN unidades un ON un.id = a.unidade_id
        WHERE a.usuario_id = ${primary.usuario_id}
        ORDER BY a.criado_em ASC
      `;
    } else {
      atendentes = [primary];
    }
  }

  const organizacaoAlvoId =
    usuario?.organizacao_id ?? atendentes[0]?.organizacao_id ?? null;

  return { usuario, atendentes, organizacaoAlvoId };
}

async function queryEventosSummary(
  tx: postgres.Sql,
  usuarioId: string | null,
  atendenteIds: readonly string[],
) {
  if (!usuarioId && atendenteIds.length === 0) {
    return {
      total: 0,
      por_tipo: {},
      primeiro_evento_em: null,
      ultimo_evento_em: null,
      unidades_envolvidas: [],
      ultimos_eventos: [],
    };
  }

  const boundsRows = await tx<EventoBoundsRow[]>`
    SELECT
      COUNT(*)::int AS total,
      MIN(criado_em) AS primeiro_evento_em,
      MAX(criado_em) AS ultimo_evento_em,
      ARRAY_REMOVE(ARRAY_AGG(DISTINCT unidade_id::text), NULL) AS unidades_envolvidas
    FROM eventos_senha
    WHERE (${usuarioId}::uuid IS NOT NULL AND ator_usuario_id = ${usuarioId}::uuid)
       OR (cardinality(${[...atendenteIds]}::uuid[]) > 0 AND atendente_id = ANY(${[...atendenteIds]}::uuid[]))
  `;

  const byTypeRows = await tx<EventoTipoCountRow[]>`
    SELECT tipo, COUNT(*)::int AS total
    FROM eventos_senha
    WHERE (${usuarioId}::uuid IS NOT NULL AND ator_usuario_id = ${usuarioId}::uuid)
       OR (cardinality(${[...atendenteIds]}::uuid[]) > 0 AND atendente_id = ANY(${[...atendenteIds]}::uuid[]))
    GROUP BY tipo
    ORDER BY tipo ASC
  `;

  const recentRows = await tx<EventoResumoRow[]>`
    SELECT seq, tipo, unidade_id, senha_id, passagem_id, criado_em
    FROM eventos_senha
    WHERE (${usuarioId}::uuid IS NOT NULL AND ator_usuario_id = ${usuarioId}::uuid)
       OR (cardinality(${[...atendenteIds]}::uuid[]) > 0 AND atendente_id = ANY(${[...atendenteIds]}::uuid[]))
    ORDER BY seq DESC
    LIMIT 100
  `;

  const porTipo: Record<string, number> = {};
  for (const row of byTypeRows) {
    porTipo[row.tipo] = Number(row.total);
  }

  const bounds = boundsRows[0];
  return {
    total: Number(bounds?.total ?? 0),
    por_tipo: porTipo,
    primeiro_evento_em: bounds?.primeiro_evento_em
      ? toIsoString(bounds.primeiro_evento_em)
      : null,
    ultimo_evento_em: bounds?.ultimo_evento_em
      ? toIsoString(bounds.ultimo_evento_em)
      : null,
    unidades_envolvidas: bounds?.unidades_envolvidas ?? [],
    ultimos_eventos: recentRows.map((row) => ({
      seq: Number(row.seq),
      tipo: row.tipo,
      unidade_id: row.unidade_id,
      senha_id: row.senha_id,
      passagem_id: row.passagem_id,
      criado_em: toIsoString(row.criado_em),
    })),
  };
}

/**
 * Exports all personal data held for a user/attendant (Art. 18 LGPD) without
 * exposing raw credential hashes or refresh tokens, recording the access in
 * `auditoria_plataforma`.
 */
export async function exportTitular(
  sql: postgres.Sql,
  options: PrivacyOperationOptions,
): Promise<TitularExportPackage> {
  const sel = selectorSummary(options.selector);

  return beginPlatformAdminTx(sql, async (tx) => {
    const actorId = await resolveAuditActorId(tx, options.actorSuperAdminId);
    const { usuario, atendentes, organizacaoAlvoId } = await resolveTitular(
      tx,
      options.selector,
    );

    const usuarioUnidades = usuario
      ? await tx<UsuarioUnidadeRow[]>`
          SELECT
            uu.unidade_id,
            un.nome AS unidade_nome,
            un.slug AS unidade_slug,
            uu.organizacao_id
          FROM usuario_unidades uu
          INNER JOIN unidades un ON un.id = uu.unidade_id
          WHERE uu.usuario_id = ${usuario.id}
          ORDER BY un.nome ASC
        `
      : [];

    const sessoes = usuario
      ? await tx<SessaoPrivacyRow[]>`
          SELECT
            id,
            familia_id,
            user_agent,
            ip::text AS ip,
            expira_em,
            revogada_em,
            criado_em,
            (revogada_em IS NULL AND expira_em > NOW()) AS ativa
          FROM sessoes
          WHERE usuario_id = ${usuario.id}
          ORDER BY criado_em DESC
        `
      : [];

    const atendenteIds = atendentes.map((a) => a.id);
    const eventosResumo = await queryEventosSummary(
      tx,
      usuario?.id ?? null,
      atendenteIds,
    );

    const nowRows = await tx<{ server_now: Date | string }[]>`
      SELECT NOW() AS server_now
    `;
    const serverNow = toIsoString(nowRows[0]!.server_now);

    await tx`
      INSERT INTO auditoria_plataforma (
        id,
        ator_super_admin_id,
        organizacao_alvo_id,
        acao,
        payload,
        ip
      )
      VALUES (
        ${generateUuidV7()},
        ${actorId},
        ${organizacaoAlvoId},
        'lgpd_export_titular',
        ${JSON.stringify({
          criterio_tipo: sel.tipo,
          usuario_id: usuario?.id ?? null,
          atendente_ids: atendenteIds,
          total_sessoes: sessoes.length,
          total_eventos_senha: eventosResumo.total,
        })}::jsonb,
        ${options.ip ?? '127.0.0.1'}
      )
    `;

    return {
      schema_version: '1.0',
      base_legal: 'LGPD Art. 18',
      gerado_em: serverNow,
      criterio: sel.record,
      titular: {
        usuario: usuario
          ? {
              id: usuario.id,
              organizacao_id: usuario.organizacao_id,
              organizacao_nome: usuario.organizacao_nome,
              nome: usuario.nome,
              email: usuario.email,
              papel: usuario.papel,
              ativo: usuario.ativo,
              criado_em: toIsoString(usuario.criado_em),
              atualizado_em: toIsoString(usuario.atualizado_em),
            }
          : null,
        atendentes: atendentes.map((a) => ({
          id: a.id,
          organizacao_id: a.organizacao_id,
          unidade_id: a.unidade_id,
          unidade_nome: a.unidade_nome,
          usuario_id: a.usuario_id,
          nome: a.nome,
          modo_autenticacao: a.modo_autenticacao,
          pin_configurado: a.has_pin,
          pin_pepper_version: Number(a.pin_pepper_version),
          ativo: a.ativo,
          criado_em: toIsoString(a.criado_em),
          atualizado_em: toIsoString(a.atualizado_em),
        })),
      },
      usuario_unidades: usuarioUnidades.map((u) => ({
        unidade_id: u.unidade_id,
        unidade_nome: u.unidade_nome,
        unidade_slug: u.unidade_slug,
        organizacao_id: u.organizacao_id,
      })),
      sessoes: sessoes.map((s) => ({
        id: s.id,
        familia_id: s.familia_id,
        user_agent: s.user_agent,
        ip: s.ip,
        ativa: Boolean(s.ativa),
        expira_em: toIsoString(s.expira_em),
        revogada_em: s.revogada_em ? toIsoString(s.revogada_em) : null,
        criado_em: toIsoString(s.criado_em),
      })),
      eventos_senha_resumo: eventosResumo,
    };
  });
}

function buildAnonymizedIdentity(targetId: string): {
  readonly shortCode: string;
  readonly nome: string;
  readonly email: string;
} {
  const cleanHex = targetId.replace(/-/g, '').toLowerCase();
  const shortCode = cleanHex.slice(-8).toUpperCase();
  const prefixHex = cleanHex.slice(0, 8);
  return {
    shortCode,
    nome: `Colaborador Anonimizado #${shortCode}`,
    email: `anonimizado+${shortCode.toLowerCase()}.${prefixHex}@anon.qflow.invalid`,
  };
}

/**
 * Anonymizes a user/attendant (Art. 18 LGPD): revokes all sessions, wipes
 * PIN/password credentials, anonymizes name/email while preserving `UNIQUE lower(email)`,
 * keeps `eventos_senha` FKs and metrics intact, and records the action in
 * `auditoria_plataforma` without storing original PII in the audit payload.
 */
export async function anonimizarTitular(
  sql: postgres.Sql,
  options: PrivacyOperationOptions,
): Promise<TitularAnonimizacaoResult> {
  const sel = selectorSummary(options.selector);

  return beginPlatformAdminTx(sql, async (tx) => {
    const { usuario, atendentes, organizacaoAlvoId } = await resolveTitular(
      tx,
      options.selector,
    );

    const actorId = await resolveAuditActorId(
      tx,
      options.actorSuperAdminId,
      usuario?.papel === 'super_admin' ? usuario.id : undefined,
    );

    if (usuario && actorId === usuario.id) {
      throw new PrivacyCliError(
        'Cannot anonymize the acting super_admin account using itself as the audit actor.',
      );
    }

    const primaryId = usuario?.id ?? atendentes[0]!.id;
    const identity = buildAnonymizedIdentity(primaryId);
    const invalidatedPasswordHash = `!ANONIMIZADO:${crypto.randomBytes(24).toString('hex')}`;

    let sessoesRevogadas = 0;
    if (usuario) {
      const revokedRows = await tx<{ id: string }[]>`
        UPDATE sessoes
        SET revogada_em = COALESCE(revogada_em, NOW())
        WHERE usuario_id = ${usuario.id}
          AND revogada_em IS NULL
        RETURNING id
      `;
      sessoesRevogadas = revokedRows.length;

      await tx`
        UPDATE usuarios
        SET
          nome = ${identity.nome},
          email = ${identity.email},
          senha_hash = ${invalidatedPasswordHash},
          ativo = false,
          atualizado_em = NOW()
        WHERE id = ${usuario.id}
      `;
    }

    const atendenteIds = atendentes.map((a) => a.id);
    for (const atendente of atendentes) {
      const attIdentity = buildAnonymizedIdentity(atendente.id);
      const nomeAtendente = usuario ? identity.nome : attIdentity.nome;
      await tx`
        UPDATE atendentes
        SET
          nome = ${nomeAtendente},
          ativo = false,
          pin_lookup_hmac = NULL,
          pin_hash = NULL,
          atualizado_em = NOW()
        WHERE id = ${atendente.id}
      `;
      await tx`
        UPDATE mesas
        SET atendente_atual_id = NULL, atualizado_em = NOW()
        WHERE atendente_atual_id = ${atendente.id}
      `;
    }

    const countRows = await tx<{ total: number | string }[]>`
      SELECT COUNT(*)::int AS total
      FROM eventos_senha
      WHERE (${usuario?.id ?? null}::uuid IS NOT NULL AND ator_usuario_id = ${usuario?.id ?? null}::uuid)
         OR (cardinality(${atendenteIds}::uuid[]) > 0 AND atendente_id = ANY(${atendenteIds}::uuid[]))
    `;
    const eventosPreservados = Number(countRows[0]?.total ?? 0);

    await tx`
      INSERT INTO auditoria_plataforma (
        id,
        ator_super_admin_id,
        organizacao_alvo_id,
        acao,
        payload,
        ip
      )
      VALUES (
        ${generateUuidV7()},
        ${actorId},
        ${organizacaoAlvoId},
        'lgpd_anonimizar_titular',
        ${JSON.stringify({
          criterio_tipo: sel.tipo,
          usuario_id: usuario?.id ?? null,
          atendente_ids: atendenteIds,
          nome_anonimizado: identity.nome,
          sessoes_revogadas: sessoesRevogadas,
          atendentes_anonimizados: atendentes.length,
          eventos_preservados: eventosPreservados,
        })}::jsonb,
        ${options.ip ?? '127.0.0.1'}
      )
    `;

    return {
      status: 'anonimizado',
      criterio: sel.record,
      usuario_id: usuario?.id ?? null,
      atendente_ids: atendenteIds,
      nome_anonimizado: identity.nome,
      email_anonimizado: usuario ? identity.email : null,
      sessoes_revogadas: sessoesRevogadas,
      atendentes_anonimizados: atendentes.length,
      eventos_preservados: eventosPreservados,
      auditoria_registrada: true,
    };
  });
}

export function parsePrivacyCliArgs(argv: readonly string[]): PrivacyCliArgs {
  const [command, ...rest] = argv;
  if (command !== 'export-titular' && command !== 'anonimizar-titular') {
    throw new PrivacyCliError(
      'Usage: qflow-privacy <export-titular|anonimizar-titular> (--usuario-id <uuid> | --email <email> | --atendente-id <uuid>) [--actor-id <uuid>] [--output <file>]',
    );
  }

  let usuarioId: string | undefined;
  let email: string | undefined;
  let atendenteId: string | undefined;
  let actorId: string | undefined;
  let outputPath: string | undefined;

  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === '--usuario-id') {
      if (!value) throw new PrivacyCliError('Missing value for --usuario-id');
      usuarioId = value;
      i += 1;
    } else if (flag === '--email') {
      if (!value) throw new PrivacyCliError('Missing value for --email');
      email = value;
      i += 1;
    } else if (flag === '--atendente-id') {
      if (!value) throw new PrivacyCliError('Missing value for --atendente-id');
      atendenteId = value;
      i += 1;
    } else if (flag === '--actor-id') {
      if (!value) throw new PrivacyCliError('Missing value for --actor-id');
      actorId = value;
      i += 1;
    } else if (flag === '--output') {
      if (!value) throw new PrivacyCliError('Missing value for --output');
      outputPath = value;
      i += 1;
    } else {
      throw new PrivacyCliError(`Unknown argument: ${flag}`);
    }
  }

  const providedCount = [usuarioId, email, atendenteId].filter(Boolean).length;
  if (providedCount !== 1) {
    throw new PrivacyCliError(
      'Provide exactly one selector: --usuario-id, --email, or --atendente-id',
    );
  }

  let selector: TitularSelector;
  if (usuarioId) {
    selector = { usuarioId: uuidSchema.parse(usuarioId) };
  } else if (email) {
    selector = { email: emailSchema.parse(email) };
  } else {
    selector = { atendenteId: uuidSchema.parse(atendenteId!) };
  }

  return {
    command,
    selector,
    actorId: actorId ? uuidSchema.parse(actorId) : undefined,
    outputPath,
  };
}

async function main(): Promise<void> {
  const args = parsePrivacyCliArgs(process.argv.slice(2));
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('ERROR: DATABASE_URL is required (must connect as qflow_app).');
    process.exit(1);
  }

  const sql = postgres(databaseUrl, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 15,
    onnotice: () => {},
  });

  try {
    await assertLeastPrivilegeDbRole(sql);
    const actorSuperAdminId =
      args.actorId ?? process.env.QFLOW_PRIVACY_ACTOR_ID?.trim() ?? undefined;

    if (args.command === 'export-titular') {
      const exported = await exportTitular(sql, {
        selector: args.selector,
        actorSuperAdminId,
      });
      const json = JSON.stringify(exported, null, 2);
      if (args.outputPath) {
        await fsp.writeFile(args.outputPath, `${json}\n`, { mode: 0o600 });
        console.log(
          JSON.stringify({
            ok: true,
            command: 'export-titular',
            output: args.outputPath,
            total_sessoes: exported.sessoes.length,
            total_eventos_senha: exported.eventos_senha_resumo.total,
          }),
        );
      } else {
        console.log(json);
      }
      return;
    }

    const result = await anonimizarTitular(sql, {
      selector: args.selector,
      actorSuperAdminId,
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((error) => {
    console.error('qflow-privacy failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
