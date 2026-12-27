import type { FastifyInstance } from 'fastify';
import type postgres from 'postgres';
import {
  atualizarDispositivoInputSchema,
  confirmarDispositivoInputSchema,
  heartbeatDispositivoInputSchema,
  uuidSchema,
  type DispositivoEscopoDto,
} from '@qflow/contracts';
import type { DispositivoTipo, PareamentoStatus } from '@qflow/domain';
import {
  mapDispositivoContextoRow,
  mapDispositivoEscopos,
  mapDispositivoRow,
  type DispositivoContextoDbRow,
  type DispositivoDbRow,
  type DispositivoEscopoDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import {
  ApiHttpError,
  createSuccessEnvelope,
  fetchServerNow,
  toIsoString,
} from '../http/error-envelope.js';
import {
  assertUnitAccess,
  authenticateDevice,
  authenticateHuman,
  extractRawDeviceSecret,
} from '../security/auth-guard.js';
import {
  DEVICE_COOKIE_NAME,
  DEVICE_COOKIE_PATH,
  DEVICE_COOKIE_TTL_DAYS,
  buildAuthCookieOptions,
  clearDeviceCookies,
  extractDeviceCookie,
  sha256Hex,
} from '../security/tokens.js';
import type { AppSecurityContext } from '../server.js';

const DEVICE_COOKIE_MAX_AGE_SECONDS = DEVICE_COOKIE_TTL_DAYS * 86_400;

interface PairingLookupRow {
  id: string;
  codigo: string;
  status: PareamentoStatus;
  organizacao_id: string | null;
  unidade_id: string | null;
  dispositivo_id: string | null;
  device_secret_entregue_em: Date | string | null;
  expira_em: Date | string;
}

interface EscopoInput {
  readonly etapa_id?: string | null | undefined;
  readonly destino_id?: string | null | undefined;
}

async function validateMesaPadraoForUnit(
  tx: postgres.Sql,
  unidadeId: string,
  tipo: DispositivoTipo,
  mesaPadraoId: string | null,
): Promise<void> {
  if (mesaPadraoId === null) {
    return;
  }
  if (tipo !== 'station') {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'mesa_padrao_id só pode ser definido para dispositivos do tipo station',
    );
  }
  const mesaRows = await tx<{ id: string }[]>`
    SELECT id FROM mesas
    WHERE id = ${mesaPadraoId}
      AND unidade_id = ${unidadeId}
      AND ativo = true
    LIMIT 1
  `;
  if (!mesaRows[0]) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'mesa_padrao_id não encontrada ou inativa nesta Unidade',
    );
  }
}

async function validateEscoposForUnit(
  tx: postgres.Sql,
  unidadeId: string,
  tipo: DispositivoTipo,
  escopos: readonly EscopoInput[],
): Promise<void> {
  if (escopos.length > 0 && tipo !== 'tv') {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'escopos (Etapas/Destinos) só podem ser definidos para dispositivos do tipo tv',
    );
  }
  for (const escopo of escopos) {
    if (escopo.etapa_id) {
      const etapaRows = await tx<{ id: string }[]>`
        SELECT id FROM etapas WHERE id = ${escopo.etapa_id} AND unidade_id = ${unidadeId} LIMIT 1
      `;
      if (!etapaRows[0]) {
        throw new ApiHttpError(
          400,
          'VALIDATION_ERROR',
          'etapa_id informada no escopo não pertence a esta Unidade',
        );
      }
    }
    if (escopo.destino_id) {
      const destinoRows = await tx<{ id: string }[]>`
        SELECT id FROM destinos WHERE id = ${escopo.destino_id} AND unidade_id = ${unidadeId} LIMIT 1
      `;
      if (!destinoRows[0]) {
        throw new ApiHttpError(
          400,
          'VALIDATION_ERROR',
          'destino_id informado no escopo não pertence a esta Unidade',
        );
      }
    }
  }
}

async function insertDispositivoEscopos(
  tx: postgres.Sql,
  organizacaoId: string,
  dispositivoId: string,
  escopos: readonly EscopoInput[],
): Promise<DispositivoEscopoDto[]> {
  const escoposOut: DispositivoEscopoDto[] = [];
  for (const escopo of escopos) {
    const escopoId = generateUuidV7();
    const insertedEscopo = await tx<DispositivoEscopoDbRow[]>`
      INSERT INTO dispositivo_escopos (
        id, organizacao_id, dispositivo_id, etapa_id, destino_id
      )
      VALUES (
        ${escopoId},
        ${organizacaoId},
        ${dispositivoId},
        ${escopo.etapa_id ?? null},
        ${escopo.destino_id ?? null}
      )
      RETURNING id, dispositivo_id, etapa_id, destino_id
    `;
    const row = insertedEscopo[0]!;
    escoposOut.push({
      id: row.id,
      etapa_id: row.etapa_id,
      destino_id: row.destino_id,
    });
  }
  return escoposOut;
}

/**
 * Registers device self-service routes (/api/v1/dispositivos/heartbeat, sessao/refresh)
 * and admin device management routes (/api/v1/unidades/:unidade_id/dispositivos/*).
 */
export async function registerDispositivosRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime, env, deviceHeartbeatTracker, eventBus } = context;

  // --- Device self-service endpoints ---

  app.post('/api/v1/dispositivos/heartbeat', async (request, reply) => {
    const device = await authenticateDevice(request, context);
    heartbeatDispositivoInputSchema.parse(request.body ?? {});

    const nowMs = Date.now();
    const persistNow = deviceHeartbeatTracker.shouldPersist(device.dispositivoId, nowMs);

    const result = await dbRuntime.withTenantTransaction(
      device.organizacaoId,
      async (tx) => {
        if (persistNow) {
          const updated = await tx<{ ultimo_heartbeat_em: Date | string; server_now: Date | string }[]>`
            UPDATE dispositivos_pareados
            SET ultimo_heartbeat_em = NOW()
            WHERE id = ${device.dispositivoId}
              AND revogado_em IS NULL
            RETURNING ultimo_heartbeat_em, NOW() AS server_now
          `;
          const row = updated[0];
          if (!row) {
            throw new ApiHttpError(
              401,
              'DEVICE_REVOKED',
              'Dispositivo pareado foi revogado',
            );
          }
          const persistedIso = toIsoString(row.ultimo_heartbeat_em);
          deviceHeartbeatTracker.recordSeen(device.dispositivoId, nowMs, persistedIso);
          return {
            ultimoHeartbeatEm: persistedIso,
            serverNow: toIsoString(row.server_now),
          };
        }

        const serverNow = await fetchServerNow(tx);
        const tracked = deviceHeartbeatTracker.recordSeen(device.dispositivoId, nowMs);
        return {
          ultimoHeartbeatEm: tracked.lastPersistedIso,
          serverNow,
        };
      },
    );

    await eventBus.notifyDeviceHeartbeatSeen({
      organizacaoId: device.organizacaoId,
      unidadeId: device.unidadeId,
      dispositivoId: device.dispositivoId,
    });

    return reply.code(200).send(
      createSuccessEnvelope(
        {
          ok: true as const,
          ultimo_heartbeat_em: result.ultimoHeartbeatEm,
        },
        result.serverNow,
      ),
    );
  });

  app.post('/api/v1/dispositivos/sessao/refresh', async (request, reply) => {
    const device = await authenticateDevice(request, context);
    const rawSecret = extractRawDeviceSecret(request);
    if (!rawSecret) {
      throw new ApiHttpError(401, 'UNAUTHORIZED', 'Credencial de dispositivo ausente');
    }

    const result = await dbRuntime.withTenantTransaction(
      device.organizacaoId,
      async (tx) => {
        const rows = await tx<DispositivoContextoDbRow[]>`
          SELECT
            d.id, d.organizacao_id, d.unidade_id, d.tipo, d.apelido, d.locale, d.mesa_padrao_id,
            d.ultimo_heartbeat_em, d.revogado_em, d.criado_em,
            o.slug AS organizacao_slug, o.nome AS organizacao_nome,
            u.slug AS unidade_slug, u.nome AS unidade_nome
          FROM dispositivos_pareados d
          INNER JOIN organizacoes o ON o.id = d.organizacao_id
          INNER JOIN unidades u ON u.id = d.unidade_id
          WHERE d.id = ${device.dispositivoId} AND d.revogado_em IS NULL
          LIMIT 1
        `;
        const row = rows[0];
        if (!row) {
          throw new ApiHttpError(
            401,
            'DEVICE_REVOKED',
            'Dispositivo pareado foi revogado',
          );
        }

        const escopos = await tx<DispositivoEscopoDbRow[]>`
          SELECT id, dispositivo_id, etapa_id, destino_id
          FROM dispositivo_escopos
          WHERE dispositivo_id = ${row.id}
        `;
        const serverNow = await fetchServerNow(tx);

        return {
          dispositivo: mapDispositivoContextoRow(row, mapDispositivoEscopos(escopos)),
          serverNow,
        };
      },
    );

    reply.setCookie(
      DEVICE_COOKIE_NAME,
      rawSecret,
      buildAuthCookieOptions(env, DEVICE_COOKIE_MAX_AGE_SECONDS, DEVICE_COOKIE_PATH),
    );

    return reply.code(200).send(
      createSuccessEnvelope(
        { ok: true as const, dispositivo: result.dispositivo },
        result.serverNow,
      ),
    );
  });

  // --- Admin device management endpoints ---

  app.get('/api/v1/unidades/:unidade_id/dispositivos', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const result = await dbRuntime.withTenantTransaction(
      human.organizacaoId!,
      async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);

        const rows = await tx<DispositivoDbRow[]>`
          SELECT
            id, organizacao_id, unidade_id, tipo, apelido, locale, mesa_padrao_id,
            ultimo_heartbeat_em, revogado_em, criado_em
          FROM dispositivos_pareados
          WHERE unidade_id = ${unidadeId}
          ORDER BY criado_em DESC
        `;

        const dispositivoIds = rows.map((r) => r.id);
        const escoposByDevice = new Map<string, DispositivoEscopoDto[]>();
        if (dispositivoIds.length > 0) {
          const escopoRows = await tx<DispositivoEscopoDbRow[]>`
            SELECT id, dispositivo_id, etapa_id, destino_id
            FROM dispositivo_escopos
            WHERE dispositivo_id = ANY(${dispositivoIds}::uuid[])
          `;
          for (const e of escopoRows) {
            const list = escoposByDevice.get(e.dispositivo_id) ?? [];
            list.push({
              id: e.id,
              etapa_id: e.etapa_id,
              destino_id: e.destino_id,
            });
            escoposByDevice.set(e.dispositivo_id, list);
          }
        }

        const serverNow = await fetchServerNow(tx);
        return {
          dispositivos: rows.map((r) =>
            mapDispositivoRow(r, escoposByDevice.get(r.id) ?? []),
          ),
          serverNow,
        };
      },
    );

    return reply
      .code(200)
      .send(
        createSuccessEnvelope(
          { dispositivos: result.dispositivos },
          result.serverNow,
        ),
      );
  });

  app.post('/api/v1/unidades/:unidade_id/dispositivos', async (request, reply) => {
    const human = await authenticateHuman(request, context, {
      allowedRoles: ['org_admin', 'unit_admin'],
    });
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const rawBody =
      typeof request.body === 'object' && request.body !== null
        ? {
            ...request.body,
            codigo:
              typeof (request.body as { codigo?: unknown }).codigo === 'string'
                ? (request.body as { codigo: string }).codigo.trim().toUpperCase()
                : (request.body as { codigo?: unknown }).codigo,
          }
        : request.body;
    const input = confirmarDispositivoInputSchema.parse(rawBody);

    const pairLookupRows = await dbRuntime.sql<
      (PairingLookupRow & { server_now: Date | string })[]
    >`
      SELECT *, NOW() AS server_now
      FROM fn_lookup_codigo_pareamento(${input.codigo})
    `;
    const pairRow = pairLookupRows[0];
    if (!pairRow) {
      throw new ApiHttpError(404, 'NOT_FOUND', 'Código de pareamento não encontrado');
    }
    if (pairRow.status !== 'pendente') {
      throw new ApiHttpError(
        409,
        'VALIDATION_ERROR',
        'Código de pareamento já foi utilizado ou expirado',
      );
    }
    if (new Date(pairRow.expira_em).getTime() <= new Date(pairRow.server_now).getTime()) {
      throw new ApiHttpError(410, 'TOKEN_EXPIRED', 'Código de pareamento expirado');
    }

    const organizacaoId = human.organizacaoId!;
    const dispositivoId = generateUuidV7();
    const pendingSecretHash = `pending:${dispositivoId}`;
    const escopos = input.escopos ?? [];

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await assertUnitAccess(human, unidadeId, tx);
      await validateMesaPadraoForUnit(
        tx,
        unidadeId,
        input.tipo,
        input.mesa_padrao_id ?? null,
      );
      await validateEscoposForUnit(tx, unidadeId, input.tipo, escopos);

      const insertedDevices = await tx<DispositivoDbRow[]>`
        INSERT INTO dispositivos_pareados (
          id, organizacao_id, unidade_id, tipo, apelido, locale, mesa_padrao_id, device_secret_hash
        )
        VALUES (
          ${dispositivoId},
          ${organizacaoId},
          ${unidadeId},
          ${input.tipo},
          ${input.apelido},
          ${input.locale ?? null},
          ${input.mesa_padrao_id ?? null},
          ${pendingSecretHash}
        )
        RETURNING
          id, organizacao_id, unidade_id, tipo, apelido, locale, mesa_padrao_id,
          ultimo_heartbeat_em, revogado_em, criado_em
      `;
      const deviceRow = insertedDevices[0]!;
      const escoposOut = await insertDispositivoEscopos(
        tx,
        organizacaoId,
        dispositivoId,
        escopos,
      );

      // Claim the pre-tenant pairing code row atomically inside the same transaction.
      await tx`SELECT set_config('app.rls_mode', 'platform_admin', true)`;
      const claimedRows = await tx<{ id: string }[]>`
        UPDATE codigos_pareamento
        SET
          status = 'pareado',
          organizacao_id = ${organizacaoId},
          unidade_id = ${unidadeId},
          dispositivo_id = ${dispositivoId}
        WHERE id = ${pairRow.id}
          AND status = 'pendente'
          AND organizacao_id IS NULL
          AND expira_em > NOW()
        RETURNING id
      `;
      await tx`SELECT set_config('app.rls_mode', '', true)`;

      if (!claimedRows[0]) {
        throw new ApiHttpError(
          409,
          'VALIDATION_ERROR',
          'Código de pareamento já foi reivindicado ou expirou',
        );
      }

      const serverNow = await fetchServerNow(tx);
      return {
        dispositivo: mapDispositivoRow(deviceRow, escoposOut),
        serverNow,
      };
    });

    return reply
      .code(201)
      .send(
        createSuccessEnvelope({ dispositivo: result.dispositivo }, result.serverNow),
      );
  });

  app.patch(
    '/api/v1/unidades/:unidade_id/dispositivos/:dispositivo_id',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, dispositivo_id: dispositivoId } =
        request.params as { unidade_id: string; dispositivo_id: string };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(dispositivoId);
      const input = atualizarDispositivoInputSchema.parse(request.body);

      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);

        const existingRows = await tx<DispositivoDbRow[]>`
          SELECT
            id, organizacao_id, unidade_id, tipo, apelido, locale, mesa_padrao_id,
            ultimo_heartbeat_em, revogado_em, criado_em
          FROM dispositivos_pareados
          WHERE id = ${dispositivoId} AND unidade_id = ${unidadeId}
          FOR UPDATE
        `;
        const existing = existingRows[0];
        if (!existing) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Dispositivo não encontrado');
        }
        if (existing.revogado_em !== null) {
          throw new ApiHttpError(
            409,
            'DEVICE_REVOKED',
            'Dispositivo já foi revogado e não pode ser editado',
          );
        }

        if (input.mesa_padrao_id !== undefined) {
          await validateMesaPadraoForUnit(
            tx,
            unidadeId,
            existing.tipo,
            input.mesa_padrao_id,
          );
        }

        if (input.escopos !== undefined) {
          await validateEscoposForUnit(tx, unidadeId, existing.tipo, input.escopos);
        }

        const nextApelido = input.apelido ?? existing.apelido;
        const nextLocale =
          input.locale !== undefined ? input.locale : (existing.locale ?? null);
        const nextMesaPadraoId =
          input.mesa_padrao_id !== undefined
            ? input.mesa_padrao_id
            : existing.mesa_padrao_id;

        const updatedRows = await tx<DispositivoDbRow[]>`
          UPDATE dispositivos_pareados
          SET apelido = ${nextApelido}, locale = ${nextLocale}, mesa_padrao_id = ${nextMesaPadraoId}
          WHERE id = ${dispositivoId}
          RETURNING
            id, organizacao_id, unidade_id, tipo, apelido, locale, mesa_padrao_id,
            ultimo_heartbeat_em, revogado_em, criado_em
        `;
        const updated = updatedRows[0]!;

        let escoposOut: DispositivoEscopoDto[];
        if (input.escopos !== undefined) {
          await tx`
            DELETE FROM dispositivo_escopos WHERE dispositivo_id = ${dispositivoId}
          `;
          escoposOut = await insertDispositivoEscopos(
            tx,
            organizacaoId,
            dispositivoId,
            input.escopos,
          );
        } else {
          const existingEscopos = await tx<DispositivoEscopoDbRow[]>`
            SELECT id, dispositivo_id, etapa_id, destino_id
            FROM dispositivo_escopos
            WHERE dispositivo_id = ${dispositivoId}
          `;
          escoposOut = mapDispositivoEscopos(existingEscopos);
        }

        const serverNow = await fetchServerNow(tx);
        return {
          dispositivo: mapDispositivoRow(updated, escoposOut),
          serverNow,
        };
      });

      return reply
        .code(200)
        .send(
          createSuccessEnvelope({ dispositivo: result.dispositivo }, result.serverNow),
        );
    },
  );

  app.delete(
    '/api/v1/unidades/:unidade_id/dispositivos/:dispositivo_id',
    async (request, reply) => {
      const human = await authenticateHuman(request, context, {
        allowedRoles: ['org_admin', 'unit_admin'],
      });
      const { unidade_id: unidadeId, dispositivo_id: dispositivoId } =
        request.params as { unidade_id: string; dispositivo_id: string };
      uuidSchema.parse(unidadeId);
      uuidSchema.parse(dispositivoId);

      const organizacaoId = human.organizacaoId!;

      const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
        await assertUnitAccess(human, unidadeId, tx);

        const rows = await tx<(DispositivoDbRow & { device_secret_hash: string })[]>`
          UPDATE dispositivos_pareados
          SET revogado_em = COALESCE(revogado_em, NOW())
          WHERE id = ${dispositivoId} AND unidade_id = ${unidadeId}
          RETURNING
            id, organizacao_id, unidade_id, tipo, apelido, locale, mesa_padrao_id,
            ultimo_heartbeat_em, revogado_em, criado_em, device_secret_hash
        `;
        const row = rows[0];
        if (!row) {
          throw new ApiHttpError(404, 'NOT_FOUND', 'Dispositivo não encontrado');
        }

        const escopos = await tx<DispositivoEscopoDbRow[]>`
          SELECT id, dispositivo_id, etapa_id, destino_id
          FROM dispositivo_escopos
          WHERE dispositivo_id = ${row.id}
        `;

        const seqRows = await tx<{ seq: number | string }[]>`
          SELECT nextval(pg_get_serial_sequence('eventos_senha', 'seq'))::bigint AS seq
        `;
        const seq = Number(seqRows[0]!.seq);
        const serverNow = await fetchServerNow(tx);
        const notifyPayload = JSON.stringify({
          seq,
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'device_revoked',
          dispositivo_id: row.id,
          criado_em: serverNow,
        });
        await tx`SELECT pg_notify('qflow_events', ${notifyPayload})`;

        return {
          dispositivo: mapDispositivoRow(row, mapDispositivoEscopos(escopos)),
          deviceSecretHash: row.device_secret_hash,
          serverNow,
        };
      });

      deviceHeartbeatTracker.remove(dispositivoId);
      eventBus.removeDeviceTracking(dispositivoId);

      const callerDeviceCookie = extractDeviceCookie(request);
      if (
        callerDeviceCookie &&
        sha256Hex(callerDeviceCookie) === result.deviceSecretHash
      ) {
        clearDeviceCookies(reply, env);
      }

      return reply
        .code(200)
        .send(
          createSuccessEnvelope({ dispositivo: result.dispositivo }, result.serverNow),
        );
    },
  );
}
