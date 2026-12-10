import { describe, expect, it } from 'vitest';
import {
  DomainError,
  PASSAGEM_ESTADOS,
  chamarNovamente,
  chamarProximo,
  chamarSenhaEspecifica,
  concluirPassagem,
  emitirSenha,
  encaminharPassagem,
  encerrarExpediente,
  forcarPausaMesa,
  podeTransicionarEstado,
  pularPassagem,
  reencaminharPassagem,
  reinserirPassagem,
  trocarAtendenteMesa,
  type PassagemEstado,
  type UnidadeOperacionalState,
} from '../src/index.js';

function createBaseState(): UnidadeOperacionalState {
  return {
    unidade_id: 'u-1',
    recepcao_aberta: true,
    modo_multi_etapa: true,
    expediente: {
      id: 'exp-1',
      unidade_id: 'u-1',
      data_operacional: '2026-12-10',
      status: 'aberto',
      aberto_em: '2026-12-10T10:00:00.000Z',
      encerrado_em: null,
      encerrado_por: null,
    },
    etapas: [
      {
        id: 'et-1',
        unidade_id: 'u-1',
        nome: 'Recepcao',
        ordem: 1,
        rotulo_mesa: 'Guiche',
        meta_tma_minutos: 4,
        ativo: true,
      },
      {
        id: 'et-2',
        unidade_id: 'u-1',
        nome: 'Clinico',
        ordem: 2,
        rotulo_mesa: 'Consultorio',
        meta_tma_minutos: 15,
        ativo: true,
      },
    ],
    destinos: [
      {
        id: 'dest-rec',
        unidade_id: 'u-1',
        etapa_id: 'et-1',
        nome: 'Recepcao Principal',
        sla_minutos: 10,
        ativo: true,
      },
      {
        id: 'dest-cons',
        unidade_id: 'u-1',
        etapa_id: 'et-2',
        nome: 'Consultorio 1',
        sla_minutos: 20,
        ativo: true,
      },
      {
        id: 'dest-exame',
        unidade_id: 'u-1',
        etapa_id: 'et-2',
        nome: 'Sala de Exame',
        sla_minutos: 15,
        ativo: true,
      },
    ],
    filas: [
      {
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
      },
      {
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
      },
      {
        id: 'f-g',
        unidade_id: 'u-1',
        nome: 'Atendimento Geral',
        prefixo: 'G',
        obrigatoria: false,
        peso: 1,
        sla_minutos: 25,
        encaminha_por_padrao: false,
        descricao_curta: null,
        icone: 'Users',
        cor_swatch: 'emerald',
        ativo: true,
      },
    ],
    mesas: [
      {
        id: 'm-1',
        unidade_id: 'u-1',
        etapa_id: 'et-1',
        destino_id: 'dest-rec',
        nome: 'Guiche 01',
        status: 'aberta',
        atendente_atual_id: 'at-1',
        fila_ids: ['f-e', 'f-p', 'f-g'],
        ativo: true,
      },
      {
        id: 'm-2',
        unidade_id: 'u-1',
        etapa_id: 'et-2',
        destino_id: 'dest-cons',
        nome: 'Consultorio 01',
        status: 'aberta',
        atendente_atual_id: 'at-2',
        fila_ids: [],
        ativo: true,
      },
      {
        id: 'm-3',
        unidade_id: 'u-1',
        etapa_id: 'et-2',
        destino_id: 'dest-exame',
        nome: 'Exame 01',
        status: 'aberta',
        atendente_atual_id: 'at-3',
        fila_ids: [],
        ativo: true,
      },
    ],
    senhas: [],
    passagens: [],
    swrr_scopes: [],
    contadores_por_fila: {},
  };
}

describe('Matriz de transicoes da maquina de 5 estados', () => {
  it('permite exatamente as transicoes validas e rejeita as invalidas', () => {
    const validas = new Set<string>([
      'esperando->em_atendimento',
      'esperando->expirada',
      'em_atendimento->concluida',
      'em_atendimento->pulada',
      'em_atendimento->esperando',
      'pulada->em_atendimento',
      'pulada->esperando',
    ]);

    for (const de of PASSAGEM_ESTADOS) {
      for (const para of PASSAGEM_ESTADOS) {
        const expected = validas.has(`${de}->${para}` as `${PassagemEstado}->${PassagemEstado}`);
        expect(podeTransicionarEstado(de, para), `${de} -> ${para}`).toBe(expected);
      }
    }
  });
});

describe('Ciclo de vida 1..N Passagens e operacoes da Mesa/Admin', () => {
  it('emite Senha com codigo sequencial, chamaProximo com congelamento de SLA e conclusao implicita segura', () => {
    let state = createBaseState();

    const em1 = emitirSenha(state, {
      fila_id: 'f-p',
      senha_id: 's-1',
      passagem_id: 'pas-1',
      server_now: '2026-12-10T12:00:00.000Z',
    });
    state = em1.state;
    expect(em1.senha.codigo).toBe('P-001');
    expect(em1.senha.peso_herdado).toBe(2);

    const ch1 = chamarProximo(state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:05:00.000Z',
    });
    state = ch1.state;
    expect(ch1.passagem.estado).toBe('em_atendimento');
    expect(ch1.passagem.sla_minutos_aplicado).toBe(15);
    expect(ch1.passagem.estourou_sla).toBe(false);

    // Fila vazia NAO pode concluir a passagem ativa
    expect(() =>
      chamarProximo(state, {
        mesa_id: 'm-1',
        server_now: '2026-12-10T12:06:00.000Z',
      }),
    ).toThrowError(expect.objectContaining({ code: 'QUEUE_EMPTY' }));
    expect(state.passagens.find((p) => p.id === 'pas-1')?.estado).toBe('em_atendimento');

    // Emitir P-002 e chamar proximo conclui P-001 implicitamente
    state = emitirSenha(state, {
      fila_id: 'f-p',
      senha_id: 's-2',
      passagem_id: 'pas-2',
      server_now: '2026-12-10T12:07:00.000Z',
    }).state;

    const ch2 = chamarProximo(state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:08:00.000Z',
    });
    state = ch2.state;
    expect(state.passagens.find((p) => p.id === 'pas-1')?.estado).toBe('concluida');
    expect(state.passagens.find((p) => p.id === 'pas-2')?.estado).toBe('em_atendimento');
    expect(ch2.eventos.map((e) => e.tipo)).toEqual(['conclusao', 'chamada']);
  });

  it('aplica cooldown de 5s em chamarNovamente e lembra pular a partir da 3a chamada', () => {
    let state = createBaseState();
    state = emitirSenha(state, {
      fila_id: 'f-e',
      senha_id: 's-1',
      passagem_id: 'pas-1',
      server_now: '2026-12-10T12:00:00.000Z',
    }).state;
    state = chamarProximo(state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:01:00.000Z',
    }).state;

    // 4s depois -> cooldown
    expect(() =>
      chamarNovamente(state, {
        mesa_id: 'm-1',
        server_now: '2026-12-10T12:01:04.000Z',
      }),
    ).toThrowError(expect.objectContaining({ code: 'RECALL_COOLDOWN' }));

    // 5s depois -> 2a chamada
    const rec2 = chamarNovamente(state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:01:05.000Z',
    });
    expect(rec2.lembrar_pular).toBe(false);
    expect(rec2.passagem.total_chamadas).toBe(2);

    // +5s -> 3a chamada ativa lembrete
    const rec3 = chamarNovamente(rec2.state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:01:10.000Z',
    });
    expect(rec3.lembrar_pular).toBe(true);
    expect(rec3.passagem.total_chamadas).toBe(3);
  });

  it('suporta pular, reinserir (reiniciando SLA), chamarSenhaEspecifica e bloqueia estados invalidos', () => {
    let state = createBaseState();
    state = emitirSenha(state, {
      fila_id: 'f-g',
      senha_id: 's-1',
      passagem_id: 'pas-1',
      server_now: '2026-12-10T12:00:00.000Z',
    }).state;
    state = chamarProximo(state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:01:00.000Z',
    }).state;

    const pulo = pularPassagem(state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:02:00.000Z',
    });
    expect(pulo.passagem.estado).toBe('pulada');

    // Reinserir move para fim da fila com novo entrada_em
    const reins = reinserirPassagem(pulo.state, {
      passagem_id: 'pas-1',
      server_now: '2026-12-10T12:30:00.000Z',
    });
    expect(reins.passagem.estado).toBe('esperando');
    expect(reins.passagem.entrada_em).toBe('2026-12-10T12:30:00.000Z');

    // Chamar especifica por fora do filtro da mesa nao altera saldos SWRR
    const chEsp = chamarSenhaEspecifica(reins.state, {
      mesa_id: 'm-1',
      passagem_id: 'pas-1',
      server_now: '2026-12-10T12:31:00.000Z',
    });
    expect(chEsp.passagem.estado).toBe('em_atendimento');

    const concl = concluirPassagem(chEsp.state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:35:00.000Z',
    });
    expect(concl.passagem.estado).toBe('concluida');

    // Nao pode chamar senha ja concluida
    expect(() =>
      chamarSenhaEspecifica(concl.state, {
        mesa_id: 'm-1',
        passagem_id: 'pas-1',
        server_now: '2026-12-10T12:36:00.000Z',
      }),
    ).toThrowError(expect.objectContaining({ code: 'PASSAGEM_INVALID_STATE' }));
  });

  it('encaminha em cadeias com retorno (Recepcao -> Consultorio -> Exame -> Consultorio), bloqueia mesmo destino ativo e reencaminha preservando entrada_em', () => {
    let state = createBaseState();
    state = emitirSenha(state, {
      fila_id: 'f-e',
      senha_id: 's-1',
      passagem_id: 'pas-1',
      server_now: '2026-12-10T12:00:00.000Z',
    }).state;
    state = chamarProximo(state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:02:00.000Z',
    }).state;

    // Bloqueia encaminhar para o mesmo destino ativo (dest-rec)
    expect(() =>
      encaminharPassagem(state, {
        mesa_id: 'm-1',
        destino_id: 'dest-rec',
        nova_passagem_id: 'pas-x',
        server_now: '2026-12-10T12:04:00.000Z',
      }),
    ).toThrowError(DomainError);

    // Encaminha Recepcao -> Consultorio (ordem 2)
    const enc1 = encaminharPassagem(state, {
      mesa_id: 'm-1',
      destino_id: 'dest-cons',
      nova_passagem_id: 'pas-2',
      server_now: '2026-12-10T12:05:00.000Z',
    });
    state = enc1.state;
    expect(enc1.passagem_concluida.estado).toBe('concluida');
    expect(enc1.nova_passagem.ordem).toBe(2);
    expect(enc1.nova_passagem.entrada_em).toBe('2026-12-10T12:05:00.000Z');

    // Reencaminha enquanto esperando para Sala de Exame PRESERVANDO entrada_em original
    const reenc = reencaminharPassagem(state, {
      passagem_id: 'pas-2',
      novo_destino_id: 'dest-exame',
      server_now: '2026-12-10T12:07:00.000Z',
    });
    state = reenc.state;
    expect(reenc.passagem.destino_id).toBe('dest-exame');
    expect(reenc.passagem.entrada_em).toBe('2026-12-10T12:05:00.000Z');

    // Chama na Sala de Exame (m-3) e encaminha DE VOLTA para Consultorio (ordem 3)
    state = chamarProximo(state, {
      mesa_id: 'm-3',
      server_now: '2026-12-10T12:10:00.000Z',
    }).state;
    // Nao pode reencaminhar depois de em_atendimento
    expect(() =>
      reencaminharPassagem(state, {
        passagem_id: 'pas-2',
        novo_destino_id: 'dest-cons',
        server_now: '2026-12-10T12:11:00.000Z',
      }),
    ).toThrowError(expect.objectContaining({ code: 'PASSAGEM_INVALID_STATE' }));

    const encRetorno = encaminharPassagem(state, {
      mesa_id: 'm-3',
      destino_id: 'dest-cons',
      nova_passagem_id: 'pas-3',
      server_now: '2026-12-10T12:15:00.000Z',
    });
    expect(encRetorno.nova_passagem.ordem).toBe(3);
    expect(encRetorno.nova_passagem.destino_id).toBe('dest-cons');
  });

  it('forca pausa preservando entrada_em na devolucao, troca atendente sem derrubar atendimento e encerra expediente nos 2 modos', () => {
    let state = createBaseState();
    state = emitirSenha(state, {
      fila_id: 'f-p',
      senha_id: 's-1',
      passagem_id: 'pas-1',
      server_now: '2026-12-10T12:00:00.000Z',
    }).state;
    state = chamarProximo(state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:03:00.000Z',
    }).state;

    // Troca de atendente preserva passagem em_atendimento
    const troca = trocarAtendenteMesa(state, {
      mesa_id: 'm-1',
      novo_atendente_id: 'at-99',
      server_now: '2026-12-10T12:04:00.000Z',
    });
    state = troca.state;
    expect(state.mesas.find((m) => m.id === 'm-1')?.atendente_atual_id).toBe('at-99');
    expect(state.passagens.find((p) => p.id === 'pas-1')?.atendente_id).toBe('at-99');
    expect(state.passagens.find((p) => p.id === 'pas-1')?.estado).toBe('em_atendimento');

    // Forcar pausa devolvendo para espera preserva entrada_em original (12:00)
    const pausa = forcarPausaMesa(state, {
      mesa_id: 'm-1',
      desfecho: 'devolver_espera',
      server_now: '2026-12-10T12:06:00.000Z',
    });
    state = pausa.state;
    expect(state.mesas.find((m) => m.id === 'm-1')?.status).toBe('pausa');
    expect(state.passagens.find((p) => p.id === 'pas-1')?.estado).toBe('esperando');
    expect(state.passagens.find((p) => p.id === 'pas-1')?.entrada_em).toBe(
      '2026-12-10T12:00:00.000Z',
    );

    // Emitir nova senha antes de encerrar: primeiro modo drenar fecha recepcao sem expirar esperando
    state = emitirSenha(state, {
      fila_id: 'f-g',
      senha_id: 's-2',
      passagem_id: 'pas-2',
      server_now: '2026-12-10T12:07:00.000Z',
    }).state;
    const drenar = encerrarExpediente(state, {
      modo: 'drenar',
      server_now: '2026-12-10T17:00:00.000Z',
    });
    state = drenar.state;
    expect(state.recepcao_aberta).toBe(false);
    expect(state.expediente.status).toBe('drenando');
    expect(state.passagens.filter((p) => p.estado === 'esperando')).toHaveLength(2);

    // Modo imediato expira esperando e conclui em_atendimento
    const imediato = encerrarExpediente(state, {
      modo: 'imediato',
      encerrado_por: 'manual_imediato',
      server_now: '2026-12-10T18:00:00.000Z',
    });
    expect(imediato.state.expediente.status).toBe('encerrado');
    expect(imediato.state.passagens.every((p) => p.estado === 'expirada')).toBe(true);
  });

  it('bloqueia chamarSenhaEspecifica e reinserirPassagem apos encerrarExpediente ou de outro expediente, e preserva ator em forcarPausaMesa encaminhar', () => {
    let state = createBaseState();
    state = emitirSenha(state, {
      fila_id: 'f-p',
      senha_id: 's-1',
      passagem_id: 'pas-1',
      server_now: '2026-12-10T12:00:00.000Z',
    }).state;
    state = chamarProximo(state, {
      mesa_id: 'm-1',
      server_now: '2026-12-10T12:01:00.000Z',
    }).state;

    // Forcar pausa com encaminhamento registra ator_usuario_id
    const pausaEnc = forcarPausaMesa(state, {
      mesa_id: 'm-1',
      desfecho: 'encaminhar',
      destino_id: 'dest-cons',
      nova_passagem_id: 'pas-2',
      server_now: '2026-12-10T12:02:00.000Z',
      ator_usuario_id: 'admin-1',
    });
    expect(pausaEnc.state.mesas.find((m) => m.id === 'm-1')?.status).toBe('pausa');
    expect(pausaEnc.eventos[0]?.payload.ator_usuario_id).toBe('admin-1');
    expect(pausaEnc.eventos[1]?.payload.ator_usuario_id).toBe('admin-1');

    // Passagem pulada de outro expediente ou apos encerramento imediato nao pode ser reinserida/chamada
    const comPuladaAntiga: UnidadeOperacionalState = {
      ...state,
      mesas: state.mesas.map((m) => ({ ...m, status: 'aberta' })),
      passagens: [
        ...state.passagens.map((p) => ({
          ...p,
          expediente_id: 'exp-antigo',
          estado: 'pulada' as const,
        })),
      ],
    };
    expect(() =>
      chamarSenhaEspecifica(comPuladaAntiga, {
        mesa_id: 'm-1',
        passagem_id: 'pas-1',
        server_now: '2026-12-10T12:05:00.000Z',
      }),
    ).toThrowError(expect.objectContaining({ code: 'PASSAGEM_INVALID_STATE' }));
    expect(() =>
      reinserirPassagem(comPuladaAntiga, {
        passagem_id: 'pas-1',
        server_now: '2026-12-10T12:05:00.000Z',
      }),
    ).toThrowError(expect.objectContaining({ code: 'PASSAGEM_INVALID_STATE' }));

    const encerrado = encerrarExpediente(
      pularPassagem(state, {
        mesa_id: 'm-1',
        server_now: '2026-12-10T12:03:00.000Z',
      }).state,
      {
        modo: 'imediato',
        server_now: '2026-12-10T18:00:00.000Z',
      },
    ).state;
    expect(() =>
      reinserirPassagem(encerrado, {
        passagem_id: 'pas-1',
        server_now: '2026-12-10T18:01:00.000Z',
      }),
    ).toThrowError(expect.objectContaining({ code: 'PASSAGEM_INVALID_STATE' }));
  });
});
