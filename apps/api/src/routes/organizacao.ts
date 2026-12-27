import type { FastifyInstance } from 'fastify';
import type postgres from 'postgres';
import {
  atualizarUsuarioInputSchema,
  criarUnidadeInputSchema,
  criarUsuarioInputSchema,
  uuidSchema,
  type UnidadeResumoDto,
} from '@qflow/contracts';
import {
  formatHorariosFuncionamentoResumo,
  getNicheTemplate,
  type ExpedienteStatus,
  type TemplateNichoKey,
} from '@qflow/domain';
import {
  mapUnidadeRow,
  mapUsuarioRow,
  type UnidadeDbRow,
  type UsuarioDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  extractPgCode,
  fetchServerNow,
} from '../http/error-envelope.js';
import { authenticateHuman } from '../security/auth-guard.js';
import { hashPassword } from '../security/password.js';
import type { AppSecurityContext } from '../server.js';
import { applyNicheTemplateToUnit } from '../services/niche-template-applier.js';

interface UnidadeResumoRow {
  id: string;
  nome: string;
  slug: string;
  template_nicho: TemplateNichoKey;
  recepcao_aberta: boolean;
  expediente_status: ExpedienteStatus | null;
  aguardando_count: number | string;
  em_atendimento_count: number | string;
  mesas_abertas: number | string;
  dispositivos_offline: number | string;
}

interface UsuarioWithUnitsRow extends UsuarioDbRow {
  unidade_ids: string[] | null;
}

async function assertUnitsBelongToOrg(
  tx: postgres.Sql,
  unidadeIds: readonly string[],
): Promise<void> {
  if (unidadeIds.length === 0) {
    return;
  }
  const matchingUnits = await tx<{ id: string }[]>`
    SELECT id FROM unidades WHERE id = ANY(${[...unidadeIds]}::uuid[])
  `;
  if (matchingUnits.length !== unidadeIds.length) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Uma ou mais Unidades informadas não pertencem à Organização',
    );
  }
}

async function insertUsuarioUnidades(
  tx: postgres.Sql,
  usuarioId: string,
  organizacaoId: string,
  unidadeIds: readonly string[],
): Promise<void> {
  for (const unidadeId of unidadeIds) {
    await tx`
      INSERT INTO usuario_unidades (usuario_id, unidade_id, organizacao_id)
      VALUES (${usuarioId}, ${unidadeId}, ${organizacaoId})
    `;
  }
}

/**
 * Registers org_admin multi-unit & user management routes under /api/v1/organizacao/*.
 * All DB queries execute strictly inside tenant-scoped RLS transactions.
 */
export async function registerOrganizacaoRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime, deviceHeartbeatTracker } = context;

  app.get('/api/v1/organizacao/unidades', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin'],
    });

    const onlineDeviceIds = deviceHeartbeatTracker.getOnlineDeviceIds();

    const result = await dbRuntime.withTenantTransaction(
      human.organizacaoId!,
      async (tx) => {
        const rows = await tx<UnidadeResumoRow[]>`
          SELECT
            u.id,
            u.nome,
            u.slug,
            u.template_nicho,
            u.recepcao_aberta,
            exp.status AS expediente_status,
            COALESCE(pass_stats.aguardando_count, 0) AS aguardando_count,
            COALESCE(pass_stats.em_atendimento_count, 0) AS em_atendimento_count,
            COALESCE(mesa_stats.mesas_abertas, 0) AS mesas_abertas,
            COALESCE(disp_stats.dispositivos_offline, 0) AS dispositivos_offline
          FROM unidades u
          LEFT JOIN LATERAL (
            SELECT e.id, e.status
            FROM expedientes e
            WHERE e.unidade_id = u.id
              AND e.data_operacional = ((NOW() AT TIME ZONE u.timezone) - u.hora_virada_expediente::interval)::date
            LIMIT 1
          ) exp ON true
          LEFT JOIN LATERAL (
            SELECT
              COUNT(*) FILTER (WHERE p.estado = 'esperando')::int AS aguardando_count,
              COUNT(*) FILTER (WHERE p.estado = 'em_atendimento')::int AS em_atendimento_count
            FROM passagens p
            WHERE exp.id IS NOT NULL AND p.expediente_id = exp.id
          ) pass_stats ON true
          LEFT JOIN LATERAL (
            SELECT COUNT(*) FILTER (WHERE m.ativo = true AND m.status = 'aberta')::int AS mesas_abertas
            FROM mesas m
            WHERE m.unidade_id = u.id
          ) mesa_stats ON true
          LEFT JOIN LATERAL (
            SELECT COUNT(*) FILTER (
              WHERE d.revogado_em IS NULL
                AND NOT (d.id = ANY(${onlineDeviceIds}::uuid[]))
                AND (d.ultimo_heartbeat_em IS NULL OR d.ultimo_heartbeat_em < NOW() - interval '45 seconds')
            )::int AS dispositivos_offline
            FROM dispositivos_pareados d
            WHERE d.unidade_id = u.id
          ) disp_stats ON true
          ORDER BY u.nome ASC
        `;

        const unidades: UnidadeResumoDto[] = rows.map((r) => ({
          id: r.id,
          nome: r.nome,
          slug: r.slug,
          template_nicho: r.template_nicho,
          recepcao_aberta: r.recepcao_aberta,
          expediente_status: r.expediente_status,
          aguardando_count: Number(r.aguardando_count),
          em_atendimento_count: Number(r.em_atendimento_count),
          mesas_abertas: Number(r.mesas_abertas),
          dispositivos_offline: Number(r.dispositivos_offline),
        }));

        const serverNow = await fetchServerNow(tx);
        return { unidades, serverNow };
      },
    );

    return reply
      .code(200)
      .send(createSuccessEnvelope({ unidades: result.unidades }, result.serverNow));
  });

  app.post('/api/v1/organizacao/unidades', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin'],
    });
    const input = criarUnidadeInputSchema.parse(request.body);
    const locale = input.locale ?? 'en';
    const template = getNicheTemplate(input.template_nicho, locale);
    const unidadeId = generateUuidV7();
    const organizacaoId = human.organizacaoId!;
    const horariosFuncionamento = input.horarios_funcionamento ?? null;
    const horarioResumo = horariosFuncionamento
      ? formatHorariosFuncionamentoResumo(horariosFuncionamento)
      : input.horario_funcionamento;

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      let unidadeRow: UnidadeDbRow;
      try {
        const inserted = await tx<UnidadeDbRow[]>`
          INSERT INTO unidades (
            id,
            organizacao_id,
            nome,
            slug,
            timezone,
            locale,
            hora_virada_expediente,
            recepcao_aberta,
            horario_funcionamento,
            horarios_funcionamento,
            abertura_emergencial,
            template_nicho,
            modo_multi_etapa,
            dicionario_rotulos,
            modo_privacidade_lgpd
          )
          VALUES (
            ${unidadeId},
            ${organizacaoId},
            ${input.nome},
            ${input.slug},
            ${input.timezone},
            ${input.locale ?? 'en'},
            ${input.hora_virada_expediente},
            false,
            ${horarioResumo},
            ${horariosFuncionamento ? JSON.stringify(horariosFuncionamento) : null}::jsonb,
            false,
            ${input.template_nicho},
            ${template.modo_multi_etapa},
            ${JSON.stringify(template.dicionario_rotulos)}::jsonb,
            ${template.modo_privacidade_lgpd}
          )
          RETURNING *
        `;
        unidadeRow = inserted[0]!;
      } catch (error) {
        if (extractPgCode(error) === '23505') {
          throw new ApiHttpError(
            409,
            'VALIDATION_ERROR',
            'Já existe uma Unidade com este slug',
          );
        }
        throw error;
      }

      const seeded = await applyNicheTemplateToUnit(tx, {
        organizacaoId,
        unidadeId,
        templateKey: input.template_nicho,
        locale,
      });

      const serverNow = await fetchServerNow(tx);
      return {
        unidade: mapUnidadeRow(unidadeRow),
        ...seeded,
        serverNow,
      };
    });

    return reply.code(201).send(
      createSuccessEnvelope(
        {
          unidade: result.unidade,
          etapas: result.etapas,
          destinos: result.destinos,
          filas: result.filas,
          mesas: result.mesas,
        },
        result.serverNow,
      ),
    );
  });

  app.get('/api/v1/organizacao/usuarios', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin'],
    });

    const result = await dbRuntime.withTenantTransaction(
      human.organizacaoId!,
      async (tx) => {
        const rows = await tx<UsuarioWithUnitsRow[]>`
          SELECT
            u.id,
            u.organizacao_id,
            u.nome,
            u.email,
            u.papel,
            u.locale,
            u.ativo,
            u.criado_em,
            u.atualizado_em,
            COALESCE(
              array_agg(uu.unidade_id ORDER BY uu.unidade_id) FILTER (WHERE uu.unidade_id IS NOT NULL),
              '{}'::uuid[]
            ) AS unidade_ids
          FROM usuarios u
          LEFT JOIN usuario_unidades uu ON uu.usuario_id = u.id
          GROUP BY u.id
          ORDER BY u.criado_em ASC
        `;
        const usuarios = rows.map((row) =>
          mapUsuarioRow(row, row.unidade_ids ?? []),
        );
        const serverNow = await fetchServerNow(tx);
        return { usuarios, serverNow };
      },
    );

    return reply
      .code(200)
      .send(createSuccessEnvelope({ usuarios: result.usuarios }, result.serverNow));
  });

  app.post('/api/v1/organizacao/usuarios', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin'],
    });
    const input = criarUsuarioInputSchema.parse(request.body);
    const organizacaoId = human.organizacaoId!;
    const uniqueUnidadeIds = Array.from(new Set(input.unidade_ids));
    const usuarioId = generateUuidV7();
    const senhaHash = await hashPassword(input.senha);
    const normalizedEmail = input.email.toLowerCase();

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await assertUnitsBelongToOrg(tx, uniqueUnidadeIds);

      let userRow: UsuarioDbRow;
      try {
        const inserted = await tx<UsuarioDbRow[]>`
          INSERT INTO usuarios (
            id, organizacao_id, nome, email, senha_hash, papel, locale, ativo
          )
          VALUES (
            ${usuarioId},
            ${organizacaoId},
            ${input.nome},
            ${normalizedEmail},
            ${senhaHash},
            ${input.papel},
            ${input.locale ?? null},
            true
          )
          RETURNING id, organizacao_id, nome, email, papel, locale, ativo, criado_em, atualizado_em
        `;
        userRow = inserted[0]!;
      } catch (error) {
        if (extractPgCode(error) === '23505') {
          throw new ApiHttpError(
            409,
            'VALIDATION_ERROR',
            'Já existe um usuário com este e-mail',
          );
        }
        throw error;
      }

      await insertUsuarioUnidades(tx, usuarioId, organizacaoId, uniqueUnidadeIds);

      const serverNow = await fetchServerNow(tx);
      return {
        usuario: mapUsuarioRow(userRow, uniqueUnidadeIds),
        serverNow,
      };
    });

    return reply
      .code(201)
      .send(createSuccessEnvelope({ usuario: result.usuario }, result.serverNow));
  });

  app.patch('/api/v1/organizacao/usuarios/:usuario_id', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin'],
    });
    const { usuario_id: targetUserId } = request.params as { usuario_id: string };
    uuidSchema.parse(targetUserId);
    const input = atualizarUsuarioInputSchema.parse(request.body);
    const organizacaoId = human.organizacaoId!;

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      const existingRows = await tx<UsuarioDbRow[]>`
        SELECT id, organizacao_id, nome, email, papel, locale, ativo, criado_em, atualizado_em
        FROM usuarios
        WHERE id = ${targetUserId}
        FOR UPDATE
      `;
      const existing = existingRows[0];
      if (!existing) {
        throw new ApiHttpError(404, 'NOT_FOUND', 'Usuário não encontrado');
      }

      const nextPapel = input.papel ?? existing.papel;
      const nextAtivo = input.ativo ?? existing.ativo;
      const nextNome = input.nome ?? existing.nome;
      const nextLocale =
        input.locale !== undefined ? input.locale : (existing.locale ?? null);

      if (
        existing.papel === 'org_admin' &&
        existing.ativo &&
        (nextPapel !== 'org_admin' || !nextAtivo)
      ) {
        const countRows = await tx<{ total: number | string }[]>`
          SELECT COUNT(*)::int AS total
          FROM usuarios
          WHERE papel = 'org_admin' AND ativo = true AND id <> ${targetUserId}
        `;
        if (Number(countRows[0]?.total ?? 0) === 0) {
          throw new ApiHttpError(
            409,
            'VALIDATION_ERROR',
            'Não é possível desativar ou rebaixar o último org_admin ativo da Organização',
          );
        }
      }

      const updatedRows = await tx<UsuarioDbRow[]>`
        UPDATE usuarios
        SET
          nome = ${nextNome},
          papel = ${nextPapel},
          locale = ${nextLocale},
          ativo = ${nextAtivo},
          atualizado_em = NOW()
        WHERE id = ${targetUserId}
        RETURNING id, organizacao_id, nome, email, papel, locale, ativo, criado_em, atualizado_em
      `;
      const updated = updatedRows[0]!;

      let finalUnidadeIds: string[];
      if (input.unidade_ids !== undefined) {
        const uniqueUnidadeIds = Array.from(new Set(input.unidade_ids));
        await assertUnitsBelongToOrg(tx, uniqueUnidadeIds);

        await tx`
          DELETE FROM usuario_unidades WHERE usuario_id = ${targetUserId}
        `;
        await insertUsuarioUnidades(tx, targetUserId, organizacaoId, uniqueUnidadeIds);
        finalUnidadeIds = uniqueUnidadeIds;
      } else {
        const currentUnitRows = await tx<{ unidade_id: string }[]>`
          SELECT unidade_id FROM usuario_unidades WHERE usuario_id = ${targetUserId} ORDER BY unidade_id
        `;
        finalUnidadeIds = currentUnitRows.map((u) => u.unidade_id);
      }

      // Deactivating a user revokes all active sessions and clears any linked PIN hashes.
      if (input.ativo === false) {
        await tx`
          UPDATE sessoes
          SET revogada_em = COALESCE(revogada_em, NOW())
          WHERE usuario_id = ${targetUserId}
        `;
        await tx`
          UPDATE atendentes
          SET ativo = false, pin_lookup_hmac = NULL, pin_hash = NULL, atualizado_em = NOW()
          WHERE usuario_id = ${targetUserId}
        `;
      }

      const serverNow = await fetchServerNow(tx);
      return {
        usuario: mapUsuarioRow(updated, finalUnidadeIds),
        serverNow,
      };
    });

    return reply
      .code(200)
      .send(createSuccessEnvelope({ usuario: result.usuario }, result.serverNow));
  });
}
