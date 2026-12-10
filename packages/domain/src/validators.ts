import {
  CODIGO_SEGURO_ALFABETO,
  COR_SWATCH_KEYS,
  CURATED_SWATCHES,
  type CorSwatchKey,
  type SwatchTokens,
} from './constants.js';
import { DomainError } from './errors.js';
import type { Fila, UnidadeOperacionalState } from './types.js';

const PREFIXO_FILA_REGEX = /^[A-Z]{1,2}$/;
const PIN_REGEX = /^\d{4}$/;
const CODIGO_SEGURO_SET = new Set(CODIGO_SEGURO_ALFABETO);

export function isCorSwatchValida(valor: string): valor is CorSwatchKey {
  return (COR_SWATCH_KEYS as readonly string[]).includes(valor);
}

export function getSwatchTokens(key: CorSwatchKey): SwatchTokens {
  return CURATED_SWATCHES[key];
}

export function isCodigoSeguro(codigo: string, expectedLength: number): boolean {
  if (codigo.length !== expectedLength) {
    return false;
  }
  for (const ch of codigo) {
    if (!CODIGO_SEGURO_SET.has(ch)) {
      return false;
    }
  }
  return true;
}

export function validarPrefixoFila(prefixo: string): void {
  if (!PREFIXO_FILA_REGEX.test(prefixo)) {
    throw new DomainError(
      'VALIDATION_ERROR',
      'Prefixo da Fila deve conter 1 ou 2 letras maiusculas (A-Z).',
      { prefixo },
    );
  }
}

/**
 * Checks whether a 4-digit PIN is trivial (repeated digits, ascending/descending
 * runs including 7890/0987, ABAB, or AABB patterns).
 */
export function isPinTrivial(pin: string): boolean {
  if (!PIN_REGEX.test(pin)) {
    return false;
  }
  const d0 = Number(pin[0]);
  const d1 = Number(pin[1]);
  const d2 = Number(pin[2]);
  const d3 = Number(pin[3]);

  // All identical (0000..9999)
  if (d0 === d1 && d1 === d2 && d2 === d3) {
    return true;
  }
  // ABAB or AABB
  if ((d0 === d2 && d1 === d3) || (d0 === d1 && d2 === d3)) {
    return true;
  }

  // Strictly ascending / descending mod 10 (covers 0123..7890 and 9876..0987)
  const asc =
    (d0 + 1) % 10 === d1 && (d1 + 1) % 10 === d2 && (d2 + 1) % 10 === d3;
  const desc =
    (d0 + 9) % 10 === d1 && (d1 + 9) % 10 === d2 && (d2 + 9) % 10 === d3;

  return asc || desc;
}

export function validarPinAtendente(pin: string): void {
  if (!PIN_REGEX.test(pin)) {
    throw new DomainError('VALIDATION_ERROR', 'PIN do Atendente deve conter 4 digitos numericos.');
  }
  if (isPinTrivial(pin)) {
    throw new DomainError(
      'PIN_TRIVIAL',
      'PIN muito previsivel. Escolha 4 digitos sem repeticoes ou sequencias.',
    );
  }
}

export function validarConfiguracaoFilas(filas: readonly Fila[]): void {
  const prefixos = new Set<string>();
  let filaE: Fila | undefined;
  let filaP: Fila | undefined;

  for (const fila of filas) {
    validarPrefixoFila(fila.prefixo);
    if (prefixos.has(fila.prefixo)) {
      throw new DomainError('VALIDATION_ERROR', `Prefixo duplicado na Unidade: ${fila.prefixo}.`, {
        prefixo: fila.prefixo,
      });
    }
    prefixos.add(fila.prefixo);

    if (!Number.isInteger(fila.peso) || fila.peso < 1) {
      throw new DomainError('VALIDATION_ERROR', 'Peso da Fila deve ser inteiro >= 1.', {
        fila_id: fila.id,
        peso: fila.peso,
      });
    }

    if (fila.sla_minutos !== null && (!Number.isInteger(fila.sla_minutos) || fila.sla_minutos < 1)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'SLA da Fila deve ser null ou inteiro >= 1 minuto.',
        { fila_id: fila.id, sla_minutos: fila.sla_minutos },
      );
    }

    if (!isCorSwatchValida(fila.cor_swatch)) {
      throw new DomainError('VALIDATION_ERROR', 'Swatch de cor invalido para Fila.', {
        fila_id: fila.id,
        cor_swatch: fila.cor_swatch,
      });
    }

    if (fila.prefixo === 'E') {
      filaE = fila;
    } else if (fila.prefixo === 'P') {
      filaP = fila;
    }
  }

  if (!filaE || !filaP || !filaE.obrigatoria || !filaP.obrigatoria) {
    throw new DomainError(
      'QUEUE_MANDATORY_PROTECTED',
      'As Filas obrigatorias E e P devem permanecer cadastradas como obrigatorias.',
    );
  }

  if (!filaE.ativo || !filaP.ativo) {
    throw new DomainError(
      'QUEUE_MANDATORY_PROTECTED',
      'As Filas obrigatorias E e P nao podem ser desativadas.',
    );
  }

  if (filaE.peso < filaP.peso || filaP.peso < 1) {
    throw new DomainError(
      'QUEUE_MANDATORY_PROTECTED',
      'Precedencia legal violada: peso(E) deve ser >= peso(P) >= 1.',
      { peso_e: filaE.peso, peso_p: filaP.peso },
    );
  }
}

export interface FilaUpdatePatch {
  nome?: string;
  prefixo?: string;
  obrigatoria?: boolean;
  peso?: number;
  sla_minutos?: number | null;
  encaminha_por_padrao?: boolean;
  descricao_curta?: string | null;
  icone?: string;
  cor_swatch?: CorSwatchKey;
  ativo?: boolean;
}

export function validarEdicaoFila(
  filaAtual: Fila,
  patch: FilaUpdatePatch,
  todasFilas: readonly Fila[],
): Fila {
  if (patch.prefixo !== undefined && patch.prefixo !== filaAtual.prefixo) {
    throw new DomainError(
      'PREFIX_IMMUTABLE',
      'O prefixo de uma Fila e imutavel apos a criacao.',
      { fila_id: filaAtual.id, prefixo_atual: filaAtual.prefixo },
    );
  }

  if (filaAtual.obrigatoria) {
    if (patch.ativo === false || patch.obrigatoria === false) {
      throw new DomainError(
        'QUEUE_MANDATORY_PROTECTED',
        `A Fila obrigatoria ${filaAtual.prefixo} nao pode ser desativada nem ter obrigatoriedade removida.`,
      );
    }
  }

  const atualizada: Fila = {
    ...filaAtual,
    ...patch,
    prefixo: filaAtual.prefixo,
  };

  const proximaLista = todasFilas.map((f) => (f.id === filaAtual.id ? atualizada : f));
  validarConfiguracaoFilas(proximaLista);
  return atualizada;
}

export function validarExclusaoFila(fila: Fila): void {
  if (fila.obrigatoria) {
    throw new DomainError(
      'QUEUE_MANDATORY_PROTECTED',
      `A Fila obrigatoria ${fila.prefixo} nao pode ser excluida.`,
    );
  }
}

export function validarReaplicacaoTemplateNicho(state: UnidadeOperacionalState): void {
  if (state.recepcao_aberta) {
    throw new DomainError(
      'TEMPLATE_REAPPLY_BLOCKED',
      'Feche a recepcao antes de reaplicar o Template de Nicho.',
    );
  }

  const temPassagemAtiva = state.passagens.some(
    (p) => p.estado === 'esperando' || p.estado === 'em_atendimento',
  );
  if (temPassagemAtiva) {
    throw new DomainError(
      'TEMPLATE_REAPPLY_BLOCKED',
      'Nao e possivel reaplicar o Template de Nicho enquanto houver Passagens esperando ou em atendimento.',
    );
  }
}
