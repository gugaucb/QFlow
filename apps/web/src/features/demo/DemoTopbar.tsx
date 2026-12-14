import { Plus, RotateCcw } from 'lucide-react';
import type { TemplateNichoKey } from '@qflow/domain';
import {
  PillButton,
  QFlowLogo,
  SegmentedControl,
  type SegmentedOption,
} from '../../components/ui/index.js';
import { TEMPLATE_NICHO_OPTIONS, type DemoTopTab } from './types.js';

export interface DemoTopbarProps {
  readonly activeTab: DemoTopTab;
  readonly isDesktopSplit: boolean;
  readonly template: TemplateNichoKey;
  readonly busy: boolean;
  readonly onChangeTab: (tab: DemoTopTab) => void;
  readonly onChangeTemplate: (template: TemplateNichoKey) => void;
  readonly onEmitirSenhaTeste: () => void;
  readonly onResetarCenario: () => void;
}

const ALL_TAB_OPTIONS: readonly SegmentedOption<DemoTopTab>[] = [
  { value: 'split', label: 'Split-Screen' },
  { value: 'visao1', label: 'Totem / Celular' },
  { value: 'visao2', label: 'Painel da Mesa' },
  { value: 'visao3', label: 'TV / NOC' },
  { value: 'visao4', label: 'Admin' },
];

export function DemoTopbar({
  activeTab,
  isDesktopSplit,
  template,
  busy,
  onChangeTab,
  onChangeTemplate,
  onEmitirSenhaTeste,
  onResetarCenario,
}: DemoTopbarProps) {
  const tabOptions = isDesktopSplit
    ? ALL_TAB_OPTIONS
    : ALL_TAB_OPTIONS.filter((opt) => opt.value !== 'split');

  return (
    <header className="shrink-0 border-b border-[var(--qf-border)] bg-[var(--qf-surface)] px-3 py-2 xl:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2 xl:flex-nowrap">
        <div className="flex min-w-0 items-center gap-2.5">
          <QFlowLogo size="sm" />
          <div className="max-w-full overflow-x-auto">
            <SegmentedControl
              ariaLabel="Modo de visualização"
              value={activeTab}
              options={tabOptions}
              onChange={onChangeTab}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
          <select
            aria-label="Template de nicho"
            value={template}
            disabled={busy}
            onChange={(e) => onChangeTemplate(e.target.value as TemplateNichoKey)}
            className="min-h-[38px] cursor-pointer rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
          >
            {TEMPLATE_NICHO_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <span className="hidden whitespace-nowrap text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] xl:inline">
            Modo demonstração local
          </span>

          <PillButton
            variant="primary"
            disabled={busy}
            icon={<Plus size={15} strokeWidth={2.25} />}
            onClick={onEmitirSenhaTeste}
            className="whitespace-nowrap !min-h-[38px] !px-3.5 !py-1.5 !text-[length:var(--qf-text-body-sm)]"
          >
            Emitir senha de teste
          </PillButton>

          <PillButton
            variant="secondary"
            disabled={busy}
            icon={<RotateCcw size={15} strokeWidth={2.25} />}
            onClick={onResetarCenario}
            className="whitespace-nowrap !min-h-[38px] !px-3.5 !py-1.5 !text-[length:var(--qf-text-body-sm)]"
          >
            Resetar cenário
          </PillButton>
        </div>
      </div>
    </header>
  );
}
