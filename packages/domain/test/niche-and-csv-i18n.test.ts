import { describe, expect, it } from 'vitest';
import {
  AUDIT_CSV_HEADERS_BY_LOCALE,
  AUDIT_EVENT_LABELS_BY_LOCALE,
  CSV_UTF8_BOM,
  EVENTO_SENHA_TIPOS,
  NICHE_TEMPLATES,
  NICHE_TEMPLATES_BY_LOCALE,
  PASSAGEM_ESTADOS,
  PASSAGEM_ESTADO_LABELS_BY_LOCALE,
  QFLOW_LOCALES,
  TEMPLATE_NICHO_KEYS,
  formatarCsvAuditoria,
  formatarDataCsv,
  getAuditEventLabel,
  getCsvDelimiterForLocale,
  getNicheTemplate,
  getPassagemEstadoLabel,
  sanitizarCelulaCsv,
} from '../src/index.js';

describe('Niche Templates i18n', () => {
  it('keeps NICHE_TEMPLATES equal to pt-BR for backward compatibility', () => {
    expect(NICHE_TEMPLATES_BY_LOCALE['pt-BR']).toBe(NICHE_TEMPLATES);
    for (const key of TEMPLATE_NICHO_KEYS) {
      expect(getNicheTemplate(key)).toEqual(NICHE_TEMPLATES[key]);
      expect(getNicheTemplate(key, 'pt-BR')).toEqual(NICHE_TEMPLATES[key]);
    }
  });

  it('preserves queue prefixes, weights, mandatory flags, SLAs, and stage ordering across all 4 locales', () => {
    for (const key of TEMPLATE_NICHO_KEYS) {
      const base = NICHE_TEMPLATES[key];
      for (const locale of QFLOW_LOCALES) {
        const localized = getNicheTemplate(key, locale);
        expect(localized.key).toBe(base.key);
        expect(localized.modo_multi_etapa).toBe(base.modo_multi_etapa);
        expect(localized.modo_privacidade_lgpd).toBe(base.modo_privacidade_lgpd);
        expect(localized.nome.trim().length).toBeGreaterThan(0);
        expect(localized.dicionario_rotulos.rotulo_pessoa.trim().length).toBeGreaterThan(0);

        expect(localized.etapas).toHaveLength(base.etapas.length);
        localized.etapas.forEach((etapa, idx) => {
          const baseEtapa = base.etapas[idx]!;
          expect(etapa.ordem).toBe(baseEtapa.ordem);
          expect(etapa.meta_tma_minutos).toBe(baseEtapa.meta_tma_minutos);
          expect(etapa.nome.trim().length).toBeGreaterThan(0);
          expect(etapa.rotulo_mesa.trim().length).toBeGreaterThan(0);
          expect(etapa.destinos).toHaveLength(baseEtapa.destinos.length);
          etapa.destinos.forEach((dest, dIdx) => {
            expect(dest.sla_minutos).toBe(baseEtapa.destinos[dIdx]!.sla_minutos);
            expect(dest.nome.trim().length).toBeGreaterThan(0);
          });
        });

        expect(localized.filas_iniciais).toHaveLength(base.filas_iniciais.length);
        localized.filas_iniciais.forEach((fila, idx) => {
          const baseFila = base.filas_iniciais[idx]!;
          expect(fila.prefixo).toBe(baseFila.prefixo);
          expect(fila.peso).toBe(baseFila.peso);
          expect(fila.obrigatoria).toBe(baseFila.obrigatoria);
          expect(fila.sla_minutos).toBe(baseFila.sla_minutos);
          expect(fila.encaminha_por_padrao).toBe(baseFila.encaminha_por_padrao);
          expect(fila.icone).toBe(baseFila.icone);
          expect(fila.cor_swatch).toBe(baseFila.cor_swatch);
          expect(fila.nome.trim().length).toBeGreaterThan(0);
        });
      }
    }
  });

  it('adapts priority queue terminology culturally per locale', () => {
    expect(getNicheTemplate('saude', 'pt-BR').filas_iniciais.map((f) => f.nome).slice(0, 2)).toEqual([
      'Especial 80+',
      'Prioridade Legal',
    ]);
    expect(getNicheTemplate('saude', 'en').filas_iniciais.map((f) => f.nome).slice(0, 2)).toEqual([
      'Priority 80+',
      'Legal Priority',
    ]);
    expect(getNicheTemplate('saude', 'es').filas_iniciais.map((f) => f.nome).slice(0, 2)).toEqual([
      'Prioridad 80+',
      'Prioridad legal',
    ]);
    expect(getNicheTemplate('saude', 'zh-CN').filas_iniciais.map((f) => f.nome).slice(0, 2)).toEqual([
      '80岁以上优先',
      '法定优先',
    ]);
  });

  it('normalizes regional locale aliases and falls back safely to en', () => {
    expect(getNicheTemplate('direto', 'zh-Hans').nome).toBe('直接办理');
    expect(getNicheTemplate('direto', 'es-MX').nome).toBe('Atención Directa');
    expect(getNicheTemplate('direto', 'zh-TW').nome).toBe('Direct Service');
    expect(getNicheTemplate('direto', 'fr-FR').nome).toBe('Direct Service');
  });
});

describe('Audit CSV i18n', () => {
  const sampleRow = {
    seq: 42,
    criado_em: '2026-12-13T17:30:05.000Z',
    data_operacional: '2026-12-13',
    tipo: 'chamada' as const,
    senha_codigo: 'P-012',
    fila_nome: 'Priority Legal',
    etapa_nome: 'Reception',
    destino_nome: 'Main Reception',
    mesa_nome: 'Desk 01',
    atendente_nome: 'Ana Silva',
    motivo: '=CMD("calc")',
    payload_json: '{"origem":"totem"}',
  };

  it('uses `;` for pt-BR/es and `,` for en/zh-CN, defaulting to `;`', () => {
    expect(getCsvDelimiterForLocale()).toBe(';');
    expect(getCsvDelimiterForLocale('pt-BR')).toBe(';');
    expect(getCsvDelimiterForLocale('es')).toBe(';');
    expect(getCsvDelimiterForLocale('en')).toBe(',');
    expect(getCsvDelimiterForLocale('zh-CN')).toBe(',');
  });

  it('covers all headers, event types, and passagem states across all 4 locales', () => {
    for (const locale of QFLOW_LOCALES) {
      expect(AUDIT_CSV_HEADERS_BY_LOCALE[locale]).toHaveLength(12);
      for (const tipo of EVENTO_SENHA_TIPOS) {
        expect(AUDIT_EVENT_LABELS_BY_LOCALE[locale][tipo].trim().length).toBeGreaterThan(0);
        expect(getAuditEventLabel(tipo, locale)).toBe(AUDIT_EVENT_LABELS_BY_LOCALE[locale][tipo]);
      }
      for (const estado of PASSAGEM_ESTADOS) {
        expect(PASSAGEM_ESTADO_LABELS_BY_LOCALE[locale][estado].trim().length).toBeGreaterThan(0);
        expect(getPassagemEstadoLabel(estado, locale)).toBe(
          PASSAGEM_ESTADO_LABELS_BY_LOCALE[locale][estado],
        );
      }
    }
  });

  it('emits UTF-8 BOM, localized headers/event names, unit timezone date, and formula neutralization', () => {
    // São Paulo is UTC-3 -> 17:30:05Z is 14:30:05
    const ptCsv = formatarCsvAuditoria([sampleRow], {
      locale: 'pt-BR',
      timeZone: 'America/Sao_Paulo',
    });
    expect(ptCsv.startsWith(CSV_UTF8_BOM)).toBe(true);
    const [ptHeader, ptData] = ptCsv.slice(CSV_UTF8_BOM.length).trimEnd().split('\n');
    expect(ptHeader).toContain('Sequência;Data e hora;Data operacional;Evento');
    expect(ptData).toContain('14:30:05');
    expect(ptData).toContain(';Chamada;');
    expect(ptData).toContain(`'=CMD`);

    const enCsv = formatarCsvAuditoria([sampleRow], {
      locale: 'en',
      timeZone: 'America/Sao_Paulo',
    });
    expect(enCsv.startsWith(CSV_UTF8_BOM)).toBe(true);
    const [enHeader, enData] = enCsv.slice(CSV_UTF8_BOM.length).trimEnd().split('\n');
    expect(enHeader).toContain('Seq,Timestamp,Service Day,Event');
    expect(enData).toContain('14:30:05');
    expect(enData).toContain(',Called,');
    expect(enData).toContain(`'=CMD`);

    const esCsv = formatarCsvAuditoria([sampleRow], {
      locale: 'es',
      timeZone: 'America/Sao_Paulo',
    });
    expect(esCsv.startsWith(CSV_UTF8_BOM)).toBe(true);
    const [esHeader, esData] = esCsv.slice(CSV_UTF8_BOM.length).trimEnd().split('\n');
    expect(esHeader).toContain('Secuencia;Fecha y hora;Jornada operativa;Evento');
    expect(esData).toContain(';Llamada;');

    const zhCsv = formatarCsvAuditoria([{ ...sampleRow, fila_nome: '法定优先' }], {
      locale: 'zh-CN',
      timeZone: 'Asia/Shanghai',
    });
    expect(zhCsv.startsWith(CSV_UTF8_BOM)).toBe(true);
    const [zhHeader, zhData] = zhCsv.slice(CSV_UTF8_BOM.length).trimEnd().split('\n');
    expect(zhHeader).toContain('序号,时间戳,营业日,事件');
    expect(zhData).toContain(',已叫号,');
    expect(zhData).toContain('法定优先');
    // Shanghai is UTC+8 -> next day 01:30:05
    expect(zhData).toContain('01:30:05');
  });

  it('neutralizes formula prefixes in sanitizarCelulaCsv and handles invalid timezone fallback', () => {
    expect(sanitizarCelulaCsv('=1+1')).toBe("'=1+1");
    expect(sanitizarCelulaCsv('+1+1')).toBe("'+1+1");
    expect(sanitizarCelulaCsv('-1+1')).toBe("'-1+1");
    expect(sanitizarCelulaCsv('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(formatarDataCsv('2026-12-13T17:30:05.000Z', { locale: 'en', timeZone: 'Invalid/TZ' })).toContain('17:30:05');
  });
});
