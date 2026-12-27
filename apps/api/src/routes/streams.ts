import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type postgres from 'postgres';
import {
  nocStreamSnapshotSchema,
  stationStreamSnapshotSchema,
  totemStreamSnapshotSchema,
  tvChamadaItemSchema,
  tvStreamSnapshotSchema,
  uuidSchema,
  type DispositivoStatusDto,
  type NocStreamSnapshot,
  type QflowNotifyPayload,
  type StationStreamSnapshot,
  type StreamOrganizacaoMeta,
  type TicketPublicProjection,
  type TicketStreamSnapshot,
  type TotemStreamSnapshot,
  type TvChamadaItem,
  type TvEscopoAtivo,
  type TvStreamSnapshot,
} from '@qflow/contracts';
import {
  calcularPosicaoSenha,
  type CorSwatchKey,
  type PassagemEstado,
} from '@qflow/domain';
import {
  mapExpedienteRow,
  type DispositivoDbRow,
  type ExpedienteDbRow,
} from '../db/mappers.js';
import {
  ApiHttpError,
  fetchServerNow,
  toIsoString,
} from '../http/error-envelope.js';
import {
  assertUnitActorAccess,
  authenticateUnitActor,
  type AuthenticatedUnitActor,
} from '../security/auth-guard.js';
import type { AppSecurityContext } from '../server.js';
import {
  getCurrentExpedienteReadOnly,
  resolveEffectiveExpedienteStatus,
} from '../services/expediente-rollover.js';
import {
  PASSAGEM_CREATED_EVENT_TYPES,
  PASSAGEM_TRANSITION_EVENT_TYPES,
  computeNocMetricsAndAlerts,
  loadMesaWithFilas,
  loadPassagemDtoById,
  loadUnitOperationalContext,
  loadUnidadeRow,
} from '../services/unidade-state.js';
import { mapUnidadeRow } from '../db/mappers.js';

const SSE_HEARTBEAT_INTERVAL_MS = 20_000;

interface SseConnectionHandle {
  sendEvent(eventName: string, payload: unknown): void;
  close(): void;
  isClosed(): boolean;
}

/**
 * Serializes the async work of per-event SSE handlers.
 *
 * `eventBus` publishes in `seq` order, but each handler awaits its own DB
 * round-trips. Without a queue a slower earlier event can be written after a
 * faster later one; clients drop `seq <= lastSeq`, so the earlier frame would be
 * lost forever (e.g. the NOC keeping a Passagem in `em_atendimento` that was
 * already forwarded to the next Etapa).
 */
function createEventQueue(
  onError: (error: unknown) => void,
): (task: () => Promise<void>) => void {
  let tail: Promise<void> = Promise.resolve();
  return (task) => {
    tail = tail.then(task).catch(onError);
  };
}

function openSseConnection(params: {
  request: FastifyRequest;
  reply: FastifyReply;
  context: AppSecurityContext;
  streamName: 'totem' | 'tv' | 'station' | 'noc' | 'ticket';
  snapshotEvent: unknown;
  onCloseCleanup: () => void;
}): SseConnectionHandle {
  const { request, reply, context, streamName, snapshotEvent, onCloseCleanup } = params;

  reply.hijack();

  const existingHeaders = reply.getHeaders();
  const headers: Record<string, string | number | string[]> = {};
  for (const [k, v] of Object.entries(existingHeaders)) {
    if (v !== undefined) {
      headers[k] = v as string | number | string[];
    }
  }
  headers['Content-Type'] = 'text/event-stream; charset=utf-8';
  headers['Cache-Control'] = 'no-cache, no-transform';
  headers['Connection'] = 'keep-alive';
  headers['X-Accel-Buffering'] = 'no';

  reply.raw.writeHead(200, headers);

  context.metrics.sseConnectionsActive.inc({ stream: streamName });

  let closed = false;
  let unregisterBusClose: (() => void) | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (unregisterBusClose) {
      unregisterBusClose();
      unregisterBusClose = null;
    }
    try {
      onCloseCleanup();
    } catch {
      // Ignore cleanup errors on disconnect.
    }
    context.metrics.sseConnectionsActive.dec({ stream: streamName });
    if (!reply.raw.destroyed && !reply.raw.writableEnded) {
      reply.raw.end();
    }
  };

  const sendEvent = (eventName: string, payload: unknown) => {
    if (closed || reply.raw.destroyed || reply.raw.writableEnded) {
      return;
    }
    try {
      reply.raw.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      close();
    }
  };

  unregisterBusClose = context.eventBus.registerStreamClose(close);
  request.raw.on('close', close);
  request.raw.on('error', close);
  reply.raw.on('close', close);
  reply.raw.on('error', close);
  request.socket?.on('close', close);
  request.socket?.on('error', close);

  heartbeatTimer = setInterval(() => {
    if (closed || reply.raw.destroyed || reply.raw.writableEnded) {
      close();
      return;
    }
    try {
      reply.raw.write(': heartbeat\n\n');
    } catch {
      close();
    }
  }, SSE_HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  sendEvent('snapshot', snapshotEvent);

  return {
    sendEvent,
    close,
    isClosed: () => closed,
  };
}

async function fetchLastSeqForUnit(
  tx: postgres.Sql,
  unidadeId: string,
): Promise<number> {
  const rows = await tx<{ max_seq: number | string | null }[]>`
    SELECT COALESCE(MAX(seq), 0)::bigint AS max_seq
    FROM eventos_senha
    WHERE unidade_id = ${unidadeId}
  `;
  return Number(rows[0]?.max_seq ?? 0);
}

async function fetchStreamOrganizacaoMeta(
  tx: postgres.Sql,
  organizacaoId: string,
): Promise<StreamOrganizacaoMeta> {
  const rows = await tx<StreamOrganizacaoMeta[]>`
    SELECT nome, slug
    FROM organizacoes
    WHERE id = ${organizacaoId}
    LIMIT 1
  `;
  const orgMeta = rows[0];
  if (!orgMeta) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Organização não encontrada');
  }
  return orgMeta;
}

interface TvScopeFilter {
  readonly etapaIds: Set<string>;
  readonly destinoIds: Set<string>;
  readonly hasFilter: boolean;
  readonly filterCount: number;
  readonly labels: readonly string[];
}

interface TvScopeQueryRow {
  etapa_id: string | null;
  destino_id: string | null;
  etapa_nome: string | null;
  destino_nome: string | null;
}

async function loadTvScopeFilter(
  tx: postgres.Sql,
  actor: AuthenticatedUnitActor,
): Promise<TvScopeFilter> {
  if (actor.kind !== 'device') {
    return {
      etapaIds: new Set(),
      destinoIds: new Set(),
      hasFilter: false,
      filterCount: 0,
      labels: [],
    };
  }
  const rows = await tx<TvScopeQueryRow[]>`
    SELECT
      de.etapa_id,
      de.destino_id,
      e.nome AS etapa_nome,
      d.nome AS destino_nome
    FROM dispositivo_escopos de
    LEFT JOIN etapas e ON e.id = de.etapa_id
    LEFT JOIN destinos d ON d.id = de.destino_id
    WHERE de.dispositivo_id = ${actor.device.dispositivoId}
    ORDER BY COALESCE(d.nome, e.nome, '') ASC
  `;
  const etapaIds = new Set<string>();
  const destinoIds = new Set<string>();
  const labelsSet = new Set<string>();
  for (const r of rows) {
    if (r.destino_id) {
      destinoIds.add(r.destino_id);
      const label = r.destino_nome?.trim();
      if (label) {
        labelsSet.add(label);
      }
    } else if (r.etapa_id) {
      etapaIds.add(r.etapa_id);
      const label = r.etapa_nome?.trim();
      if (label) {
        labelsSet.add(label);
      }
    }
  }
  return {
    etapaIds,
    destinoIds,
    hasFilter: rows.length > 0,
    filterCount: rows.length,
    labels: Array.from(labelsSet),
  };
}

function buildTvEscopoAtivo(
  scope: TvScopeFilter,
  modoPrivacidadeLgpd: boolean,
): TvEscopoAtivo {
  if (!scope.hasFilter) {
    return {
      filtrado: false,
      quantidade_filtros: 0,
      rotulos: [],
    };
  }
  if (modoPrivacidadeLgpd) {
    return {
      filtrado: true,
      quantidade_filtros: scope.filterCount,
      rotulos: [],
    };
  }
  return {
    filtrado: true,
    quantidade_filtros: scope.filterCount,
    rotulos: [...scope.labels],
  };
}

function matchesTvScope(
  scope: TvScopeFilter,
  etapaId: string,
  destinoId: string,
): boolean {
  if (!scope.hasFilter) {
    return true;
  }
  return scope.destinoIds.has(destinoId) || scope.etapaIds.has(etapaId);
}

interface TvCallQueryRow {
  passagem_id: string;
  codigo: string;
  fila_nome: string;
  destino_nome: string;
  mesa_nome: string;
  rotulo_mesa: string;
  cor_swatch: CorSwatchKey;
  chamada_em: Date | string;
  total_chamadas: number;
  etapa_id: string;
  destino_id: string;
}

function formatTvChamadaItem(
  row: TvCallQueryRow,
  modoPrivacidadeLgpd: boolean,
): TvChamadaItem {
  return tvChamadaItemSchema.parse({
    passagem_id: row.passagem_id,
    codigo: row.codigo,
    fila_nome: modoPrivacidadeLgpd ? null : row.fila_nome,
    destino_nome: modoPrivacidadeLgpd ? null : row.destino_nome,
    mesa_nome: row.mesa_nome,
    rotulo_mesa: row.rotulo_mesa,
    cor_swatch: row.cor_swatch,
    chamada_em: toIsoString(row.chamada_em),
    total_chamadas: row.total_chamadas,
  });
}

async function fetchTvCallItemByPassagemId(
  tx: postgres.Sql,
  passagemId: string,
): Promise<TvCallQueryRow | null> {
  const rows = await tx<TvCallQueryRow[]>`
    SELECT
      p.id AS passagem_id,
      s.codigo,
      f.nome AS fila_nome,
      d.nome AS destino_nome,
      m.nome AS mesa_nome,
      e.rotulo_mesa,
      f.cor_swatch,
      p.chamada_em,
      p.total_chamadas,
      p.etapa_id,
      p.destino_id
    FROM passagens p
    INNER JOIN senhas s ON s.id = p.senha_id
    INNER JOIN filas f ON f.id = p.fila_id
    INNER JOIN etapas e ON e.id = p.etapa_id
    INNER JOIN destinos d ON d.id = p.destino_id
    INNER JOIN mesas m ON m.id = p.mesa_id
    WHERE p.id = ${passagemId}
      AND p.chamada_em IS NOT NULL
    LIMIT 1
  `;
  return rows[0] ?? null;
}

async function fetchDispositivosStatus(
  tx: postgres.Sql,
  unidadeId: string,
  context: AppSecurityContext,
): Promise<DispositivoStatusDto[]> {
  const rows = await tx<DispositivoDbRow[]>`
    SELECT
      id, organizacao_id, unidade_id, tipo, apelido, mesa_padrao_id,
      ultimo_heartbeat_em, revogado_em, criado_em
    FROM dispositivos_pareados
    WHERE unidade_id = ${unidadeId}
      AND revogado_em IS NULL
    ORDER BY criado_em ASC
  `;
  const nowMs = Date.now();
  return rows.map((d) => {
    const dbIso = d.ultimo_heartbeat_em ? toIsoString(d.ultimo_heartbeat_em) : null;
    const liveIso = context.deviceHeartbeatTracker.getLastSeenIso(d.id);
    let effectiveIso = dbIso;
    if (liveIso) {
      const liveMs = Date.parse(liveIso);
      const dbMs = dbIso ? Date.parse(dbIso) : NaN;
      if (Number.isNaN(dbMs) || (!Number.isNaN(liveMs) && liveMs > dbMs)) {
        effectiveIso = liveIso;
      }
    }
    return {
      dispositivo_id: d.id,
      tipo: d.tipo,
      apelido: d.apelido,
      online: context.eventBus.isDeviceOnline(d.id, d.ultimo_heartbeat_em, nowMs),
      ultimo_heartbeat_em: effectiveIso,
    };
  });
}

const TV_TERMINATED_EVENT_TYPES = new Set([
  'pulo',
  'conclusao',
  'expiracao',
  'devolucao_pausa',
  'encerramento_automatico',
]);

async function tryHandleDeviceRevokedEvent(params: {
  readonly actor: AuthenticatedUnitActor;
  readonly event: QflowNotifyPayload;
  readonly handle: SseConnectionHandle;
  readonly context: AppSecurityContext;
}): Promise<boolean> {
  const { actor, event, handle, context } = params;
  if (event.tipo !== 'device_revoked' || !event.dispositivo_id) {
    return false;
  }
  if (actor.kind === 'device' && event.dispositivo_id !== actor.device.dispositivoId) {
    return true;
  }
  const serverNow = await fetchServerNow(context.dbRuntime.sql);
  handle.sendEvent('device_revoked', {
    type: 'device_revoked',
    seq: event.seq,
    server_now: serverNow,
    data: { dispositivo_id: event.dispositivo_id },
  });
  if (
    actor.kind !== 'device' ||
    event.dispositivo_id === actor.device.dispositivoId
  ) {
    handle.close();
  }
  return true;
}

/**
 * Registers the 5 segregated SSE streams:
 * 1. /api/v1/unidades/:unidade_id/stream/totem
 * 2. /api/v1/unidades/:unidade_id/stream/tv
 * 3. /api/v1/unidades/:unidade_id/stream/station
 * 4. /api/v1/unidades/:unidade_id/stream/noc
 * 5. /api/v1/publico/stream/ticket/:token
 */
export async function registerStreamsRoutes(
  app: FastifyInstance,
  context: AppSecurityContext,
): Promise<void> {
  const { dbRuntime, eventBus } = context;

  // ============================================================================
  // 1. /stream/totem
  // ============================================================================
  app.get(
    '/api/v1/unidades/:unidade_id/stream/totem',
    async (request, reply) => {
      const { unidade_id: unidadeId } = request.params as { unidade_id: string };
      uuidSchema.parse(unidadeId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin'],
        allowedDeviceTypes: ['totem'],
      });

      const snapshot: TotemStreamSnapshot = await dbRuntime.withTenantTransaction(
        actor.organizacaoId,
        async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          const orgMeta = await fetchStreamOrganizacaoMeta(tx, actor.organizacaoId);
          const { expediente, serverNow } = await getCurrentExpedienteReadOnly(
            tx,
            unidadeId,
          );
          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
          const lastSeq = await fetchLastSeqForUnit(tx, unidadeId);

          return totemStreamSnapshotSchema.parse({
            organizacao: {
              nome: orgMeta.nome,
              slug: orgMeta.slug,
            },
            unidade: {
              id: ctx.unidade.id,
              nome: ctx.unidade.nome,
              slug: ctx.unidade.slug,
              recepcao_aberta: ctx.unidade.recepcao_aberta,
              horario_funcionamento: ctx.unidade.horario_funcionamento,
              timezone: ctx.unidade.timezone,
              horarios_funcionamento: ctx.unidade.horarios_funcionamento ?? null,
              abertura_emergencial: ctx.unidade.abertura_emergencial ?? false,
              fonte_extra_grande_padrao: ctx.unidade.fonte_extra_grande_padrao,
              impressao_termica: ctx.unidade.impressao_termica,
              dicionario_rotulos: ctx.unidade.dicionario_rotulos,
            },
            filas_ativas: ctx.filas.filter((f) => f.ativo),
            expediente_status: resolveEffectiveExpedienteStatus(
              expediente,
              ctx.unidade.recepcao_aberta,
            ),
            last_seq: lastSeq,
            server_now: serverNow,
          });
        },
      );

      let unsubscribe = () => {};
      const handle = openSseConnection({
        request,
        reply,
        context,
        streamName: 'totem',
        snapshotEvent: snapshot,
        onCloseCleanup: () => unsubscribe(),
      });

      const enqueueEvent = createEventQueue((error) => {
        request.log.error({ err: error }, 'Failed to push /stream/totem event');
      });

      unsubscribe = eventBus.subscribeUnit(unidadeId, (event) => {
        if (handle.isClosed() || event.seq <= snapshot.last_seq) {
          return;
        }
        if (
          event.tipo !== 'fila_updated' &&
          event.tipo !== 'unit_config_updated' &&
          event.tipo !== 'expediente_status_changed' &&
          event.tipo !== 'device_revoked'
        ) {
          return;
        }

        enqueueEvent(async () => {
          try {
            if (
              await tryHandleDeviceRevokedEvent({ actor, event, handle, context })
            ) {
              return;
            }

            await dbRuntime.withTenantTransaction(actor.organizacaoId, async (tx) => {
              const { expediente, serverNow } = await getCurrentExpedienteReadOnly(
                tx,
                unidadeId,
              );
              const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);

              if (event.tipo === 'fila_updated') {
                handle.sendEvent('filas_updated', {
                  type: 'filas_updated',
                  seq: event.seq,
                  server_now: serverNow,
                  data: { filas_ativas: ctx.filas.filter((f) => f.ativo) },
                });
              } else if (event.tipo === 'unit_config_updated') {
                handle.sendEvent('unit_config_updated', {
                  type: 'unit_config_updated',
                  seq: event.seq,
                  server_now: serverNow,
                  data: {
                    recepcao_aberta: ctx.unidade.recepcao_aberta,
                    horario_funcionamento: ctx.unidade.horario_funcionamento,
                    timezone: ctx.unidade.timezone,
                    horarios_funcionamento: ctx.unidade.horarios_funcionamento ?? null,
                    abertura_emergencial: ctx.unidade.abertura_emergencial ?? false,
                    fonte_extra_grande_padrao: ctx.unidade.fonte_extra_grande_padrao,
                    impressao_termica: ctx.unidade.impressao_termica,
                    dicionario_rotulos: ctx.unidade.dicionario_rotulos,
                  },
                });
              } else if (event.tipo === 'expediente_status_changed') {
                handle.sendEvent('expediente_status_changed', {
                  type: 'expediente_status_changed',
                  seq: event.seq,
                  server_now: serverNow,
                  data: {
                    status: resolveEffectiveExpedienteStatus(
                      expediente,
                      ctx.unidade.recepcao_aberta,
                    ),
                    recepcao_aberta: ctx.unidade.recepcao_aberta,
                    abertura_emergencial: ctx.unidade.abertura_emergencial ?? false,
                  },
                });
              }
            });
          } catch (error) {
            request.log.error({ err: error }, 'Failed to push /stream/totem event');
          }
        });
      });
    },
  );

  // ============================================================================
  // 2. /stream/tv (strict server-side LGPD redaction)
  // ============================================================================
  app.get('/api/v1/unidades/:unidade_id/stream/tv', async (request, reply) => {
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const actor = await authenticateUnitActor(request, context, unidadeId, {
      allowedHumanRoles: ['org_admin', 'unit_admin'],
      allowedDeviceTypes: ['tv'],
    });

    const { snapshot, scopeFilter } = await dbRuntime.withTenantTransaction(
      actor.organizacaoId,
      async (tx) => {
        await assertUnitActorAccess(actor, unidadeId, tx);
        const orgMeta = await fetchStreamOrganizacaoMeta(tx, actor.organizacaoId);
        const { expediente, serverNow } = await getCurrentExpedienteReadOnly(
          tx,
          unidadeId,
        );
        const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
        const scope = await loadTvScopeFilter(tx, actor);
        const lastSeq = await fetchLastSeqForUnit(tx, unidadeId);

        let ultimasChamadas: TvChamadaItem[] = [];
        if (expediente) {
          const destinoIds = Array.from(scope.destinoIds);
          const etapaIds = Array.from(scope.etapaIds);

          let callRows: TvCallQueryRow[];
          if (!scope.hasFilter) {
            callRows = await tx<TvCallQueryRow[]>`
              SELECT
                p.id AS passagem_id,
                s.codigo,
                f.nome AS fila_nome,
                d.nome AS destino_nome,
                m.nome AS mesa_nome,
                e.rotulo_mesa,
                f.cor_swatch,
                p.chamada_em,
                p.total_chamadas,
                p.etapa_id,
                p.destino_id
              FROM passagens p
              INNER JOIN senhas s ON s.id = p.senha_id
              INNER JOIN filas f ON f.id = p.fila_id
              INNER JOIN etapas e ON e.id = p.etapa_id
              INNER JOIN destinos d ON d.id = p.destino_id
              INNER JOIN mesas m ON m.id = p.mesa_id
              WHERE p.expediente_id = ${expediente.id}
                AND p.estado IN ('em_atendimento', 'concluida')
                AND p.chamada_em IS NOT NULL
                AND p.ultima_chamada_em IS NOT NULL
              ORDER BY p.ultima_chamada_em DESC
              LIMIT 6
            `;
          } else if (destinoIds.length > 0 && etapaIds.length > 0) {
            callRows = await tx<TvCallQueryRow[]>`
              SELECT
                p.id AS passagem_id,
                s.codigo,
                f.nome AS fila_nome,
                d.nome AS destino_nome,
                m.nome AS mesa_nome,
                e.rotulo_mesa,
                f.cor_swatch,
                p.chamada_em,
                p.total_chamadas,
                p.etapa_id,
                p.destino_id
              FROM passagens p
              INNER JOIN senhas s ON s.id = p.senha_id
              INNER JOIN filas f ON f.id = p.fila_id
              INNER JOIN etapas e ON e.id = p.etapa_id
              INNER JOIN destinos d ON d.id = p.destino_id
              INNER JOIN mesas m ON m.id = p.mesa_id
              WHERE p.expediente_id = ${expediente.id}
                AND p.estado IN ('em_atendimento', 'concluida')
                AND p.chamada_em IS NOT NULL
                AND p.ultima_chamada_em IS NOT NULL
                AND (
                  p.destino_id = ANY(${destinoIds}::uuid[])
                  OR p.etapa_id = ANY(${etapaIds}::uuid[])
                )
              ORDER BY p.ultima_chamada_em DESC
              LIMIT 6
            `;
          } else if (destinoIds.length > 0) {
            callRows = await tx<TvCallQueryRow[]>`
              SELECT
                p.id AS passagem_id,
                s.codigo,
                f.nome AS fila_nome,
                d.nome AS destino_nome,
                m.nome AS mesa_nome,
                e.rotulo_mesa,
                f.cor_swatch,
                p.chamada_em,
                p.total_chamadas,
                p.etapa_id,
                p.destino_id
              FROM passagens p
              INNER JOIN senhas s ON s.id = p.senha_id
              INNER JOIN filas f ON f.id = p.fila_id
              INNER JOIN etapas e ON e.id = p.etapa_id
              INNER JOIN destinos d ON d.id = p.destino_id
              INNER JOIN mesas m ON m.id = p.mesa_id
              WHERE p.expediente_id = ${expediente.id}
                AND p.estado IN ('em_atendimento', 'concluida')
                AND p.chamada_em IS NOT NULL
                AND p.ultima_chamada_em IS NOT NULL
                AND p.destino_id = ANY(${destinoIds}::uuid[])
              ORDER BY p.ultima_chamada_em DESC
              LIMIT 6
            `;
          } else {
            callRows = await tx<TvCallQueryRow[]>`
              SELECT
                p.id AS passagem_id,
                s.codigo,
                f.nome AS fila_nome,
                d.nome AS destino_nome,
                m.nome AS mesa_nome,
                e.rotulo_mesa,
                f.cor_swatch,
                p.chamada_em,
                p.total_chamadas,
                p.etapa_id,
                p.destino_id
              FROM passagens p
              INNER JOIN senhas s ON s.id = p.senha_id
              INNER JOIN filas f ON f.id = p.fila_id
              INNER JOIN etapas e ON e.id = p.etapa_id
              INNER JOIN destinos d ON d.id = p.destino_id
              INNER JOIN mesas m ON m.id = p.mesa_id
              WHERE p.expediente_id = ${expediente.id}
                AND p.estado IN ('em_atendimento', 'concluida')
                AND p.chamada_em IS NOT NULL
                AND p.ultima_chamada_em IS NOT NULL
                AND p.etapa_id = ANY(${etapaIds}::uuid[])
              ORDER BY p.ultima_chamada_em DESC
              LIMIT 6
            `;
          }

          ultimasChamadas = callRows
            .filter((r) => matchesTvScope(scope, r.etapa_id, r.destino_id))
            .slice(0, 6)
            .map((r) => formatTvChamadaItem(r, ctx.unidade.modo_privacidade_lgpd));
        }

        const snap: TvStreamSnapshot = tvStreamSnapshotSchema.parse({
          organizacao: {
            nome: orgMeta.nome,
            slug: orgMeta.slug,
          },
          unidade: {
            nome: ctx.unidade.nome,
            slug: ctx.unidade.slug,
            ...(ctx.unidade.locale ? { locale: ctx.unidade.locale } : {}),
            ...(ctx.unidade.timezone ? { timezone: ctx.unidade.timezone } : {}),
          },
          escopo_ativo: buildTvEscopoAtivo(scope, ctx.unidade.modo_privacidade_lgpd),
          ultimas_chamadas: ultimasChamadas,
          midia_tv: ctx.unidade.midia_tv,
          video_propaganda_url: ctx.unidade.video_propaganda_url,
          voz_sintetizada: ctx.unidade.voz_sintetizada,
          modo_privacidade_lgpd: ctx.unidade.modo_privacidade_lgpd,
          recepcao_aberta: ctx.unidade.recepcao_aberta,
          last_seq: lastSeq,
          server_now: serverNow,
        });
        return { snapshot: snap, scopeFilter: scope };
      },
    );

    let unsubscribe = () => {};
    const handle = openSseConnection({
      request,
      reply,
      context,
      streamName: 'tv',
      snapshotEvent: snapshot,
      onCloseCleanup: () => unsubscribe(),
    });

    const enqueueEvent = createEventQueue((error) => {
      request.log.error({ err: error }, 'Failed to push /stream/tv event');
    });

    unsubscribe = eventBus.subscribeUnit(unidadeId, (event) => {
      if (handle.isClosed() || event.seq <= snapshot.last_seq) {
        return;
      }

      enqueueEvent(async () => {
        try {
          if (
            await tryHandleDeviceRevokedEvent({ actor, event, handle, context })
          ) {
            return;
          }

          await dbRuntime.withTenantTransaction(actor.organizacaoId, async (tx) => {
            const serverNow = await fetchServerNow(tx);

            if (
              (event.tipo === 'chamada' || event.tipo === 'rechamada') &&
              event.passagem_id
            ) {
              const callRow = await fetchTvCallItemByPassagemId(tx, event.passagem_id);
              if (!callRow || !matchesTvScope(scopeFilter, callRow.etapa_id, callRow.destino_id)) {
                return;
              }
              const unidade = mapUnidadeRow(await loadUnidadeRow(tx, unidadeId));
              const tvItem = formatTvChamadaItem(
                callRow,
                unidade.modo_privacidade_lgpd,
              );
              const eventName =
                event.tipo === 'chamada' ? 'call_announced' : 'call_recalled';
              handle.sendEvent(eventName, {
                type: eventName,
                seq: event.seq,
                server_now: serverNow,
                data: tvItem,
              });
            } else if (
              TV_TERMINATED_EVENT_TYPES.has(event.tipo) &&
              event.passagem_id
            ) {
              const p = await loadPassagemDtoById(tx, event.passagem_id);
              if (!p || !matchesTvScope(scopeFilter, p.etapa_id, p.destino_id)) {
                return;
              }
              handle.sendEvent('passagem_updated', {
                type: 'passagem_updated',
                seq: event.seq,
                server_now: serverNow,
                data: { passagem_id: p.id, estado: p.estado },
              });
            } else if (
              event.tipo === 'unit_config_updated' ||
              event.tipo === 'expediente_status_changed'
            ) {
              const unidade = mapUnidadeRow(await loadUnidadeRow(tx, unidadeId));
              handle.sendEvent('unit_config_updated', {
                type: 'unit_config_updated',
                seq: event.seq,
                server_now: serverNow,
                data: {
                  midia_tv: unidade.midia_tv,
                  video_propaganda_url: unidade.video_propaganda_url,
                  voz_sintetizada: unidade.voz_sintetizada,
                  modo_privacidade_lgpd: unidade.modo_privacidade_lgpd,
                  recepcao_aberta: unidade.recepcao_aberta,
                  escopo_ativo: buildTvEscopoAtivo(
                    scopeFilter,
                    unidade.modo_privacidade_lgpd,
                  ),
                },
              });
            }
          });
        } catch (error) {
          request.log.error({ err: error }, 'Failed to push /stream/tv event');
        }
      });
    });
  });

  // ============================================================================
  // 3. /stream/station
  // ============================================================================
  app.get(
    '/api/v1/unidades/:unidade_id/stream/station',
    async (request, reply) => {
      const { unidade_id: unidadeId } = request.params as { unidade_id: string };
      uuidSchema.parse(unidadeId);

      const actor = await authenticateUnitActor(request, context, unidadeId, {
        allowedHumanRoles: ['org_admin', 'unit_admin', 'attendant'],
        allowedDeviceTypes: ['station'],
      });

      const snapshot: StationStreamSnapshot = await dbRuntime.withTenantTransaction(
        actor.organizacaoId,
        async (tx) => {
          await assertUnitActorAccess(actor, unidadeId, tx);
          const orgMeta = await fetchStreamOrganizacaoMeta(tx, actor.organizacaoId);
          const { expediente, serverNow } = await getCurrentExpedienteReadOnly(
            tx,
            unidadeId,
          );
          const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
          const lastSeq = await fetchLastSeqForUnit(tx, unidadeId);

          return stationStreamSnapshotSchema.parse({
            organizacao: {
              nome: orgMeta.nome,
              slug: orgMeta.slug,
            },
            unidade: {
              nome: ctx.unidade.nome,
              slug: ctx.unidade.slug,
            },
            mesas: ctx.mesas,
            filas: ctx.filas,
            etapas: ctx.etapas,
            destinos: ctx.destinos,
            passagens_ativas: ctx.passagens.filter(
              (p) => p.estado === 'esperando' || p.estado === 'em_atendimento',
            ),
            passagens_puladas: ctx.passagens.filter((p) => p.estado === 'pulada'),
            encaminhados_recentes: ctx.passagens.filter(
              (p) => p.estado === 'esperando' && p.ordem > 1,
            ),
            swrr_scopes: ctx.swrrScopes,
            last_seq: lastSeq,
            server_now: serverNow,
          });
        },
      );

      let unsubscribe = () => {};
      const handle = openSseConnection({
        request,
        reply,
        context,
        streamName: 'station',
        snapshotEvent: snapshot,
        onCloseCleanup: () => unsubscribe(),
      });

      const enqueueEvent = createEventQueue((error) => {
        request.log.error({ err: error }, 'Failed to push /stream/station event');
      });

      unsubscribe = eventBus.subscribeUnit(unidadeId, (event) => {
        if (handle.isClosed() || event.seq <= snapshot.last_seq) {
          return;
        }

        enqueueEvent(async () => {
          try {
            if (
              await tryHandleDeviceRevokedEvent({ actor, event, handle, context })
            ) {
              return;
            }

            await dbRuntime.withTenantTransaction(actor.organizacaoId, async (tx) => {
              const serverNow = await fetchServerNow(tx);

              if (
                PASSAGEM_CREATED_EVENT_TYPES.has(event.tipo) &&
                event.passagem_id
              ) {
                const passagem = await loadPassagemDtoById(tx, event.passagem_id);
                if (passagem) {
                  handle.sendEvent('passagem_created', {
                    type: 'passagem_created',
                    seq: event.seq,
                    server_now: serverNow,
                    data: { passagem },
                  });
                }
                return;
              }

              if (
                PASSAGEM_TRANSITION_EVENT_TYPES.has(event.tipo) &&
                event.passagem_id
              ) {
                const passagem = await loadPassagemDtoById(tx, event.passagem_id);
                if (passagem) {
                  handle.sendEvent('passagem_updated', {
                    type: 'passagem_updated',
                    seq: event.seq,
                    server_now: serverNow,
                    data: { passagem, tipo_evento: event.tipo },
                  });
                }
                return;
              }

              if (
                (event.tipo === 'mesa_updated' || event.tipo === 'pin_lockout_changed') &&
                event.mesa_id
              ) {
                const mesa = await loadMesaWithFilas(tx, unidadeId, event.mesa_id);
                handle.sendEvent('mesa_updated', {
                  type: 'mesa_updated',
                  seq: event.seq,
                  server_now: serverNow,
                  data: { mesa },
                });
                return;
              }

              if (event.tipo === 'fila_updated') {
                const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
                const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
                for (const fila of ctx.filas) {
                  handle.sendEvent('fila_updated', {
                    type: 'fila_updated',
                    seq: event.seq,
                    server_now: serverNow,
                    data: { fila },
                  });
                }
                return;
              }

              if (event.tipo === 'etapa_destino_updated') {
                const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
                const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
                handle.sendEvent('etapa_destino_updated', {
                  type: 'etapa_destino_updated',
                  seq: event.seq,
                  server_now: serverNow,
                  data: { etapas: ctx.etapas, destinos: ctx.destinos },
                });
                return;
              }

              if (event.tipo === 'unit_config_updated') {
                const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
                const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
                handle.sendEvent('unit_config_updated', {
                  type: 'unit_config_updated',
                  seq: event.seq,
                  server_now: serverNow,
                  data: {
                    recepcao_aberta: ctx.unidade.recepcao_aberta,
                    modo_multi_etapa: ctx.unidade.modo_multi_etapa,
                    dicionario_rotulos: ctx.unidade.dicionario_rotulos,
                  },
                });
                return;
              }

              if (event.tipo === 'expediente_status_changed') {
                const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
                const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
                handle.sendEvent('expediente_status_changed', {
                  type: 'expediente_status_changed',
                  seq: event.seq,
                  server_now: serverNow,
                  data: {
                    status: resolveEffectiveExpedienteStatus(
                      expediente,
                      ctx.unidade.recepcao_aberta,
                    ),
                    recepcao_aberta: ctx.unidade.recepcao_aberta,
                  },
                });
              }
            });
          } catch (error) {
            request.log.error({ err: error }, 'Failed to push /stream/station event');
          }
        });
      });
    },
  );

  // ============================================================================
  // 4. /stream/noc (org_admin / unit_admin OR paired noc read-only)
  // ============================================================================
  app.get('/api/v1/unidades/:unidade_id/stream/noc', async (request, reply) => {
    const { unidade_id: unidadeId } = request.params as { unidade_id: string };
    uuidSchema.parse(unidadeId);

    const actor = await authenticateUnitActor(request, context, unidadeId, {
      allowedHumanRoles: ['org_admin', 'unit_admin'],
      allowedDeviceTypes: ['noc'],
    });

    const snapshot: NocStreamSnapshot = await dbRuntime.withTenantTransaction(
      actor.organizacaoId,
      async (tx) => {
        await assertUnitActorAccess(actor, unidadeId, tx);
        const orgMeta = await fetchStreamOrganizacaoMeta(tx, actor.organizacaoId);
        const { expediente, serverNow } = await getCurrentExpedienteReadOnly(
          tx,
          unidadeId,
        );
        const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);
        const dispositivosStatus = await fetchDispositivosStatus(
          tx,
          unidadeId,
          context,
        );
        const metricsData = computeNocMetricsAndAlerts({
          ctx,
          dispositivosStatus,
          serverNow,
        });
        const lastSeq = await fetchLastSeqForUnit(tx, unidadeId);

        return nocStreamSnapshotSchema.parse({
          organizacao: {
            nome: orgMeta.nome,
            slug: orgMeta.slug,
          },
          unidade: {
            nome: ctx.unidade.nome,
            slug: ctx.unidade.slug,
          },
          mesas: ctx.mesas,
          filas: ctx.filas,
          etapas: ctx.etapas,
          destinos: ctx.destinos,
          passagens_ativas: ctx.passagens.filter(
            (p) => p.estado === 'esperando' || p.estado === 'em_atendimento',
          ),
          passagens_expediente: ctx.passagens,
          expediente_status: resolveEffectiveExpedienteStatus(
            expediente,
            ctx.unidade.recepcao_aberta,
          ),
          kpis_expediente: metricsData.kpis_expediente,
          series_horarias: metricsData.series_horarias,
          dispositivos_status: dispositivosStatus,
          alertas_ativos: metricsData.alertas_ativos,
          last_seq: lastSeq,
          server_now: serverNow,
        });
      },
    );

    let unsubscribe = () => {};
    const handle = openSseConnection({
      request,
      reply,
      context,
      streamName: 'noc',
      snapshotEvent: snapshot,
      onCloseCleanup: () => unsubscribe(),
    });

    const enqueueEvent = createEventQueue((error) => {
      request.log.error({ err: error }, 'Failed to push /stream/noc event');
    });

    unsubscribe = eventBus.subscribeUnit(unidadeId, (event) => {
      if (handle.isClosed() || event.seq <= snapshot.last_seq) {
        return;
      }

      enqueueEvent(async () => {
        try {
          if (
            await tryHandleDeviceRevokedEvent({ actor, event, handle, context })
          ) {
            return;
          }

          await dbRuntime.withTenantTransaction(actor.organizacaoId, async (tx) => {
            const serverNow = await fetchServerNow(tx);

            if (event.tipo === 'device_status_changed' && event.dispositivo_id) {
              const dispositivosStatus = await fetchDispositivosStatus(
                tx,
                unidadeId,
                context,
              );
              const statusItem = dispositivosStatus.find(
                (d) => d.dispositivo_id === event.dispositivo_id,
              );
              if (statusItem) {
                handle.sendEvent('device_status_changed', {
                  type: 'device_status_changed',
                  seq: event.seq,
                  server_now: serverNow,
                  data: statusItem,
                });
              }
              return;
            }

            if (event.tipo === 'pin_lockout_changed' && event.mesa_id) {
              const mesa = await loadMesaWithFilas(tx, unidadeId, event.mesa_id);
              handle.sendEvent('pin_lockout_changed', {
                type: 'pin_lockout_changed',
                seq: event.seq,
                server_now: serverNow,
                data: {
                  mesa_id: mesa.id,
                  pin_bloqueada_ate: mesa.pin_bloqueada_ate,
                },
              });
              handle.sendEvent('mesa_updated', {
                type: 'mesa_updated',
                seq: event.seq,
                server_now: serverNow,
                data: { mesa },
              });
              return;
            }

            const { expediente } = await getCurrentExpedienteReadOnly(tx, unidadeId);
            const ctx = await loadUnitOperationalContext(tx, unidadeId, expediente);

            if (event.tipo === 'fila_updated') {
              for (const fila of ctx.filas) {
                handle.sendEvent('fila_updated', {
                  type: 'fila_updated',
                  seq: event.seq,
                  server_now: serverNow,
                  data: { fila },
                });
              }
              return;
            }

            const dispositivosStatus = await fetchDispositivosStatus(
              tx,
              unidadeId,
              context,
            );
            const metricsData = computeNocMetricsAndAlerts({
              ctx,
              dispositivosStatus,
              serverNow,
            });

            if (event.tipo === 'mesa_updated' && event.mesa_id) {
              const mesa = await loadMesaWithFilas(tx, unidadeId, event.mesa_id);
              handle.sendEvent('mesa_updated', {
                type: 'mesa_updated',
                seq: event.seq,
                server_now: serverNow,
                data: { mesa },
              });
              handle.sendEvent('kpis_updated', {
                type: 'kpis_updated',
                seq: event.seq,
                server_now: serverNow,
                data: {
                  kpis_expediente: metricsData.kpis_expediente,
                  series_horarias: metricsData.series_horarias,
                },
              });
              return;
            }

            if (
              PASSAGEM_CREATED_EVENT_TYPES.has(event.tipo) &&
              event.passagem_id
            ) {
              const passagem = await loadPassagemDtoById(tx, event.passagem_id);
              if (passagem) {
                handle.sendEvent('passagem_created', {
                  type: 'passagem_created',
                  seq: event.seq,
                  server_now: serverNow,
                  data: { passagem },
                });
              }
              handle.sendEvent('kpis_updated', {
                type: 'kpis_updated',
                seq: event.seq,
                server_now: serverNow,
                data: {
                  kpis_expediente: metricsData.kpis_expediente,
                  series_horarias: metricsData.series_horarias,
                },
              });
              return;
            }

            if (
              PASSAGEM_TRANSITION_EVENT_TYPES.has(event.tipo) &&
              event.passagem_id
            ) {
              const passagem = await loadPassagemDtoById(tx, event.passagem_id);
              if (passagem) {
                handle.sendEvent('passagem_updated', {
                  type: 'passagem_updated',
                  seq: event.seq,
                  server_now: serverNow,
                  data: { passagem },
                });
              }
              handle.sendEvent('kpis_updated', {
                type: 'kpis_updated',
                seq: event.seq,
                server_now: serverNow,
                data: {
                  kpis_expediente: metricsData.kpis_expediente,
                  series_horarias: metricsData.series_horarias,
                },
              });
              return;
            }

            if (event.tipo === 'expediente_status_changed') {
              handle.sendEvent('expediente_status_changed', {
                type: 'expediente_status_changed',
                seq: event.seq,
                server_now: serverNow,
                data: {
                  status: resolveEffectiveExpedienteStatus(
                    expediente,
                    ctx.unidade.recepcao_aberta,
                  ),
                  recepcao_aberta: ctx.unidade.recepcao_aberta,
                  abertura_emergencial: ctx.unidade.abertura_emergencial ?? false,
                },
              });
              handle.sendEvent('kpis_updated', {
                type: 'kpis_updated',
                seq: event.seq,
                server_now: serverNow,
                data: {
                  kpis_expediente: metricsData.kpis_expediente,
                  series_horarias: metricsData.series_horarias,
                },
              });
            }
          });
        } catch (error) {
          request.log.error({ err: error }, 'Failed to push /stream/noc event');
        }
      });
    });
  });

  // ============================================================================
  // 5. /publico/stream/ticket/:token (300ms debounce per Unidade)
  // ============================================================================
  app.get(
    '/api/v1/publico/stream/ticket/:token',
    async (request, reply) => {
      const rawToken = (request.params as { token: string }).token ?? '';
      const token = rawToken.trim();
      if (token.length < 16) {
        throw new ApiHttpError(
          410,
          'TOKEN_EXPIRED',
          'Link de acompanhamento inválido ou expirado',
        );
      }

      const rows = await dbRuntime.sql<{
        organizacao_id: string;
        organizacao_nome: string;
        organizacao_slug: string;
        unidade_id: string;
        unidade_nome: string;
        unidade_slug: string;
        expediente_id: string;
        senha_id: string;
        codigo: string;
        fila_cor_swatch: CorSwatchKey;
        estado: PassagemEstado | null;
        etapa_atual: string | null;
        destino_atual: string | null;
        mesa_atual: string | null;
        total_chamadas: number;
        chamada_em: Date | string | null;
        server_now: Date | string;
      }[]>`
        SELECT *, NOW() AS server_now
        FROM fn_lookup_senha_por_token(${token})
      `;
      const lookup = rows[0];
      if (!lookup || !lookup.estado) {
        throw new ApiHttpError(
          410,
          'TOKEN_EXPIRED',
          'Link de acompanhamento expirado ou indisponível',
        );
      }

      const snapshot: TicketStreamSnapshot = await dbRuntime.withTenantTransaction(
        lookup.organizacao_id,
        async (tx) => {
          const expRows = await tx<ExpedienteDbRow[]>`
            SELECT * FROM expedientes WHERE id = ${lookup.expediente_id} LIMIT 1
          `;
          const expediente = expRows[0] ? mapExpedienteRow(expRows[0]) : null;
          const ctx = await loadUnitOperationalContext(tx, lookup.unidade_id, expediente);
          const serverNow = toIsoString(lookup.server_now);
          const proj = calcularPosicaoSenha(
            ctx.domainState,
            lookup.senha_id,
            serverNow,
          );
          const lastSeq = await fetchLastSeqForUnit(tx, lookup.unidade_id);

          return {
            codigo: lookup.codigo,
            fila_cor_swatch: lookup.fila_cor_swatch,
            estado: lookup.estado!,
            etapa_atual: lookup.etapa_atual ?? '',
            destino_atual: lookup.destino_atual ?? '',
            mesa_atual: lookup.mesa_atual ?? null,
            pessoas_a_frente: proj?.pessoas_a_frente ?? 0,
            tem_prioridade_maior: proj?.tem_prioridade_maior ?? false,
            total_chamadas: lookup.total_chamadas,
            chamada_em: lookup.chamada_em ? toIsoString(lookup.chamada_em) : null,
            organizacao_nome: lookup.organizacao_nome,
            organizacao_slug: lookup.organizacao_slug,
            unidade_nome: ctx.unidade.nome,
            unidade_slug: ctx.unidade.slug,
            server_now: serverNow,
            last_seq: lastSeq,
          };
        },
      );

      let unsubscribe = () => {};
      const handle = openSseConnection({
        request,
        reply,
        context,
        streamName: 'ticket',
        snapshotEvent: snapshot,
        onCloseCleanup: () => unsubscribe(),
      });

      const enqueueEvent = createEventQueue((error) => {
        request.log.error(
          { err: error },
          'Failed to push /publico/stream/ticket/:token event',
        );
      });

      unsubscribe = eventBus.subscribeTicketUnit(lookup.unidade_id, (latestSeq) => {
        if (handle.isClosed() || latestSeq <= snapshot.last_seq) {
          return;
        }

        enqueueEvent(async () => {
          try {
            const outcome = await dbRuntime.withTenantTransaction(
              lookup.organizacao_id,
              async (tx) => {
                const serverNow = await fetchServerNow(tx);

                const senhaRows = await tx<{
                  id: string;
                  codigo: string;
                  token_publico: string | null;
                  token_expira_em: Date | string | null;
                  cor_swatch: CorSwatchKey;
                }[]>`
                  SELECT
                    s.id,
                    s.codigo,
                    s.token_publico,
                    s.token_expira_em,
                    f.cor_swatch
                  FROM senhas s
                  INNER JOIN filas f ON f.id = s.fila_id
                  WHERE s.id = ${lookup.senha_id}
                  LIMIT 1
                `;
                const senhaRow = senhaRows[0];
                const expRows = await tx<ExpedienteDbRow[]>`
                  SELECT * FROM expedientes WHERE id = ${lookup.expediente_id} LIMIT 1
                `;
                const expediente = expRows[0] ? mapExpedienteRow(expRows[0]) : null;

                if (!expediente || expediente.status === 'encerrado') {
                  return {
                    kind: 'expired' as const,
                    motivo: 'expediente_encerrado' as const,
                    serverNow,
                  };
                }

                if (
                  !senhaRow ||
                  senhaRow.token_publico === null ||
                  senhaRow.token_expira_em === null ||
                  new Date(senhaRow.token_expira_em).getTime() <= Date.parse(serverNow)
                ) {
                  return {
                    kind: 'expired' as const,
                    motivo: 'expirado' as const,
                    serverNow,
                  };
                }

                const ctx = await loadUnitOperationalContext(
                  tx,
                  lookup.unidade_id,
                  expediente,
                );
                const latestPassagem = ctx.passagens
                  .filter((p) => p.senha_id === lookup.senha_id)
                  .sort((a, b) => b.ordem - a.ordem)[0];
                if (!latestPassagem) {
                  return {
                    kind: 'expired' as const,
                    motivo: 'expirado' as const,
                    serverNow,
                  };
                }

                const proj = calcularPosicaoSenha(
                  ctx.domainState,
                  lookup.senha_id,
                  serverNow,
                );
                const etapa = ctx.etapas.find(
                  (e) => e.id === latestPassagem.etapa_id,
                );
                const destino = ctx.destinos.find(
                  (d) => d.id === latestPassagem.destino_id,
                );
                const mesa = latestPassagem.mesa_id
                  ? ctx.mesas.find((m) => m.id === latestPassagem.mesa_id)
                  : null;

                const data: TicketPublicProjection = {
                  codigo: senhaRow.codigo,
                  fila_cor_swatch: senhaRow.cor_swatch,
                  estado: latestPassagem.estado,
                  etapa_atual: etapa?.nome ?? '',
                  destino_atual: destino?.nome ?? '',
                  mesa_atual: mesa?.nome ?? null,
                  pessoas_a_frente: proj?.pessoas_a_frente ?? 0,
                  tem_prioridade_maior: proj?.tem_prioridade_maior ?? false,
                  total_chamadas: latestPassagem.total_chamadas,
                  chamada_em: latestPassagem.chamada_em,
                  organizacao_nome: lookup.organizacao_nome,
                  organizacao_slug: lookup.organizacao_slug,
                  unidade_nome: ctx.unidade.nome,
                  unidade_slug: ctx.unidade.slug,
                  server_now: serverNow,
                };

                return { kind: 'updated' as const, data, serverNow };
              },
            );

            if (outcome.kind === 'expired') {
              handle.sendEvent('token_expired', {
                type: 'token_expired',
                seq: latestSeq,
                server_now: outcome.serverNow,
                data: { motivo: outcome.motivo },
              });
              handle.close();
              return;
            }

            handle.sendEvent('ticket_updated', {
              type: 'ticket_updated',
              seq: latestSeq,
              server_now: outcome.serverNow,
              data: outcome.data,
            });
          } catch (error) {
            request.log.error(
              { err: error },
              'Failed to push /publico/stream/ticket/:token event',
            );
          }
        });
      });
    },
  );
}
