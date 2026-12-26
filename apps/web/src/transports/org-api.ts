import type {
  DestinoDto,
  EtapaDto,
  FilaDto,
  MesaDto,
  UnidadeDto,
  UnidadeResumoDto,
  UsuarioDto,
} from '@qflow/contracts';
import type {
  HorariosFuncionamentoPorDia,
  QFlowLocale,
  TemplateNichoKey,
} from '@qflow/domain';
import { callAuthedJson, type AuthedApiOptions } from './http-client.js';

export interface CriarUnidadePayload {
  nome: string;
  slug: string;
  template_nicho: TemplateNichoKey;
  locale?: QFlowLocale;
  timezone: string;
  hora_virada_expediente: string;
  horario_funcionamento: string;
  horarios_funcionamento?: HorariosFuncionamentoPorDia | null;
}

export interface CriarUnidadeResult {
  unidade: UnidadeDto;
  etapas: EtapaDto[];
  destinos: DestinoDto[];
  filas: FilaDto[];
  mesas: MesaDto[];
}

export interface CriarUsuarioPayload {
  nome: string;
  email: string;
  senha: string;
  papel: 'org_admin' | 'unit_admin' | 'attendant';
  locale?: QFlowLocale | null;
  unidade_ids: string[];
}

export interface AtualizarUsuarioPayload {
  nome?: string;
  papel?: 'org_admin' | 'unit_admin' | 'attendant';
  locale?: QFlowLocale | null;
  ativo?: boolean;
  unidade_ids?: string[];
}

export interface OrgApi {
  listarUnidades(): Promise<{ unidades: UnidadeResumoDto[] }>;
  criarUnidade(input: CriarUnidadePayload): Promise<CriarUnidadeResult>;
  listarUsuarios(): Promise<{ usuarios: UsuarioDto[] }>;
  criarUsuario(input: CriarUsuarioPayload): Promise<{ usuario: UsuarioDto }>;
  atualizarUsuario(
    usuarioId: string,
    input: AtualizarUsuarioPayload,
  ): Promise<{ usuario: UsuarioDto }>;
}

export function createOrgApi(options: AuthedApiOptions = {}): OrgApi {
  return {
    listarUnidades() {
      return callAuthedJson('/api/v1/organizacao/unidades', { method: 'GET' }, options);
    },
    criarUnidade(input) {
      return callAuthedJson(
        '/api/v1/organizacao/unidades',
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    listarUsuarios() {
      return callAuthedJson('/api/v1/organizacao/usuarios', { method: 'GET' }, options);
    },
    criarUsuario(input) {
      return callAuthedJson(
        '/api/v1/organizacao/usuarios',
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    atualizarUsuario(usuarioId, input) {
      return callAuthedJson(
        `/api/v1/organizacao/usuarios/${encodeURIComponent(usuarioId)}`,
        { method: 'PATCH', bodyJson: input },
        options,
      );
    },
  };
}
