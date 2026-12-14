import type {
  AuditoriaPlataformaDto,
  ConviteOrganizacaoDto,
  OrganizacaoDto,
} from '@qflow/contracts';
import type { OrganizacaoStatus } from '@qflow/domain';
import { callAuthedJson, type AuthedApiOptions } from './http-client.js';

export interface CriarOrganizacaoPayload {
  nome: string;
  slug: string;
}

export interface EnviarConvitePayload {
  email: string;
  papel: 'org_admin' | 'unit_admin';
}

export interface EnviarConviteResult {
  convite: ConviteOrganizacaoDto;
  token_convite: string;
}

export interface PlatformApi {
  listarOrganizacoes(): Promise<{ organizacoes: OrganizacaoDto[] }>;
  criarOrganizacao(
    input: CriarOrganizacaoPayload,
  ): Promise<{ organizacao: OrganizacaoDto }>;
  enviarConvite(
    organizacaoId: string,
    input: EnviarConvitePayload,
  ): Promise<EnviarConviteResult>;
  atualizarStatusOrganizacao(
    organizacaoId: string,
    status: OrganizacaoStatus,
  ): Promise<{ organizacao: OrganizacaoDto }>;
  listarAuditoria(query?: {
    cursor_seq?: number;
    limite?: number;
  }): Promise<{
    registros: AuditoriaPlataformaDto[];
    next_cursor_seq: number | null;
  }>;
}

export function createPlatformApi(options: AuthedApiOptions = {}): PlatformApi {
  return {
    listarOrganizacoes() {
      return callAuthedJson('/api/v1/platform/organizacoes', { method: 'GET' }, options);
    },
    criarOrganizacao(input) {
      return callAuthedJson(
        '/api/v1/platform/organizacoes',
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    enviarConvite(organizacaoId, input) {
      return callAuthedJson(
        `/api/v1/platform/organizacoes/${encodeURIComponent(organizacaoId)}/convites`,
        { method: 'POST', bodyJson: input },
        options,
      );
    },
    atualizarStatusOrganizacao(organizacaoId, status) {
      return callAuthedJson(
        `/api/v1/platform/organizacoes/${encodeURIComponent(organizacaoId)}/status`,
        { method: 'PATCH', bodyJson: { status } },
        options,
      );
    },
    listarAuditoria(query = {}) {
      const search = new URLSearchParams();
      if (query.cursor_seq !== undefined) {
        search.set('cursor_seq', String(query.cursor_seq));
      }
      if (query.limite !== undefined) {
        search.set('limite', String(query.limite));
      }
      const qs = search.toString();
      return callAuthedJson(
        `/api/v1/platform/auditoria${qs ? `?${qs}` : ''}`,
        { method: 'GET' },
        options,
      );
    },
  };
}
