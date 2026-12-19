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
  readonly atorSuperAdminId: string;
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
  readonly atorSuperAdminId: string;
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
            id, ator_super_admin_id, organizacao_alvo_id, acao, payload, ip
          )
          VALUES (
            ${generateUuidV7()},
            ${params.atorSuperAdminId},
            ${orgRow.id},
            'organizacao_criada',
            ${JSON.stringify({ nome: orgRow.nome, slug: orgRow.slug })}::jsonb,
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
          atorSuperAdminId: params.atorSuperAdminId,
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
            ator_super_admin_id: event.atorSuperAdminId,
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
