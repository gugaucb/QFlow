import type { Passagem } from './types.js';

/**
 * Completion rate = concluidas / (concluidas + puladas).
 * Excludes `expirada`; a recovered `pulada` that finishes becomes `concluida`.
 */
export function calcularTaxaConclusao(passagens: readonly Passagem[]): number | null {
  let concluidas = 0;
  let puladas = 0;

  for (const passagem of passagens) {
    if (passagem.estado === 'concluida') {
      concluidas += 1;
    } else if (passagem.estado === 'pulada') {
      puladas += 1;
    }
  }

  const total = concluidas + puladas;
  if (total === 0) {
    return null;
  }
  return concluidas / total;
}

/** Average service duration (TMA) in seconds for completed passagens. */
export function calcularTmaSegundos(passagens: readonly Passagem[]): number | null {
  let somaMs = 0;
  let quantidade = 0;

  for (const passagem of passagens) {
    if (
      passagem.estado === 'concluida' &&
      passagem.chamada_em !== null &&
      passagem.finalizada_em !== null
    ) {
      const inicio = Date.parse(passagem.chamada_em);
      const fim = Date.parse(passagem.finalizada_em);
      if (!Number.isNaN(inicio) && !Number.isNaN(fim) && fim >= inicio) {
        somaMs += fim - inicio;
        quantidade += 1;
      }
    }
  }

  if (quantidade === 0) {
    return null;
  }
  return Math.round(somaMs / quantidade / 1000);
}

export function calcularTempoEsperaSegundos(passagem: Passagem, serverNowIso: string): number {
  const entrada = Date.parse(passagem.entrada_em);
  const fim = passagem.chamada_em ? Date.parse(passagem.chamada_em) : Date.parse(serverNowIso);
  if (Number.isNaN(entrada) || Number.isNaN(fim) || fim < entrada) {
    return 0;
  }
  return Math.floor((fim - entrada) / 1000);
}
