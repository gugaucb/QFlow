import type {
  AtendenteDto,
  DispositivoPareadoDto,
  EventoSenhaDto,
  UnidadeDto,
} from '@qflow/contracts';
import {
  CODIGO_SEGURO_ALFABETO,
  chamarSenhaEspecifica,
  concluirPassagem,
  emitirSenha,
  encaminharPassagem,
  getNicheTemplate,
  pularPassagem,
  type EventoDominio,
  type Mesa,
  type TemplateNichoKey,
  type UnidadeOperacionalState,
} from '@qflow/domain';

export const DEMO_ORG_ID = '01950000-0000-7000-8000-000000000010';
export const DEMO_UNIDADE_ID = '01950000-0000-7000-8000-000000000020';
export const DEMO_EXPEDIENTE_ID = '01950000-0000-7000-8000-000000000030';

export interface DemoAtendenteRecord extends AtendenteDto {
  pin: string;
}

export interface DemoSenhaMeta {
  token_publico: string;
  codigo_verificador: string;
}

export interface DemoMesaLockMeta {
  pin_tentativas_falhas: number;
  pin_bloqueada_ate: string | null;
}

export interface DemoPersistedState {
  version: 1;
  seq: number;
  idCounter: number;
  unidade: UnidadeDto;
  atendentes: DemoAtendenteRecord[];
  dispositivos: DispositivoPareadoDto[];
  eventos: EventoSenhaDto[];
  senhasMetaById: Record<string, DemoSenhaMeta>;
  mesaLockById: Record<string, DemoMesaLockMeta>;
  domainState: UnidadeOperacionalState;
}

export function makeDemoUuid(counter: number): string {
  const hex = counter.toString(16).padStart(12, '0');
  return `01950000-0000-7000-8000-${hex}`;
}

export function generateSafeVerifierCode(seedIndex: number): string {
  const len = CODIGO_SEGURO_ALFABETO.length;
  const c0 = CODIGO_SEGURO_ALFABETO[(seedIndex * 7 + 3) % len]!;
  const c1 = CODIGO_SEGURO_ALFABETO[(seedIndex * 11 + 9) % len]!;
  const c2 = CODIGO_SEGURO_ALFABETO[(seedIndex * 13 + 5) % len]!;
  const c3 = CODIGO_SEGURO_ALFABETO[(seedIndex * 17 + 2) % len]!;
  return `${c0}${c1}${c2}${c3}`;
}

function mapDomainEventoToDto(
  ev: EventoDominio,
  seq: number,
  eventoId: string,
  unidadeId: string,
  expedienteId: string,
): EventoSenhaDto {
  return {
    seq,
    id: eventoId,
    organizacao_id: DEMO_ORG_ID,
    unidade_id: unidadeId,
    expediente_id: expedienteId,
    senha_id: ev.senha_id,
    passagem_id: ev.passagem_id,
    tipo: ev.tipo,
    mesa_id: ev.mesa_id,
    atendente_id: ev.atendente_id,
    ator_usuario_id: null,
    payload: { ...ev.payload },
    criado_em: ev.criado_em,
  };
}

/**
 * Builds a deterministic 12-ticket, 5-desk (4 open + 1 paused), 6-hour
 * operational seed for `/demo` across the 3 niche templates (`saude`, `varejo`, `direto`).
 */
export function buildDemoSeedState(
  templateKey: TemplateNichoKey,
  nowMs: number,
): DemoPersistedState {
  const tpl = getNicheTemplate(templateKey);
  const nowIso = new Date(nowMs).toISOString();
  const sixHoursAgoIso = new Date(nowMs - 6 * 3_600_000).toISOString();
  const dataOperacional = nowIso.slice(0, 10);

  let counter = 100;
  const nextId = () => {
    counter += 1;
    return makeDemoUuid(counter);
  };

  const minsAgo = (minutes: number): string =>
    new Date(nowMs - minutes * 60_000).toISOString();

  const unidade: UnidadeDto = {
    id: DEMO_UNIDADE_ID,
    organizacao_id: DEMO_ORG_ID,
    nome: `Unidade Demo (${tpl.nome})`,
    slug: `demo-${templateKey}`,
    timezone: 'America/Sao_Paulo',
    hora_virada_expediente: '00:00',
    recepcao_aberta: true,
    horario_funcionamento: 'Segunda a Sexta, 07h às 19h',
    template_nicho: templateKey,
    modo_multi_etapa: tpl.modo_multi_etapa,
    dicionario_rotulos: { ...tpl.dicionario_rotulos },
    voz_sintetizada: true,
    fonte_extra_grande_padrao: false,
    impressao_termica: false,
    midia_tv: false,
    video_propaganda_url: null,
    modo_privacidade_lgpd: tpl.modo_privacidade_lgpd,
    criado_em: sixHoursAgoIso,
    atualizado_em: nowIso,
  };

  const etapas = tpl.etapas.map((etapaTpl) => ({
    id: nextId(),
    unidade_id: DEMO_UNIDADE_ID,
    nome: etapaTpl.nome,
    ordem: etapaTpl.ordem,
    rotulo_mesa: etapaTpl.rotulo_mesa,
    meta_tma_minutos: etapaTpl.meta_tma_minutos,
    ativo: true,
  }));

  const destinos = tpl.etapas.flatMap((etapaTpl, idx) => {
    const etapa = etapas[idx]!;
    return etapaTpl.destinos.map((destTpl) => ({
      id: nextId(),
      unidade_id: DEMO_UNIDADE_ID,
      etapa_id: etapa.id,
      nome: destTpl.nome,
      sla_minutos: destTpl.sla_minutos,
      ativo: true,
    }));
  });

  const filas = tpl.filas_iniciais.map((filaTpl) => ({
    id: nextId(),
    unidade_id: DEMO_UNIDADE_ID,
    nome: filaTpl.nome,
    prefixo: filaTpl.prefixo,
    obrigatoria: filaTpl.obrigatoria,
    peso: filaTpl.peso,
    sla_minutos: filaTpl.sla_minutos,
    encaminha_por_padrao: filaTpl.encaminha_por_padrao,
    descricao_curta: filaTpl.descricao_curta,
    icone: filaTpl.icone,
    cor_swatch: filaTpl.cor_swatch,
    ativo: true,
  }));

  const pins = ['2580', '3691', '4712', '5823', '6934'];
  const nomes = [
    'Ana Paula Silva',
    'Carlos Eduardo Lima',
    'Mariana Souza',
    'Roberto Ferreira',
    'Juliana Costa',
  ];

  const atendentes: DemoAtendenteRecord[] = nomes.map((nome, idx) => ({
    id: nextId(),
    organizacao_id: DEMO_ORG_ID,
    unidade_id: DEMO_UNIDADE_ID,
    usuario_id: null,
    nome,
    modo_autenticacao: 'pin',
    ativo: true,
    pin: pins[idx]!,
    criado_em: sixHoursAgoIso,
    atualizado_em: nowIso,
  }));

  const firstEtapa = etapas[0]!;
  const firstDestino = destinos.find((d) => d.etapa_id === firstEtapa.id)!;
  const secondaryDestinos = destinos.filter((d) => d.etapa_id !== firstEtapa.id);
  const allFilaIds = filas.map((f) => f.id);

  // 5 mesas: indices 0..3 open, index 4 paused
  const mesas: Mesa[] = Array.from({ length: 5 }, (_, idx) => {
    const dest =
      idx >= 3 && secondaryDestinos.length > 0
        ? secondaryDestinos[(idx - 3) % secondaryDestinos.length]!
        : firstDestino;
    const etapa = etapas.find((e) => e.id === dest.etapa_id)!;
    return {
      id: nextId(),
      unidade_id: DEMO_UNIDADE_ID,
      etapa_id: etapa.id,
      destino_id: dest.id,
      nome: `${etapa.rotulo_mesa} ${String(idx + 1).padStart(2, '0')}`,
      status: idx === 4 ? 'pausa' : 'aberta',
      atendente_atual_id: atendentes[idx]!.id,
      fila_ids: etapa.ordem === 1 ? [...allFilaIds] : [],
      ativo: true,
    };
  });

  const dispositivos: DispositivoPareadoDto[] = [
    {
      id: nextId(),
      organizacao_id: DEMO_ORG_ID,
      unidade_id: DEMO_UNIDADE_ID,
      tipo: 'totem',
      apelido: 'Totem Entrada Principal',
      mesa_padrao_id: null,
      escopos: [],
      ultimo_heartbeat_em: minsAgo(0),
      revogado_em: null,
      criado_em: sixHoursAgoIso,
    },
    {
      id: nextId(),
      organizacao_id: DEMO_ORG_ID,
      unidade_id: DEMO_UNIDADE_ID,
      tipo: 'tv',
      apelido: 'TV Sala de Espera',
      mesa_padrao_id: null,
      escopos: [],
      ultimo_heartbeat_em: minsAgo(0),
      revogado_em: null,
      criado_em: sixHoursAgoIso,
    },
    {
      id: nextId(),
      organizacao_id: DEMO_ORG_ID,
      unidade_id: DEMO_UNIDADE_ID,
      tipo: 'station',
      apelido: 'Estação Recepção 01',
      mesa_padrao_id: mesas[0]!.id,
      escopos: [],
      ultimo_heartbeat_em: minsAgo(0),
      revogado_em: null,
      criado_em: sixHoursAgoIso,
    },
    {
      id: nextId(),
      organizacao_id: DEMO_ORG_ID,
      unidade_id: DEMO_UNIDADE_ID,
      tipo: 'noc',
      apelido: 'Painel NOC Coordenação',
      mesa_padrao_id: null,
      escopos: [],
      ultimo_heartbeat_em: minsAgo(0),
      revogado_em: null,
      criado_em: sixHoursAgoIso,
    },
  ];

  let domainState: UnidadeOperacionalState = {
    unidade_id: DEMO_UNIDADE_ID,
    recepcao_aberta: true,
    modo_multi_etapa: tpl.modo_multi_etapa,
    expediente: {
      id: DEMO_EXPEDIENTE_ID,
      unidade_id: DEMO_UNIDADE_ID,
      data_operacional: dataOperacional,
      status: 'aberto',
      aberto_em: sixHoursAgoIso,
      encerrado_em: null,
      encerrado_por: null,
    },
    etapas,
    destinos,
    filas,
    mesas,
    senhas: [],
    passagens: [],
    swrr_scopes: [],
    contadores_por_fila: {},
  };

  const senhasMetaById: Record<string, DemoSenhaMeta> = {};
  const eventos: EventoSenhaDto[] = [];
  let seqCounter = 0;

  const recordEventos = (list: readonly EventoDominio[]) => {
    for (const ev of list) {
      seqCounter += 1;
      eventos.push(
        mapDomainEventoToDto(ev, seqCounter, nextId(), DEMO_UNIDADE_ID, DEMO_EXPEDIENTE_ID),
      );
    }
  };

  const filaByPrefix = (prefixo: string) =>
    filas.find((f) => f.prefixo === prefixo) ?? filas[0]!;

  // 12 chronological emissions across the last 6 hours
  const emissionPlan: readonly { prefixo: string; emitMinsAgo: number }[] = [
    { prefixo: 'G', emitMinsAgo: 340 }, // #0: concluded (multi-etapa)
    { prefixo: 'P', emitMinsAgo: 280 }, // #1: concluded (multi-etapa)
    { prefixo: 'E', emitMinsAgo: 220 }, // #2: concluded (Etapa 1)
    { prefixo: 'R', emitMinsAgo: 160 }, // #3: concluded (Etapa 1)
    { prefixo: 'G', emitMinsAgo: 105 }, // #4: concluded (multi-etapa)
    { prefixo: 'P', emitMinsAgo: 65 }, // #5: pulada
    { prefixo: 'E', emitMinsAgo: 25 }, // #6: forwarded to Etapa 2 (or active on mesa 2)
    { prefixo: 'P', emitMinsAgo: 22 }, // #7: em_atendimento on mesa 0
    { prefixo: 'G', emitMinsAgo: 19 }, // #8: em_atendimento on mesa 1
    { prefixo: 'E', emitMinsAgo: 14 }, // #9: esperando > SLA (10m)
    { prefixo: 'G', emitMinsAgo: 8 }, // #10: esperando
    { prefixo: 'R', emitMinsAgo: 3 }, // #11: esperando
  ];

  const initialPassagemIds: string[] = [];

  for (let i = 0; i < emissionPlan.length; i++) {
    const item = emissionPlan[i]!;
    const fila = filaByPrefix(item.prefixo);
    const senhaId = nextId();
    const passagemId = nextId();
    const res = emitirSenha(domainState, {
      fila_id: fila.id,
      senha_id: senhaId,
      passagem_id: passagemId,
      server_now: minsAgo(item.emitMinsAgo),
    });
    domainState = res.state;
    recordEventos(res.eventos);
    initialPassagemIds.push(passagemId);
    senhasMetaById[senhaId] = {
      token_publico: `demo-token-${senhaId}`,
      codigo_verificador: generateSafeVerifierCode(i),
    };
  }

  const mesa0 = mesas[0]!.id;
  const mesa1 = mesas[1]!.id;
  const mesa2 = mesas[2]!.id;
  const mesa3 = mesas[3]!.id;
  const etapa2Destino = secondaryDestinos[0]?.id ?? null;

  const callAndConcludeEtapa1 = (passagemId: string, mesaId: string, callAt: number, endAt: number) => {
    const called = chamarSenhaEspecifica(domainState, {
      mesa_id: mesaId,
      passagem_id: passagemId,
      server_now: minsAgo(callAt),
    });
    domainState = called.state;
    recordEventos(called.eventos);

    if (tpl.modo_multi_etapa && etapa2Destino) {
      const fwd = encaminharPassagem(domainState, {
        mesa_id: mesaId,
        destino_id: etapa2Destino,
        nova_passagem_id: nextId(),
        server_now: minsAgo(callAt - 4),
      });
      domainState = fwd.state;
      recordEventos(fwd.eventos);

      const called2 = chamarSenhaEspecifica(domainState, {
        mesa_id: mesa3,
        passagem_id: fwd.nova_passagem.id,
        server_now: minsAgo(callAt - 8),
      });
      domainState = called2.state;
      recordEventos(called2.eventos);

      const done2 = concluirPassagem(domainState, {
        mesa_id: mesa3,
        server_now: minsAgo(endAt),
      });
      domainState = done2.state;
      recordEventos(done2.eventos);
    } else {
      const done = concluirPassagem(domainState, {
        mesa_id: mesaId,
        server_now: minsAgo(endAt),
      });
      domainState = done.state;
      recordEventos(done.eventos);
    }
  };

  // Historical concluded tickets across the 6h window
  callAndConcludeEtapa1(initialPassagemIds[0]!, mesa0, 336, 315);
  callAndConcludeEtapa1(initialPassagemIds[1]!, mesa1, 275, 254);

  const call3 = chamarSenhaEspecifica(domainState, {
    mesa_id: mesa0,
    passagem_id: initialPassagemIds[2]!,
    server_now: minsAgo(216),
  });
  domainState = call3.state;
  recordEventos(call3.eventos);
  const done3 = concluirPassagem(domainState, {
    mesa_id: mesa0,
    server_now: minsAgo(209),
  });
  domainState = done3.state;
  recordEventos(done3.eventos);

  const call4 = chamarSenhaEspecifica(domainState, {
    mesa_id: mesa2,
    passagem_id: initialPassagemIds[3]!,
    server_now: minsAgo(157),
  });
  domainState = call4.state;
  recordEventos(call4.eventos);
  const done4 = concluirPassagem(domainState, {
    mesa_id: mesa2,
    server_now: minsAgo(152),
  });
  domainState = done4.state;
  recordEventos(done4.eventos);

  callAndConcludeEtapa1(initialPassagemIds[4]!, mesa1, 100, 78);

  // #5: pulada
  const callSkip = chamarSenhaEspecifica(domainState, {
    mesa_id: mesa2,
    passagem_id: initialPassagemIds[5]!,
    server_now: minsAgo(58),
  });
  domainState = callSkip.state;
  recordEventos(callSkip.eventos);
  const skipped = pularPassagem(domainState, {
    mesa_id: mesa2,
    server_now: minsAgo(55),
    motivo: 'Ausente no salão',
  });
  domainState = skipped.state;
  recordEventos(skipped.eventos);

  // #6: forwarded to Etapa 2 (or active on mesa2 in direto)
  const call6 = chamarSenhaEspecifica(domainState, {
    mesa_id: mesa2,
    passagem_id: initialPassagemIds[6]!,
    server_now: minsAgo(14),
  });
  domainState = call6.state;
  recordEventos(call6.eventos);
  if (tpl.modo_multi_etapa && etapa2Destino) {
    const fwd6 = encaminharPassagem(domainState, {
      mesa_id: mesa2,
      destino_id: etapa2Destino,
      nova_passagem_id: nextId(),
      server_now: minsAgo(9),
    });
    domainState = fwd6.state;
    recordEventos(fwd6.eventos);
  }

  // #7 & #8: currently em_atendimento on mesa0 and mesa1
  const call7 = chamarSenhaEspecifica(domainState, {
    mesa_id: mesa0,
    passagem_id: initialPassagemIds[7]!,
    server_now: minsAgo(4),
  });
  domainState = call7.state;
  recordEventos(call7.eventos);

  const call8 = chamarSenhaEspecifica(domainState, {
    mesa_id: mesa1,
    passagem_id: initialPassagemIds[8]!,
    server_now: minsAgo(2),
  });
  domainState = call8.state;
  recordEventos(call8.eventos);

  return {
    version: 1,
    seq: Math.max(1, seqCounter),
    idCounter: counter,
    unidade,
    atendentes,
    dispositivos,
    eventos,
    senhasMetaById,
    mesaLockById: {},
    domainState,
  };
}
