import type { CorSwatchKey, TemplateNichoKey } from './constants.js';
import type { DicionarioRotulos } from './types.js';

export interface NicheFilaTemplate {
  nome: string;
  prefixo: string;
  obrigatoria: boolean;
  peso: number;
  sla_minutos: number | null;
  encaminha_por_padrao: boolean;
  descricao_curta: string | null;
  icone: string;
  cor_swatch: CorSwatchKey;
}

export interface NicheDestinoTemplate {
  nome: string;
  sla_minutos: number | null;
}

export interface NicheEtapaTemplate {
  nome: string;
  ordem: number;
  rotulo_mesa: string;
  meta_tma_minutos: number | null;
  destinos: NicheDestinoTemplate[];
}

export interface NicheTemplateDefinition {
  key: TemplateNichoKey;
  nome: string;
  modo_multi_etapa: boolean;
  modo_privacidade_lgpd: boolean;
  dicionario_rotulos: DicionarioRotulos;
  etapas: NicheEtapaTemplate[];
  filas_iniciais: NicheFilaTemplate[];
}

export const NICHE_TEMPLATES: Record<TemplateNichoKey, NicheTemplateDefinition> = {
  saude: {
    key: 'saude',
    nome: 'Clinica Medica & Laboratorio',
    modo_multi_etapa: true,
    modo_privacidade_lgpd: true,
    dicionario_rotulos: {
      rotulo_pessoa: 'Paciente',
    },
    etapas: [
      {
        nome: 'Recepcao',
        ordem: 1,
        rotulo_mesa: 'Guiche',
        meta_tma_minutos: 4,
        destinos: [{ nome: 'Recepcao Principal', sla_minutos: 10 }],
      },
      {
        nome: 'Atendimento Clinico',
        ordem: 2,
        rotulo_mesa: 'Consultorio',
        meta_tma_minutos: 15,
        destinos: [
          { nome: 'Triagem', sla_minutos: 10 },
          { nome: 'Consultorio', sla_minutos: 20 },
          { nome: 'Sala de Exame', sla_minutos: 15 },
        ],
      },
    ],
    filas_iniciais: [
      {
        nome: 'Especial 80+',
        prefixo: 'E',
        obrigatoria: true,
        peso: 3,
        sla_minutos: 10,
        encaminha_por_padrao: true,
        descricao_curta: 'Prioridade especial por lei (80 anos ou mais)',
        icone: 'HeartHandshake',
        cor_swatch: 'crimson',
      },
      {
        nome: 'Prioridade Legal',
        prefixo: 'P',
        obrigatoria: true,
        peso: 2,
        sla_minutos: 15,
        encaminha_por_padrao: true,
        descricao_curta: '60+, gestantes, lactantes, PCD e colo',
        icone: 'Accessibility',
        cor_swatch: 'cobalt',
      },
      {
        nome: 'Atendimento Geral',
        prefixo: 'G',
        obrigatoria: false,
        peso: 1,
        sla_minutos: 25,
        encaminha_por_padrao: true,
        descricao_curta: 'Consultas, exames e cadastro inicial',
        icone: 'Users',
        cor_swatch: 'emerald',
      },
      {
        nome: 'Retirada de Resultados',
        prefixo: 'R',
        obrigatoria: false,
        peso: 1,
        sla_minutos: 15,
        encaminha_por_padrao: false,
        descricao_curta: 'Entrega rapida de laudos e exames',
        icone: 'FileText',
        cor_swatch: 'teal',
      },
    ],
  },
  varejo: {
    key: 'varejo',
    nome: 'Varejo, Autopecas & Distribuidoras',
    modo_multi_etapa: true,
    modo_privacidade_lgpd: false,
    dicionario_rotulos: {
      rotulo_pessoa: 'Cliente',
    },
    etapas: [
      {
        nome: 'Vendas',
        ordem: 1,
        rotulo_mesa: 'Balcao',
        meta_tma_minutos: 8,
        destinos: [{ nome: 'Balcao de Vendas', sla_minutos: 10 }],
      },
      {
        nome: 'Pagamento',
        ordem: 2,
        rotulo_mesa: 'Caixa',
        meta_tma_minutos: 4,
        destinos: [{ nome: 'Caixa', sla_minutos: 10 }],
      },
      {
        nome: 'Entrega',
        ordem: 3,
        rotulo_mesa: 'Expedicao',
        meta_tma_minutos: 6,
        destinos: [{ nome: 'Expedicao / Retirada', sla_minutos: 15 }],
      },
    ],
    filas_iniciais: [
      {
        nome: 'Especial 80+',
        prefixo: 'E',
        obrigatoria: true,
        peso: 3,
        sla_minutos: 10,
        encaminha_por_padrao: true,
        descricao_curta: 'Prioridade especial 80+',
        icone: 'HeartHandshake',
        cor_swatch: 'crimson',
      },
      {
        nome: 'Prioridade Legal',
        prefixo: 'P',
        obrigatoria: true,
        peso: 2,
        sla_minutos: 15,
        encaminha_por_padrao: true,
        descricao_curta: '60+, gestantes e PCD',
        icone: 'Accessibility',
        cor_swatch: 'cobalt',
      },
      {
        nome: 'Atendimento Geral',
        prefixo: 'G',
        obrigatoria: false,
        peso: 1,
        sla_minutos: 20,
        encaminha_por_padrao: true,
        descricao_curta: 'Orcamentos e atendimento no balcao',
        icone: 'ShoppingBag',
        cor_swatch: 'emerald',
      },
      {
        nome: 'Retirada Rapida',
        prefixo: 'R',
        obrigatoria: false,
        peso: 1,
        sla_minutos: 12,
        encaminha_por_padrao: false,
        descricao_curta: 'Pedidos pagos e retirada expressa',
        icone: 'PackageCheck',
        cor_swatch: 'teal',
      },
    ],
  },
  direto: {
    key: 'direto',
    nome: 'Atendimento Direto',
    modo_multi_etapa: false,
    modo_privacidade_lgpd: false,
    dicionario_rotulos: {
      rotulo_pessoa: 'Cidadao / Cliente',
    },
    etapas: [
      {
        nome: 'Atendimento',
        ordem: 1,
        rotulo_mesa: 'Mesa',
        meta_tma_minutos: 10,
        destinos: [{ nome: 'Atendimento Principal', sla_minutos: 15 }],
      },
    ],
    filas_iniciais: [
      {
        nome: 'Especial 80+',
        prefixo: 'E',
        obrigatoria: true,
        peso: 3,
        sla_minutos: 10,
        encaminha_por_padrao: false,
        descricao_curta: 'Prioridade especial 80+',
        icone: 'HeartHandshake',
        cor_swatch: 'crimson',
      },
      {
        nome: 'Prioridade Legal',
        prefixo: 'P',
        obrigatoria: true,
        peso: 2,
        sla_minutos: 15,
        encaminha_por_padrao: false,
        descricao_curta: '60+, gestantes, lactantes e PCD',
        icone: 'Accessibility',
        cor_swatch: 'cobalt',
      },
      {
        nome: 'Atendimento Geral',
        prefixo: 'G',
        obrigatoria: false,
        peso: 1,
        sla_minutos: 25,
        encaminha_por_padrao: false,
        descricao_curta: 'Atendimento presencial geral',
        icone: 'Users',
        cor_swatch: 'emerald',
      },
      {
        nome: 'Retirada de Documentos',
        prefixo: 'R',
        obrigatoria: false,
        peso: 1,
        sla_minutos: 15,
        encaminha_por_padrao: false,
        descricao_curta: 'Entrega de documentos prontos',
        icone: 'FileCheck',
        cor_swatch: 'teal',
      },
    ],
  },
};

export function getNicheTemplate(key: TemplateNichoKey): NicheTemplateDefinition {
  return NICHE_TEMPLATES[key];
}
