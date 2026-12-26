import type {
  AtendenteDto,
  DestinoDto,
  DispositivoPareadoDto,
  EtapaDto,
  EventoSenhaDto,
  FilaDto,
  MesaDto,
  PassagemDto,
  UnidadeDto,
} from '@qflow/contracts';
import type {
  AtendenteAuthModo,
  CorSwatchKey,
  DicionarioRotulos,
  DispositivoTipo,
  EventoSenhaTipo,
  HorariosFuncionamentoPorDia,
  QFlowLocale,
  TemplateNichoKey,
} from '@qflow/domain';
import {
  callAuthedJson,
  callAuthedText,
  type AuthedApiOptions,
} from './http-client.js';

export interface CriarFilaPayload {
  nome: string;
  prefixo: string;
  peso: number;
  sla_minutos: number | null;
  encaminha_por_padrao: boolean;
  descricao_curta: string | null;
  icone: string;
  cor_swatch: CorSwatchKey;
}

export interface AtualizarFilaPayload {
  nome?: string;
  peso?: number;
  sla_minutos?: number | null;
  encaminha_por_padrao?: boolean;
  descricao_curta?: string | null;
  icone?: string;
  cor_swatch?: CorSwatchKey;
  ativo?: boolean;
}

export interface CriarEtapaPayload {
  nome: string;
  ordem: number;
  rotulo_mesa: string;
  meta_tma_minutos: number | null;
}

export interface AtualizarEtapaPayload {
  nome?: string;
  ordem?: number;
  rotulo_mesa?: string;
  meta_tma_minutos?: number | null;
  ativo?: boolean;
}

export interface CriarDestinoPayload {
  etapa_id: string;
  nome: string;
  sla_minutos: number | null;
}

export interface AtualizarDestinoPayload {
  nome?: string;
  sla_minutos?: number | null;
  ativo?: boolean;
}

export interface CriarMesaPayload {
  etapa_id: string;
  destino_id: string;
  nome: string;
  fila_ids: string[];
}

export interface AtualizarMesaPayload {
  etapa_id?: string;
  destino_id?: string;
  nome?: string;
  fila_ids?: string[];
  ativo?: boolean;
}

export interface AtualizarConfiguracoesUnidadePayload {
  nome?: string;
  timezone?: string;
  locale?: QFlowLocale;
  hora_virada_expediente?: string;
  horario_funcionamento?: string;
  horarios_funcionamento?: HorariosFuncionamentoPorDia | null;
  modo_multi_etapa?: boolean;
  dicionario_rotulos?: DicionarioRotulos;
  voz_sintetizada?: boolean;
  fonte_extra_grande_padrao?: boolean;
  impressao_termica?: boolean;
  midia_tv?: boolean;
  video_propaganda_url?: string | null;
  modo_privacidade_lgpd?: boolean;
}

export interface CriarAtendentePayload {
  nome: string;
  modo_autenticacao: AtendenteAuthModo;
  pin?: string;
  usuario_id?: string;
}

export interface AtualizarAtendentePayload {
  nome?: string;
  ativo?: boolean;
}

export interface DispositivoEscopoPayload {
  etapa_id?: string | null;
  destino_id?: string | null;
}

export interface ConfirmarDispositivoPayload {
  codigo: string;
  tipo: DispositivoTipo;
  apelido: string;
  locale?: QFlowLocale | null;
  mesa_padrao_id?: string | null;
  escopos?: DispositivoEscopoPayload[];
}

export interface AtualizarDispositivoPayload {
  apelido?: string;
  locale?: QFlowLocale | null;
  mesa_padrao_id?: string | null;
  escopos?: DispositivoEscopoPayload[];
}

export interface ListarEventosParams {
  cursor_seq?: number;
  limite?: number;
  tipo?: EventoSenhaTipo;
  data_operacional?: string;
}

export interface ExportarCsvParams {
  de: string;
  ate: string;
  tipo?: EventoSenhaTipo;
  locale?: QFlowLocale;
}

export interface ReaplicarTemplateResult {
  unidade: UnidadeDto;
  etapas: EtapaDto[];
  destinos: DestinoDto[];
  filas: FilaDto[];
  mesas: MesaDto[];
}

export interface AdminUnitApi {
  listarFilas(unidadeId: string): Promise<{ filas: FilaDto[] }>;
  criarFila(unidadeId: string, input: CriarFilaPayload): Promise<{ fila: FilaDto }>;
  atualizarFila(
    unidadeId: string,
    filaId: string,
    input: AtualizarFilaPayload,
  ): Promise<{ fila: FilaDto }>;

  listarEtapas(unidadeId: string): Promise<{ etapas: EtapaDto[] }>;
  criarEtapa(unidadeId: string, input: CriarEtapaPayload): Promise<{ etapa: EtapaDto }>;
  atualizarEtapa(
    unidadeId: string,
    etapaId: string,
    input: AtualizarEtapaPayload,
  ): Promise<{ etapa: EtapaDto }>;

  listarDestinos(unidadeId: string): Promise<{ destinos: DestinoDto[] }>;
  criarDestino(
    unidadeId: string,
    input: CriarDestinoPayload,
  ): Promise<{ destino: DestinoDto }>;
  atualizarDestino(
    unidadeId: string,
    destinoId: string,
    input: AtualizarDestinoPayload,
  ): Promise<{ destino: DestinoDto }>;

  listarMesas(unidadeId: string): Promise<{ mesas: MesaDto[] }>;
  criarMesa(unidadeId: string, input: CriarMesaPayload): Promise<{ mesa: MesaDto }>;
  atualizarMesa(
    unidadeId: string,
    mesaId: string,
    input: AtualizarMesaPayload,
  ): Promise<{ mesa: MesaDto }>;

  atualizarConfiguracoes(
    unidadeId: string,
    input: AtualizarConfiguracoesUnidadePayload,
  ): Promise<{ unidade: UnidadeDto }>;
  reaplicarTemplate(
    unidadeId: string,
    templateNicho: TemplateNichoKey,
  ): Promise<ReaplicarTemplateResult>;

  listarAtendentes(unidadeId: string): Promise<{ atendentes: AtendenteDto[] }>;
  criarAtendente(
    unidadeId: string,
    input: CriarAtendentePayload,
  ): Promise<{ atendente: AtendenteDto }>;
  atualizarAtendente(
    unidadeId: string,
    atendenteId: string,
    input: AtualizarAtendentePayload,
  ): Promise<{ atendente: AtendenteDto }>;
  redefinirPinAtendente(
    unidadeId: string,
    atendenteId: string,
  ): Promise<{ atendente: AtendenteDto; pin_gerado: string }>;

  listarDispositivos(unidadeId: string): Promise<{ dispositivos: DispositivoPareadoDto[] }>;
  confirmarDispositivo(
    unidadeId: string,
    input: ConfirmarDispositivoPayload,
  ): Promise<{ dispositivo: DispositivoPareadoDto }>;
  atualizarDispositivo(
    unidadeId: string,
    dispositivoId: string,
    input: AtualizarDispositivoPayload,
  ): Promise<{ dispositivo: DispositivoPareadoDto }>;
  revogarDispositivo(
    unidadeId: string,
    dispositivoId: string,
  ): Promise<{ dispositivo: DispositivoPareadoDto }>;

  listarPendencias(unidadeId: string): Promise<{
    puladas: PassagemDto[];
    encaminhadas_aguardando: PassagemDto[];
  }>;
  listarEventos(
    unidadeId: string,
    query?: ListarEventosParams,
  ): Promise<{ eventos: EventoSenhaDto[]; next_cursor_seq: number | null }>;
  exportarCsvAuditoria(
    unidadeId: string,
    query: ExportarCsvParams,
  ): Promise<{ filename: string; content: string }>;
}

function unitBase(unidadeId: string): string {
  return `/api/v1/unidades/${encodeURIComponent(unidadeId)}`;
}

export function createAdminUnitApi(options: AuthedApiOptions = {}): AdminUnitApi {
  return {
    listarFilas(unidadeId) {
      return callAuthedJson(`${unitBase(unidadeId)}/filas`, { method: 'GET' }, options);
    },
    criarFila(unidadeId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/filas`,
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    atualizarFila(unidadeId, filaId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/filas/${encodeURIComponent(filaId)}`,
        { method: 'PATCH', bodyJson: input },
        options,
      );
    },

    listarEtapas(unidadeId) {
      return callAuthedJson(`${unitBase(unidadeId)}/etapas`, { method: 'GET' }, options);
    },
    criarEtapa(unidadeId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/etapas`,
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    atualizarEtapa(unidadeId, etapaId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/etapas/${encodeURIComponent(etapaId)}`,
        { method: 'PATCH', bodyJson: input },
        options,
      );
    },

    listarDestinos(unidadeId) {
      return callAuthedJson(`${unitBase(unidadeId)}/destinos`, { method: 'GET' }, options);
    },
    criarDestino(unidadeId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/destinos`,
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    atualizarDestino(unidadeId, destinoId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/destinos/${encodeURIComponent(destinoId)}`,
        { method: 'PATCH', bodyJson: input },
        options,
      );
    },

    listarMesas(unidadeId) {
      return callAuthedJson(`${unitBase(unidadeId)}/mesas`, { method: 'GET' }, options);
    },
    criarMesa(unidadeId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/mesas`,
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    atualizarMesa(unidadeId, mesaId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/mesas/${encodeURIComponent(mesaId)}`,
        { method: 'PATCH', bodyJson: input },
        options,
      );
    },

    atualizarConfiguracoes(unidadeId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/configuracoes`,
        { method: 'PATCH', bodyJson: input },
        options,
      );
    },
    reaplicarTemplate(unidadeId, templateNicho) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/template-nicho/reaplicar`,
        { method: 'POST', bodyJson: { template_nicho: templateNicho } },
        options,
      );
    },

    listarAtendentes(unidadeId) {
      return callAuthedJson(`${unitBase(unidadeId)}/atendentes`, { method: 'GET' }, options);
    },
    criarAtendente(unidadeId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/atendentes`,
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    atualizarAtendente(unidadeId, atendenteId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/atendentes/${encodeURIComponent(atendenteId)}`,
        { method: 'PATCH', bodyJson: input },
        options,
      );
    },
    redefinirPinAtendente(unidadeId, atendenteId) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/atendentes/${encodeURIComponent(atendenteId)}/redefinir-pin`,
        { method: 'POST', bodyJson: {} },
        options,
      );
    },

    listarDispositivos(unidadeId) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/dispositivos`,
        { method: 'GET' },
        options,
      );
    },
    confirmarDispositivo(unidadeId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/dispositivos`,
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    atualizarDispositivo(unidadeId, dispositivoId, input) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/dispositivos/${encodeURIComponent(dispositivoId)}`,
        { method: 'PATCH', bodyJson: input },
        options,
      );
    },
    revogarDispositivo(unidadeId, dispositivoId) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/dispositivos/${encodeURIComponent(dispositivoId)}`,
        { method: 'DELETE' },
        options,
      );
    },

    listarPendencias(unidadeId) {
      return callAuthedJson(
        `${unitBase(unidadeId)}/auditoria/pendencias`,
        { method: 'GET' },
        options,
      );
    },
    listarEventos(unidadeId, query = {}) {
      const search = new URLSearchParams();
      if (query.cursor_seq !== undefined) {
        search.set('cursor_seq', String(query.cursor_seq));
      }
      if (query.limite !== undefined) {
        search.set('limite', String(query.limite));
      }
      if (query.tipo) {
        search.set('tipo', query.tipo);
      }
      if (query.data_operacional) {
        search.set('data_operacional', query.data_operacional);
      }
      const qs = search.toString();
      return callAuthedJson(
        `${unitBase(unidadeId)}/auditoria/eventos${qs ? `?${qs}` : ''}`,
        { method: 'GET' },
        options,
      );
    },
    async exportarCsvAuditoria(unidadeId, query) {
      const search = new URLSearchParams({
        de: query.de,
        ate: query.ate,
      });
      if (query.tipo) {
        search.set('tipo', query.tipo);
      }
      if (query.locale) {
        search.set('locale', query.locale);
      }
      const { content, contentDisposition } = await callAuthedText(
        `${unitBase(unidadeId)}/auditoria/export.csv?${search.toString()}`,
        options,
      );
      const match = contentDisposition?.match(/filename="?([^"]+)"?/i);
      return {
        filename: match?.[1] ?? `qflow-auditoria-${query.de}-a-${query.ate}.csv`,
        content,
      };
    },
  };
}
