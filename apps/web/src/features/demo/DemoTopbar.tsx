import { Plus, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { QFlowLocale, TemplateNichoKey } from '@qflow/domain';
import {
  PillButton,
  QFlowLogo,
  SegmentedControl,
  type SegmentedOption,
} from '../../components/ui/index.js';
import { LanguageSelector } from '../../i18n/index.js';
import { TEMPLATE_NICHO_OPTIONS, type DemoTopTab } from './types.js';

export interface DemoTopbarProps {
  readonly activeTab: DemoTopTab;
  readonly isDesktopSplit: boolean;
  readonly template: TemplateNichoKey;
  readonly busy: boolean;
  readonly onChangeTab: (tab: DemoTopTab) => void;
  readonly onChangeTemplate: (template: TemplateNichoKey) => void;
  readonly onChangeLocale?: (locale: QFlowLocale) => void;
  readonly onEmitirSenhaTeste: () => void;
  readonly onResetarCenario: () => void;
}

const ALL_TAB_KEYS: readonly DemoTopTab[] = [
  'split',
  'visao1',
  'visao2',
  'visao3',
  'visao4',
];

export function DemoTopbar({
  activeTab,
  isDesktopSplit,
  template,
  busy,
  onChangeTab,
  onChangeTemplate,
  onChangeLocale,
  onEmitirSenhaTeste,
  onResetarCenario,
}: DemoTopbarProps) {
  const { t } = useTranslation('demo');

  const tabOptions: readonly SegmentedOption<DemoTopTab>[] = ALL_TAB_KEYS
    .filter((key) => isDesktopSplit || key !== 'split')
    .map((key) => ({
      value: key,
      label: t(`topbar.tabs.${key}`),
    }));

  return (
    <header className="shrink-0 border-b border-[var(--qf-border)] bg-[var(--qf-surface)] px-3 py-2 xl:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2 xl:flex-nowrap">
        <div className="flex min-w-0 items-center gap-2.5">
          <QFlowLogo size="sm" />
          <div className="max-w-full overflow-x-auto">
            <SegmentedControl
              ariaLabel={t('topbar.viewModeAriaLabel')}
              value={activeTab}
              options={tabOptions}
              onChange={onChangeTab}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
          <LanguageSelector
            className="min-h-[38px] shrink-0"
            {...(onChangeLocale ? { onChange: onChangeLocale } : {})}
          />

          <select
            aria-label={t('topbar.templateAriaLabel')}
            value={template}
            disabled={busy}
            onChange={(e) => onChangeTemplate(e.target.value as TemplateNichoKey)}
            className="min-h-[38px] cursor-pointer rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
          >
            {TEMPLATE_NICHO_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(`topbar.templates.${opt.value}`)}
              </option>
            ))}
          </select>

          <span className="whitespace-nowrap text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
            {t('topbar.badge')}
          </span>

          <PillButton
            variant="primary"
            disabled={busy}
            icon={<Plus size={15} strokeWidth={2.25} />}
            onClick={onEmitirSenhaTeste}
            className="whitespace-nowrap !min-h-[38px] !px-3.5 !py-1.5 !text-[length:var(--qf-text-body-sm)]"
          >
            {t('topbar.emitTestTicket')}
          </PillButton>

          <PillButton
            variant="secondary"
            disabled={busy}
            icon={<RotateCcw size={15} strokeWidth={2.25} />}
            onClick={onResetarCenario}
            className="whitespace-nowrap !min-h-[38px] !px-3.5 !py-1.5 !text-[length:var(--qf-text-body-sm)]"
          >
            {t('topbar.resetScenario')}
          </PillButton>
        </div>
      </div>
    </header>
  );
}
