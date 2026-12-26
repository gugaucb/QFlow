import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { i18n } from '../src/i18n/index.js';
import type {
  DestinoDto,
  DispositivoPareadoDto,
  DispositivoStatusDto,
  EtapaDto,
  FilaDto,
  MesaDto,
  NocStreamEvent,
  NocStreamSnapshot,
  PassagemDto,
  QueueTransport,
  SseStreamName,
  StreamHandlers,
  StreamParamsMap,
  StreamSubscription,
  UnidadeDto,
  UsuarioDto,
} from '@qflow/contracts';
import {
  NOC_CHAMANDO_WINDOW_MS,
  applyNocEvent,
  applyNocSnapshot,
  buildNocFlowGraph,
  createInitialNocState,
  selectNocFilaDistribution,
  selectNocHeaderIncidents,
  selectNocHourlySeries,
  selectNocScopedKpis,
  selectNocTmaByMesa,
} from '../src/features/noc/noc-state.js';
import { NocFlowSvg } from '../src/features/noc/flow-svg.js';
import { NocCharts } from '../src/features/noc/charts.js';
import { NocView } from '../src/features/noc/NocView.js';
import { AppRoutes } from '../src/App.js';
import { useAuthStore } from '../src/stores/auth-store.js';
import { useConnectionStore } from '../src/stores/connection-store.js';
import { useUiStore } from '../src/stores/ui-store.js';

const ORG_ID = '01950000-0000-7000-8000-000000000001';
const UNIT_ID = '01950000-0000-7000-8000-000000000010';

beforeAll(async () => {
  await i18n.loadNamespaces(['noc', 'org', 'platform']);
});
const EXP_ID = '01950000-0000-7000-8000-000000000020';

const ETAPA_1_ID = '01950000-0000-7000-8000-000000000101';
const ETAPA_2_ID = '01950000-0000-7000-8000-000000000102';
const DEST_1_ID = '01950000-0000-7000-8000-000000000201';
const DEST_2_ID = '01950000-0000-7000-8000-000000000202';
const FILA_P_ID = '01950000-0000-7000-8000-000000000301';
const FILA_G_ID = '01950000-0000-7000-8000-000000000302';
const FILA_X_ID = '01950000-0000-7000-8000-000000000303';
const MESA_1_ID = '01950000-0000-7000-8000-000000000401';
const MESA_2_ID = '01950000-0000-7000-8000-000000000402';
const MESA_3_ID = '01950000-0000-7000-8000-000000000403';
const MESA_4_ID = '01950000-0000-7000-8000-000000000404';
const MESA_5_ID = '01950000-0000-7000-8000-000000000405';

const BASE_NOW = '2026-12-13T14:00:00.000Z';

function makeEtapa(overrides: Partial<EtapaDto> & { id: string; nome: string; ordem: number }): EtapaDto {
  return {
    organizacao_id: ORG_ID,
    unidade_id: UNIT_ID,
    rotulo_mesa: overrides.ordem === 1 ? 'Guichê' : 'Consultório',
    meta_tma_minutos: null,
    ativo: true,
    criado_em: '2026-12-13T08:00:00.000Z',
    ...overrides,
  };
}

function makeDestino(overrides: Partial<DestinoDto> & { id: string; etapa_id: string; nome: string }): DestinoDto {
  return {
    organizacao_id: ORG_ID,
    unidade_id: UNIT_ID,
    sla_minutos: null,
    ativo: true,
    criado_em: '2026-12-13T08:00:00.000Z',
    ...overrides,
  };
}

function makeFila(overrides: Partial<FilaDto> & { id: string; nome: string; prefixo: string }): FilaDto {
  return {
    organizacao_id: ORG_ID,
    unidade_id: UNIT_ID,
    obrigatoria: false,
    peso: 1,
    sla_minutos: null,
    encaminha_por_padrao: true,
    descricao_curta: null,
    icone: 'users',
    cor_swatch: 'emerald',
    ativo: true,
    criado_em: '2026-12-13T08:00:00.000Z',
    ...overrides,
  };
}

function makeMesa(overrides: Partial<MesaDto> & { id: string; nome: string; etapa_id: string; destino_id: string }): MesaDto {
  return {
    organizacao_id: ORG_ID,
    unidade_id: UNIT_ID,
    status: 'aberta',
    atendente_atual_id: '01950000-0000-7000-8000-000000000501',
    atendente_atual_nome: 'Ana Paula',
    fila_ids: [FILA_P_ID, FILA_G_ID, FILA_X_ID],
    pin_tentativas_falhas: 0,
    pin_bloqueada_ate: null,
    ativo: true,
    criado_em: '2026-12-13T08:00:00.000Z',
    atualizado_em: BASE_NOW,
    ...overrides,
  };
}

function makePassagem(
  overrides: Partial<PassagemDto> & {
    id: string;
    codigo: string;
    fila_id: string;
    etapa_id: string;
    destino_id: string;
    estado: PassagemDto['estado'];
  },
): PassagemDto {
  return {
    organizacao_id: ORG_ID,
    unidade_id: UNIT_ID,
    expediente_id: EXP_ID,
    senha_id: `01950000-0000-7000-8000-${overrides.id.slice(-12)}`,
    peso_herdado: 1,
    ordem: 1,
    mesa_id: null,
    atendente_id: null,
    sla_minutos_aplicado: null,
    estourou_sla: null,
    entrada_em: '2026-12-13T13:30:00.000Z',
    chamada_em: null,
    finalizada_em: null,
    total_chamadas: 0,
    ultima_chamada_em: null,
    ...overrides,
  };
}

function buildMultiStageSnapshot(): NocStreamSnapshot {
  const etapas: EtapaDto[] = [
    makeEtapa({ id: ETAPA_1_ID, nome: 'Recepção', ordem: 1, rotulo_mesa: 'Guichê', meta_tma_minutos: 5 }),
    makeEtapa({ id: ETAPA_2_ID, nome: 'Consultório', ordem: 2, rotulo_mesa: 'Consultório', meta_tma_minutos: 15 }),
  ];

  const destinos: DestinoDto[] = [
    makeDestino({ id: DEST_1_ID, etapa_id: ETAPA_1_ID, nome: 'Recepção Geral', sla_minutos: null }),
    makeDestino({ id: DEST_2_ID, etapa_id: ETAPA_2_ID, nome: 'Cardiologia', sla_minutos: 20 }),
  ];

  const filas: FilaDto[] = [
    makeFila({ id: FILA_P_ID, nome: 'Prioridade 60+', prefixo: 'P', obrigatoria: true, peso: 2, sla_minutos: 10, cor_swatch: 'cobalt' }),
    makeFila({ id: FILA_G_ID, nome: 'Atendimento Geral', prefixo: 'G', obrigatoria: true, peso: 1, sla_minutos: null, cor_swatch: 'emerald' }),
    makeFila({ id: FILA_X_ID, nome: 'Exames Especiais', prefixo: 'X', obrigatoria: false, peso: 2, sla_minutos: 15, cor_swatch: 'violet' }),
  ];

  const mesas: MesaDto[] = [
    makeMesa({ id: MESA_1_ID, nome: 'Guichê 01', etapa_id: ETAPA_1_ID, destino_id: DEST_1_ID, status: 'aberta' }),
    makeMesa({ id: MESA_2_ID, nome: 'Guichê 02', etapa_id: ETAPA_1_ID, destino_id: DEST_1_ID, status: 'aberta' }),
    makeMesa({ id: MESA_3_ID, nome: 'Guichê 03', etapa_id: ETAPA_1_ID, destino_id: DEST_1_ID, status: 'pausa', atendente_atual_id: null, atendente_atual_nome: null }),
    makeMesa({ id: MESA_4_ID, nome: 'Consultório 01', etapa_id: ETAPA_2_ID, destino_id: DEST_2_ID, status: 'aberta', fila_ids: [] }),
    makeMesa({ id: MESA_5_ID, nome: 'Consultório 02', etapa_id: ETAPA_2_ID, destino_id: DEST_2_ID, status: 'fechada', atendente_atual_id: null, atendente_atual_nome: null, fila_ids: [] }),
  ];

  const passagens: PassagemDto[] = [
    // Etapa 1 waiting: P-001 exceeded 10m SLA (entered 13:45, now 14:00 = 15m)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001001',
      codigo: 'P-001',
      peso_herdado: 2,
      fila_id: FILA_P_ID,
      etapa_id: ETAPA_1_ID,
      destino_id: DEST_1_ID,
      estado: 'esperando',
      entrada_em: '2026-12-13T13:45:00.000Z',
    }),
    // Etapa 1 waiting: G-002 has sla_minutos = null (entered 13:10 -> 50m wait, NOT SLA blown)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001002',
      codigo: 'G-002',
      peso_herdado: 1,
      fila_id: FILA_G_ID,
      etapa_id: ETAPA_1_ID,
      destino_id: DEST_1_ID,
      estado: 'esperando',
      entrada_em: '2026-12-13T13:10:00.000Z',
    }),
    // Etapa 1 active on Guichê 01 (called at 13:59:58 -> within 5s Chamando window!)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001003',
      codigo: 'X-001',
      peso_herdado: 2,
      fila_id: FILA_X_ID,
      etapa_id: ETAPA_1_ID,
      destino_id: DEST_1_ID,
      estado: 'em_atendimento',
      mesa_id: MESA_1_ID,
      entrada_em: '2026-12-13T13:50:00.000Z',
      chamada_em: '2026-12-13T13:59:58.000Z',
      ultima_chamada_em: '2026-12-13T13:59:58.000Z',
      total_chamadas: 1,
    }),
    // Etapa 1 completed on Guichê 01: 4m (240s <= 5m meta)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001004',
      codigo: 'G-001',
      fila_id: FILA_G_ID,
      etapa_id: ETAPA_1_ID,
      destino_id: DEST_1_ID,
      estado: 'concluida',
      mesa_id: MESA_1_ID,
      entrada_em: '2026-12-13T12:00:00.000Z',
      chamada_em: '2026-12-13T12:05:00.000Z',
      finalizada_em: '2026-12-13T12:09:00.000Z',
      total_chamadas: 1,
    }),
    // Etapa 1 completed on Guichê 02: 8m (480s > 5m meta -> TMA alert!)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001005',
      codigo: 'P-000',
      fila_id: FILA_P_ID,
      etapa_id: ETAPA_1_ID,
      destino_id: DEST_1_ID,
      estado: 'concluida',
      mesa_id: MESA_2_ID,
      entrada_em: '2026-12-13T12:10:00.000Z',
      chamada_em: '2026-12-13T12:12:00.000Z',
      finalizada_em: '2026-12-13T12:20:00.000Z',
      total_chamadas: 1,
    }),
    // Etapa 1 skipped (counts in completion rate denominator)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001006',
      codigo: 'G-000',
      fila_id: FILA_G_ID,
      etapa_id: ETAPA_1_ID,
      destino_id: DEST_1_ID,
      estado: 'pulada',
      mesa_id: MESA_2_ID,
      entrada_em: '2026-12-13T12:30:00.000Z',
      chamada_em: '2026-12-13T12:32:00.000Z',
      finalizada_em: '2026-12-13T12:35:00.000Z',
      total_chamadas: 1,
    }),
    // Etapa 1 expirada (MUST be excluded from Taxa de Conclusão)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001007',
      codigo: 'G-999',
      fila_id: FILA_G_ID,
      etapa_id: ETAPA_1_ID,
      destino_id: DEST_1_ID,
      estado: 'expirada',
      entrada_em: '2026-12-13T11:00:00.000Z',
    }),
    // Etapa 2 waiting in Cardiologia (entered 13:35 -> 25m > 20m SLA)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001008',
      codigo: 'P-002',
      peso_herdado: 2,
      fila_id: FILA_P_ID,
      etapa_id: ETAPA_2_ID,
      destino_id: DEST_2_ID,
      ordem: 2,
      estado: 'esperando',
      entrada_em: '2026-12-13T13:35:00.000Z',
    }),
    // Etapa 2 active on Consultório 01 (called 2m ago -> ocupada, not chamando)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001009',
      codigo: 'X-002',
      peso_herdado: 2,
      fila_id: FILA_X_ID,
      etapa_id: ETAPA_2_ID,
      destino_id: DEST_2_ID,
      ordem: 2,
      estado: 'em_atendimento',
      mesa_id: MESA_4_ID,
      entrada_em: '2026-12-13T13:50:00.000Z',
      chamada_em: '2026-12-13T13:58:00.000Z',
      ultima_chamada_em: '2026-12-13T13:58:00.000Z',
      total_chamadas: 1,
    }),
    // Etapa 2 completed on Consultório 01: 12m (720s <= 15m meta)
    makePassagem({
      id: '01950000-0000-7000-8000-000000001010',
      codigo: 'G-001',
      fila_id: FILA_G_ID,
      etapa_id: ETAPA_2_ID,
      destino_id: DEST_2_ID,
      ordem: 2,
      estado: 'concluida',
      mesa_id: MESA_4_ID,
      entrada_em: '2026-12-13T12:20:00.000Z',
      chamada_em: '2026-12-13T12:25:00.000Z',
      finalizada_em: '2026-12-13T12:37:00.000Z',
      total_chamadas: 1,
    }),
  ];

  const dispositivosStatus: DispositivoStatusDto[] = [
    {
      dispositivo_id: '01950000-0000-7000-8000-000000000901',
      tipo: 'totem',
      apelido: 'Totem Principal',
      online: true,
      ultimo_heartbeat_em: BASE_NOW,
    },
  ];

  return {
    mesas,
    filas,
    etapas,
    destinos,
    passagens_ativas: passagens.filter(
      (p) => p.estado === 'esperando' || p.estado === 'em_atendimento',
    ),
    passagens_expediente: passagens,
    kpis_expediente: {
      fila_agora: 3,
      acima_sla: 2,
      em_atendimento: 2,
      mesas_abertas: 3,
      mesas_pausa: 1,
      mesas_fechadas: 1,
      tma_segundos: 480,
      taxa_conclusao: 0.75,
    },
    series_horarias: [],
    dispositivos_status: dispositivosStatus,
    alertas_ativos: [
      {
        id: 'sla_estourado:p-1',
        tipo: 'sla_estourado',
        titulo: 'SLA excedido: P-001',
        detalhe: 'Excedeu 10 min',
        recurso_id: '01950000-0000-7000-8000-000000001001',
        criado_em: BASE_NOW,
      },
    ],
    last_seq: 10,
    server_now: BASE_NOW,
  };
}

describe('Seam 1: NOC state, scoped KPIs, strict SLA vs TMA, and 4/5-col flow projection', () => {
  it('computes scoped KPIs across all stages and per-etapa, excluding expirada from completion rate', () => {
    const state = applyNocSnapshot(createInitialNocState(), buildMultiStageSnapshot());
    const nowMs = Date.parse(BASE_NOW);

    // All stages: 3 waiting (P-001 SLA blown, G-002 null SLA ignored, P-002 SLA blown) => acimaSla = 2
    const allKpis = selectNocScopedKpis(state, 'all', nowMs);
    expect(allKpis.filaAgora).toBe(3);
    expect(allKpis.acimaSla).toBe(2);
    expect(allKpis.emAtendimento).toBe(2);
    expect(allKpis.mesasAbertas).toBe(3);
    expect(allKpis.mesasPausa).toBe(1);
    expect(allKpis.mesasFechadas).toBe(1);
    // Completed: 240s, 480s, 720s -> avg 480s; Rate: 3 / (3 + 1) = 0.75 (expirada ignored)
    expect(allKpis.tmaSegundos).toBe(480);
    expect(allKpis.taxaConclusao).toBe(0.75);

    // Etapa 1 (Recepção): 2 waiting (1 SLA blown), 1 active, 2 open mesas, avg (240+480)/2 = 360s, rate 2/3
    const e1Kpis = selectNocScopedKpis(state, ETAPA_1_ID, nowMs);
    expect(e1Kpis.filaAgora).toBe(2);
    expect(e1Kpis.acimaSla).toBe(1);
    expect(e1Kpis.emAtendimento).toBe(1);
    expect(e1Kpis.mesasAbertas).toBe(2);
    expect(e1Kpis.mesasPausa).toBe(1);
    expect(e1Kpis.mesasFechadas).toBe(0);
    expect(e1Kpis.tmaSegundos).toBe(360);
    expect(e1Kpis.taxaConclusao).toBeCloseTo(2 / 3, 5);
    expect(e1Kpis.metaTmaMinutos).toBe(5);

    // Etapa 2 (Consultório): 1 waiting (1 SLA blown), 1 active, 1 open mesa, 1 closed, avg 720s, rate 1/1
    const e2Kpis = selectNocScopedKpis(state, ETAPA_2_ID, nowMs);
    expect(e2Kpis.filaAgora).toBe(1);
    expect(e2Kpis.acimaSla).toBe(1);
    expect(e2Kpis.emAtendimento).toBe(1);
    expect(e2Kpis.mesasAbertas).toBe(1);
    expect(e2Kpis.mesasFechadas).toBe(1);
    expect(e2Kpis.tmaSegundos).toBe(720);
    expect(e2Kpis.taxaConclusao).toBe(1);
    expect(e2Kpis.metaTmaMinutos).toBe(15);
  });

  it('builds 5 columns for Multi-Etapa (all) and 4 columns when filtered to a single Etapa, strictly separating SLA and TMA', () => {
    const state = applyNocSnapshot(createInitialNocState(), buildMultiStageSnapshot());
    const nowMs = Date.parse(BASE_NOW);

    const multiGraph = buildNocFlowGraph(state, 'all', nowMs);
    expect(multiGraph.columnCount).toBe(5);

    const filaP = multiGraph.nodes.find((n) => n.id === `fila:${FILA_P_ID}`);
    const filaG = multiGraph.nodes.find((n) => n.id === `fila:${FILA_G_ID}`);
    const destCardio = multiGraph.nodes.find((n) => n.id === `destino:${DEST_2_ID}`);
    expect(filaP?.slaAlert).toBe(true);
    expect(filaG?.slaAlert).toBe(false); // sla_minutos: null never alerts
    expect(destCardio?.slaAlert).toBe(true);

    // 5 Mesa visual states + TMA alert strictly from meta_tma_minutos
    const mesa1 = multiGraph.nodes.find((n) => n.id === `mesa:${MESA_1_ID}`);
    const mesa2 = multiGraph.nodes.find((n) => n.id === `mesa:${MESA_2_ID}`);
    const mesa3 = multiGraph.nodes.find((n) => n.id === `mesa:${MESA_3_ID}`);
    const mesa4 = multiGraph.nodes.find((n) => n.id === `mesa:${MESA_4_ID}`);
    const mesa5 = multiGraph.nodes.find((n) => n.id === `mesa:${MESA_5_ID}`);

    expect(mesa1?.mesaVisualState).toBe('chamando'); // within 5s window
    expect(mesa1?.tmaAlert).toBe(false); // 4m <= 5m meta
    expect(mesa2?.mesaVisualState).toBe('aberta_livre');
    expect(mesa2?.tmaAlert).toBe(true); // 8m > 5m meta
    expect(mesa3?.mesaVisualState).toBe('pausa');
    expect(mesa4?.mesaVisualState).toBe('ocupada');
    expect(mesa4?.tmaAlert).toBe(false); // 12m <= 15m meta
    expect(mesa5?.mesaVisualState).toBe('fechada');

    // After 5s window elapses, Guichê 01 transitions from 'chamando' to 'ocupada'
    const laterGraph = buildNocFlowGraph(state, 'all', nowMs + NOC_CHAMANDO_WINDOW_MS);
    expect(laterGraph.nodes.find((n) => n.id === `mesa:${MESA_1_ID}`)?.mesaVisualState).toBe('ocupada');

    // Filtering by Etapa 1 or Etapa 2 switches SVG to 4 columns
    expect(buildNocFlowGraph(state, ETAPA_1_ID, nowMs).columnCount).toBe(4);
    const e2Graph = buildNocFlowGraph(state, ETAPA_2_ID, nowMs);
    expect(e2Graph.columnCount).toBe(4);
    expect(e2Graph.nodes.some((n) => n.kind === 'destino' && n.id === `destino:${DEST_2_ID}`)).toBe(true);

    // 5-col graph includes Etapa 1 -> Desfecho edges when Etapa 1 has completions and avoids backward same-column paths
    expect(
      multiGraph.edges.some(
        (e) => e.fromId === `mesa:${MESA_1_ID}` && e.toId === 'desfecho:concluidas',
      ),
    ).toBe(true);
    const sameColEdge = multiGraph.edges.find(
      (e) => e.fromId === `destino:${DEST_2_ID}` && e.toId === `mesa:${MESA_4_ID}`,
    );
    expect(sameColEdge).toBeDefined();
    const destNode = multiGraph.nodes.find((n) => n.id === `destino:${DEST_2_ID}`)!;
    expect(sameColEdge!.path.startsWith(`M ${destNode.x} `)).toBe(true);
  });

  it('filters charts synchronously by Etapa, omits Ocioso slice, and never uses SLA in TMA by Mesa', () => {
    const state = applyNocSnapshot(createInitialNocState(), buildMultiStageSnapshot());

    const hourlyAll = selectNocHourlySeries(state, 'all');
    expect(hourlyAll.map((h) => h.hora)).toEqual(['11:00', '12:00', '13:00']);

    const distAll = selectNocFilaDistribution(state, 'all');
    expect(distAll.some((s) => s.nome.toLowerCase().includes('ocioso'))).toBe(false);
    expect(distAll.map((s) => s.prefixo).sort()).toEqual(['G', 'P', 'X']);

    const tmaE1 = selectNocTmaByMesa(state, ETAPA_1_ID);
    expect(tmaE1.metaTmaMinutos).toBe(5);
    expect(tmaE1.items.find((i) => i.mesaId === MESA_2_ID)?.acimaMeta).toBe(true);
    expect(tmaE1.items.find((i) => i.mesaId === MESA_1_ID)?.acimaMeta).toBe(false);
  });

  it('surfaces only real incident alerts (offline device > 45s or locked PIN) and ignores sla_estourado in header bar', () => {
    let state = applyNocSnapshot(createInitialNocState(), buildMultiStageSnapshot());
    const nowMs = Date.parse(BASE_NOW);

    // sla_estourado in snapshot must NOT appear in header incident bar
    expect(selectNocHeaderIncidents(state, nowMs)).toEqual([]);

    state = applyNocEvent(state, {
      type: 'device_status_changed',
      seq: 11,
      server_now: BASE_NOW,
      data: {
        dispositivo_id: '01950000-0000-7000-8000-000000000901',
        tipo: 'totem',
        apelido: 'Totem Principal',
        online: false,
        ultimo_heartbeat_em: '2026-12-13T13:58:00.000Z',
      },
    });
    state = applyNocEvent(state, {
      type: 'pin_lockout_changed',
      seq: 12,
      server_now: BASE_NOW,
      data: {
        mesa_id: MESA_2_ID,
        pin_bloqueada_ate: '2026-12-13T14:05:00.000Z',
      },
    });

    const incidents = selectNocHeaderIncidents(state, nowMs);
    expect(incidents.map((i) => i.tipo).sort()).toEqual([
      'dispositivo_offline',
      'mesa_pin_travada',
    ]);
  });
});

describe('Seam 2: NocFlowSvg (read-only popover, 5 desk states, reduced motion)', () => {
  afterEach(() => {
    cleanup();
    useUiStore.setState({ reducedMotion: false });
  });

  it('renders 5-column SVG, opens strictly read-only popover on node click, and honors reducedMotion', () => {
    const state = applyNocSnapshot(createInitialNocState(), buildMultiStageSnapshot());
    const graph = buildNocFlowGraph(state, 'all', Date.parse(BASE_NOW));

    const { container, rerender } = render(<NocFlowSvg graph={graph} />);
    const svg = screen.getByTestId('noc-flow-svg');
    expect(svg).toHaveAttribute('data-flow-columns', '5');
    expect(container.querySelectorAll('animateMotion').length).toBeGreaterThan(0);

    const filaPNode = container.querySelector(`[data-node-id="fila:${FILA_P_ID}"]`)!;
    expect(filaPNode).toHaveAttribute('data-sla-alert', 'true');

    const mesa1Node = container.querySelector(`[data-node-id="mesa:${MESA_1_ID}"]`)!;
    expect(mesa1Node).toHaveAttribute('data-mesa-visual-state', 'chamando');
    expect(mesa1Node).toHaveAttribute('data-tma-alert', 'false');

    const mesa2Node = container.querySelector(`[data-node-id="mesa:${MESA_2_ID}"]`)!;
    expect(mesa2Node).toHaveAttribute('data-tma-alert', 'true');

    // Click opens strictly read-only inspection popover
    fireEvent.click(mesa1Node);
    const popover = screen.getByTestId('noc-node-popover');
    expect(popover).toHaveTextContent('Guichê 01');
    expect(popover).toHaveTextContent('X-001');
    expect(popover.querySelectorAll('button')).toHaveLength(1);
    expect(
      screen.queryByRole('button', {
        name: /Chamar próxima|Chamar de novo|Pular esta|Forçar pausa|Destravar PIN|Concluir e encaminhar/i,
      }),
    ).toBeNull();

    // Reduced motion removes animated SVG particles
    useUiStore.setState({ reducedMotion: true });
    rerender(<NocFlowSvg graph={graph} />);
    expect(container.querySelectorAll('animateMotion')).toHaveLength(0);
  });
});

describe('Seam 3: NocCharts (3 Recharts panels, Dark AAA swatches, TMA meta without SLA)', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders 3 real Recharts SVGs with dynamic hours, custom queue without Ocioso, and TMA meta without SLA', () => {
    const state = applyNocSnapshot(createInitialNocState(), buildMultiStageSnapshot());
    const hourly = selectNocHourlySeries(state, 'all');
    const dist = selectNocFilaDistribution(state, 'all');
    const tmaE1 = selectNocTmaByMesa(state, ETAPA_1_ID);

    const { container } = render(
      <NocCharts
        hourlySeries={hourly}
        filaDistribution={dist}
        tmaByMesa={tmaE1}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Entradas vs. concluídos por hora' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Distribuição por filas' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'TMA por mesa' })).toBeInTheDocument();

    // 3 Recharts SVG surfaces
    expect(container.querySelectorAll('.recharts-wrapper').length).toBe(3);

    // Dynamic Expediente hours & zero "Ocioso"
    expect(container.textContent).toContain('11:00');
    expect(container.textContent).toContain('13:00');
    expect(container.textContent).toContain('Exames Especiais');
    expect(container.textContent).not.toMatch(/Ocioso/i);

    // TMA panel shows Meta TMA (5 min) and Média, never Fila SLA (10 min / 15 min)
    const tmaPanel = screen.getByTestId('noc-chart-tma');
    expect(tmaPanel).toHaveTextContent('Meta TMA: 5 min');
    expect(tmaPanel).toHaveTextContent('Média da etapa: 6m');
    expect(tmaPanel).not.toHaveTextContent('10 min');
    expect(tmaPanel).not.toHaveTextContent('15 min');
  });
});

interface MockNocTransportHandle {
  transport: QueueTransport;
  connectedUnidades: string[];
  emitEvent: (ev: NocStreamEvent) => void;
  emitSnapshot: (snap: NocStreamSnapshot) => void;
}

function createMockNocTransport(initialSnapshot: NocStreamSnapshot): MockNocTransportHandle {
  let activeHandlers: StreamHandlers<'noc'> | null = null;
  const connectedUnidades: string[] = [];

  const transport = {
    connect<K extends SseStreamName>(
      stream: K,
      params: StreamParamsMap[K],
      handlers: StreamHandlers<K>,
    ): StreamSubscription {
      if (stream === 'noc') {
        const nocParams = params as StreamParamsMap['noc'];
        connectedUnidades.push(nocParams.unidade_id);
        activeHandlers = handlers as StreamHandlers<'noc'>;
        activeHandlers.onSnapshot(initialSnapshot);
      }
      return { close: () => {} };
    },
    startDeviceHeartbeat: () => {},
    dispose: () => {},
  } as unknown as QueueTransport;

  return {
    transport,
    connectedUnidades,
    emitEvent: (ev) => activeHandlers?.onEvent(ev),
    emitSnapshot: (snap) => activeHandlers?.onSnapshot(snap),
  };
}

function makeUnidade(id: string, nome: string): UnidadeDto {
  return {
    id,
    organizacao_id: ORG_ID,
    nome,
    slug: nome.toLowerCase().replace(/\s+/g, '-'),
    timezone: 'UTC',
    hora_virada_expediente: '00:00',
    recepcao_aberta: true,
    horario_funcionamento: '08h às 18h',
    template_nicho: 'saude',
    modo_multi_etapa: true,
    dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
    voz_sintetizada: true,
    fonte_extra_grande_padrao: false,
    impressao_termica: false,
    midia_tv: false,
    video_propaganda_url: null,
    modo_privacidade_lgpd: true,
    criado_em: BASE_NOW,
    atualizado_em: BASE_NOW,
  };
}

function makeUsuario(papel: UsuarioDto['papel'], unidadeIds: string[]): UsuarioDto {
  return {
    id: '01950000-0000-7000-8000-000000000701',
    organizacao_id: ORG_ID,
    nome: 'Admin NOC',
    email: 'admin@qflow.com.br',
    papel,
    ativo: true,
    unidade_ids: unidadeIds,
    criado_em: BASE_NOW,
    atualizado_em: BASE_NOW,
  };
}

function makeDispositivo(tipo: DispositivoPareadoDto['tipo']): DispositivoPareadoDto {
  return {
    id: '01950000-0000-7000-8000-000000000801',
    organizacao_id: ORG_ID,
    unidade_id: UNIT_ID,
    tipo,
    apelido: 'Painel NOC Coordenação',
    mesa_padrao_id: null,
    escopos: [],
    ultimo_heartbeat_em: BASE_NOW,
    revogado_em: null,
    criado_em: BASE_NOW,
    organizacao_slug: 'clinica-teste',
    organizacao_nome: 'Clínica Teste',
    unidade_slug: 'unidade-centro',
    unidade_nome: 'Unidade Centro',
  };
}

describe('Seam 4: NocView & /noc route (polarity lock, synchronized Etapa filter, incidents, access)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(BASE_NOW));
    useUiStore.setState({
      textScaleXl: { totem: true, celular: true, mesa: true },
      tvThemePreference: 'light',
      adminThemePreference: 'light',
      reducedMotion: false,
    });
    useConnectionStore.getState().reset();
    useAuthStore.getState().clearHumanSession();
    useAuthStore.getState().clearPairedDevice();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('locks NOC to dark polarity, resists Fonte Extra Grande, and filters KPIs, SVG (5->4 cols), and charts synchronously by Etapa', () => {
    const mock = createMockNocTransport(buildMultiStageSnapshot());

    render(
      <NocView
        transport={mock.transport}
        unidadeId={UNIT_ID}
        isRoot
      />,
    );

    const surfaceEl = document.querySelector('[data-surface="noc"]')!;
    expect(surfaceEl).toHaveAttribute('data-theme', 'dark');
    expect(surfaceEl).toHaveAttribute('data-assistive-surface', 'false');
    expect(surfaceEl).toHaveAttribute('data-text-scale', 'default');
    expect(screen.queryByRole('button', { name: /Fonte extra grande/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Modo claro|Modo escuro/i })).toBeNull();

    // Header alerts bar is hidden when only sla_estourado exists
    expect(screen.queryByTestId('noc-incidents-bar')).toBeNull();

    // Initial "Todas as etapas" KPIs & 5-column SVG
    expect(screen.getByTestId('noc-kpi-fila')).toHaveTextContent('3');
    expect(screen.getByTestId('noc-kpi-fila')).toHaveTextContent('2 acima do SLA');
    expect(screen.getByTestId('noc-kpi-atendimento')).toHaveTextContent('2 / 3 abertas');
    expect(screen.getByTestId('noc-kpi-tma')).toHaveTextContent('8m');
    expect(screen.getByTestId('noc-kpi-conclusao')).toHaveTextContent('75%');
    expect(screen.getByTestId('noc-flow-svg')).toHaveAttribute('data-flow-columns', '5');

    // Switch to Etapa 1 (Recepção) -> KPIs, SVG (4 cols), and TMA chart update together
    fireEvent.click(screen.getByRole('tab', { name: 'Recepção' }));
    expect(screen.getByTestId('noc-kpi-fila')).toHaveTextContent('2');
    expect(screen.getByTestId('noc-kpi-fila')).toHaveTextContent('1 acima do SLA');
    expect(screen.getByTestId('noc-kpi-atendimento')).toHaveTextContent('1 / 2 abertas');
    expect(screen.getByTestId('noc-kpi-tma')).toHaveTextContent('6m');
    expect(screen.getByTestId('noc-kpi-conclusao')).toHaveTextContent('67%');
    expect(screen.getByTestId('noc-flow-svg')).toHaveAttribute('data-flow-columns', '4');
    expect(screen.getByTestId('noc-chart-tma')).toHaveTextContent('Meta TMA: 5 min');

    // Switch to Etapa 2 (Consultório) -> KPIs, SVG (4 cols with Destinos), and TMA chart update
    fireEvent.click(screen.getByRole('tab', { name: 'Consultório' }));
    expect(screen.getByTestId('noc-kpi-fila')).toHaveTextContent('1');
    expect(screen.getByTestId('noc-kpi-atendimento')).toHaveTextContent('1 / 1 abertas');
    expect(screen.getByTestId('noc-kpi-tma')).toHaveTextContent('12m');
    expect(screen.getByTestId('noc-kpi-conclusao')).toHaveTextContent('100%');
    expect(screen.getByTestId('noc-flow-svg')).toHaveAttribute('data-flow-columns', '4');
    expect(screen.getByTestId('noc-chart-tma')).toHaveTextContent('Meta TMA: 15 min');

    // Emit real incident alerts (device offline + PIN lock) -> incident bar renders read-only
    act(() => {
      mock.emitEvent({
        type: 'device_status_changed',
        seq: 11,
        server_now: BASE_NOW,
        data: {
          dispositivo_id: '01950000-0000-7000-8000-000000000901',
          tipo: 'totem',
          apelido: 'Totem Principal',
          online: false,
          ultimo_heartbeat_em: '2026-12-13T13:58:00.000Z',
        },
      });
      mock.emitEvent({
        type: 'pin_lockout_changed',
        seq: 12,
        server_now: BASE_NOW,
        data: {
          mesa_id: MESA_2_ID,
          pin_bloqueada_ate: '2026-12-13T14:05:00.000Z',
        },
      });
    });

    const incidentsBar = screen.getByTestId('noc-incidents-bar');
    expect(incidentsBar).toHaveTextContent('Dispositivo offline: Totem Principal');
    expect(incidentsBar).toHaveTextContent('PIN bloqueado: Guichê 02');
    expect(incidentsBar.querySelectorAll('button')).toHaveLength(0);
  });

  it('provides unit selector for multi-unit org_admin, hides it for paired noc device, and enforces /noc route access', () => {
    const unit2Id = '01950000-0000-7000-8000-000000000099';
    const unidades = [makeUnidade(UNIT_ID, 'Unidade Centro'), makeUnidade(unit2Id, 'Unidade Sul')];
    const mock = createMockNocTransport(buildMultiStageSnapshot());

    const onSelectUnidade = vi.fn();
    const { rerender } = render(
      <NocView
        transport={mock.transport}
        unidadeId={UNIT_ID}
        unidades={unidades}
        onSelectUnidade={onSelectUnidade}
        isRoot
      />,
    );

    const select = screen.getByLabelText('Selecionar unidade');
    fireEvent.change(select, { target: { value: unit2Id } });
    expect(onSelectUnidade).toHaveBeenCalledWith(unit2Id);

    // Paired noc device must NOT see unit selector
    rerender(
      <NocView
        transport={mock.transport}
        unidadeId={UNIT_ID}
        unidades={unidades}
        isReadOnlyDevice
        isRoot
      />,
    );
    expect(screen.queryByLabelText('Selecionar unidade')).toBeNull();
  });

  it('redirects unauthorized roles away from /noc, allows org_admin/unit_admin, and redirects paired noc device on device_revoked', async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes('/stream/noc')) {
        const snapshotPayload = JSON.stringify(buildMultiStageSnapshot());
        const sseBody = `event: snapshot\ndata: ${snapshotPayload}\n\n`;
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(sseBody));
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return new Response(JSON.stringify({ data: {}, server_now: BASE_NOW }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const org = {
      id: ORG_ID,
      nome: 'Clínica Teste',
      slug: 'clinica-teste',
    };

    // 1. Human attendant -> blocked from /noc without connecting to /stream/noc
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-att',
      usuario: makeUsuario('attendant', [UNIT_ID]),
      organizacao: org,
      unidades: [makeUnidade(UNIT_ID, 'Unidade Centro')],
    });
    const { unmount } = render(
      <MemoryRouter initialEntries={['/noc']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole('heading', { name: 'NOC gerencial' })).toBeNull();
    unmount();

    // 2. Multi-unit org_admin -> /noc shows explicit Unit selector, navigates canonically, and switches unit stream
    const unit2Id = '01950000-0000-7000-8000-000000000099';
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-org',
      usuario: makeUsuario('org_admin', [UNIT_ID, unit2Id]),
      organizacao: org,
      unidades: [makeUnidade(UNIT_ID, 'Unidade Centro'), makeUnidade(unit2Id, 'Unidade Sul')],
    });
    const { unmount: unmountOrg } = render(
      <MemoryRouter initialEntries={['/noc']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      screen.getByRole('heading', { name: /Escolha a Unidade para abrir o NOC Gerencial/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Unidade Centro/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('heading', { name: 'NOC gerencial' })).toBeInTheDocument();
    const unitSelect = screen.getByLabelText('Selecionar unidade');
    await act(async () => {
      fireEvent.change(unitSelect, { target: { value: unit2Id } });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(requestedUrls.some((u) => u.includes(`/unidades/${UNIT_ID}/stream/noc`))).toBe(true);
    expect(requestedUrls.some((u) => u.includes(`/unidades/${unit2Id}/stream/noc`))).toBe(true);
    unmountOrg();

    // 3. Single-unit unit_admin -> enters /o/:orgSlug/u/:unitSlug/noc without unit selector
    useAuthStore.getState().setHumanSession({
      accessToken: 'jwt-unit',
      usuario: makeUsuario('unit_admin', [UNIT_ID]),
      organizacao: org,
      unidades: [makeUnidade(UNIT_ID, 'Unidade Centro')],
    });
    const { unmount: unmountUnit } = render(
      <MemoryRouter initialEntries={['/noc']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('heading', { name: 'NOC gerencial' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Selecionar unidade')).toBeNull();
    unmountUnit();

    // 4. Paired tv device -> blocked from /noc
    useAuthStore.getState().clearHumanSession();
    useAuthStore.getState().setPairedDevice(makeDispositivo('tv'));
    const { unmount: unmount2 } = render(
      <MemoryRouter initialEntries={['/noc']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole('heading', { name: 'NOC gerencial' })).toBeNull();
    unmount2();

    // 5. Paired noc device -> enters canonical /noc and redirects to /parear?revoked=1 on revocation
    useAuthStore.getState().setPairedDevice(makeDispositivo('noc'));
    render(
      <MemoryRouter initialEntries={['/noc']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('heading', { name: 'NOC gerencial' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Selecionar unidade')).toBeNull();

    act(() => {
      useConnectionStore.getState().markRevoked('01950000-0000-7000-8000-000000000801');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole('heading', { name: 'NOC gerencial' })).toBeNull();
  });
});
