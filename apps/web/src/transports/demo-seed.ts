import type {
  AtendenteDto,
  DispositivoPareadoDto,
  EventoSenhaDto,
  UnidadeDto,
} from '@qflow/contracts';
import {
  CODIGO_SEGURO_ALFABETO,
  calcularDataOperacional,
  chamarSenhaEspecifica,
  concluirPassagem,
  emitirSenha,
  encaminharPassagem,
  getNicheTemplate,
  pularPassagem,
  resolveQFlowLocale,
  type EventoDominio,
  type Mesa,
  type QFlowLocale,
  type TemplateNichoKey,
  type UnidadeOperacionalState,
} from '@qflow/domain';

interface DemoSeedCopy {
  readonly unidadeNome: (templateNome: string) => string;
  readonly horarioFuncionamento: string;
  readonly dispositivos: readonly [string, string, string, string];
  readonly motivoPulo: string;
}

const DEMO_SEED_COPY: Record<QFlowLocale, DemoSeedCopy> = {
  'pt-BR': {
    unidadeNome: (tplNome) => `Unidade Demo (${tplNome})`,
    horarioFuncionamento: 'Segunda a Sexta, 07h às 19h',
    dispositivos: [
      'Totem Entrada Principal',
      'TV Sala de Espera',
      'Estação Recepção 01',
      'Painel NOC Coordenação',
    ],
    motivoPulo: 'Ausente no salão',
  },
  en: {
    unidadeNome: (tplNome) => `Demo Location (${tplNome})`,
    horarioFuncionamento: 'Monday to Friday, 07:00 to 19:00',
    dispositivos: [
      'Main Entrance Kiosk',
      'Lobby Display TV',
      'Reception Station 01',
      'NOC Coordination Panel',
    ],
    motivoPulo: 'Absent from lobby',
  },
  es: {
    unidadeNome: (tplNome) => `Sede Demo (${tplNome})`,
    horarioFuncionamento: 'Lunes a Viernes, 07:00 a 19:00',
    dispositivos: [
      'Tótem Entrada Principal',
      'Pantalla Sala de Espera',
      'Estación Recepción 01',
      'Panel NOC Coordinación',
    ],
    motivoPulo: 'Ausente en sala',
  },
  'zh-CN': {
    unidadeNome: (tplNome) => `演示门店（${tplNome}）`,
    horarioFuncionamento: '周一至周五，07:00 至 19:00',
    dispositivos: [
      '主入口取号机',
      '候诊大厅大屏',
      '接待窗口终端 01',
      '运营监控中心大屏',
    ],
    motivoPulo: '大厅未应答',
  },
};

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
  resetVersion: number;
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

export function stripPinFromAtendente(atendente: DemoAtendenteRecord): AtendenteDto {
  const { pin: _pin, ...dto } = atendente;
  return dto;
}

export function generateSafeVerifierCode(seedIndex: number): string {
  const len = CODIGO_SEGURO_ALFABETO.length;
  const c0 = CODIGO_SEGURO_ALFABETO[(seedIndex * 7 + 3) % len]!;
  const c1 = CODIGO_SEGURO_ALFABETO[(seedIndex * 11 + 9) % len]!;
  const c2 = CODIGO_SEGURO_ALFABETO[(seedIndex * 13 + 5) % len]!;
  const c3 = CODIGO_SEGURO_ALFABETO[(seedIndex * 17 + 2) % len]!;
  return `${c0}${c1}${c2}${c3}`;
}

export function mapDomainEventoToDto(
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
 * Builds a deterministic 12-Senha, 5-Mesa (4 open + 1 paused), 6-hour
 * operational seed for `/demo` across the 3 niche templates (`saude`, `varejo`, `direto`),
 * localized to `locale` (defaults to `'pt-BR'` for backward compatibility).
 */
export function buildDemoSeedState(
  templateKey: TemplateNichoKey,
  nowMs: number,
  locale?: QFlowLocale | null,
): DemoPersistedState {
  const resolvedLocale: QFlowLocale = locale ? resolveQFlowLocale(locale) : 'pt-BR';
  const tpl = getNicheTemplate(templateKey, locale ?? undefined);
  const copy = DEMO_SEED_COPY[resolvedLocale];
  const timezone = 'America/Sao_Paulo';
  const horaVirada = '00:00';
  const nowIso = new Date(nowMs).toISOString();
  const sixHoursAgoIso = new Date(nowMs - 6 * 3_600_000).toISOString();
  const dataOperacional = calcularDataOperacional(nowIso, timezone, horaVirada);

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
    nome: copy.unidadeNome(tpl.nome),
    slug: `demo-${templateKey}`,
    timezone,
    locale: resolvedLocale,
    hora_virada_expediente: horaVirada,
    recepcao_aberta: true,
    horario_funcionamento: copy.horarioFuncionamento,
    horarios_funcionamento: null,
    abertura_emergencial: false,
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
      apelido: copy.dispositivos[0],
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
      apelido: copy.dispositivos[1],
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
      apelido: copy.dispositivos[2],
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
      apelido: copy.dispositivos[3],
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

  // 12 chronological Senha emissions across the last 6 hours
  const emissionPlan: readonly { prefixo: string; emitMinsAgo: number }[] = [
    { prefixo: 'G', emitMinsAgo: 340 },
    { prefixo: 'P', emitMinsAgo: 280 },
    { prefixo: 'E', emitMinsAgo: 220 },
    { prefixo: 'R', emitMinsAgo: 160 },
    { prefixo: 'G', emitMinsAgo: 105 },
    { prefixo: 'P', emitMinsAgo: 65 },
    { prefixo: 'E', emitMinsAgo: 25 },
    { prefixo: 'P', emitMinsAgo: 22 },
    { prefixo: 'G', emitMinsAgo: 19 },
    { prefixo: 'E', emitMinsAgo: 14 },
    { prefixo: 'G', emitMinsAgo: 8 },
    { prefixo: 'R', emitMinsAgo: 3 },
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

  const callPassagemOnMesa = (passagemId: string, mesaId: string, callMinsAgo: number) => {
    const called = chamarSenhaEspecifica(domainState, {
      mesa_id: mesaId,
      passagem_id: passagemId,
      server_now: minsAgo(callMinsAgo),
    });
    domainState = called.state;
    recordEventos(called.eventos);
  };

  const concludeOnMesa = (mesaId: string, endMinsAgo: number) => {
    const done = concluirPassagem(domainState, {
      mesa_id: mesaId,
      server_now: minsAgo(endMinsAgo),
    });
    domainState = done.state;
    recordEventos(done.eventos);
  };

  const serveHistoricalPassagem = (
    passagemId: string,
    mesaId: string,
    callAt: number,
    endAt: number,
    forwardToEtapa2: boolean,
  ) => {
    callPassagemOnMesa(passagemId, mesaId, callAt);
    if (forwardToEtapa2 && tpl.modo_multi_etapa && etapa2Destino) {
      const fwd = encaminharPassagem(domainState, {
        mesa_id: mesaId,
        destino_id: etapa2Destino,
        nova_passagem_id: nextId(),
        server_now: minsAgo(callAt - 4),
      });
      domainState = fwd.state;
      recordEventos(fwd.eventos);

      callPassagemOnMesa(fwd.nova_passagem.id, mesa3, callAt - 8);
      concludeOnMesa(mesa3, endAt);
      return;
    }
    concludeOnMesa(mesaId, endAt);
  };

  const concludedHistory: readonly {
    idx: number;
    mesaId: string;
    callAt: number;
    endAt: number;
    forwardToEtapa2: boolean;
  }[] = [
    { idx: 0, mesaId: mesa0, callAt: 336, endAt: 315, forwardToEtapa2: true },
    { idx: 1, mesaId: mesa1, callAt: 275, endAt: 254, forwardToEtapa2: true },
    { idx: 2, mesaId: mesa0, callAt: 216, endAt: 209, forwardToEtapa2: false },
    { idx: 3, mesaId: mesa2, callAt: 157, endAt: 152, forwardToEtapa2: false },
    { idx: 4, mesaId: mesa1, callAt: 100, endAt: 78, forwardToEtapa2: true },
  ];

  for (const step of concludedHistory) {
    serveHistoricalPassagem(
      initialPassagemIds[step.idx]!,
      step.mesaId,
      step.callAt,
      step.endAt,
      step.forwardToEtapa2,
    );
  }

  // Skipped Senha in Etapa 1
  callPassagemOnMesa(initialPassagemIds[5]!, mesa2, 58);
  const skipped = pularPassagem(domainState, {
    mesa_id: mesa2,
    server_now: minsAgo(55),
    motivo: copy.motivoPulo,
  });
  domainState = skipped.state;
  recordEventos(skipped.eventos);

  // Forwarded Senha waiting in Etapa 2 (or active on Mesa 3 in direto)
  callPassagemOnMesa(initialPassagemIds[6]!, mesa2, 14);
  if (tpl.modo_multi_etapa && etapa2Destino) {
    const fwdEtapa2 = encaminharPassagem(domainState, {
      mesa_id: mesa2,
      destino_id: etapa2Destino,
      nova_passagem_id: nextId(),
      server_now: minsAgo(9),
    });
    domainState = fwdEtapa2.state;
    recordEventos(fwdEtapa2.eventos);
  }

  // Currently active Senhas on Mesa 01 and Mesa 02
  callPassagemOnMesa(initialPassagemIds[7]!, mesa0, 4);
  callPassagemOnMesa(initialPassagemIds[8]!, mesa1, 2);

  return {
    version: 1,
    seq: Math.max(1, seqCounter),
    resetVersion: 1,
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
