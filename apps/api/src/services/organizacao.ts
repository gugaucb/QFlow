import type { OrganizacaoDto } from '@qflow/contracts';
import type postgres from 'postgres';
import type { DatabaseRuntime } from '../db/client.js';
import {
  mapOrganizacaoRow,
  type OrganizacaoDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import { ApiHttpError, extractPgCode, fetchServerNow } from '../http/error-envelope.js';
import type { OutboxService } from './outbox.js';

export interface CriarOrganizacaoData {
  readonly nome: string;
  readonly slug: string;
}

/** Automated (non-human) actor performing an organization provisioning action. */
export interface OrganizacaoAtorSistema {
  /** Module name that owns the automated flow (e.g. `payment`). */
  readonly modulo: string;
  /** Short human-readable reason recorded in the audit trail. */
  readonly motivo: string;
}

export type OrganizacaoAtor =
  | { readonly tipo: 'super_admin'; readonly usuarioId: string }
  | { readonly tipo: 'sistema'; readonly modulo: string; readonly motivo: string };

export interface OrganizacaoHookContext {
  readonly tx: postgres.Sql;
  readonly organizacaoId: string;
}

export type OrganizacaoBeforeCreateHook = (
  input: CriarOrganizacaoData,
  context: OrganizacaoHookContext,
) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void;

export interface OrganizacaoCriadaEvento {
  readonly organizacaoId: string;
  readonly organizacao: OrganizacaoDto;
  readonly nome: string;
  readonly slug: string;
  readonly status: OrganizacaoDto['status'];
  readonly atorSuperAdminId?: string;
  readonly atorSistema?: OrganizacaoAtorSistema;
  readonly ip: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export type OrganizacaoAfterCreateHook = (
  event: OrganizacaoCriadaEvento,
  context: OrganizacaoHookContext,
) => Promise<void> | void;

export interface OrganizacaoHookRegistration {
  readonly moduleName: string;
  readonly beforeCreate?: OrganizacaoBeforeCreateHook;
  readonly afterCreate?: OrganizacaoAfterCreateHook;
}

export interface CreateOrganizationParams {
  /** Super admin performing the action (human platform flow). */
  readonly atorSuperAdminId?: string;
  /** Automated actor (self-service/payment provisioning). Exactly one actor is required. */
  readonly atorSistema?: OrganizacaoAtorSistema;
  readonly input: CriarOrganizacaoData;
  readonly clientIp: string;
}

export interface CreateOrganizationResult {
  readonly organizacao: OrganizacaoDto;
  readonly serverNow: string;
}

export interface OrganizacaoService {
  create(params: CreateOrganizationParams): Promise<CreateOrganizationResult>;
}

export interface CreateOrganizacaoServiceOptions {
  readonly dbRuntime: DatabaseRuntime;
  readonly outbox: OutboxService;
  readonly hooks?: readonly OrganizacaoHookRegistration[];
}

export const ORGANIZACAO_CRIADA_EVENT_TYPE = 'organizacao_criada';

/**
 * Canonical organization provisioning flow reused by the public platform route and
 * private modules. Invokes module hooks inside the same transaction, records the
 * immutable audit entry, and enqueues `organizacao_criada` in the transactional outbox.
 */
export function createOrganizacaoService(
  options: CreateOrganizacaoServiceOptions,
): OrganizacaoService {
  const hooks = options.hooks ?? [];

  return {
    async create(
      params: CreateOrganizationParams,
    ): Promise<CreateOrganizationResult> {
      const ator = resolveOrganizacaoAtor(params);
      const orgId = generateUuidV7();

      return options.dbRuntime.withPlatformAdminTransaction(async (tx) => {
        let metadata: Record<string, unknown> = {};
        for (const hook of hooks) {
          if (!hook.beforeCreate) {
            continue;
          }
          const extra = await hook.beforeCreate(
            { nome: params.input.nome, slug: params.input.slug },
            { tx, organizacaoId: orgId },
          );
          if (extra && typeof extra === 'object') {
            metadata = { ...metadata, ...extra };
          }
        }

        let orgRow: OrganizacaoDbRow;
        try {
          const inserted = await tx<OrganizacaoDbRow[]>`
            INSERT INTO organizacoes (id, nome, slug, status)
            VALUES (${orgId}, ${params.input.nome}, ${params.input.slug}, 'ativa')
            RETURNING id, nome, slug, status, criado_em, atualizado_em
          `;
          orgRow = inserted[0]!;
        } catch (error) {
          if (extractPgCode(error) === '23505') {
            throw new ApiHttpError(
              409,
              'VALIDATION_ERROR',
              'Já existe uma Organização com este slug',
            );
          }
          throw error;
        }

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
            ${orgRow.id},
            'organizacao_criada',
            ${JSON.stringify({
              nome: orgRow.nome,
              slug: orgRow.slug,
              ...(ator.tipo === 'sistema'
                ? { ator_sistema: { modulo: ator.modulo, motivo: ator.motivo } }
                : {}),
            })}::jsonb,
            ${params.clientIp}
          )
        `;

        const organizacao = mapOrganizacaoRow(orgRow);
        const event: OrganizacaoCriadaEvento = {
          organizacaoId: orgRow.id,
          organizacao,
          nome: orgRow.nome,
          slug: orgRow.slug,
          status: orgRow.status,
          ...(ator.tipo === 'super_admin'
            ? { atorSuperAdminId: ator.usuarioId }
            : { atorSistema: { modulo: ator.modulo, motivo: ator.motivo } }),
          ip: params.clientIp,
          ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
        };

        for (const hook of hooks) {
          if (!hook.afterCreate) {
            continue;
          }
          await hook.afterCreate(event, { tx, organizacaoId: orgRow.id });
        }

        await options.outbox.enqueue(tx, {
          tipo: ORGANIZACAO_CRIADA_EVENT_TYPE,
          agregadoId: orgRow.id,
          payload: {
            organizacao: event.organizacao,
            organizacao_id: event.organizacaoId,
            nome: event.nome,
            slug: event.slug,
            status: event.status,
            ...(ator.tipo === 'super_admin'
              ? { ator_super_admin_id: ator.usuarioId }
              : { ator_sistema: { modulo: ator.modulo, motivo: ator.motivo } }),
            ip: event.ip,
            ...(event.metadata ? { metadata: event.metadata } : {}),
          },
        });

        const serverNow = await fetchServerNow(tx);
        return { organizacao, serverNow };
      });
    },
  };
}

function resolveOrganizacaoAtor(params: CreateOrganizationParams): OrganizacaoAtor {
  const hasSuperAdmin =
    typeof params.atorSuperAdminId === 'string' && params.atorSuperAdminId.trim() !== '';
  const hasSistema = params.atorSistema !== undefined;

  if (hasSuperAdmin === hasSistema) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Informe exatamente um ator (atorSuperAdminId ou atorSistema) para criar a Organização',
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
