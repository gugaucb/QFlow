import type {
  AuditoriaPlataformaDto,
  ConviteOrganizacaoDto,
  DispositivoEscopoDto,
  DispositivoPareadoDto,
  OrganizacaoDto,
  UnidadeDto,
  UsuarioDto,
} from '@qflow/contracts';
import type {
  DispositivoTipo,
  OrganizacaoStatus,
  TemplateNichoKey,
  UsuarioPapel,
} from '@qflow/domain';
import { toIsoString } from '../http/error-envelope.js';

export interface OrganizacaoDbRow {
  id: string;
  nome: string;
  slug: string;
  status: OrganizacaoStatus;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

export interface ConviteOrganizacaoDbRow {
  id: string;
  organizacao_id: string;
  email: string;
  papel: 'org_admin' | 'unit_admin';
  expira_em: Date | string;
  aceito_em: Date | string | null;
  criado_em: Date | string;
}

export interface UnidadeDbRow {
  id: string;
  organizacao_id: string;
  nome: string;
  slug: string;
  timezone: string;
  hora_virada_expediente: string;
  recepcao_aberta: boolean;
  horario_funcionamento: string;
  template_nicho: TemplateNichoKey;
  modo_multi_etapa: boolean;
  dicionario_rotulos: { rotulo_pessoa: string } | string;
  voz_sintetizada: boolean;
  fonte_extra_grande_padrao: boolean;
  impressao_termica: boolean;
  midia_tv: boolean;
  video_propaganda_url: string | null;
  modo_privacidade_lgpd: boolean;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

export interface UsuarioDbRow {
  id: string;
  organizacao_id: string | null;
  nome: string;
  email: string;
  papel: UsuarioPapel;
  ativo: boolean;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

export interface DispositivoDbRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  tipo: DispositivoTipo;
  apelido: string;
  mesa_padrao_id: string | null;
  ultimo_heartbeat_em: Date | string | null;
  revogado_em: Date | string | null;
  criado_em: Date | string;
}

export interface DispositivoEscopoDbRow {
  id: string;
  dispositivo_id: string;
  etapa_id: string | null;
  destino_id: string | null;
}

export interface AuditoriaPlataformaDbRow {
  seq: number | string;
  id: string;
  ator_super_admin_id: string;
  organizacao_alvo_id: string | null;
  acao: string;
  payload: Record<string, unknown> | string;
  ip: string;
  criado_em: Date | string;
}

export function mapOrganizacaoRow(row: OrganizacaoDbRow): OrganizacaoDto {
  return {
    id: row.id,
    nome: row.nome,
    slug: row.slug,
    status: row.status,
    criado_em: toIsoString(row.criado_em),
    atualizado_em: toIsoString(row.atualizado_em),
  };
}

export function mapConviteRow(row: ConviteOrganizacaoDbRow): ConviteOrganizacaoDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    email: row.email,
    papel: row.papel,
    expira_em: toIsoString(row.expira_em),
    aceito_em: row.aceito_em ? toIsoString(row.aceito_em) : null,
    criado_em: toIsoString(row.criado_em),
  };
}

export function mapUnidadeRow(row: UnidadeDbRow): UnidadeDto {
  const rotulos =
    typeof row.dicionario_rotulos === 'string'
      ? (JSON.parse(row.dicionario_rotulos) as { rotulo_pessoa: string })
      : row.dicionario_rotulos;

  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    nome: row.nome,
    slug: row.slug,
    timezone: row.timezone,
    hora_virada_expediente: row.hora_virada_expediente,
    recepcao_aberta: row.recepcao_aberta,
    horario_funcionamento: row.horario_funcionamento,
    template_nicho: row.template_nicho,
    modo_multi_etapa: row.modo_multi_etapa,
    dicionario_rotulos: rotulos,
    voz_sintetizada: row.voz_sintetizada,
    fonte_extra_grande_padrao: row.fonte_extra_grande_padrao,
    impressao_termica: row.impressao_termica,
    midia_tv: row.midia_tv,
    video_propaganda_url: row.video_propaganda_url,
    modo_privacidade_lgpd: row.modo_privacidade_lgpd,
    criado_em: toIsoString(row.criado_em),
    atualizado_em: toIsoString(row.atualizado_em),
  };
}

export function mapUsuarioRow(
  row: UsuarioDbRow,
  unidadeIds: readonly string[],
): UsuarioDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    nome: row.nome,
    email: row.email,
    papel: row.papel,
    ativo: row.ativo,
    unidade_ids: [...unidadeIds],
    criado_em: toIsoString(row.criado_em),
    atualizado_em: toIsoString(row.atualizado_em),
  };
}

export function mapDispositivoEscopos(
  rows: readonly DispositivoEscopoDbRow[],
): DispositivoEscopoDto[] {
  return rows.map((e) => ({
    id: e.id,
    etapa_id: e.etapa_id,
    destino_id: e.destino_id,
  }));
}

export function mapDispositivoRow(
  row: DispositivoDbRow,
  escopos: readonly DispositivoEscopoDto[] = [],
): DispositivoPareadoDto {
  return {
    id: row.id,
    organizacao_id: row.organizacao_id,
    unidade_id: row.unidade_id,
    tipo: row.tipo,
    apelido: row.apelido,
    mesa_padrao_id: row.mesa_padrao_id,
    escopos: [...escopos],
    ultimo_heartbeat_em: row.ultimo_heartbeat_em
      ? toIsoString(row.ultimo_heartbeat_em)
      : null,
    revogado_em: row.revogado_em ? toIsoString(row.revogado_em) : null,
    criado_em: toIsoString(row.criado_em),
  };
}

export function mapAuditoriaPlataformaRow(
  row: AuditoriaPlataformaDbRow,
): AuditoriaPlataformaDto {
  const payload =
    typeof row.payload === 'string'
      ? (JSON.parse(row.payload) as Record<string, unknown>)
      : row.payload;

  return {
    seq: Number(row.seq),
    id: row.id,
    ator_super_admin_id: row.ator_super_admin_id,
    organizacao_alvo_id: row.organizacao_alvo_id,
    acao: row.acao,
    payload,
    ip: String(row.ip),
    criado_em: toIsoString(row.criado_em),
  };
}
