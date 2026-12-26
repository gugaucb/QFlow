import { describe, expect, expectTypeOf, it } from 'vitest';
import type { DemoTransportControls } from '../src/demo-transport.js';
import {
  SSE_STREAM_NAMES,
  apiErrorEnvelopeSchema,
  atualizarConfiguracoesUnidadeInputSchema,
  atualizarFilaInputSchema,
  atualizarUsuarioInputSchema,
  createSuccessEnvelopeSchema,
  criarAtendenteInputSchema,
  criarOrganizacaoInputSchema,
  criarUnidadeInputSchema,
  deviceSessionRefreshResponseSchema,
  emitirSenhaInputSchema,
  entrarPinInputSchema,
  exportCsvQuerySchema,
  horariosFuncionamentoPorDiaSchema,
  meResponseSchema,
  nocStreamSnapshotSchema,
  qflowLocaleSchema,
  qflowNotifyPayloadSchema,
  slugSchema,
  stationStreamSnapshotSchema,
  statusPareamentoResponseSchema,
  ticketStreamEventSchema,
  ticketStreamSnapshotSchema,
  totemStreamEventSchema,
  totemStreamSnapshotSchema,
  tvChamadaItemSchema,
  tvEscopoAtivoSchema,
  tvStreamEventSchema,
  tvStreamSnapshotSchema,
  type QueueTransport,
} from '../src/index.js';

const UUID_1 = '0193a5b0-1111-7000-8000-000000000001';
const UUID_2 = '0193a5b0-1111-7000-8000-000000000002';
const UUID_3 = '0193a5b0-1111-7000-8000-000000000003';
const NOW_ISO = '2026-12-10T15:00:00.000Z';

describe('Contratos REST, validacoes de entrada e envelopes', () => {
  it('valida envelope de erro e sucesso com server_now canonico', () => {
    const errPayload = {
      error: {
        code: 'PIN_TRIVIAL' as const,
        message: 'PIN muito previsivel.',
        request_id: 'req-123',
      },
      server_now: NOW_ISO,
    };
    expect(apiErrorEnvelopeSchema.parse(errPayload)).toEqual(errPayload);

    const okSchema = createSuccessEnvelopeSchema(emitirSenhaInputSchema);
    const okPayload = {
      data: { fila_id: UUID_1 },
      server_now: NOW_ISO,
    };
    expect(okSchema.parse(okPayload)).toEqual(okPayload);
  });

  it('rejeita prefixo no PATCH /filas (imutabilidade) e PIN trivial no cadastro de atendente', () => {
    const updateWithPrefixo = atualizarFilaInputSchema.safeParse({
      nome: 'Novo Nome',
      prefixo: 'X',
    });
    expect(updateWithPrefixo.success).toBe(false);

    const validUpdate = atualizarFilaInputSchema.safeParse({
      nome: 'Atendimento Preferencial',
      sla_minutos: null,
      cor_swatch: 'cobalt',
    });
    expect(validUpdate.success).toBe(true);

    const trivialPin = criarAtendenteInputSchema.safeParse({
      nome: 'Maria',
      modo_autenticacao: 'pin',
      pin: '1234',
    });
    expect(trivialPin.success).toBe(false);

    const strongPin = criarAtendenteInputSchema.safeParse({
      nome: 'Maria',
      modo_autenticacao: 'pin',
      pin: '4829',
    });
    expect(strongPin.success).toBe(true);

    // Login aceita tentar qualquer 4 digitos para permitir contabilizar tentativas falhas na Mesa
    expect(entrarPinInputSchema.safeParse({ pin: '1234' }).success).toBe(true);

    // PATCH /organizacao/usuarios nunca permite escalar para super_admin
    expect(atualizarUsuarioInputSchema.safeParse({ papel: 'super_admin' }).success).toBe(false);
    expect(atualizarUsuarioInputSchema.safeParse({ papel: 'unit_admin' }).success).toBe(true);
  });

  it('valida janela maxima de 90 dias na exportacao CSV', () => {
    expect(
      exportCsvQuerySchema.safeParse({ de: '2026-09-01', ate: '2026-11-29' }).success,
    ).toBe(true);
    expect(
      exportCsvQuerySchema.safeParse({ de: '2026-09-01', ate: '2026-11-30' }).success,
    ).toBe(false);
    expect(
      exportCsvQuerySchema.safeParse({ de: '2026-11-30', ate: '2026-09-01' }).success,
    ).toBe(false);
    expect(
      exportCsvQuerySchema.safeParse({ de: '2026-01-01', ate: '2026-06-01' }).success,
    ).toBe(false);
  });

  it('valida horarios_funcionamento com multiplos periodos e rejeita sobreposicoes ou horarios invertidos', () => {
    const valid = horariosFuncionamentoPorDiaSchema.safeParse({
      dom: [],
      seg: [
        { inicio: '14:00', fim: '18:00' },
        { inicio: '08:00', fim: '12:00' },
      ],
      ter: [
        { inicio: '08:00', fim: '12:00' },
        { inicio: '14:00', fim: '18:00' },
      ],
      qua: [{ inicio: '08:00', fim: '18:00' }],
      qui: [{ inicio: '08:00', fim: '18:00' }],
      sex: [{ inicio: '08:00', fim: '17:00' }],
      sab: [],
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.seg).toEqual([
        { inicio: '08:00', fim: '12:00' },
        { inicio: '14:00', fim: '18:00' },
      ]);
    }

    const overlapping = atualizarConfiguracoesUnidadeInputSchema.safeParse({
      horarios_funcionamento: {
        dom: [],
        seg: [
          { inicio: '08:00', fim: '13:00' },
          { inicio: '12:00', fim: '18:00' },
        ],
        ter: [],
        qua: [],
        qui: [],
        sex: [],
        sab: [],
      },
    });
    expect(overlapping.success).toBe(false);

    const inverted = horariosFuncionamentoPorDiaSchema.safeParse({
      dom: [],
      seg: [{ inicio: '18:00', fim: '12:00' }],
      ter: [],
      qua: [],
      qui: [],
      sex: [],
      sab: [],
    });
    expect(inverted.success).toBe(false);
  });

  it('normaliza para minusculas e valida slugs de Organizacao e Unidade entre 2 e 63 caracteres', () => {
    expect(slugSchema.parse('  Clinica-Alfa  ')).toBe('clinica-alfa');
    expect(slugSchema.parse('ab')).toBe('ab');
    expect(slugSchema.parse('a'.repeat(63))).toBe('a'.repeat(63));
    expect(slugSchema.parse('Unidade-Sul-01')).toBe('unidade-sul-01');

    const orgParsed = criarOrganizacaoInputSchema.parse({
      nome: 'Clinica Alfa',
      slug: '  Clinica-Alfa  ',
    });
    expect(orgParsed.slug).toBe('clinica-alfa');

    const unitParsed = criarUnidadeInputSchema.parse({
      nome: 'Matriz',
      slug: '  Matriz-01 ',
      template_nicho: 'saude',
    });
    expect(unitParsed.slug).toBe('matriz-01');

    for (const invalid of [
      '',
      'a',
      'a'.repeat(64),
      '-abc',
      'abc-',
      'a--b',
      'a_b',
      'a b',
      'clínica',
    ]) {
      expect(slugSchema.safeParse(invalid).success).toBe(false);
      expect(
        criarOrganizacaoInputSchema.safeParse({ nome: 'Org', slug: invalid }).success,
      ).toBe(false);
      expect(
        criarUnidadeInputSchema.safeParse({
          nome: 'Unidade',
          slug: invalid,
          template_nicho: 'direto',
        }).success,
      ).toBe(false);
    }
  });

  it('valida metadados de Organizacao e Unidade em meResponseSchema, statusPareamentoResponseSchema e deviceSessionRefreshResponseSchema', () => {
    const usuarioBase = {
      id: UUID_1,
      organizacao_id: UUID_2,
      nome: 'Admin',
      email: 'admin@clinica.local',
      papel: 'org_admin' as const,
      ativo: true,
      unidade_ids: [UUID_3],
      criado_em: NOW_ISO,
      atualizado_em: NOW_ISO,
    };

    expect(
      meResponseSchema.parse({
        usuario: usuarioBase,
        organizacao: { id: UUID_2, nome: 'Clinica Alfa', slug: 'clinica-alfa' },
        unidades: [],
      }).organizacao?.slug,
    ).toBe('clinica-alfa');

    expect(
      meResponseSchema.parse({
        usuario: { ...usuarioBase, organizacao_id: null, papel: 'super_admin' },
        organizacao: null,
        unidades: [],
      }).organizacao,
    ).toBeNull();

    expect(
      meResponseSchema.safeParse({
        usuario: usuarioBase,
        unidades: [],
      }).success,
    ).toBe(false);

    const dispositivoComContexto = {
      id: UUID_1,
      organizacao_id: UUID_2,
      unidade_id: UUID_3,
      tipo: 'tv' as const,
      apelido: 'TV Recepção',
      mesa_padrao_id: null,
      escopos: [],
      ultimo_heartbeat_em: null,
      revogado_em: null,
      criado_em: NOW_ISO,
      organizacao_slug: 'clinica-alfa',
      organizacao_nome: 'Clinica Alfa',
      unidade_slug: 'matriz',
      unidade_nome: 'Unidade Matriz',
    };

    expect(
      statusPareamentoResponseSchema.parse({
        codigo: 'AB7K9M',
        status: 'pareado',
        expira_em: NOW_ISO,
        dispositivo: dispositivoComContexto,
        device_secret: 'secret-token',
      }).dispositivo?.unidade_slug,
    ).toBe('matriz');

    expect(
      deviceSessionRefreshResponseSchema.parse({
        ok: true,
        dispositivo: dispositivoComContexto,
      }).dispositivo.organizacao_slug,
    ).toBe('clinica-alfa');

    for (const missingKey of [
      'organizacao_slug',
      'organizacao_nome',
      'unidade_slug',
      'unidade_nome',
    ] as const) {
      const partial = { ...dispositivoComContexto };
      delete partial[missingKey];
      expect(
        statusPareamentoResponseSchema.safeParse({
          codigo: 'AB7K9M',
          status: 'pareado',
          expira_em: NOW_ISO,
          dispositivo: partial,
          device_secret: null,
        }).success,
      ).toBe(false);
      expect(
        deviceSessionRefreshResponseSchema.safeParse({
          ok: true,
          dispositivo: partial,
        }).success,
      ).toBe(false);
    }
  });
});

describe('Contratos dos 5 streams SSE, LISTEN/NOTIFY e isolamento QueueTransport', () => {
  it('cobre os 5 streams SSE e payload qflow_events', () => {
    expect(SSE_STREAM_NAMES).toEqual(['totem', 'tv', 'station', 'noc', 'ticket']);

    const notify = qflowNotifyPayloadSchema.parse({
      seq: 42,
      organizacao_id: UUID_1,
      unidade_id: UUID_2,
      tipo: 'chamada',
      passagem_id: UUID_3,
      criado_em: NOW_ISO,
    });
    expect(notify.seq).toBe(42);

    const totemSnap = totemStreamSnapshotSchema.parse({
      unidade: {
        id: UUID_2,
        nome: 'Unidade Centro',
        slug: 'unidade-centro',
        recepcao_aberta: true,
        fonte_extra_grande_padrao: false,
        impressao_termica: false,
        dicionario_rotulos: { rotulo_pessoa: 'Paciente' },
      },
      filas_ativas: [],
      expediente_status: 'aberto',
      last_seq: 10,
      server_now: NOW_ISO,
    });
    expect(totemSnap.last_seq).toBe(10);

    const totemEvt = totemStreamEventSchema.parse({
      type: 'expediente_status_changed',
      seq: 11,
      server_now: NOW_ISO,
      data: {
        status: 'drenando',
        recepcao_aberta: false,
      },
    });
    expect(totemEvt.type).toBe('expediente_status_changed');

    const tvSnap = tvStreamSnapshotSchema.parse({
      ultimas_chamadas: [
        {
          passagem_id: UUID_3,
          codigo: 'P-042',
          fila_nome: null,
          destino_nome: null,
          mesa_nome: 'Consultorio 04',
          rotulo_mesa: 'Consultorio',
          cor_swatch: 'cobalt',
          chamada_em: NOW_ISO,
          total_chamadas: 1,
        },
      ],
      midia_tv: true,
      video_propaganda_url: null,
      voz_sintetizada: true,
      modo_privacidade_lgpd: true,
      recepcao_aberta: true,
      last_seq: 12,
      server_now: NOW_ISO,
    });
    expect(tvSnap.modo_privacidade_lgpd).toBe(true);

    const tvSnapEnriched = tvStreamSnapshotSchema.parse({
      organizacao: { nome: 'Clinica Alfa', slug: 'clinica-alfa' },
      unidade: { nome: 'Matriz', slug: 'matriz' },
      escopo_ativo: {
        filtrado: true,
        quantidade_filtros: 1,
        rotulos: [],
      },
      ultimas_chamadas: [],
      midia_tv: false,
      video_propaganda_url: null,
      voz_sintetizada: true,
      modo_privacidade_lgpd: true,
      recepcao_aberta: true,
      last_seq: 13,
      server_now: NOW_ISO,
    });
    expect(tvSnapEnriched.organizacao?.slug).toBe('clinica-alfa');
    expect(tvSnapEnriched.escopo_ativo?.filtrado).toBe(true);

    const tvSnapDetailed = tvStreamSnapshotSchema.parse({
      organizacao: { nome: 'Clinica Alfa', slug: 'clinica-alfa' },
      unidade: { nome: 'Matriz', slug: 'matriz' },
      escopo_ativo: {
        filtrado: true,
        quantidade_filtros: 2,
        rotulos: ['Cardiologia', 'Triagem'],
      },
      ultimas_chamadas: [],
      midia_tv: false,
      video_propaganda_url: null,
      voz_sintetizada: true,
      modo_privacidade_lgpd: false,
      recepcao_aberta: true,
      last_seq: 14,
      server_now: NOW_ISO,
    });
    expect(tvSnapDetailed.escopo_ativo?.rotulos).toEqual(['Cardiologia', 'Triagem']);

    const tvConfigEvt = tvStreamEventSchema.parse({
      type: 'unit_config_updated',
      seq: 15,
      server_now: NOW_ISO,
      data: {
        midia_tv: false,
        video_propaganda_url: null,
        voz_sintetizada: true,
        modo_privacidade_lgpd: false,
        recepcao_aberta: true,
        escopo_ativo: {
          filtrado: true,
          quantidade_filtros: 1,
          rotulos: ['Cardiologia'],
        },
      },
    });
    expect(tvConfigEvt.type).toBe('unit_config_updated');

    // Strict schema on escopo_ativo rejects unexpected fields
    expect(
      tvEscopoAtivoSchema.safeParse({
        filtrado: true,
        quantidade_filtros: 1,
        rotulos: [],
        destino_id: UUID_1,
      }).success,
    ).toBe(false);

    // Strict schema guarantees SLA/TMA cannot leak into TV call payload
    expect(
      tvChamadaItemSchema.safeParse({
        passagem_id: UUID_3,
        codigo: 'P-042',
        fila_nome: null,
        destino_nome: null,
        mesa_nome: 'Consultorio 04',
        rotulo_mesa: 'Consultorio',
        cor_swatch: 'cobalt',
        chamada_em: NOW_ISO,
        total_chamadas: 1,
        estourou_sla: true,
      }).success,
    ).toBe(false);

    expect(
      stationStreamSnapshotSchema.safeParse({
        mesas: [],
        filas: [],
        etapas: [],
        destinos: [],
        passagens_ativas: [],
        passagens_puladas: [],
        encaminhados_recentes: [],
        swrr_scopes: [],
        last_seq: 15,
        server_now: NOW_ISO,
      }).success,
    ).toBe(true);

    expect(
      nocStreamSnapshotSchema.safeParse({
        mesas: [],
        filas: [],
        etapas: [],
        destinos: [],
        passagens_ativas: [],
        kpis_expediente: {
          fila_agora: 0,
          acima_sla: 0,
          em_atendimento: 0,
          mesas_abertas: 0,
          mesas_pausa: 0,
          mesas_fechadas: 0,
          tma_segundos: null,
          taxa_conclusao: null,
        },
        series_horarias: [],
        dispositivos_status: [],
        alertas_ativos: [],
        last_seq: 15,
        server_now: NOW_ISO,
      }).success,
    ).toBe(true);

    const ticketSnap = ticketStreamSnapshotSchema.parse({
      codigo: 'P-042',
      fila_cor_swatch: 'cobalt',
      estado: 'esperando',
      etapa_atual: 'Recepcao',
      destino_atual: 'Recepcao Principal',
      mesa_atual: null,
      pessoas_a_frente: 2,
      tem_prioridade_maior: true,
      total_chamadas: 0,
      chamada_em: null,
      last_seq: 20,
      server_now: NOW_ISO,
    });
    expect(ticketSnap.pessoas_a_frente).toBe(2);

    expect(
      ticketStreamEventSchema.parse({
        type: 'token_expired',
        seq: 21,
        server_now: NOW_ISO,
        data: { motivo: 'expediente_encerrado' },
      }).type,
    ).toBe('token_expired');
  });

  it('isola QueueTransport de DemoTransportControls em tempo de compilacao', () => {
    expectTypeOf<keyof QueueTransport & keyof DemoTransportControls>().toBeNever();
  });

  it('valida estritamente as 4 tags BCP 47 canonicas de locale e rejeita tags invalidas', () => {
    for (const valid of ['en', 'pt-BR', 'es', 'zh-CN'] as const) {
      expect(qflowLocaleSchema.parse(valid)).toBe(valid);
    }

    for (const invalid of ['', 'pt', 'pt_BR', 'pt-br', 'pt-PT', 'es-ES', 'zh', 'zh-TW', 'zh-HK', 'fr', 'en-US']) {
      expect(qflowLocaleSchema.safeParse(invalid).success).toBe(false);
    }

    expect(
      criarUnidadeInputSchema.parse({
        nome: 'Unit EN',
        slug: 'unit-en',
        template_nicho: 'direto',
        locale: 'zh-CN',
      }).locale,
    ).toBe('zh-CN');

    expect(
      atualizarConfiguracoesUnidadeInputSchema.safeParse({ locale: 'fr-FR' }).success,
    ).toBe(false);
    expect(
      atualizarUsuarioInputSchema.parse({ locale: null }).locale,
    ).toBeNull();
    expect(
      atualizarUsuarioInputSchema.safeParse({ locale: 'pt_BR' }).success,
    ).toBe(false);
  });
});
