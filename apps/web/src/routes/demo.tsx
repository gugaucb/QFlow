import { useEffect, useMemo, useState } from 'react';
import type { StationStreamSnapshot } from '@qflow/contracts';
import type { TemplateNichoKey } from '@qflow/domain';
import { Plus, RotateCcw } from 'lucide-react';
import {
  PillButton,
  QFlowLogo,
  SegmentedControl,
  SurfaceFrame,
} from '../components/ui/index.js';
import { LocalDemoTransport } from '../transports/local-demo-transport.js';

const TEMPLATE_OPTIONS: readonly { value: TemplateNichoKey; label: string }[] = [
  { value: 'saude', label: 'Clínica' },
  { value: 'varejo', label: 'Varejo' },
  { value: 'direto', label: 'Direto' },
];

/**
 * Isolated demonstration route (`/demo`). Only this route may import
 * `LocalDemoTransport` and `DemoTransportControls`.
 */
export default function DemoRoute() {
  const transport = useMemo(() => new LocalDemoTransport(), []);
  const [template, setTemplate] = useState<TemplateNichoKey>('saude');
  const [snapshot, setSnapshot] = useState<StationStreamSnapshot | null>(null);

  useEffect(() => {
    const sub = transport.connect(
      'station',
      { unidade_id: transport.getUnidadeId() },
      {
        onSnapshot: (s) => setSnapshot(s),
        onEvent: () => {},
      },
    );
    return () => {
      sub.close();
      transport.dispose();
    };
  }, [transport]);

  return (
    <SurfaceFrame surface="demo" root className="flex flex-col">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--qf-border)] bg-[var(--qf-surface)] px-6 py-3">
        <QFlowLogo size="sm" />
        <SegmentedControl
          ariaLabel="Template de nicho"
          value={template}
          options={TEMPLATE_OPTIONS}
          onChange={(next) => {
            setTemplate(next);
            void transport.trocarTemplateDemo(next);
          }}
        />
        <div className="flex items-center gap-3">
          <span className="text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)]">
            Modo demonstração local
          </span>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={() => void transport.emitirSenhaTeste()}
          >
            Emitir senha de teste
          </PillButton>
          <PillButton
            variant="secondary"
            icon={<RotateCcw size={16} strokeWidth={2.25} />}
            onClick={() => void transport.resetarCenario(template)}
          >
            Resetar cenário
          </PillButton>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl p-6">
        <h1 className="text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
          Ambiente de demonstração offline
        </h1>
        <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
          Sincronizado entre abas pelo canal local sem tocar o servidor de produção.
        </p>

        {snapshot ? (
          <section className="mt-6 rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6">
            <h2 className="text-[length:var(--qf-text-body-lg)] font-semibold text-[var(--qf-ink)]">
              Estado atual do motor
            </h2>
            <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)] qf-tabular-nums">
              Passagens ativas: {snapshot.passagens_ativas.length} · Mesas configuradas:{' '}
              {snapshot.mesas.length}
            </p>
          </section>
        ) : null}
      </main>
    </SurfaceFrame>
  );
}
