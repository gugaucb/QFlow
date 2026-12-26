import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { encodeQrMatrix, renderQrSvgPaths } from '../../lib/qr-code.js';

export interface TotemQrCodeProps {
  value: string;
  size?: number;
  ariaLabel?: string;
}

export function TotemQrCode({ value, size = 180, ariaLabel }: TotemQrCodeProps) {
  const { t } = useTranslation('totem');
  const resolvedAriaLabel = ariaLabel ?? t('qr.defaultAriaLabel');
  const { size: viewSize, pathData } = useMemo(() => {
    const matrix = encodeQrMatrix(value);
    return renderQrSvgPaths(matrix, 4);
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={resolvedAriaLabel}
      data-qr-value={value}
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      shapeRendering="crispEdges"
      className="block rounded-xl bg-white p-1"
    >
      <rect width={viewSize} height={viewSize} fill="#ffffff" />
      <path d={pathData} fill="#111318" />
    </svg>
  );
}
