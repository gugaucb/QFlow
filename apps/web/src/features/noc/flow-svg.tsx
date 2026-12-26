import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { useUiStore } from '../../stores/ui-store.js';
import type { NocFlowGraph, NocFlowNode } from './noc-state.js';

export interface NocFlowSvgProps {
  graph: NocFlowGraph;
}

function usePrefersReducedMotion(): boolean {
  const storeReduced = useUiStore((s) => s.reducedMotion);
  const [mediaReduced, setMediaReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setMediaReduced(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  return storeReduced || mediaReduced;
}

function truncateSvgText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

/**
 * 0 KB custom animated SVG operational flow diagram.
 * Strictly read-only: clicking any node opens a diagnostic inspection popover.
 * Respects `prefers-reduced-motion` and keeps all motion <= 3Hz.
 */
export function NocFlowSvg({ graph }: NocFlowSvgProps) {
  const { t } = useTranslation('noc');
  const reducedMotion = usePrefersReducedMotion();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const selectedNode: NocFlowNode | null =
    selectedNodeId !== null
      ? (graph.nodes.find((n) => n.id === selectedNodeId) ?? null)
      : null;

  useEffect(() => {
    if (!selectedNodeId) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedNodeId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedNodeId]);

  return (
    <section
      aria-label={t('flow.ariaLabel')}
      className="relative rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-5 md:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[length:var(--qf-text-body-lg)] font-semibold tracking-[-0.01em] text-[var(--qf-ink)]">
          {t('flow.title')}
        </h2>
        <div className="flex flex-wrap items-center gap-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
          <span className="inline-flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full bg-[#34d399]"
              aria-hidden="true"
            />
            {t('flow.legend.calling')}
          </span>
          <span className="inline-flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full bg-[#93c5fd]"
              aria-hidden="true"
            />
            {t('flow.legend.inService')}
          </span>
          <span className="inline-flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full bg-[#f59e0b]"
              aria-hidden="true"
            />
            {t('flow.legend.alert')}
          </span>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <svg
          data-testid="noc-flow-svg"
          data-flow-columns={graph.columnCount}
          viewBox={`0 0 ${graph.width} ${graph.height}`}
          role="group"
          aria-label={t('flow.svgAriaLabel', { count: graph.columnCount })}
          className="h-auto w-full min-w-[540px] @2xl:min-w-[680px] select-none"
        >
          {/* Column headers */}
          {graph.columns.map((col) => (
            <text
              key={col.index}
              x={col.x + col.width / 2}
              y={24}
              textAnchor="middle"
              fill="#a1a7b3"
              fontSize={13.5}
              fontWeight={600}
              fontFamily="var(--qf-font-sans)"
            >
              {col.label}
            </text>
          ))}

          {/* Cubic Bézier Edges */}
          {graph.edges.map((edge) => (
            <g key={edge.id}>
              <path
                d={edge.path}
                fill="none"
                stroke={edge.active ? edge.strokeColor : '#27272a'}
                strokeWidth={edge.active ? 2 : 1.25}
                strokeOpacity={edge.active ? 0.65 : 0.7}
              />
              {!reducedMotion && edge.active ? (
                <circle r={3.5} fill={edge.strokeColor}>
                  <animateMotion
                    dur="2.4s"
                    repeatCount="indefinite"
                    path={edge.path}
                  />
                </circle>
              ) : null}
            </g>
          ))}

          {/* Flow Nodes */}
          {graph.nodes.map((node) => {
            const isSelected = selectedNode?.id === node.id;
            const isAlert = node.slaAlert || node.tmaAlert;
            const isChamando = node.mesaVisualState === 'chamando';
            const isClosedOrPaused =
              node.mesaVisualState === 'fechada' ||
              node.mesaVisualState === 'pausa';

            const strokeColor = isSelected
              ? '#4f6bff'
              : node.accentColor;
            const strokeWidth = isSelected || isAlert || isChamando ? 2 : 1.25;
            const nodeOpacity = node.mesaVisualState === 'fechada' ? 0.65 : 1;
            const visibleTitle = truncateSvgText(node.title, 23);
            const visibleSubtitle = truncateSvgText(node.subtitle, 25);
            const visibleCount = truncateSvgText(node.countLabel, 25);
            const accessibleLabel = [
              visibleTitle,
              visibleSubtitle,
              visibleCount,
            ]
              .filter((part) => part.length > 0)
              .join(' ');

            return (
              <g
                key={node.id}
                role="button"
                tabIndex={0}
                aria-label={accessibleLabel}
                data-node-id={node.id}
                data-node-kind={node.kind}
                data-sla-alert={
                  node.kind === 'fila' || node.kind === 'destino'
                    ? String(node.slaAlert)
                    : undefined
                }
                data-tma-alert={
                  node.kind === 'mesa' ? String(node.tmaAlert) : undefined
                }
                data-mesa-visual-state={node.mesaVisualState}
                onClick={() =>
                  setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelectedNodeId((prev) =>
                      prev === node.id ? null : node.id,
                    );
                  }
                }}
                style={{ cursor: 'pointer', opacity: nodeOpacity }}
              >
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.height}
                  rx={12}
                  fill="#09090b"
                  stroke={strokeColor}
                  strokeWidth={strokeWidth}
                  className="qf-transition-colors"
                />
                {/* Left accent bar */}
                <rect
                  x={node.x + 2}
                  y={node.y + 8}
                  width={4}
                  height={node.height - 16}
                  rx={2}
                  fill={node.accentColor}
                />
                {/* Node Title */}
                <text
                  x={node.x + 14}
                  y={node.y + 21}
                  fill="#f5f6f8"
                  fontSize={13.5}
                  fontWeight={600}
                  fontFamily="var(--qf-font-sans)"
                >
                  {visibleTitle}
                  {' '}
                </text>
                {/* Node Subtitle (SLA / TMA / State) */}
                <text
                  x={node.x + 14}
                  y={node.y + 40}
                  fill={
                    isAlert
                      ? '#f59e0b'
                      : isChamando
                        ? '#34d399'
                        : '#a1a7b3'
                  }
                  fontSize={13.5}
                  fontWeight={isAlert || isChamando ? 600 : 500}
                  fontFamily="var(--qf-font-sans)"
                >
                  {visibleSubtitle}
                  {' '}
                </text>
                {/* Count or Active Senha */}
                <text
                  x={node.x + 14}
                  y={node.y + node.height - 12}
                  fill={node.activeSenhaCodigo ? '#f5f6f8' : '#cbd5e1'}
                  fontSize={13.5}
                  fontWeight={node.activeSenhaCodigo ? 700 : 500}
                  fontFamily={
                    node.activeSenhaCodigo
                      ? 'var(--qf-font-mono)'
                      : 'var(--qf-font-sans)'
                  }
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {visibleCount}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Strictly read-only inspection drawer separated by 1px hairline (zero nested card cage) */}
      {selectedNode ? (
        <div
          role="dialog"
          aria-label={t('flow.details.ariaLabel', { title: selectedNode.title })}
          data-testid="noc-node-popover"
          className="qf-transition-enter -mx-5 -mb-5 mt-5 rounded-b-[24px] border-t border-[var(--qf-border)] bg-[var(--qf-surface-recessed)]/60 px-5 py-4 md:-mx-6 md:-mb-6 md:px-6"
        >
          <div className="flex items-center justify-between gap-4 border-b border-[var(--qf-border-strong)]/60 pb-3">
            <div>
              <h3 className="text-[length:var(--qf-text-body-base)] font-semibold text-[#f5f6f8]">
                {selectedNode.title}
              </h3>
              <p className="text-[length:var(--qf-text-body-sm)] text-[#a1a7b3]">
                {t('flow.details.subtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedNodeId(null)}
              aria-label={t('flow.details.closeAriaLabel')}
              className="qf-transition-colors inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border border-[#3f3f46] bg-[#18181b] px-3 text-[length:var(--qf-text-body-sm)] font-medium text-[#f5f6f8] hover:bg-[#27272a]"
            >
              <X size={15} strokeWidth={2.25} aria-hidden="true" />
              <span>{t('flow.details.close')}</span>
            </button>
          </div>
          <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 md:grid-cols-3">
            {selectedNode.details.map((row) => (
              <div
                key={row.label}
                className="flex items-baseline justify-between gap-3 border-b border-[var(--qf-border)] py-1.5"
              >
                <dt className="text-[length:var(--qf-text-body-sm)] text-[#a1a7b3]">
                  {row.label}
                </dt>
                <dd
                  className={`text-[length:var(--qf-text-body-sm)] font-semibold text-[#f5f6f8] ${
                    row.isMono ? 'qf-mono' : 'qf-tabular-nums'
                  }`}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </section>
  );
}
