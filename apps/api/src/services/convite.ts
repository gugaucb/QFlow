import type { ConviteOrganizacaoDto } from '@qflow/contracts';
import { z } from 'zod';
import {
  mapConviteRow,
  type ConviteOrganizacaoDbRow,
  type OrganizacaoDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import {
  ApiHttpError,
  fetchServerNow,
  toIsoString,
} from '../http/error-envelope.js';
import {
  INVITE_TTL_HOURS,
  generateOpaqueToken,
  sha256Hex,
} from '../security/tokens.js';
import type { DatabaseRuntime } from '../db/client.js';

export const convitePapelSchema = z.enum(['org_admin', 'unit_admin']);
export type ConvitePapel = z.infer<typeof convitePapelSchema>;

export const conviteEmailSchema = z.string().trim().email().max(254);

/** Automated (non-human) actor creating an organization invite. */
export interface ConviteAtorSistema {
  /** Module name that owns the automated flow (e.g. `payment`). */
  readonly modulo: string;
  /** Short human-readable reason recorded in the audit trail. */
  readonly motivo: string;
}

export interface CreateConviteInput {
  readonly email: string;
  readonly papel?: ConvitePapel;
  /**
   * Optional caller-provided opaque token for deterministic system flows
   * (e.g. the payment completion screen can rebuild the same invite link).
   * When omitted the service generates a random token.
   */
  readonly tokenConvite?: string;
}

export interface CreateConviteParams {
  /** Super admin performing the action (human platform flow). */
  readonly atorSuperAdminId?: string;
  /** Automated actor (self-service/payment onboarding). Exactly one actor is required. */
  readonly atorSistema?: ConviteAtorSistema;
  readonly organizacaoId: string;
  readonly input: CreateConviteInput;
  readonly clientIp: string;
}

export interface CreateConviteResult {
  readonly convite: ConviteOrganizacaoDto;
  readonly tokenConvite: string;
  readonly serverNow: string;
}

export interface ConviteService {
  create(params: CreateConviteParams): Promise<CreateConviteResult>;
}

export interface CreateConviteServiceOptions {
  readonly dbRuntime: DatabaseRuntime;
}

const organizacaoIdSchema = z.string().uuid();

type ConviteAtor =
  | { readonly tipo: 'super_admin'; readonly usuarioId: string }
  | { readonly tipo: 'sistema'; readonly modulo: string; readonly motivo: string };

function resolveConviteAtor(params: CreateConviteParams): ConviteAtor {
  const hasSuperAdmin =
    typeof params.atorSuperAdminId === 'string' && params.atorSuperAdminId.trim() !== '';
  const hasSistema = params.atorSistema !== undefined;

  if (hasSuperAdmin === hasSistema) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Informe exatamente um ator (atorSuperAdminId ou atorSistema) para criar o convite',
    );
  }
  if (hasSuperAdmin) {
    return { tipo: 'super_admin', usuarioId: params.atorSuperAdminId!.trim() };
  }
  const modulo = params.atorSistema?.modulo?.trim() ?? '';
  const motivo = params.atorSistema?.motivo?.trim() ?? '';
  if (modulo === '' || motivo === '') {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'atorSistema exige modulo e motivo não vazios',
    );
  }
  return { tipo: 'sistema', modulo: modulo.slice(0, 80), motivo: motivo.slice(0, 200) };
}

/**
 * Canonical organization invite flow reused by the public platform route and
 * private modules. Deletes any pending invite for the same email (re-send
 * semantics), stores only the token hash, and writes an immutable audit entry
 * with the human or system actor.
 */
export function createConviteService(
  options: CreateConviteServiceOptions,
): ConviteService {
  const { dbRuntime } = options;

  return {
    async create(params: CreateConviteParams): Promise<CreateConviteResult> {
      const ator = resolveConviteAtor(params);
      const organizacaoId = organizacaoIdSchema.parse(params.organizacaoId);
      const email = conviteEmailSchema.parse(params.input.email).toLowerCase();
      const papel = convitePapelSchema.parse(params.input.papel ?? 'org_admin');

      const providedToken = params.input.tokenConvite?.trim();
      if (providedToken !== undefined && providedToken.length < 16) {
        throw new ApiHttpError(
          400,
          'VALIDATION_ERROR',
          'tokenConvite deve ter pelo menos 16 caracteres',
        );
      }
      const tokenConvite = providedToken ?? generateOpaqueToken(32);
      const tokenHash = sha256Hex(tokenConvite);

      const result = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
        const orgRows = await tx<OrganizacaoDbRow[]>`
          SELECT id, nome, slug, status, criado_em, atualizado_em
          FROM organizacoes
          WHERE id = ${organizacaoId}
          LIMIT 1
        `;
        const org = orgRows[0];
        if (!org) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Organização não encontrada');
        }
        if (org.status === 'suspensa') {
          throw new ApiHttpError(
            403,
            'ORG_SUSPENDED',
            'Organização suspensa não pode receber convites',
          );
        }

        // Deterministic tokens (system flows) make retries idempotent and never
        // re-enable an already accepted invite.
        if (providedToken !== undefined) {
          const existingRows = await tx<ConviteOrganizacaoDbRow[]>`
            SELECT
              id, organizacao_id, email, papel, expira_em, aceito_em, criado_em
            FROM convites_organizacao
            WHERE token_hash = ${tokenHash}
            LIMIT 1
          `;
          const existing = existingRows[0];
          if (existing) {
            if (
              existing.organizacao_id !== organizacaoId ||
              existing.email.toLowerCase() !== email
            ) {
              throw new ApiHttpError(
                409,
                'VALIDATION_ERROR',
                'Token de convite já utilizado por outro convite',
              );
            }
            const serverNow = await fetchServerNow(tx);
            return {
              convite: mapConviteRow(existing),
              serverNow: toIsoString(serverNow),
            };
          }
        }

        const deletedPrev = await tx<{ id: string }[]>`
          DELETE FROM convites_organizacao
          WHERE organizacao_id = ${organizacaoId}
            AND lower(email) = ${email}
            AND aceito_em IS NULL
          RETURNING id
        `;
        const reenvio = deletedPrev.length > 0;

        const inserted = await tx<ConviteOrganizacaoDbRow[]>`
          INSERT INTO convites_organizacao (
            id, organizacao_id, email, token_hash, papel, expira_em, criado_por_usuario_id
          )
          VALUES (
            ${generateUuidV7()},
            ${organizacaoId},
            ${email},
            ${tokenHash},
            ${papel},
            NOW() + make_interval(hours => ${INVITE_TTL_HOURS}),
            ${ator.tipo === 'super_admin' ? ator.usuarioId : null}
          )
          RETURNING id, organizacao_id, email, papel, expira_em, aceito_em, criado_em
        `;
        const conviteRow = inserted[0]!;

        await tx`
          INSERT INTO auditoria_plataforma (
            id,
            ator_super_admin_id,
            ator_sistema_modulo,
            ator_sistema_motivo,
            organizacao_alvo_id,
            acao,
            payload,
            ip
          )
          VALUES (
            ${generateUuidV7()},
            ${ator.tipo === 'super_admin' ? ator.usuarioId : null},
            ${ator.tipo === 'sistema' ? ator.modulo : null},
            ${ator.tipo === 'sistema' ? ator.motivo : null},
            ${organizacaoId},
            ${reenvio ? 'convite_reenviado' : 'convite_criado'},
            ${JSON.stringify({
              convite_id: conviteRow.id,
              email,
              papel,
              reenvio,
              ...(ator.tipo === 'sistema'
                ? { ator_sistema: { modulo: ator.modulo, motivo: ator.motivo } }
                : {}),
            })}::jsonb,
            ${params.clientIp}
          )
        `;

        const serverNow = await fetchServerNow(tx);
        return {
          convite: mapConviteRow(conviteRow),
          serverNow: toIsoString(serverNow),
        };
      });

      return { ...result, tokenConvite };
    },
  };
}
