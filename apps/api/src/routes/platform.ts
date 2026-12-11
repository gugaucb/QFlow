import type { FastifyInstance } from 'fastify';
import {
  atualizarOrganizacaoStatusInputSchema,
  auditoriaPlataformaQuerySchema,
  criarOrganizacaoInputSchema,
  enviarConviteInputSchema,
  uuidSchema,
} from '@qflow/contracts';
import {
  mapAuditoriaPlataformaRow,
  mapConviteRow,
  mapOrganizacaoRow,
  type AuditoriaPlataformaDbRow,
  type ConviteOrganizacaoDbRow,
  type OrganizacaoDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  extractPgCode,
  fetchServerNow,
} from '../http/error-envelope.js';
import { authenticateHuman } from '../security/auth-guard.js';
import {
  INVITE_TTL_HOURS,
  generateOpaqueToken,
  sha256Hex,
} from '../security/tokens.js';
import type { AppSecurityContext } from '../server.js';

/**
 * Registers super_admin platform provisioning routes under /api/v1/platform/*.
 * Every operation uses `SET LOCAL app.rls_mode = 'platform_admin'` and writes
 * an immutable audit record in `auditoria_plataforma` in the same transaction.
 */
export async function registerPlatformRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime } = context;

  app.get('/api/v1/platform/organizacoes', async (request, reply) => {
    await authenticateHuman(request, context, { allowedRoles: ['super_admin'] });

    const result = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
      const rows = await tx<OrganizacaoDbRow[]>`
        SELECT id, nome, slug, status, criado_em, atualizado_em
        FROM organizacoes
        ORDER BY criado_em DESC
      `;
      const serverNow = await fetchServerNow(tx);
      return {
        organizacoes: rows.map(mapOrganizacaoRow),
        serverNow,
      };
    });

    return reply
      .code(200)
      .send(
        createSuccessEnvelope({ organizacoes: result.organizacoes }, result.serverNow),
      );
  });

  app.post('/api/v1/platform/organizacoes', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['super_admin'],
    });
    const input = criarOrganizacaoInputSchema.parse(request.body);
    const orgId = generateUuidV7();
    const clientIp = request.ip || '127.0.0.1';

    const result = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
      let orgRow: OrganizacaoDbRow;
      try {
        const inserted = await tx<OrganizacaoDbRow[]>`
          INSERT INTO organizacoes (id, nome, slug, status)
          VALUES (${orgId}, ${input.nome}, ${input.slug}, 'ativa')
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
          ${human.usuarioId},
          ${orgRow.id},
          'organizacao_criada',
          ${JSON.stringify({ nome: orgRow.nome, slug: orgRow.slug })}::jsonb,
          ${clientIp}
        )
      `;

      const serverNow = await fetchServerNow(tx);
      return {
        organizacao: mapOrganizacaoRow(orgRow),
        serverNow,
      };
    });

    return reply
      .code(201)
      .send(
        createSuccessEnvelope({ organizacao: result.organizacao }, result.serverNow),
      );
  });

  app.post(
    '/api/v1/platform/organizacoes/:organizacao_id/convites',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['super_admin'],
      });
      const { organizacao_id: organizacaoId } = request.params as {
        organizacao_id: string;
      };
      uuidSchema.parse(organizacaoId);
      const input = enviarConviteInputSchema.parse(request.body);

      const tokenConvite = generateOpaqueToken(32);
      const tokenHash = sha256Hex(tokenConvite);
      const normalizedEmail = input.email.toLowerCase();
      const clientIp = request.ip || '127.0.0.1';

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

        const deletedPrev = await tx<{ id: string }[]>`
          DELETE FROM convites_organizacao
          WHERE organizacao_id = ${organizacaoId}
            AND lower(email) = ${normalizedEmail}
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
            ${normalizedEmail},
            ${tokenHash},
            ${input.papel},
            NOW() + make_interval(hours => ${INVITE_TTL_HOURS}),
            ${human.usuarioId}
          )
          RETURNING id, organizacao_id, email, papel, expira_em, aceito_em, criado_em
        `;
        const conviteRow = inserted[0]!;

        await tx`
          INSERT INTO auditoria_plataforma (
            id, ator_super_admin_id, organizacao_alvo_id, acao, payload, ip
          )
          VALUES (
            ${generateUuidV7()},
            ${human.usuarioId},
            ${organizacaoId},
            ${reenvio ? 'convite_reenviado' : 'convite_criado'},
            ${JSON.stringify({
              convite_id: conviteRow.id,
              email: normalizedEmail,
              papel: input.papel,
              reenvio,
            })}::jsonb,
            ${clientIp}
          )
        `;

        const serverNow = await fetchServerNow(tx);
        return {
          convite: mapConviteRow(conviteRow),
          serverNow,
        };
      });

      return reply.code(201).send(
        createSuccessEnvelope(
          { convite: result.convite, token_convite: tokenConvite },
          result.serverNow,
        ),
      );
    },
  );

  app.patch(
    '/api/v1/platform/organizacoes/:organizacao_id/status',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['super_admin'],
      });
      const { organizacao_id: organizacaoId } = request.params as {
        organizacao_id: string;
      };
      uuidSchema.parse(organizacaoId);
      const input = atualizarOrganizacaoStatusInputSchema.parse(request.body);
      const clientIp = request.ip || '127.0.0.1';

      const result = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
        const existingRows = await tx<OrganizacaoDbRow[]>`
          SELECT id, nome, slug, status, criado_em, atualizado_em
          FROM organizacoes
          WHERE id = ${organizacaoId}
          FOR UPDATE
        `;
        const existing = existingRows[0];
        if (!existing) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Organização não encontrada');
        }

        const updatedRows = await tx<OrganizacaoDbRow[]>`
          UPDATE organizacoes
          SET status = ${input.status}, atualizado_em = NOW()
          WHERE id = ${organizacaoId}
          RETURNING id, nome, slug, status, criado_em, atualizado_em
        `;
        const updated = updatedRows[0]!;

        const acao =
          input.status === 'suspensa'
            ? 'organizacao_suspensa'
            : 'organizacao_reativada';

        await tx`
          INSERT INTO auditoria_plataforma (
            id, ator_super_admin_id, organizacao_alvo_id, acao, payload, ip
          )
          VALUES (
            ${generateUuidV7()},
            ${human.usuarioId},
            ${organizacaoId},
            ${acao},
            ${JSON.stringify({
              status_anterior: existing.status,
              status_novo: input.status,
            })}::jsonb,
            ${clientIp}
          )
        `;

        const serverNow = await fetchServerNow(tx);
        return {
          organizacao: mapOrganizacaoRow(updated),
          serverNow,
        };
      });

      return reply
        .code(200)
        .send(
          createSuccessEnvelope({ organizacao: result.organizacao }, result.serverNow),
        );
    },
  );

  app.get('/api/v1/platform/auditoria', async (request, reply) => {
    await authenticateHuman(request, context, { allowedRoles: ['super_admin'] });
    const query = auditoriaPlataformaQuerySchema.parse(request.query);

    const result = await dbRuntime.withPlatformAdminTransaction(async (tx) => {
      const limitPlusOne = query.limite + 1;
      const rows =
        query.cursor_seq !== undefined
          ? await tx<AuditoriaPlataformaDbRow[]>`
              SELECT seq, id, ator_super_admin_id, organizacao_alvo_id, acao, payload, ip::text AS ip, criado_em
              FROM auditoria_plataforma
              WHERE seq < ${query.cursor_seq}
              ORDER BY seq DESC
              LIMIT ${limitPlusOne}
            `
          : await tx<AuditoriaPlataformaDbRow[]>`
              SELECT seq, id, ator_super_admin_id, organizacao_alvo_id, acao, payload, ip::text AS ip, criado_em
              FROM auditoria_plataforma
              ORDER BY seq DESC
              LIMIT ${limitPlusOne}
            `;

      const hasMore = rows.length > query.limite;
      const sliced = hasMore ? rows.slice(0, query.limite) : rows;
      const registros = sliced.map(mapAuditoriaPlataformaRow);
      const nextCursorSeq =
        hasMore && registros.length > 0
          ? registros[registros.length - 1]!.seq
          : null;

      const serverNow = await fetchServerNow(tx);
      return {
        registros,
        nextCursorSeq,
        serverNow,
      };
    });

    return reply.code(200).send(
      createSuccessEnvelope(
        {
          registros: result.registros,
          next_cursor_seq: result.nextCursorSeq,
        },
        result.serverNow,
      ),
    );
  });
}
