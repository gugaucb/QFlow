import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  COR_SWATCH_KEYS,
  CURATED_SWATCHES,
  DomainError,
  NICHE_TEMPLATES,
  calcularDataOperacional,
  calcularTaxaConclusao,
  calcularTempoEsperaSegundos,
  calcularTmaSegundos,
  formatarLinhaCsv,
  getNicheTemplate,
  getSwatchTokens,
  isCodigoSeguro,
  isCorSwatchValida,
  isPinTrivial,
  sanitizarCelulaCsv,
  validarConfiguracaoFilas,
  validarEdicaoFila,
  validarExclusaoFila,
  validarPinAtendente,
  validarPrefixoFila,
  validarReaplicacaoTemplateNicho,
  type Fila,
  type Passagem,
  type UnidadeOperacionalState,
} from '../src/index.js';

function makeFila(overrides: Partial<Fila> = {}): Fila {
  return {
    id: 'fila-1',
    unidade_id: 'unidade-1',
    nome: 'Atendimento Geral',
    prefixo: 'G',
    obrigatoria: false,
    peso: 1,
    sla_minutos: 20,
    encaminha_por_padrao: false,
    descricao_curta: null,
    icone: 'Users',
    cor_swatch: 'emerald',
    ativo: true,
    ...overrides,
  };
}

describe('Swatches AAA e alfabeto seguro', () => {
  it('expoe exatamente os 8 swatches curados AAA do DESIGN.md', () => {
    expect(COR_SWATCH_KEYS).toEqual([
      'crimson',
      'cobalt',
      'emerald',
      'teal',
      'amber',
      'violet',
      'rose',
      'slate',
    ]);
    expect(CURATED_SWATCHES.crimson.light_bg).toBe('#991b1b');
    expect(CURATED_SWATCHES.amber.light_ink).toBe('#111318');
    expect(getSwatchTokens('cobalt').dark_accent).toBe('#93c5fd');
    expect(isCorSwatchValida('emerald')).toBe(true);
    expect(isCorSwatchValida('#ff00ff')).toBe(false);
  });

  it('rejeita caracteres ambiguos 0/O/1/I/L em codigos seguros', () => {
    expect(isCodigoSeguro('A2B9', 4)).toBe(true);
    expect(isCodigoSeguro('K7M3P9', 6)).toBe(true);
    expect(isCodigoSeguro('A0B2', 4)).toBe(false);
    expect(isCodigoSeguro('AOB2', 4)).toBe(false);
    expect(isCodigoSeguro('A1B2', 4)).toBe(false);
    expect(isCodigoSeguro('AIB2', 4)).toBe(false);
    expect(isCodigoSeguro('ALB2', 4)).toBe(false);
    expect(isCodigoSeguro('A2B', 4)).toBe(false);
  });
});

describe('Validacao de PIN de Atendente', () => {
  it('rejeita PINs repetidos, sequenciais, pares repetidos e formato invalido', () => {
    const triviais = [
      '0000',
      '1111',
      '9999',
      '0123',
      '1234',
      '6789',
      '7890',
      '9876',
      '4321',
      '3210',
      '0987',
      '1212',
      '1122',
      '0099',
    ];
    for (const pin of triviais) {
      expect(isPinTrivial(pin), `esperava ${pin} trivial`).toBe(true);
      expect(() => validarPinAtendente(pin)).toThrowError(DomainError);
    }

    expect(() => validarPinAtendente('123')).toThrowError(DomainError);
    expect(() => validarPinAtendente('12ab')).toThrowError(DomainError);
  });

  it('aceita PINs nao triviais de 4 digitos', () => {
    for (const pin of ['4829', '7391', '2058', '8417']) {
      expect(isPinTrivial(pin)).toBe(false);
      expect(() => validarPinAtendente(pin)).not.toThrow();
    }
  });
});

describe('Protecao das Filas obrigatorias E/P e imutabilidade do prefixo', () => {
  const filaE = makeFila({
    id: 'fila-e',
    nome: 'Especial 80+',
    prefixo: 'E',
    obrigatoria: true,
    peso: 3,
    cor_swatch: 'crimson',
  });
  const filaP = makeFila({
    id: 'fila-p',
    nome: 'Prioridade Legal 60+',
    prefixo: 'P',
    obrigatoria: true,
    peso: 2,
    cor_swatch: 'cobalt',
  });
  const filaG = makeFila({
    id: 'fila-g',
    nome: 'Atendimento Geral',
    prefixo: 'G',
    obrigatoria: false,
    peso: 1,
    cor_swatch: 'emerald',
  });

  it('valida prefixos de 1 ou 2 letras maiusculas', () => {
    expect(() => validarPrefixoFila('E')).not.toThrow();
    expect(() => validarPrefixoFila('RX')).not.toThrow();
    expect(() => validarPrefixoFila('e')).toThrowError(DomainError);
    expect(() => validarPrefixoFila('ABC')).toThrowError(DomainError);
    expect(() => validarPrefixoFila('1A')).toThrowError(DomainError);
  });

  it('exige E e P obrigatorias ativas e peso(E) >= peso(P) >= 1', () => {
    expect(() => validarConfiguracaoFilas([filaE, filaP, filaG])).not.toThrow();

    expect(() =>
      validarConfiguracaoFilas([
        { ...filaE, peso: 1 },
        { ...filaP, peso: 2 },
        filaG,
      ]),
    ).toThrowError(DomainError);

    expect(() => validarConfiguracaoFilas([filaE, filaG])).toThrowError(DomainError);
    expect(() =>
      validarConfiguracaoFilas([filaE, { ...filaP, ativo: false }, filaG]),
    ).toThrowError(DomainError);
  });

  it('bloqueia alteracao de prefixo, desativacao de E/P e exclusao de E/P', () => {
    expect(() =>
      validarEdicaoFila(filaG, { prefixo: 'X' }, [filaE, filaP, filaG]),
    ).toThrowError(expect.objectContaining({ code: 'PREFIX_IMMUTABLE' }));

    expect(() =>
      validarEdicaoFila(filaE, { ativo: false }, [filaE, filaP, filaG]),
    ).toThrowError(expect.objectContaining({ code: 'QUEUE_MANDATORY_PROTECTED' }));

    expect(() =>
      validarEdicaoFila(filaP, { peso: 5 }, [filaE, filaP, filaG]),
    ).toThrowError(expect.objectContaining({ code: 'QUEUE_MANDATORY_PROTECTED' }));

    expect(() => validarExclusaoFila(filaE)).toThrowError(
      expect.objectContaining({ code: 'QUEUE_MANDATORY_PROTECTED' }),
    );
    expect(() => validarExclusaoFila(filaG)).not.toThrow();
  });

  it('bloqueia reaplicacao de Template de Nicho com recepcao aberta ou passagem ativa', () => {
    const baseState: UnidadeOperacionalState = {
      unidade_id: 'u-1',
      recepcao_aberta: false,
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
      etapas: [],
      destinos: [],
      filas: [filaE, filaP, filaG],
      mesas: [],
      senhas: [],
      passagens: [],
      swrr_scopes: [],
      contadores_por_fila: {},
    };

    expect(() => validarReaplicacaoTemplateNicho(baseState)).not.toThrow();
    expect(() =>
      validarReaplicacaoTemplateNicho({ ...baseState, recepcao_aberta: true }),
    ).toThrowError(expect.objectContaining({ code: 'TEMPLATE_REAPPLY_BLOCKED' }));

    const ativa: Passagem = {
      id: 'pas-1',
      unidade_id: 'u-1',
      expediente_id: 'exp-1',
      senha_id: 'sen-1',
      fila_id: 'fila-g',
      etapa_id: 'et-1',
      destino_id: 'dest-1',
      ordem: 1,
      estado: 'esperando',
      mesa_id: null,
      atendente_id: null,
      sla_minutos_aplicado: null,
      estourou_sla: null,
      entrada_em: '2026-12-10T11:00:00.000Z',
      chamada_em: null,
      finalizada_em: null,
      total_chamadas: 0,
      ultima_chamada_em: null,
    };

    expect(() =>
      validarReaplicacaoTemplateNicho({ ...baseState, passagens: [ativa] }),
    ).toThrowError(expect.objectContaining({ code: 'TEMPLATE_REAPPLY_BLOCKED' }));
  });
});

describe('Calculo de data_operacional na virada com timezone', () => {
  it('calcula data local considerando timezone e hora_virada_expediente', () => {
    // 2026-12-11T02:30:00Z == 2026-12-10 23:30:00 in America/Sao_Paulo (-03:00)
    expect(
      calcularDataOperacional('2026-12-11T02:30:00.000Z', 'America/Sao_Paulo', '00:00'),
    ).toBe('2026-12-10');

    // 2026-12-11T03:00:00Z == 2026-12-11 00:00:00 in America/Sao_Paulo (-03:00)
    expect(
      calcularDataOperacional('2026-12-11T03:00:00.000Z', 'America/Sao_Paulo', '00:00'),
    ).toBe('2026-12-11');

    // Com virada as 05:00 locais: 04:59 ainda pertence ao dia anterior
    expect(
      calcularDataOperacional('2026-12-11T07:59:59.000Z', 'America/Sao_Paulo', '05:00'),
    ).toBe('2026-12-10');
    expect(
      calcularDataOperacional('2026-12-11T08:00:00.000Z', 'America/Sao_Paulo', '05:00'),
    ).toBe('2026-12-11');

    // Fuso -04:00 (America/Manaus) vs -03:00 (America/Sao_Paulo) no mesmo instante UTC
    expect(
      calcularDataOperacional('2026-12-11T03:30:00.000Z', 'America/Manaus', '00:00'),
    ).toBe('2026-12-10');
  });

  it('mantem formato YYYY-MM-DD valido sob fuso e horarios aleatorios (fast-check)', () => {
    const timezones = ['America/Sao_Paulo', 'America/Manaus', 'America/Noronha', 'UTC'];
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2025-01-01T00:00:00Z'), max: new Date('2028-12-31T23:59:59Z') }),
        fc.constantFrom(...timezones),
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        (date, tz, hour, minute) => {
          const virada = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
          const res = calcularDataOperacional(date.toISOString(), tz, virada);
          expect(res).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('Templates de Nicho, CSV anti-injection e KPIs', () => {
  it('define os 3 Templates de Nicho canonicos (saude, varejo, direto)', () => {
    expect(Object.keys(NICHE_TEMPLATES)).toEqual(['saude', 'varejo', 'direto']);

    const saude = getNicheTemplate('saude');
    expect(saude.modo_multi_etapa).toBe(true);
    expect(saude.modo_privacidade_lgpd).toBe(true);
    expect(saude.dicionario_rotulos.rotulo_pessoa).toBe('Paciente');
    expect(saude.filas_iniciais.find((f) => f.prefixo === 'E')?.encaminha_por_padrao).toBe(true);
    expect(saude.filas_iniciais.find((f) => f.prefixo === 'R')?.encaminha_por_padrao).toBe(false);

    const varejo = getNicheTemplate('varejo');
    expect(varejo.modo_multi_etapa).toBe(true);
    expect(varejo.modo_privacidade_lgpd).toBe(false);
    expect(varejo.etapas.length).toBe(3);

    const direto = getNicheTemplate('direto');
    expect(direto.modo_multi_etapa).toBe(false);
    expect(direto.modo_privacidade_lgpd).toBe(false);
    expect(direto.filas_iniciais.every((f) => !f.encaminha_por_padrao)).toBe(true);
  });

  it('neutraliza payloads CSV iniciados por =, +, -, @, tab ou CR', () => {
    expect(sanitizarCelulaCsv('=cmd|"/C calc"!A0')).toBe("'=cmd|\"/C calc\"!A0");
    expect(sanitizarCelulaCsv('+SUM(1+1)')).toBe("'+SUM(1+1)");
    expect(sanitizarCelulaCsv('-1+2')).toBe("'-1+2");
    expect(sanitizarCelulaCsv('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizarCelulaCsv('Normal text')).toBe('Normal text');

    expect(formatarLinhaCsv(['E-001', '=1+1', 'Texto; com ponto e virgula'])).toBe(
      'E-001;\'=1+1;"Texto; com ponto e virgula"',
    );

    fc.assert(
      fc.property(fc.constantFrom('=', '+', '-', '@'), fc.string(), (prefix, rest) => {
        const sanitized = sanitizarCelulaCsv(`${prefix}${rest}`);
        expect(sanitized.startsWith(`'${prefix}`)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('calcula Taxa de Conclusao (excluindo expirada), TMA e tempo de espera', () => {
    const base: Passagem = {
      id: 'p1',
      unidade_id: 'u1',
      expediente_id: 'e1',
      senha_id: 's1',
      fila_id: 'f1',
      etapa_id: 'et1',
      destino_id: 'd1',
      ordem: 1,
      estado: 'concluida',
      mesa_id: 'm1',
      atendente_id: 'a1',
      sla_minutos_aplicado: 15,
      estourou_sla: false,
      entrada_em: '2026-12-10T10:00:00.000Z',
      chamada_em: '2026-12-10T10:05:00.000Z',
      finalizada_em: '2026-12-10T10:15:00.000Z',
      total_chamadas: 1,
      ultima_chamada_em: '2026-12-10T10:05:00.000Z',
    };
    const pulada: Passagem = { ...base, id: 'p2', estado: 'pulada', finalizada_em: null };
    const expirada: Passagem = {
      ...base,
      id: 'p3',
      estado: 'expirada',
      chamada_em: null,
      finalizada_em: '2026-12-10T18:00:00.000Z',
    };

    expect(calcularTaxaConclusao([base, base, base, pulada, expirada])).toBe(0.75);
    expect(calcularTaxaConclusao([expirada])).toBeNull();
    expect(calcularTmaSegundos([base])).toBe(600);
    expect(calcularTempoEsperaSegundos(base, '2026-12-10T10:20:00.000Z')).toBe(300);
  });
});
