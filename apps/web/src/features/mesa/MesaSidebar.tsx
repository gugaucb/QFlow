import { useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CURATED_SWATCHES } from '@qflow/domain';
import type { PassagemDto } from '@qflow/contracts';
import { SegmentedControl } from '../../components/ui/index.js';
import { getSwatchInkOnWhite } from '../../styles/swatches.js';
import { MesaQueueList } from './MesaQueueList.js';
import type { MesaViewModel } from './mesa-state.js';

export interface MesaSidebarProps {
  readonly viewModel: MesaViewModel;
  readonly stateDestinosMap: ReadonlyMap<string, string>;
  readonly stateFilasMap: ReadonlyMap<string, { nome: string; cor_swatch: keyof typeof CURATED_SWATCHES }>;
  readonly nowMs: number;
  readonly unidadeTimezone?: string | null;
  readonly onRequestReforward: (passagem: PassagemDto) => void;
}

type SidebarTab = 'proximos' | 'encaminhados';

export function MesaSidebar({
  viewModel,
  stateDestinosMap,
  stateFilasMap,
  nowMs,
  unidadeTimezone,
  onRequestReforward,
}: MesaSidebarProps) {
  const { t } = useTranslation('mesa');
  const [activeTab, setActiveTab] = useState<SidebarTab>('proximos');
  const currentTab: SidebarTab = viewModel.isMultiEtapa ? activeTab : 'proximos';

  return (
    <aside className="flex min-w-0 flex-col rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-4">
      {viewModel.isMultiEtapa ? (
        <div className="mb-3 max-w-full overflow-x-auto">
          <SegmentedControl
            ariaLabel={t('sidebar.ariaLabel')}
            value={currentTab}
            onChange={setActiveTab}
            className="w-full justify-between"
            options={[
              {
                value: 'proximos',
                label: t('sidebar.tabUpcoming'),
              },
              {
                value: 'encaminhados',
                label: t('sidebar.tabForwarded', {
                  count: viewModel.encaminhados.length,
                }),
              },
            ]}
          />
        </div>
      ) : (
        <div className="mb-3 flex min-w-0 items-baseline justify-between gap-2">
          <h2 className="truncate text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
            {t('sidebar.tabUpcoming')}
          </h2>
          <span className="shrink-0 whitespace-nowrap text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
            {t('sidebar.waitingCount', { count: viewModel.totalWaitingInScope })}
          </span>
        </div>
      )}

      {currentTab === 'proximos' ? (
        <MesaQueueList
          items={viewModel.proximos}
          nowMs={nowMs}
          unidadeTimezone={unidadeTimezone ?? null}
          emptyMessage={t('sidebar.emptyUpcoming')}
          testId="proximos-fila-list"
        />
      ) : (
        <div
          data-testid="encaminhados-list"
          className="divide-y divide-[var(--qf-border)]"
        >
          {viewModel.encaminhados.length === 0 ? (
            <p className="py-6 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {t('sidebar.emptyForwarded')}
            </p>
          ) : (
            viewModel.encaminhados.map((passagem) => {
              const destNome =
                stateDestinosMap.get(passagem.destino_id) ??
                t('sidebar.destinationFallback');
              const filaMeta = stateFilasMap.get(passagem.fila_id);
              const inkColor = getSwatchInkOnWhite(filaMeta?.cor_swatch ?? 'emerald');
              return (
                <div
                  key={passagem.id}
                  data-testid={`encaminhado-${passagem.id}`}
                  className="flex items-center justify-between gap-2.5 py-2.5 first:pt-1 last:pb-1"
                >
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-baseline gap-2">
                      <span className="qf-mono shrink-0 text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
                        {passagem.codigo}
                      </span>
                      <span
                        className="truncate text-[length:var(--qf-text-body-sm)] font-semibold"
                        style={{ color: inkColor }}
                      >
                        {filaMeta?.nome ?? ''}
                      </span>
                    </div>
                    <p className="truncate text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
                      {t('sidebar.destinationLabel', { nome: destNome })}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onRequestReforward(passagem)}
                    className="qf-transition-transform inline-flex min-h-[42px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-3 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)]"
                  >
                    <ArrowRightLeft size={15} strokeWidth={2} aria-hidden="true" />
                    <span>{t('sidebar.reforward')}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
}
