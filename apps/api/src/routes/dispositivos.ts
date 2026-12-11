import type { FastifyInstance } from 'fastify';
import {
  atualizarDispositivoInputSchema,
  confirmarDispositivoInputSchema,
  heartbeatDispositivoInputSchema,
  uuidSchema,
  type DispositivoEscopoDto,
} from '@qflow/contracts';
import type { PareamentoStatus } from '@qflow/domain';
import {
  mapDispositivoRow,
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
  DEVICE_COOKIE_TTL_DAYS,
  buildAuthCookieOptions,
} from '../security/tokens.js';
import type { AppSecurityContext } from '../server.js';

const DEVICE_COOKIE_PATH = '/api/v1';
const DEVICE_COOKIE_MAX_AGE_SECONDS = DEVICE_COOKIE_TTL_DAYS * 86_400;
const HEARTBEAT_PERSIST_THROTTLE_MS = 60_000;

interface TrackedHeartbeat {
  lastSeenMs: number;
  lastPersistedMs: number;
  lastPersistedIso: string;
}

/**
 * Tracks in-memory device heartbeats so frequent 20s device pings throttle
 * PostgreSQL writes to at most once every 60 seconds per device.
 */
export class DeviceHeartbeatTracker {
  private readonly entries = new Map<string, TrackedHeartbeat>();

  shouldPersist(dispositivoId: string, nowMs: number = Date.now()): boolean {
    const entry = this.entries.get(dispositivoId);
    if (!entry) {
      return true;
    }
    return nowMs - entry.lastPersistedMs >= HEARTBEAT_PERSIST_THROTTLE_MS;
  }

  recordSeen(
    dispositivoId: string,
    nowMs: number = Date.now(),
    persistedIso?: string,
  ): TrackedHeartbeat {
    const existing = this.entries.get(dispositivoId);
    if (persistedIso !== undefined) {
      const updated: TrackedHeartbeat = {
        lastSeenMs: nowMs,
        lastPersistedMs: nowMs,
        lastPersistedIso: persistedIso,
      };
      this.entries.set(dispositivoId, updated);
      return updated;
    }

    if (existing) {
      existing.lastSeenMs = nowMs;
      return existing;
    }

    const fallbackIso = new Date(nowMs).toISOString();
    const created: TrackedHeartbeat = {
      lastSeenMs: nowMs,
      lastPersistedMs: nowMs,
      lastPersistedIso: fallbackIso,
    };
    this.entries.set(dispositivoId, created);
    return created;
  }

  getLastSeenMs(dispositivoId: string): number | undefined {
    return this.entries.get(dispositivoId)?.lastSeenMs;
  }

  remove(dispositivoId: string): void {
    this.entries.delete(dispositivoId);
  }
}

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

/**
 * Registers device self-service routes (/api/v1/dispositivos/heartbeat, sessao/refresh)
 * and admin device management routes (/api/v1/unidades/:unidade_id/dispositivos/*).
 */
export async function registerDispositivosRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime, env, deviceHeartbeatTracker } = context;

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
        const rows = await tx<DispositivoDbRow[]>`
          SELECT
            id, organizacao_id, unidade_id, tipo, apelido, mesa_padrao_id,
            ultimo_heartbeat_em, revogado_em, criado_em
          FROM dispositivos_pareados
          WHERE id = ${device.dispositivoId} AND revogado_em IS NULL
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
          dispositivo: mapDispositivoRow(
            row,
            escopos.map((e) => ({
              id: e.id,
              etapa_id: e.etapa_id,
              destino_id: e.destino_id,
            })),
          ),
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
            id, organizacao_id, unidade_id, tipo, apelido, mesa_padrao_id,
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

    if (input.mesa_padrao_id && input.tipo !== 'station') {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'mesa_padrao_id só pode ser definido para dispositivos do tipo station',
      );
    }

    if (input.escopos && input.escopos.length > 0 && input.tipo !== 'tv') {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'escopos (Etapas/Destinos) só podem ser definidos para dispositivos do tipo tv',
      );
    }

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

    const result = await dbRuntime.withTenantTransaction(organizacaoId, async (tx) => {
      await assertUnitAccess(human, unidadeId, tx);

      if (input.mesa_padrao_id) {
        const mesaRows = await tx<{ id: string }[]>`
          SELECT id
          FROM mesas
          WHERE id = ${input.mesa_padrao_id}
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

      const escopos = input.escopos ?? [];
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

      const insertedDevices = await tx<DispositivoDbRow[]>`
        INSERT INTO dispositivos_pareados (
          id, organizacao_id, unidade_id, tipo, apelido, mesa_padrao_id, device_secret_hash
        )
        VALUES (
          ${dispositivoId},
          ${organizacaoId},
          ${unidadeId},
          ${input.tipo},
          ${input.apelido},
          ${input.mesa_padrao_id ?? null},
          ${pendingSecretHash}
        )
        RETURNING
          id, organizacao_id, unidade_id, tipo, apelido, mesa_padrao_id,
          ultimo_heartbeat_em, revogado_em, criado_em
      `;
      const deviceRow = insertedDevices[0]!;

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
            id, organizacao_id, unidade_id, tipo, apelido, mesa_padrao_id,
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
          if (input.mesa_padrao_id !== null && existing.tipo !== 'station') {
            throw new ApiHttpError(
              400,
              'VALIDATION_ERROR',
              'mesa_padrao_id só pode ser definido para dispositivos do tipo station',
            );
          }
          if (input.mesa_padrao_id !== null) {
            const mesaRows = await tx<{ id: string }[]>`
              SELECT id FROM mesas
              WHERE id = ${input.mesa_padrao_id}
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
        }

        if (input.escopos !== undefined) {
          if (input.escopos.length > 0 && existing.tipo !== 'tv') {
            throw new ApiHttpError(
              400,
              'VALIDATION_ERROR',
              'escopos só podem ser definidos para dispositivos do tipo tv',
            );
          }
          for (const escopo of input.escopos) {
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

        const nextApelido = input.apelido ?? existing.apelido;
        const nextMesaPadraoId =
          input.mesa_padrao_id !== undefined
            ? input.mesa_padrao_id
            : existing.mesa_padrao_id;

        const updatedRows = await tx<DispositivoDbRow[]>`
          UPDATE dispositivos_pareados
          SET apelido = ${nextApelido}, mesa_padrao_id = ${nextMesaPadraoId}
          WHERE id = ${dispositivoId}
          RETURNING
            id, organizacao_id, unidade_id, tipo, apelido, mesa_padrao_id,
            ultimo_heartbeat_em, revogado_em, criado_em
        `;
        const updated = updatedRows[0]!;

        let escoposOut: DispositivoEscopoDto[];
        if (input.escopos !== undefined) {
          await tx`
            DELETE FROM dispositivo_escopos WHERE dispositivo_id = ${dispositivoId}
          `;
          escoposOut = [];
          for (const escopo of input.escopos) {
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
        } else {
          const existingEscopos = await tx<DispositivoEscopoDbRow[]>`
            SELECT id, dispositivo_id, etapa_id, destino_id
            FROM dispositivo_escopos
            WHERE dispositivo_id = ${dispositivoId}
          `;
          escoposOut = existingEscopos.map((e) => ({
            id: e.id,
            etapa_id: e.etapa_id,
            destino_id: e.destino_id,
          }));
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

        const rows = await tx<DispositivoDbRow[]>`
          UPDATE dispositivos_pareados
          SET revogado_em = COALESCE(revogado_em, NOW())
          WHERE id = ${dispositivoId} AND unidade_id = ${unidadeId}
          RETURNING
            id, organizacao_id, unidade_id, tipo, apelido, mesa_padrao_id,
            ultimo_heartbeat_em, revogado_em, criado_em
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

        const serverNow = await fetchServerNow(tx);
        const notifyPayload = JSON.stringify({
          organizacao_id: organizacaoId,
          unidade_id: unidadeId,
          tipo: 'device_revoked',
          dispositivo_id: row.id,
          criado_em: serverNow,
        });
        await tx`SELECT pg_notify('qflow_events', ${notifyPayload})`;

        return {
          dispositivo: mapDispositivoRow(
            row,
            escopos.map((e) => ({
              id: e.id,
              etapa_id: e.etapa_id,
              destino_id: e.destino_id,
            })),
          ),
          serverNow,
        };
      });

      deviceHeartbeatTracker.remove(dispositivoId);

      return reply
        .code(200)
        .send(
          createSuccessEnvelope({ dispositivo: result.dispositivo }, result.serverNow),
        );
    },
  );
}
