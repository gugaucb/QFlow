import type postgres from 'postgres';
import type {
  DestinoDto,
  EtapaDto,
  FilaDto,
  MesaDto,
} from '@qflow/contracts';
import { getNicheTemplate, type QFlowLocale, type TemplateNichoKey } from '@qflow/domain';
import { generateUuidV7 } from '../db/schema.js';
import { toIsoString } from '../http/error-envelope.js';

interface EtapaRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  nome: string;
  ordem: number;
  rotulo_mesa: string;
  meta_tma_minutos: number | null;
  ativo: boolean;
  criado_em: Date | string;
}

interface DestinoRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  etapa_id: string;
  nome: string;
  sla_minutos: number | null;
  ativo: boolean;
  criado_em: Date | string;
}

interface FilaRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  nome: string;
  prefixo: string;
  obrigatoria: boolean;
  peso: number;
  sla_minutos: number | null;
  encaminha_por_padrao: boolean;
  descricao_curta: string | null;
  icone: string;
  cor_swatch: FilaDto['cor_swatch'];
  ativo: boolean;
  criado_em: Date | string;
}

interface MesaRow {
  id: string;
  organizacao_id: string;
  unidade_id: string;
  etapa_id: string;
  destino_id: string;
  nome: string;
  status: MesaDto['status'];
  atendente_atual_id: string | null;
  pin_tentativas_falhas: number;
  pin_bloqueada_ate: Date | string | null;
  ativo: boolean;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

export interface AppliedNicheTemplateResult {
  readonly etapas: EtapaDto[];
  readonly destinos: DestinoDto[];
  readonly filas: FilaDto[];
  readonly mesas: MesaDto[];
}

/**
 * Seeds initial Filas, Etapas, Destinos, and default Mesas (+ mesa_filas)
 * from one of the 3 Niche Templates inside an active tenant transaction.
 */
export async function applyNicheTemplateToUnit(
  tx: postgres.Sql,
  params: {
    readonly organizacaoId: string;
    readonly unidadeId: string;
    readonly templateKey: TemplateNichoKey;
    readonly locale?: QFlowLocale | string | null;
  },
): Promise<AppliedNicheTemplateResult> {
  const template = getNicheTemplate(params.templateKey, params.locale);

  const filasOut: FilaDto[] = [];
  for (const filaTpl of template.filas_iniciais) {
    const filaId = generateUuidV7();
    const rows = await tx<FilaRow[]>`
      INSERT INTO filas (
        id, organizacao_id, unidade_id, nome, prefixo, obrigatoria, peso,
        sla_minutos, encaminha_por_padrao, descricao_curta, icone, cor_swatch, ativo
      )
      VALUES (
        ${filaId}, ${params.organizacaoId}, ${params.unidadeId},
        ${filaTpl.nome}, ${filaTpl.prefixo}, ${filaTpl.obrigatoria}, ${filaTpl.peso},
        ${filaTpl.sla_minutos}, ${filaTpl.encaminha_por_padrao},
        ${filaTpl.descricao_curta}, ${filaTpl.icone}, ${filaTpl.cor_swatch}, true
      )
      RETURNING *
    `;
    const row = rows[0]!;
    filasOut.push({
      id: row.id,
      organizacao_id: row.organizacao_id,
      unidade_id: row.unidade_id,
      nome: row.nome,
      prefixo: row.prefixo,
      obrigatoria: row.obrigatoria,
      peso: row.peso,
      sla_minutos: row.sla_minutos,
      encaminha_por_padrao: row.encaminha_por_padrao,
      descricao_curta: row.descricao_curta,
      icone: row.icone,
      cor_swatch: row.cor_swatch,
      ativo: row.ativo,
      criado_em: toIsoString(row.criado_em),
    });
  }

  const etapasOut: EtapaDto[] = [];
  const destinosOut: DestinoDto[] = [];
  const mesasOut: MesaDto[] = [];
  const allFilaIds = filasOut.map((f) => f.id);

  for (const etapaTpl of template.etapas) {
    const etapaId = generateUuidV7();
    const etapaRows = await tx<EtapaRow[]>`
      INSERT INTO etapas (
        id, organizacao_id, unidade_id, nome, ordem, rotulo_mesa, meta_tma_minutos, ativo
      )
      VALUES (
        ${etapaId}, ${params.organizacaoId}, ${params.unidadeId},
        ${etapaTpl.nome}, ${etapaTpl.ordem}, ${etapaTpl.rotulo_mesa},
        ${etapaTpl.meta_tma_minutos}, true
      )
      RETURNING *
    `;
    const etapaRow = etapaRows[0]!;
    etapasOut.push({
      id: etapaRow.id,
      organizacao_id: etapaRow.organizacao_id,
      unidade_id: etapaRow.unidade_id,
      nome: etapaRow.nome,
      ordem: etapaRow.ordem,
      rotulo_mesa: etapaRow.rotulo_mesa,
      meta_tma_minutos: etapaRow.meta_tma_minutos,
      ativo: etapaRow.ativo,
      criado_em: toIsoString(etapaRow.criado_em),
    });

    for (const destinoTpl of etapaTpl.destinos) {
      const destinoId = generateUuidV7();
      const destinoRows = await tx<DestinoRow[]>`
        INSERT INTO destinos (
          id, organizacao_id, unidade_id, etapa_id, nome, sla_minutos, ativo
        )
        VALUES (
          ${destinoId}, ${params.organizacaoId}, ${params.unidadeId}, ${etapaId},
          ${destinoTpl.nome}, ${destinoTpl.sla_minutos}, true
        )
        RETURNING *
      `;
      const destinoRow = destinoRows[0]!;
      destinosOut.push({
        id: destinoRow.id,
        organizacao_id: destinoRow.organizacao_id,
        unidade_id: destinoRow.unidade_id,
        etapa_id: destinoRow.etapa_id,
        nome: destinoRow.nome,
        sla_minutos: destinoRow.sla_minutos,
        ativo: destinoRow.ativo,
        criado_em: toIsoString(destinoRow.criado_em),
      });

      const mesaId = generateUuidV7();
      const mesaNome =
        etapaTpl.destinos.length === 1
          ? `${etapaTpl.rotulo_mesa} 01`
          : `${destinoTpl.nome} 01`;

      const mesaRows = await tx<MesaRow[]>`
        INSERT INTO mesas (
          id, organizacao_id, unidade_id, etapa_id, destino_id, nome, status, ativo
        )
        VALUES (
          ${mesaId}, ${params.organizacaoId}, ${params.unidadeId},
          ${etapaId}, ${destinoId}, ${mesaNome}, 'fechada', true
        )
        RETURNING *
      `;
      const mesaRow = mesaRows[0]!;
      const linkedFilaIds = etapaTpl.ordem === 1 ? [...allFilaIds] : [];
      for (const filaId of linkedFilaIds) {
        await tx`
          INSERT INTO mesa_filas (mesa_id, fila_id, organizacao_id)
          VALUES (${mesaId}, ${filaId}, ${params.organizacaoId})
        `;
      }

      mesasOut.push({
        id: mesaRow.id,
        organizacao_id: mesaRow.organizacao_id,
        unidade_id: mesaRow.unidade_id,
        etapa_id: mesaRow.etapa_id,
        destino_id: mesaRow.destino_id,
        nome: mesaRow.nome,
        status: mesaRow.status,
        atendente_atual_id: mesaRow.atendente_atual_id,
        atendente_atual_nome: null,
        fila_ids: linkedFilaIds,
        pin_tentativas_falhas: mesaRow.pin_tentativas_falhas,
        pin_bloqueada_ate: mesaRow.pin_bloqueada_ate
          ? toIsoString(mesaRow.pin_bloqueada_ate)
          : null,
        ativo: mesaRow.ativo,
        criado_em: toIsoString(mesaRow.criado_em),
        atualizado_em: toIsoString(mesaRow.atualizado_em),
      });
    }
  }

  return {
    etapas: etapasOut,
    destinos: destinosOut,
    filas: filasOut,
    mesas: mesasOut,
  };
}
