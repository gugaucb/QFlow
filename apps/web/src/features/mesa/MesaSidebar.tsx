import { useState } from 'react';
import { ArrowRightLeft, Clock } from 'lucide-react';
import { CURATED_SWATCHES } from '@qflow/domain';
import type { PassagemDto } from '@qflow/contracts';
import { SegmentedControl } from '../../components/ui/index.js';
import { getSwatchInkOnWhite } from '../../styles/swatches.js';
import { formatElapsedDuration, type MesaViewModel } from './mesa-state.js';

export interface MesaSidebarProps {
  readonly viewModel: MesaViewModel;
  readonly stateDestinosMap: ReadonlyMap<string, string>;
  readonly stateFilasMap: ReadonlyMap<string, { nome: string; cor_swatch: keyof typeof CURATED_SWATCHES }>;
  readonly nowMs: number;
  readonly onRequestReforward: (passagem: PassagemDto) => void;
}

type SidebarTab = 'proximos' | 'encaminhados';

export function MesaSidebar({
  viewModel,
  stateDestinosMap,
  stateFilasMap,
  nowMs,
  onRequestReforward,
}: MesaSidebarProps) {
  const [activeTab, setActiveTab] = useState<SidebarTab>('proximos');
  const currentTab: SidebarTab = viewModel.isMultiEtapa ? activeTab : 'proximos';

  return (
    <aside className="flex flex-col rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-5">
      {viewModel.isMultiEtapa ? (
        <div className="mb-4 flex items-center justify-between gap-2">
          <SegmentedControl
            ariaLabel="Visualização lateral da fila"
            value={currentTab}
            onChange={setActiveTab}
            className="w-full justify-between"
            options={[
              {
                value: 'proximos',
                label: `Próximos (${viewModel.proximos.length})`,
              },
              {
                value: 'encaminhados',
                label: `Encaminhados (${viewModel.encaminhados.length})`,
              },
            ]}
          />
        </div>
      ) : (
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h2 className="text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
            Próximos na fila
          </h2>
          <span className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
            {viewModel.proximos.length} aguardando
          </span>
        </div>
      )}

      {currentTab === 'proximos' ? (
        <div
          data-testid="proximos-fila-list"
          className="divide-y divide-[var(--qf-border)]"
        >
          {viewModel.proximos.length === 0 ? (
            <p className="py-6 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              Nenhuma pessoa aguardando neste escopo.
            </p>
          ) : (
            viewModel.proximos.map((item, idx) => {
              const swatchKey = item.fila?.cor_swatch ?? 'emerald';
              const swatch = CURATED_SWATCHES[swatchKey] ?? CURATED_SWATCHES.emerald;
              const inkColor = getSwatchInkOnWhite(swatchKey);
              return (
                <div
                  key={item.passagem_id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="h-8 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: swatch.light_bg }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="qf-mono text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
                          {item.codigo}
                        </span>
                        <span className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
                          #{idx + 1}
                        </span>
                      </div>
                      <p
                        className="truncate text-[length:var(--qf-text-body-sm)] font-semibold"
                        style={{ color: inkColor }}
                      >
                        {item.fila?.nome ?? 'Fila'}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <span className="inline-flex items-center gap-1 text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] qf-tabular-nums">
                      <Clock size={14} strokeWidth={2} aria-hidden="true" />
                      {formatElapsedDuration(item.entrada_em, nowMs)}
                    </span>
                    {item.estourou_sla ? (
                      <p className="text-[length:var(--qf-text-body-sm)] font-semibold text-[#78350f]">
                        Prioridade SLA
                      </p>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div
          data-testid="encaminhados-list"
          className="divide-y divide-[var(--qf-border)]"
        >
          {viewModel.encaminhados.length === 0 ? (
            <p className="py-6 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              Nenhum encaminhamento pendente no momento.
            </p>
          ) : (
            viewModel.encaminhados.map((passagem) => {
              const destNome = stateDestinosMap.get(passagem.destino_id) ?? 'Destino';
              const filaMeta = stateFilasMap.get(passagem.fila_id);
              const inkColor = getSwatchInkOnWhite(filaMeta?.cor_swatch ?? 'emerald');
              return (
                <div
                  key={passagem.id}
                  data-testid={`encaminhado-${passagem.id}`}
                  className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="qf-mono text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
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
                      Destino: {destNome}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onRequestReforward(passagem)}
                    className="qf-transition-transform inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] px-3 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)] cursor-pointer hover:bg-[var(--qf-surface-hover)]"
                  >
                    <ArrowRightLeft size={15} strokeWidth={2} aria-hidden="true" />
                    <span>Reencaminhar</span>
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
