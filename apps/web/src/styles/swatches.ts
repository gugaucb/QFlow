import { CURATED_SWATCHES, type CorSwatchKey } from '@qflow/domain';

/**
 * Resolves a WCAG 2.1 AAA (>= 7:1) foreground ink color for text and icons
 * rendered directly over `#ffffff` using a curated queue swatch.
 * `amber` (`#f59e0b`) is calibrated as a background fill with dark ink (`#111318`)
 * and fails contrast on white, so it maps to `#78350f` (9.3:1 on white).
 */
export function getSwatchInkOnWhite(key: CorSwatchKey): string {
  const swatch = CURATED_SWATCHES[key] ?? CURATED_SWATCHES.emerald;
  return swatch.light_ink === '#111318' ? '#78350f' : swatch.light_bg;
}
