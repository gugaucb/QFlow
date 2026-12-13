export interface QFlowLogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  sm: { icon: 24, text: 'text-[20px]' },
  md: { icon: 28, text: 'text-[22px]' },
  lg: { icon: 34, text: 'text-[26px]' },
} as const;

/**
 * Minimalist geometric SVG flow mark paired with the `QFlow` wordmark
 * (`Plus Jakarta Sans`, tracking `-0.03em`). No eyebrow subtitles or mascots.
 */
export function QFlowLogo({ size = 'md', className = '' }: QFlowLogoProps) {
  const { icon, text } = SIZE_MAP[size];
  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={icon}
        height={icon}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
      >
        <rect
          x="2"
          y="2"
          width="28"
          height="28"
          rx="8"
          fill="var(--qf-primary)"
        />
        <path
          d="M10 16C10 12.6863 12.6863 10 16 10C19.3137 10 22 12.6863 22 16C22 19.3137 19.3137 22 16 22"
          stroke="var(--qf-on-primary)"
          strokeWidth="2.75"
          strokeLinecap="round"
        />
        <path
          d="M16 16L22 22"
          stroke="var(--qf-on-primary)"
          strokeWidth="2.75"
          strokeLinecap="round"
        />
      </svg>
      <span
        className={`${text} font-extrabold tracking-[-0.03em] text-[var(--qf-ink)] leading-none`}
      >
        QFlow
      </span>
    </span>
  );
}
