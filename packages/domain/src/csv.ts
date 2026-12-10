const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

/**
 * Neutralizes spreadsheet formula injection (CSV Injection) by prefixing `'`
 * before values starting with `=`, `+`, `-`, `@`, `\t`, or `\r`.
 */
export function sanitizarCelulaCsv(valor: string | number | boolean | null | undefined): string {
  if (valor === null || valor === undefined) {
    return '';
  }
  const str = String(valor);
  if (str.length === 0) {
    return '';
  }
  const first = str[0];
  if (first !== undefined && FORMULA_PREFIXES.has(first)) {
    return `'${str}`;
  }
  return str;
}

export function formatarLinhaCsv(
  celulas: ReadonlyArray<string | number | boolean | null | undefined>,
  separador = ';',
): string {
  return celulas
    .map((celula) => {
      const segura = sanitizarCelulaCsv(celula);
      const precisaAspas =
        segura.includes(separador) ||
        segura.includes('"') ||
        segura.includes('\n') ||
        segura.includes('\r');
      if (!precisaAspas) {
        return segura;
      }
      return `"${segura.replaceAll('"', '""')}"`;
    })
    .join(separador);
}
