import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  calcularPosicaoSenha,
  obterEscopoSwrr,
  projetarProximosNaFila,
  selecionarProximaPassagem,
  type Destino,
  type Etapa,
  type Fila,
  type Passagem,
  type Senha,
  type UnidadeOperacionalState,
} from '../src/index.js';

const BASE_TIME = Date.parse('2026-12-10T12:00:00.000Z');
const isoAt = (offsetMinutes: number): string =>
  new Date(BASE_TIME + offsetMinutes * 60_000).toISOString();

const etapa1: Etapa = {
  id: 'et-1',
  unidade_id: 'u-1',
  nome: 'Recepcao',
  ordem: 1,
  rotulo_mesa: 'Guiche',
  meta_tma_minutos: 4,
  ativo: true,
};

const etapa2: Etapa = {
  id: 'et-2',
  unidade_id: 'u-1',
  nome: 'Atendimento Clinico',
  ordem: 2,
  rotulo_mesa: 'Consultorio',
  meta_tma_minutos: 15,
  ativo: true,
};

const destino1: Destino = {
  id: 'dest-1',
  unidade_id: 'u-1',
  etapa_id: 'et-1',
  nome: 'Recepcao Principal',
  sla_minutos: 10,
  ativo: true,
};

const destino2: Destino = {
  id: 'dest-2',
  unidade_id: 'u-1',
  etapa_id: 'et-2',
  nome: 'Consultorio 1',
  sla_minutos: 15,
  ativo: true,
};

const filaE: Fila = {
  id: 'f-e',
  unidade_id: 'u-1',
  nome: 'Especial 80+',
  prefixo: 'E',
  obrigatoria: true,
  peso: 3,
  sla_minutos: 10,
  encaminha_por_padrao: true,
  descricao_curta: null,
  icone: 'HeartHandshake',
  cor_swatch: 'crimson',
  ativo: true,
};

const filaP: Fila = {
  id: 'f-p',
  unidade_id: 'u-1',
  nome: 'Prioridade Legal',
  prefixo: 'P',
  obrigatoria: true,
  peso: 2,
  sla_minutos: 15,
  encaminha_por_padrao: true,
  descricao_curta: null,
  icone: 'Accessibility',
  cor_swatch: 'cobalt',
  ativo: true,
};

const filaG: Fila = {
  id: 'f-g',
  unidade_id: 'u-1',
  nome: 'Atendimento Geral',
  prefixo: 'G',
  obrigatoria: false,
  peso: 1,
  sla_minutos: 25,
  encaminha_por_padrao: true,
  descricao_curta: null,
  icone: 'Users',
  cor_swatch: 'emerald',
  ativo: true,
};

function makePair(
  idx: number,
  fila: Fila,
  entradaOffsetMin: number,
  etapa: Etapa = etapa1,
  destino: Destino = destino1,
): { senha: Senha; passagem: Passagem } {
  const senha: Senha = {
    id: `s-${idx}`,
    unidade_id: 'u-1',
    expediente_id: 'exp-1',
    fila_id: fila.id,
    codigo: `${fila.prefixo}-${String(idx).padStart(3, '0')}`,
    numero_sequencial: idx,
    peso_herdado: fila.peso,
    emitida_em: isoAt(entradaOffsetMin),
  };
  const passagem: Passagem = {
    id: `p-${idx}`,
    unidade_id: 'u-1',
    expediente_id: 'exp-1',
    senha_id: senha.id,
    fila_id: fila.id,
    etapa_id: etapa.id,
    destino_id: destino.id,
    ordem: etapa.ordem,
    estado: 'esperando',
    mesa_id: null,
    atendente_id: null,
    sla_minutos_aplicado: null,
    estourou_sla: null,
    entrada_em: isoAt(entradaOffsetMin),
    chamada_em: null,
    finalizada_em: null,
    total_chamadas: 0,
    ultima_chamada_em: null,
  };
  return { senha, passagem };
}

describe('SWRR compartilhado sem divida e balde de urgencia SLA', () => {
  it('usa escopo unidade na Etapa 1 e destino nas Etapas 2+', () => {
    const baseState = { unidade_id: 'u-1' } as UnidadeOperacionalState;
    expect(obterEscopoSwrr(baseState, { destino_id: 'dest-1' }, etapa1)).toEqual({
      escopo_tipo: 'unidade',
      escopo_id: 'u-1',
    });

    expect(obterEscopoSwrr(baseState, { destino_id: 'dest-2' }, etapa2)).toEqual({
      escopo_tipo: 'destino',
      escopo_id: 'dest-2',
    });
  });

  it('distribui 6 chamadas exatas na proporcao 3:2:1 sem acumular divida', () => {
    const pairs = [
      makePair(1, filaE, 0),
      makePair(2, filaE, 1),
      makePair(3, filaE, 2),
      makePair(4, filaE, 3),
      makePair(5, filaP, 0),
      makePair(6, filaP, 1),
      makePair(7, filaP, 2),
      makePair(8, filaG, 0),
      makePair(9, filaG, 1),
    ];

    const senhasById = new Map(pairs.map((p) => [p.senha.id, p.senha]));
    const filasById = new Map([filaE, filaP, filaG].map((f) => [f.id, f]));
    let candidatos = pairs.map((p) => p.passagem);
    let saldos: Record<string, number> = {};
    const ordemPrefixos: string[] = [];

    for (let i = 0; i < 6; i += 1) {
      const sel = selecionarProximaPassagem({
        candidatos,
        senhasById,
        filasById,
        etapa: etapa1,
        destino: destino1,
        saldosAtuais: saldos,
        server_now: isoAt(5),
      });
      expect(sel).not.toBeNull();
      ordemPrefixos.push(filasById.get(sel!.passagem.fila_id)!.prefixo);
      saldos = sel!.novos_saldos;
      candidatos = candidatos.filter((c) => c.id !== sel!.passagem.id);
    }

    expect(ordemPrefixos).toEqual(['E', 'P', 'E', 'G', 'P', 'E']);
    expect(saldos).toEqual({ 'f-e': 0, 'f-p': 0, 'f-g': 0 });
  });

  it('nao acumula credito nem divida para filas vazias ou fora do filtro', () => {
    const pairs = [makePair(1, filaG, 0), makePair(2, filaG, 1)];
    const senhasById = new Map(pairs.map((p) => [p.senha.id, p.senha]));
    const filasById = new Map([filaE, filaP, filaG].map((f) => [f.id, f]));

    const sel = selecionarProximaPassagem({
      candidatos: pairs.map((p) => p.passagem),
      senhasById,
      filasById,
      etapa: etapa1,
      destino: destino1,
      saldosAtuais: { 'f-e': 1, 'f-p': -1 },
      server_now: isoAt(5),
    });

    expect(sel?.motivo).toBe('swrr');
    // Only f-g participated (weight 1 - totalWeight 1 = 0); f-e and f-p remained untouched
    expect(sel?.novos_saldos).toEqual({ 'f-e': 1, 'f-p': -1, 'f-g': 0 });
  });

  it('balde de urgencia SLA fura SWRR sem alterar saldos e respeita precedencia legal E > P > G', () => {
    // G waited 30 min (SLA 25 -> +5 min exceeded)
    // P waited 17 min (SLA 15 -> +2 min exceeded)
    // E waited 11 min (SLA 10 -> +1 min exceeded)
    // Legal precedence MUST pick E even though G exceeded SLA by more minutes!
    const g = makePair(1, filaG, 0);
    const p = makePair(2, filaP, 13);
    const e = makePair(3, filaE, 19);

    const senhasById = new Map([g, p, e].map((x) => [x.senha.id, x.senha]));
    const filasById = new Map([filaE, filaP, filaG].map((f) => [f.id, f]));
    const saldosOriginais = { 'f-e': -2, 'f-p': 1, 'f-g': 1 };

    const sel = selecionarProximaPassagem({
      candidatos: [g.passagem, p.passagem, e.passagem],
      senhasById,
      filasById,
      etapa: etapa1,
      destino: destino1,
      saldosAtuais: saldosOriginais,
      server_now: isoAt(30),
    });

    expect(sel?.motivo).toBe('sla_urgency');
    expect(sel?.estourou_sla).toBe(true);
    expect(sel?.sla_minutos_aplicado).toBe(10);
    expect(sel?.passagem.id).toBe(e.passagem.id);
    expect(sel?.novos_saldos).toEqual(saldosOriginais);
  });

  it('ignora filas com sla_minutos = null no balde de urgencia', () => {
    const filaSemSla: Fila = { ...filaG, id: 'f-sem-sla', prefixo: 'C', sla_minutos: null };
    const p = makePair(1, filaSemSla, 0);
    const senhasById = new Map([[p.senha.id, p.senha]]);
    const filasById = new Map([[filaSemSla.id, filaSemSla]]);

    const sel = selecionarProximaPassagem({
      candidatos: [p.passagem],
      senhasById,
      filasById,
      etapa: etapa1,
      destino: destino1,
      saldosAtuais: {},
      server_now: isoAt(600),
    });

    expect(sel?.motivo).toBe('swrr');
    expect(sel?.estourou_sla).toBe(false);
    expect(sel?.sla_minutos_aplicado).toBeNull();
  });

  it('projeta Proximos na fila e pessoas_a_frente consistentes com a execucao real', () => {
    const p1 = makePair(1, filaE, 0);
    const p2 = makePair(2, filaP, 1);
    const p3 = makePair(3, filaG, 2);
    const p4 = makePair(4, filaE, 3);

    const state: UnidadeOperacionalState = {
      unidade_id: 'u-1',
      recepcao_aberta: true,
      modo_multi_etapa: false,
      expediente: {
        id: 'exp-1',
        unidade_id: 'u-1',
        data_operacional: '2026-12-10',
        status: 'aberto',
        aberto_em: isoAt(0),
        encerrado_em: null,
        encerrado_por: null,
      },
      etapas: [etapa1],
      destinos: [destino1],
      filas: [filaE, filaP, filaG],
      mesas: [
        {
          id: 'm-1',
          unidade_id: 'u-1',
          etapa_id: 'et-1',
          destino_id: 'dest-1',
          nome: 'Guiche 1',
          status: 'aberta',
          atendente_atual_id: 'a-1',
          fila_ids: ['f-e', 'f-p', 'f-g'],
          ativo: true,
        },
      ],
      senhas: [p1.senha, p2.senha, p3.senha, p4.senha],
      passagens: [p1.passagem, p2.passagem, p3.passagem, p4.passagem],
      swrr_scopes: [{ escopo_tipo: 'unidade', escopo_id: 'u-1', saldos: {} }],
      contadores_por_fila: { 'f-e': 2, 'f-p': 1, 'f-g': 1 },
    };

    const proximos = projetarProximosNaFila(state, 'm-1', isoAt(4), 8);
    expect(proximos.map((x) => x.codigo)).toEqual(['E-001', 'P-002', 'E-004', 'G-003']);

    const posG = calcularPosicaoSenha(state, 's-3', isoAt(4));
    expect(posG).toEqual({
      passagem_id: 'p-3',
      estado: 'esperando',
      pessoas_a_frente: 3,
      tem_prioridade_maior: true,
    });

    const posE = calcularPosicaoSenha(state, 's-1', isoAt(4));
    expect(posE).toEqual({
      passagem_id: 'p-1',
      estado: 'esperando',
      pessoas_a_frente: 0,
      tem_prioridade_maior: false,
    });
  });

  it('garante invariante de precedencia legal e ausencia de divida sob 1.000+ sequencias (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 5 }),
        fc.array(
          fc.record({
            queueKind: fc.constantFrom<'E' | 'P' | 'G'>('E', 'P', 'G'),
            waitMinutes: fc.integer({ min: 0, max: 60 }),
          }),
          { minLength: 1, maxLength: 18 },
        ),
        (extraP, extraE, items) => {
          const wG = 1;
          const wP = wG + extraP;
          const wE = wP + extraE;
          const fE: Fila = { ...filaE, peso: wE, sla_minutos: 10 };
          const fP: Fila = { ...filaP, peso: wP, sla_minutos: 15 };
          const fG: Fila = { ...filaG, peso: wG, sla_minutos: 25 };
          const mapByKey = { E: fE, P: fP, G: fG } as const;
          const filasById = new Map([fE, fP, fG].map((f) => [f.id, f]));

          const serverNowMin = 70;
          const pairs = items.map((item, idx) =>
            makePair(idx + 1, mapByKey[item.queueKind], serverNowMin - item.waitMinutes),
          );
          const senhasById = new Map(pairs.map((p) => [p.senha.id, p.senha]));

          let candidatos = pairs.map((p) => p.passagem);
          let saldos: Record<string, number> = {};

          while (candidatos.length > 0) {
            const saldosSnapshot = { ...saldos };
            const sel = selecionarProximaPassagem({
              candidatos,
              senhasById,
              filasById,
              etapa: etapa1,
              destino: destino1,
              saldosAtuais: saldosSnapshot,
              server_now: isoAt(serverNowMin),
            });
            expect(sel).not.toBeNull();
            const chosen = sel!;

            // Verify legal precedence whenever any candidate breached SLA
            const breached = candidatos.filter((c) => {
              const fila = filasById.get(c.fila_id)!;
              const wait = serverNowMin - (Date.parse(c.entrada_em) - BASE_TIME) / 60_000;
              return fila.sla_minutos !== null && wait >= fila.sla_minutos;
            });

            if (breached.length > 0) {
              expect(chosen.motivo).toBe('sla_urgency');
              expect(chosen.novos_saldos).toEqual(saldosSnapshot);
              const maxPesoBreached = Math.max(
                ...breached.map((b) => senhasById.get(b.senha_id)!.peso_herdado),
              );
              expect(senhasById.get(chosen.passagem.senha_id)!.peso_herdado).toBe(maxPesoBreached);
            } else {
              expect(chosen.motivo).toBe('swrr');
              // Zero-debt/zero-sum invariant on participating queues
              const activeQueueIds = new Set(candidatos.map((c) => c.fila_id));
              const sumBefore = [...activeQueueIds].reduce(
                (acc, id) => acc + (saldosSnapshot[id] ?? 0),
                0,
              );
              const sumAfter = [...activeQueueIds].reduce(
                (acc, id) => acc + (chosen.novos_saldos[id] ?? 0),
                0,
              );
              expect(sumAfter).toBe(sumBefore);

              // Inactive queues never gain or lose credit
              for (const qid of ['f-e', 'f-p', 'f-g']) {
                if (!activeQueueIds.has(qid)) {
                  expect(chosen.novos_saldos[qid]).toBe(saldosSnapshot[qid]);
                }
              }
            }

            saldos = chosen.novos_saldos;
            candidatos = candidatos.filter((c) => c.id !== chosen.passagem.id);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });
});
