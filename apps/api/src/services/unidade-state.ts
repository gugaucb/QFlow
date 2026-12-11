import type postgres from 'postgres';
import {
  qflowNotifyPayloadSchema,
  type AlertaOperacionalDto,
  type DestinoDto,
  type DispositivoStatusDto,
  type EtapaDto,
  type ExpedienteDto,
  type FilaDto,
  type KpiExpedienteDto,
  type MesaDto,
  type PassagemDto,
  type QflowNotifyPayload,
  type SenhaDto,
  type SerieHorariaDto,
  type SwrrScopeDto,
} from '@qflow/contracts';
import {
  calcularTaxaConclusao,
  calcularTmaSegundos,
  resolverSlaMinutosVigente,
  type Destino,
  type Etapa,
  type EventoDominio,
  type Fila,
  type Mesa,
  type Passagem,
  type Senha,
  type SwrrScopeState,
  type UnidadeOperacionalState,
} from '@qflow/domain';
import {
  mapDestinoRow,
  mapEtapaRow,
  mapExpedienteRow,
  mapFilaRow,
  mapMesaRow,
  mapPassagemRow,
  mapSenhaRow,
  mapSwrrScopeRow,
  mapUnidadeRow,
  type DestinoDbRow,
  type EtapaDbRow,
  type ExpedienteDbRow,
  type FilaDbRow,
  type MesaDbRow,
  type PassagemDbRow,
  type SenhaDbRow,
  type SwrrScopeDbRow,
  type UnidadeDbRow,
} from '../db/mappers.js';
import { generateUuidV7 } from '../db/schema.js';
import { ApiHttpError, fetchServerNow, toIsoString } from '../http/error-envelope.js';

export interface NotifyEventInput {
  readonly seq?: number;
  readonly organizacao_id: string;
  readonly unidade_id: string;
  readonly tipo: string;
  readonly passagem_id?: string | null;
  readonly senha_id?: string | null;
  readonly mesa_id?: string | null;
  readonly dispositivo_id?: string | null;
  readonly criado_em?: string;
}

/**
 * Emits a compact (< 1 KB) JSON payload on PostgreSQL `qflow_events` channel,
 * allocating a monotonic `seq` from `eventos_senha_seq_seq` when not supplied.
 */
export async function emitQflowNotify(
  tx: postgres.Sql,
  input: NotifyEventInput,
): Promise<QflowNotifyPayload> {
  let seq = input.seq;
  if (seq === undefined) {
    const seqRows = await tx<{ seq: number | string }[]>`
      SELECT nextval(pg_get_serial_sequence('eventos_senha', 'seq'))::bigint AS seq
    `;
    seq = Number(seqRows[0]!.seq);
  }

  const criadoEm = input.criado_em ?? (await fetchServerNow(tx));
  const payload = qflowNotifyPayloadSchema.parse({
    seq,
    organizacao_id: input.organizacao_id,
    unidade_id: input.unidade_id,
    tipo: input.tipo,
    ...(input.passagem_id ? { passagem_id: input.passagem_id } : {}),
    ...(input.senha_id ? { senha_id: input.senha_id } : {}),
    ...(input.mesa_id ? { mesa_id: input.mesa_id } : {}),
    ...(input.dispositivo_id ? { dispositivo_id: input.dispositivo_id } : {}),
    criado_em: criadoEm,
  });

  const serialized = JSON.stringify(payload);
  await tx`SELECT pg_notify('qflow_events', ${serialized})`;
  return payload;
}

export const PASSAGEM_CREATED_EVENT_TYPES = new Set([
  'emissao',
  'encaminhamento',
]);

export const PASSAGEM_TRANSITION_EVENT_TYPES = new Set([
  'chamada',
  'rechamada',
  'pulo',
  'reinsercao',
  'reencaminhamento',
  'conclusao',
  'expiracao',
  'devolucao_pausa',
  'troca_atendente',
  'encerramento_automatico',
]);

export interface InsertedEventoRow {
  readonly seq: number;
  readonly tipo: string;
  readonly senha_id: string;
  readonly passagem_id: string | null;
  readonly mesa_id: string | null;
  readonly criado_em: string;
}

export async function emitInsertedEventosNotify(
  tx: postgres.Sql,
  params: {
    readonly organizacaoId: string;
    readonly unidadeId: string;
    readonly eventos: readonly InsertedEventoRow[];
  },
): Promise<void> {
  for (const ev of params.eventos) {
    await emitQflowNotify(tx, {
      seq: ev.seq,
      organizacao_id: params.organizacaoId,
      unidade_id: params.unidadeId,
      tipo: ev.tipo,
      senha_id: ev.senha_id,
      passagem_id: ev.passagem_id,
      mesa_id: ev.mesa_id,
      criado_em: ev.criado_em,
    });
  }
}

export async function concluirPassagemInDb(
  tx: postgres.Sql,
  params: {
    readonly passagemId: string;
    readonly senhaId: string;
    readonly serverNow: string;
  },
): Promise<void> {
  await tx`
    UPDATE passagens
    SET estado = 'concluida', finalizada_em = ${params.serverNow}::timestamptz
    WHERE id = ${params.passagemId}
  `;
  await tx`
    UPDATE senhas
    SET token_expira_em = ${params.serverNow}::timestamptz + interval '2 hours'
    WHERE id = ${params.senhaId}
  `;
}

/** Shared DB helper for persisting conclusion + next Passagem on encaminhar / forcar-pausa. */
export async function persistForwardedPassagem(
  tx: postgres.Sql,
  params: {
    readonly organizacaoId: string;
    readonly unidadeId: string;
    readonly expedienteId: string;
    readonly concluida: Passagem;
    readonly novaPassagem: Passagem;
    readonly serverNow: string;
  },
): Promise<void> {
  const { organizacaoId, unidadeId, expedienteId, concluida, novaPassagem, serverNow } =
    params;

  await tx`
    UPDATE passagens
    SET estado = 'concluida', finalizada_em = ${serverNow}::timestamptz
    WHERE id = ${concluida.id}
  `;

  await tx`
    INSERT INTO passagens (
      id, organizacao_id, unidade_id, expediente_id, senha_id,
      fila_id, etapa_id, destino_id, ordem, estado, entrada_em
    )
    VALUES (
      ${novaPassagem.id},
      ${organizacaoId},
      ${unidadeId},
      ${expedienteId},
      ${novaPassagem.senha_id},
      ${novaPassagem.fila_id},
      ${novaPassagem.etapa_id},
      ${novaPassagem.destino_id},
      ${novaPassagem.ordem},
      'esperando',
      ${novaPassagem.entrada_em}::timestamptz
    )
  `;

  await tx`
    UPDATE senhas
    SET token_expira_em = GREATEST(
      COALESCE(token_expira_em, ${serverNow}::timestamptz),
      ${serverNow}::timestamptz + interval '24 hours'
    )
    WHERE id = ${novaPassagem.senha_id}
  `;
}

export async function insertEventosSenha(
  tx: postgres.Sql,
  params: {
    readonly organizacaoId: string;
    readonly unidadeId: string;
    readonly expedienteId: string;
    readonly atorUsuarioId?: string | null;
    readonly eventos: readonly EventoDominio[];
  },
): Promise<InsertedEventoRow[]> {
  const inserted: InsertedEventoRow[] = [];
  for (const ev of params.eventos) {
    const id = generateUuidV7();
    const atorFromPayload =
      typeof ev.payload.ator_usuario_id === 'string'
        ? ev.payload.ator_usuario_id
        : null;
    const atorUsuarioId = params.atorUsuarioId ?? atorFromPayload ?? null;
    const rows = await tx<{ seq: number | string; criado_em: Date | string }[]>`
      INSERT INTO eventos_senha (
        id, organizacao_id, unidade_id, expediente_id, senha_id,
        passagem_id, tipo, mesa_id, atendente_id, ator_usuario_id, payload, criado_em
      )
      VALUES (
        ${id},
        ${params.organizacaoId},
        ${params.unidadeId},
        ${params.expedienteId},
        ${ev.senha_id},
        ${ev.passagem_id},
        ${ev.tipo},
        ${ev.mesa_id},
        ${ev.atendente_id},
        ${atorUsuarioId},
        ${JSON.stringify(ev.payload)}::jsonb,
        ${ev.criado_em}::timestamptz
      )
      RETURNING seq, criado_em
    `;
    const row = rows[0]!;
    inserted.push({
      seq: Number(row.seq),
      tipo: ev.tipo,
      senha_id: ev.senha_id,
      passagem_id: ev.passagem_id,
      mesa_id: ev.mesa_id,
      criado_em: toIsoString(row.criado_em),
    });
  }
  return inserted;
}

export async function loadUnidadeRow(
  tx: postgres.Sql,
  unidadeId: string,
): Promise<UnidadeDbRow> {
  const rows = await tx<UnidadeDbRow[]>`
    SELECT * FROM unidades WHERE id = ${unidadeId} LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Unidade não encontrada');
  }
  return row;
}

export async function loadMesaWithFilas(
  tx: postgres.Sql,
  unidadeId: string,
  mesaId: string,
): Promise<MesaDto> {
  const mesaRows = await tx<MesaDbRow[]>`
    SELECT
      m.*,
      a.nome AS atendente_atual_nome
    FROM mesas m
    LEFT JOIN atendentes a ON a.id = m.atendente_atual_id
    WHERE m.id = ${mesaId} AND m.unidade_id = ${unidadeId}
    LIMIT 1
  `;
  const mesaRow = mesaRows[0];
  if (!mesaRow) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Mesa não encontrada');
  }
  const filaRows = await tx<{ fila_id: string }[]>`
    SELECT fila_id FROM mesa_filas WHERE mesa_id = ${mesaId} ORDER BY fila_id
  `;
  return mapMesaRow(
    mesaRow,
    filaRows.map((f) => f.fila_id),
  );
}

export async function loadMesasWithFilas(
  tx: postgres.Sql,
  unidadeId: string,
): Promise<MesaDto[]> {
  const mesaRows = await tx<MesaDbRow[]>`
    SELECT
      m.*,
      a.nome AS atendente_atual_nome
    FROM mesas m
    LEFT JOIN atendentes a ON a.id = m.atendente_atual_id
    WHERE m.unidade_id = ${unidadeId}
    ORDER BY m.criado_em ASC
  `;
  if (mesaRows.length === 0) {
    return [];
  }
  const mesaIds = mesaRows.map((m) => m.id);
  const mfRows = await tx<{ mesa_id: string; fila_id: string }[]>`
    SELECT mesa_id, fila_id
    FROM mesa_filas
    WHERE mesa_id = ANY(${mesaIds}::uuid[])
    ORDER BY fila_id
  `;
  const filasByMesa = new Map<string, string[]>();
  for (const row of mfRows) {
    const list = filasByMesa.get(row.mesa_id) ?? [];
    list.push(row.fila_id);
    filasByMesa.set(row.mesa_id, list);
  }
  return mesaRows.map((m) => mapMesaRow(m, filasByMesa.get(m.id) ?? []));
}

export async function loadPassagemDtoById(
  tx: postgres.Sql,
  passagemId: string,
): Promise<PassagemDto | null> {
  const rows = await tx<PassagemDbRow[]>`
    SELECT
      p.*,
      s.codigo,
      s.peso_herdado
    FROM passagens p
    INNER JOIN senhas s ON s.id = p.senha_id
    WHERE p.id = ${passagemId}
    LIMIT 1
  `;
  return rows[0] ? mapPassagemRow(rows[0]) : null;
}

export async function loadPassagensDtosByIds(
  tx: postgres.Sql,
  passagemIds: readonly string[],
): Promise<PassagemDto[]> {
  if (passagemIds.length === 0) {
    return [];
  }
  const rows = await tx<PassagemDbRow[]>`
    SELECT
      p.*,
      s.codigo,
      s.peso_herdado
    FROM passagens p
    INNER JOIN senhas s ON s.id = p.senha_id
    WHERE p.id = ANY(${[...passagemIds]}::uuid[])
  `;
  return rows.map(mapPassagemRow);
}

export interface LoadedUnitContext {
  readonly unidade: ReturnType<typeof mapUnidadeRow>;
  readonly etapas: EtapaDto[];
  readonly destinos: DestinoDto[];
  readonly filas: FilaDto[];
  readonly mesas: MesaDto[];
  readonly senhas: SenhaDto[];
  readonly passagens: PassagemDto[];
  readonly swrrScopes: SwrrScopeDto[];
  readonly contadoresPorFila: Record<string, number>;
  readonly domainState: UnidadeOperacionalState;
}

/**
 * Loads the complete unit configuration and active operational state for a given
 * Expediente (or empty operational arrays when no Expediente exists yet today).
 */
export async function loadUnitOperationalContext(
  tx: postgres.Sql,
  unidadeId: string,
  expediente: ExpedienteDto | null,
): Promise<LoadedUnitContext> {
  const unidadeRow = await loadUnidadeRow(tx, unidadeId);
  const unidade = mapUnidadeRow(unidadeRow);

  const [etapaRows, destinoRows, filaRows, mesas] = await Promise.all([
    tx<EtapaDbRow[]>`
      SELECT * FROM etapas WHERE unidade_id = ${unidadeId} ORDER BY ordem ASC, criado_em ASC
    `,
    tx<DestinoDbRow[]>`
      SELECT * FROM destinos WHERE unidade_id = ${unidadeId} ORDER BY criado_em ASC
    `,
    tx<FilaDbRow[]>`
      SELECT * FROM filas WHERE unidade_id = ${unidadeId} ORDER BY peso DESC, prefixo ASC
    `,
    loadMesasWithFilas(tx, unidadeId),
  ]);

  const etapas = etapaRows.map(mapEtapaRow);
  const destinos = destinoRows.map(mapDestinoRow);
  const filas = filaRows.map(mapFilaRow);

  let senhas: SenhaDto[] = [];
  let passagens: PassagemDto[] = [];
  let swrrScopes: SwrrScopeDto[] = [];
  const contadoresPorFila: Record<string, number> = {};

  if (expediente) {
    const [senhaRows, passagemRows, swrrRows, contadorRows] = await Promise.all([
      tx<SenhaDbRow[]>`
        SELECT
          id, organizacao_id, unidade_id, expediente_id, fila_id,
          codigo, numero_sequencial, peso_herdado, emitida_em
        FROM senhas
        WHERE expediente_id = ${expediente.id}
        ORDER BY emitida_em ASC
      `,
      tx<PassagemDbRow[]>`
        SELECT
          p.*,
          s.codigo,
          s.peso_herdado
        FROM passagens p
        INNER JOIN senhas s ON s.id = p.senha_id
        WHERE p.expediente_id = ${expediente.id}
        ORDER BY p.entrada_em ASC, p.ordem ASC
      `,
      tx<SwrrScopeDbRow[]>`
        SELECT id, expediente_id, escopo_tipo, escopo_id, saldos_json, atualizado_em
        FROM swrr_scopes
        WHERE expediente_id = ${expediente.id}
      `,
      tx<{ fila_id: string; ultimo_numero: number }[]>`
        SELECT fila_id, ultimo_numero
        FROM contadores_senha
        WHERE expediente_id = ${expediente.id}
      `,
    ]);

    senhas = senhaRows.map(mapSenhaRow);
    passagens = passagemRows.map(mapPassagemRow);
    swrrScopes = swrrRows.map(mapSwrrScopeRow);
    for (const c of contadorRows) {
      contadoresPorFila[c.fila_id] = c.ultimo_numero;
    }
  }

  const domainExpediente = expediente ?? {
    id: '00000000-0000-0000-0000-000000000000',
    unidade_id: unidadeId,
    data_operacional: '1970-01-01',
    status: 'encerrado' as const,
    aberto_em: unidade.criado_em,
    encerrado_em: null,
    encerrado_por: null,
  };

  const domainEtapas: Etapa[] = etapas.map((e) => ({
    id: e.id,
    unidade_id: e.unidade_id,
    nome: e.nome,
    ordem: e.ordem,
    rotulo_mesa: e.rotulo_mesa,
    meta_tma_minutos: e.meta_tma_minutos,
    ativo: e.ativo,
  }));

  const domainDestinos: Destino[] = destinos.map((d) => ({
    id: d.id,
    unidade_id: d.unidade_id,
    etapa_id: d.etapa_id,
    nome: d.nome,
    sla_minutos: d.sla_minutos,
    ativo: d.ativo,
  }));

  const domainFilas: Fila[] = filas.map((f) => ({
    id: f.id,
    unidade_id: f.unidade_id,
    nome: f.nome,
    prefixo: f.prefixo,
    obrigatoria: f.obrigatoria,
    peso: f.peso,
    sla_minutos: f.sla_minutos,
    encaminha_por_padrao: f.encaminha_por_padrao,
    descricao_curta: f.descricao_curta,
    icone: f.icone,
    cor_swatch: f.cor_swatch,
    ativo: f.ativo,
  }));

  const domainMesas: Mesa[] = mesas.map((m) => ({
    id: m.id,
    unidade_id: m.unidade_id,
    etapa_id: m.etapa_id,
    destino_id: m.destino_id,
    nome: m.nome,
    status: m.status,
    atendente_atual_id: m.atendente_atual_id,
    fila_ids: m.fila_ids,
    ativo: m.ativo,
  }));

  const domainSenhas: Senha[] = senhas.map((s) => ({
    id: s.id,
    unidade_id: s.unidade_id,
    expediente_id: s.expediente_id,
    fila_id: s.fila_id,
    codigo: s.codigo,
    numero_sequencial: s.numero_sequencial,
    peso_herdado: s.peso_herdado,
    emitida_em: s.emitida_em,
  }));

  const domainPassagens: Passagem[] = passagens.map((p) => ({
    id: p.id,
    unidade_id: p.unidade_id,
    expediente_id: p.expediente_id,
    senha_id: p.senha_id,
    fila_id: p.fila_id,
    etapa_id: p.etapa_id,
    destino_id: p.destino_id,
    ordem: p.ordem,
    estado: p.estado,
    mesa_id: p.mesa_id,
    atendente_id: p.atendente_id,
    sla_minutos_aplicado: p.sla_minutos_aplicado,
    estourou_sla: p.estourou_sla,
    entrada_em: p.entrada_em,
    chamada_em: p.chamada_em,
    finalizada_em: p.finalizada_em,
    total_chamadas: p.total_chamadas,
    ultima_chamada_em: p.ultima_chamada_em,
  }));

  const domainSwrr: SwrrScopeState[] = swrrScopes.map((s) => ({
    escopo_tipo: s.escopo_tipo,
    escopo_id: s.escopo_id,
    saldos: s.saldos_json,
  }));

  return {
    unidade,
    etapas,
    destinos,
    filas,
    mesas,
    senhas,
    passagens,
    swrrScopes,
    contadoresPorFila,
    domainState: {
      unidade_id: unidade.id,
      recepcao_aberta: unidade.recepcao_aberta,
      modo_multi_etapa: unidade.modo_multi_etapa,
      expediente: domainExpediente,
      etapas: domainEtapas,
      destinos: domainDestinos,
      filas: domainFilas,
      mesas: domainMesas,
      senhas: domainSenhas,
      passagens: domainPassagens,
      swrr_scopes: domainSwrr,
      contadores_por_fila: contadoresPorFila,
    },
  };
}

function formatHourBucket(iso: string, timezone: string): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    });
    const hour = formatter.format(new Date(iso)).padStart(2, '0');
    return `${hour}:00`;
  } catch {
    return `${iso.slice(11, 13)}:00`;
  }
}

export function computeNocMetricsAndAlerts(params: {
  readonly ctx: LoadedUnitContext;
  readonly dispositivosStatus: readonly DispositivoStatusDto[];
  readonly serverNow: string;
}): {
  readonly kpis_expediente: KpiExpedienteDto;
  readonly series_horarias: SerieHorariaDto[];
  readonly alertas_ativos: AlertaOperacionalDto[];
} {
  const { ctx, dispositivosStatus, serverNow } = params;
  const nowMs = Date.parse(serverNow);
  const etapasById = new Map(ctx.domainState.etapas.map((e) => [e.id, e]));
  const destinosById = new Map(ctx.domainState.destinos.map((d) => [d.id, d]));
  const filasById = new Map(ctx.domainState.filas.map((f) => [f.id, f]));

  let filaAgora = 0;
  let acimaSla = 0;
  let emAtendimento = 0;
  const alertas: AlertaOperacionalDto[] = [];

  for (const p of ctx.passagens) {
    if (p.estado === 'esperando') {
      filaAgora += 1;
      const etapa = etapasById.get(p.etapa_id);
      const destino = destinosById.get(p.destino_id);
      const fila = filasById.get(p.fila_id);
      if (etapa && destino && fila) {
        const slaMin = resolverSlaMinutosVigente(etapa, fila, destino);
        if (slaMin !== null && nowMs - Date.parse(p.entrada_em) >= slaMin * 60_000) {
          acimaSla += 1;
          alertas.push({
            id: `sla_estourado:${p.id}`,
            tipo: 'sla_estourado',
            titulo: `SLA excedido: ${p.codigo}`,
            detalhe: `${fila.nome} / ${destino.nome} excedeu ${slaMin} min`,
            recurso_id: p.id,
            criado_em: serverNow,
          });
        }
      }
    } else if (p.estado === 'em_atendimento') {
      emAtendimento += 1;
    }
  }

  let mesasAbertas = 0;
  let mesasPausa = 0;
  let mesasFechadas = 0;
  for (const m of ctx.mesas) {
    if (!m.ativo) continue;
    if (m.status === 'aberta') mesasAbertas += 1;
    else if (m.status === 'pausa') mesasPausa += 1;
    else mesasFechadas += 1;

    if (m.pin_bloqueada_ate && Date.parse(m.pin_bloqueada_ate) > nowMs) {
      alertas.push({
        id: `mesa_pin_travada:${m.id}`,
        tipo: 'mesa_pin_travada',
        titulo: `PIN bloqueado: ${m.nome}`,
        detalhe: 'Bloqueio automático após 5 tentativas inválidas',
        recurso_id: m.id,
        criado_em: serverNow,
      });
    }
  }

  for (const d of dispositivosStatus) {
    if (!d.online) {
      alertas.push({
        id: `dispositivo_offline:${d.dispositivo_id}`,
        tipo: 'dispositivo_offline',
        titulo: `Dispositivo offline: ${d.apelido}`,
        detalhe: `Sem heartbeat há mais de 45 segundos (${d.tipo})`,
        recurso_id: d.dispositivo_id,
        criado_em: serverNow,
      });
    }
  }

  const buckets = new Map<string, { entradas: number; concluidas: number }>();
  for (const s of ctx.senhas) {
    const hora = formatHourBucket(s.emitida_em, ctx.unidade.timezone);
    const entry = buckets.get(hora) ?? { entradas: 0, concluidas: 0 };
    entry.entradas += 1;
    buckets.set(hora, entry);
  }
  for (const p of ctx.passagens) {
    if (p.estado === 'concluida' && p.finalizada_em) {
      const hora = formatHourBucket(p.finalizada_em, ctx.unidade.timezone);
      const entry = buckets.get(hora) ?? { entradas: 0, concluidas: 0 };
      entry.concluidas += 1;
      buckets.set(hora, entry);
    }
  }

  const seriesHorarias: SerieHorariaDto[] = Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([hora, counts]) => ({
      hora,
      entradas: counts.entradas,
      concluidas: counts.concluidas,
    }));

  return {
    kpis_expediente: {
      fila_agora: filaAgora,
      acima_sla: acimaSla,
      em_atendimento: emAtendimento,
      mesas_abertas: mesasAbertas,
      mesas_pausa: mesasPausa,
      mesas_fechadas: mesasFechadas,
      tma_segundos: calcularTmaSegundos(ctx.domainState.passagens),
      taxa_conclusao: calcularTaxaConclusao(ctx.domainState.passagens),
    },
    series_horarias: seriesHorarias,
    alertas_ativos: alertas,
  };
}
