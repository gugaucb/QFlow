import type { FastifyRequest } from 'fastify';
import type postgres from 'postgres';
import type { DispositivoTipo, UsuarioPapel } from '@qflow/domain';
import { ApiHttpError } from '../http/error-envelope.js';
import type { AppSecurityContext } from '../server.js';
import { verifyAccessToken } from './jwt.js';
import { extractDeviceCookie, sha256Hex } from './tokens.js';

export interface AuthenticatedHuman {
  readonly usuarioId: string;
  readonly organizacaoId: string | null;
  readonly papel: UsuarioPapel;
  readonly sessaoId: string;
  readonly unidadeIds: readonly string[];
}

export interface AuthenticatedDevice {
  readonly dispositivoId: string;
  readonly organizacaoId: string;
  readonly unidadeId: string;
  readonly tipo: DispositivoTipo;
  readonly apelido: string;
  readonly mesaPadraoId: string | null;
}

interface HumanSessionLookupRow {
  usuario_ativo: boolean;
  papel: UsuarioPapel;
  sessao_revogada_em: Date | string | null;
  sessao_expira_em: Date | string;
  org_status: 'ativa' | 'suspensa' | null;
  expired: boolean;
}

interface DeviceLookupRow {
  dispositivo_id: string;
  organizacao_id: string;
  unidade_id: string;
  tipo: DispositivoTipo;
  apelido: string;
  mesa_padrao_id: string | null;
  revogado_em: Date | string | null;
  org_status: 'ativa' | 'suspensa';
}

function extractBearerToken(request: FastifyRequest): string | null {
  const authHeader = request.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

/** Extracts the raw device secret from the HttpOnly cookie or X-Device-Secret header. */
export function extractRawDeviceSecret(request: FastifyRequest): string | null {
  const cookieSecret = extractDeviceCookie(request);
  if (cookieSecret) {
    return cookieSecret;
  }
  const headerSecret = request.headers['x-device-secret'];
  if (typeof headerSecret === 'string' && headerSecret.trim().length > 0) {
    return headerSecret.trim();
  }
  return null;
}

/**
 * Authenticates a human operator via Bearer JWT, checks active session & user state
 * in PostgreSQL, enforces ORG_SUSPENDED, and optionally validates allowed roles.
 */
export async function authenticateHuman(
  request: FastifyRequest,
  context: AppSecurityContext,
  options?: { readonly allowedRoles?: readonly UsuarioPapel[] },
): Promise<AuthenticatedHuman> {
  const bearer = extractBearerToken(request);
  if (!bearer) {
    throw new ApiHttpError(401, 'UNAUTHORIZED', 'Token de acesso ausente ou inválido');
  }

  const claims = verifyAccessToken(context.env.JWT_ACCESS_SECRET, bearer);
  if (!claims) {
    throw new ApiHttpError(401, 'UNAUTHORIZED', 'Token de acesso inválido ou expirado');
  }

  if (claims.papel === 'super_admin') {
    if (claims.organizacao_id !== null) {
      throw new ApiHttpError(401, 'UNAUTHORIZED', 'Token de acesso inválido');
    }

    const row = await context.dbRuntime.withPlatformAdminTransaction(async (tx) => {
      const rows = await tx<HumanSessionLookupRow[]>`
        SELECT
          u.ativo AS usuario_ativo,
          u.papel,
          s.revogada_em AS sessao_revogada_em,
          s.expira_em AS sessao_expira_em,
          NULL::text AS org_status,
          (s.expira_em <= NOW()) AS expired
        FROM usuarios u
        INNER JOIN sessoes s ON s.usuario_id = u.id
        WHERE u.id = ${claims.sub}
          AND u.papel = 'super_admin'
          AND s.id = ${claims.sessao_id}
        LIMIT 1
      `;
      return rows[0];
    });

    if (
      !row ||
      !row.usuario_ativo ||
      row.sessao_revogada_em !== null ||
      row.expired
    ) {
      throw new ApiHttpError(401, 'UNAUTHORIZED', 'Sessão expirada ou revogada');
    }

    const human: AuthenticatedHuman = {
      usuarioId: claims.sub,
      organizacaoId: null,
      papel: row.papel,
      sessaoId: claims.sessao_id,
      unidadeIds: [],
    };

    if (options?.allowedRoles && !options.allowedRoles.includes(human.papel)) {
      throw new ApiHttpError(403, 'FORBIDDEN', 'Permissão insuficiente para esta operação');
    }
    return human;
  }

  if (!claims.organizacao_id) {
    throw new ApiHttpError(401, 'UNAUTHORIZED', 'Token de acesso sem Organização');
  }

  const organizacaoId = claims.organizacao_id;
  const result = await context.dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
    const rows = await tx<HumanSessionLookupRow[]>`
      SELECT
        u.ativo AS usuario_ativo,
        u.papel,
        s.revogada_em AS sessao_revogada_em,
        s.expira_em AS sessao_expira_em,
        o.status AS org_status,
        (s.expira_em <= NOW()) AS expired
      FROM usuarios u
      INNER JOIN organizacoes o ON o.id = u.organizacao_id
      INNER JOIN sessoes s ON s.usuario_id = u.id
      WHERE u.id = ${claims.sub}
        AND u.organizacao_id = ${organizacaoId}
        AND s.id = ${claims.sessao_id}
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) {
      return { row: null as HumanSessionLookupRow | null, unidadeIds: [] as string[] };
    }

    const unitRows = await tx<{ unidade_id: string }[]>`
      SELECT unidade_id
      FROM usuario_unidades
      WHERE usuario_id = ${claims.sub}
    `;
    return {
      row,
      unidadeIds: unitRows.map((u) => u.unidade_id),
    };
  });

  if (!result.row) {
    throw new ApiHttpError(401, 'UNAUTHORIZED', 'Sessão expirada ou revogada');
  }
  if (result.row.org_status === 'suspensa') {
    throw new ApiHttpError(403, 'ORG_SUSPENDED', 'Organização suspensa');
  }
  if (
    !result.row.usuario_ativo ||
    result.row.papel !== claims.papel ||
    result.row.sessao_revogada_em !== null ||
    result.row.expired
  ) {
    throw new ApiHttpError(401, 'UNAUTHORIZED', 'Sessão expirada ou revogada');
  }

  const human: AuthenticatedHuman = {
    usuarioId: claims.sub,
    organizacaoId,
    papel: result.row.papel,
    sessaoId: claims.sessao_id,
    unidadeIds: result.unidadeIds,
  };

  if (options?.allowedRoles && !options.allowedRoles.includes(human.papel)) {
    throw new ApiHttpError(403, 'FORBIDDEN', 'Permissão insuficiente para esta operação');
  }

  return human;
}

/**
 * Verifies inside a tenant transaction that the unit exists for the tenant and
 * that unit_admin / attendant users are assigned to that unit in usuario_unidades.
 */
export async function assertUnitAccess(
  human: AuthenticatedHuman,
  unidadeId: string,
  tx: postgres.Sql,
): Promise<void> {
  if (
    (human.papel === 'unit_admin' || human.papel === 'attendant') &&
    !human.unidadeIds.includes(unidadeId)
  ) {
    throw new ApiHttpError(403, 'FORBIDDEN', 'Usuário sem vínculo com esta Unidade');
  }

  const rows = await tx<{ id: string }[]>`
    SELECT id FROM unidades WHERE id = ${unidadeId} LIMIT 1
  `;
  if (!rows[0]) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Unidade não encontrada');
  }
}

/**
 * Authenticates a Dispositivo Pareado via `qflow_device` HttpOnly cookie or
 * `X-Device-Secret` header, enforcing instant revocation (`DEVICE_REVOKED`)
 * and organization suspension (`ORG_SUSPENDED`).
 */
export async function authenticateDevice(
  request: FastifyRequest,
  context: AppSecurityContext,
  options?: { readonly allowedTypes?: readonly DispositivoTipo[] },
): Promise<AuthenticatedDevice> {
  const rawSecret = extractRawDeviceSecret(request);
  if (!rawSecret) {
    throw new ApiHttpError(401, 'UNAUTHORIZED', 'Credencial de dispositivo ausente');
  }

  const secretHash = sha256Hex(rawSecret);

  const row = await context.dbRuntime.withPlatformAdminTransaction(async (tx) => {
    const rows = await tx<DeviceLookupRow[]>`
      SELECT
        d.id AS dispositivo_id,
        d.organizacao_id,
        d.unidade_id,
        d.tipo,
        d.apelido,
        d.mesa_padrao_id,
        d.revogado_em,
        o.status AS org_status
      FROM dispositivos_pareados d
      INNER JOIN organizacoes o ON o.id = d.organizacao_id
      WHERE d.device_secret_hash = ${secretHash}
      LIMIT 1
    `;
    return rows[0];
  });

  if (!row) {
    throw new ApiHttpError(
      401,
      'UNAUTHORIZED',
      'Credencial de dispositivo inválida',
      undefined,
      { clearDeviceCookie: true },
    );
  }

  if (row.revogado_em !== null) {
    throw new ApiHttpError(
      401,
      'DEVICE_REVOKED',
      'Dispositivo pareado foi revogado',
      undefined,
      { clearDeviceCookie: true },
    );
  }

  if (row.org_status === 'suspensa') {
    throw new ApiHttpError(403, 'ORG_SUSPENDED', 'Organização suspensa');
  }

  if (options?.allowedTypes && !options.allowedTypes.includes(row.tipo)) {
    throw new ApiHttpError(403, 'FORBIDDEN', 'Tipo de dispositivo não autorizado para esta rota');
  }

  return {
    dispositivoId: row.dispositivo_id,
    organizacaoId: row.organizacao_id,
    unidadeId: row.unidade_id,
    tipo: row.tipo,
    apelido: row.apelido,
    mesaPadraoId: row.mesa_padrao_id,
  };
}

export type AuthenticatedUnitActor =
  | {
      readonly kind: 'human';
      readonly human: AuthenticatedHuman;
      readonly organizacaoId: string;
      readonly atorChave: string;
    }
  | {
      readonly kind: 'device';
      readonly device: AuthenticatedDevice;
      readonly organizacaoId: string;
      readonly atorChave: string;
    };

/**
 * Authenticates either a human user (via Bearer JWT) or a Dispositivo Pareado
 * (via qflow_device cookie or X-Device-Secret header) for unit-scoped endpoints,
 * verifying allowed roles/types and preventing cross-unit device access.
 */
export async function authenticateUnitActor(
  request: FastifyRequest,
  context: AppSecurityContext,
  unidadeId: string,
  options: {
    readonly allowedHumanRoles: readonly UsuarioPapel[];
    readonly allowedDeviceTypes: readonly DispositivoTipo[];
  },
): Promise<AuthenticatedUnitActor> {
  const bearer = extractBearerToken(request);
  if (bearer) {
    const human = await authenticateHuman(request, context, {
      allowedRoles: options.allowedHumanRoles,
    });
    if (!human.organizacaoId) {
      throw new ApiHttpError(
        403,
        'FORBIDDEN',
        'Operação exige contexto de Organização',
      );
    }
    return {
      kind: 'human',
      human,
      organizacaoId: human.organizacaoId,
      atorChave: `human:${human.usuarioId}`,
    };
  }

  const rawDeviceSecret = extractRawDeviceSecret(request);
  if (rawDeviceSecret) {
    const device = await authenticateDevice(request, context, {
      allowedTypes: options.allowedDeviceTypes,
    });
    if (device.unidadeId !== unidadeId) {
      throw new ApiHttpError(
        403,
        'FORBIDDEN',
        'Dispositivo não pertence a esta Unidade',
      );
    }
    return {
      kind: 'device',
      device,
      organizacaoId: device.organizacaoId,
      atorChave: `device:${device.dispositivoId}`,
    };
  }

  throw new ApiHttpError(
    401,
    'UNAUTHORIZED',
    'Credencial de autenticação ausente ou inválida',
  );
}

/**
 * Verifies inside a tenant transaction that the authenticated actor (human or device)
 * has access to the requested unit and that the unit exists for the tenant.
 */
export async function assertUnitActorAccess(
  actor: AuthenticatedUnitActor,
  unidadeId: string,
  tx: postgres.Sql,
): Promise<void> {
  if (actor.kind === 'human') {
    await assertUnitAccess(actor.human, unidadeId, tx);
    return;
  }

  const rows = await tx<{ id: string }[]>`
    SELECT id FROM unidades WHERE id = ${unidadeId} LIMIT 1
  `;
  if (!rows[0]) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Unidade não encontrada');
  }
  if (actor.device.unidadeId !== unidadeId) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Dispositivo não pertence a esta Unidade',
    );
  }
}
