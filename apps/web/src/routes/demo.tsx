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
import { MesaView } from '../features/mesa/index.js';
import { NocView } from '../features/noc/index.js';
import { TvView } from '../features/tv/index.js';
import { LocalDemoTransport } from '../transports/local-demo-transport.js';

const TEMPLATE_OPTIONS: readonly { value: TemplateNichoKey; label: string }[] = [
  { value: 'saude', label: 'Clínica' },
  { value: 'varejo', label: 'Varejo' },
  { value: 'direto', label: 'Direto' },
];

type DemoSurfacePreview =
  | 'mesa_pin'
  | 'mesa_etapa1'
  | 'mesa_etapa2'
  | 'tv'
  | 'noc'
  | 'resumo';

const SURFACE_OPTIONS: readonly { value: DemoSurfacePreview; label: string }[] = [
  { value: 'mesa_etapa1', label: 'Mesa etapa 1' },
  { value: 'mesa_etapa2', label: 'Mesa etapa 2+' },
  { value: 'mesa_pin', label: 'Entrada por PIN' },
  { value: 'tv', label: 'TV de salão' },
  { value: 'noc', label: 'NOC gerencial' },
  { value: 'resumo', label: 'Resumo' },
];

/**
 * Isolated demonstration route (`/demo`). Only this route may import
 * `LocalDemoTransport` and `DemoTransportControls`.
 */
export default function DemoRoute() {
  const [transport, setTransport] = useState<LocalDemoTransport | null>(null);
  const [template, setTemplate] = useState<TemplateNichoKey>('saude');
  const [previewMode, setPreviewMode] = useState<DemoSurfacePreview>('mesa_etapa1');
  const [snapshot, setSnapshot] = useState<StationStreamSnapshot | null>(null);

  useEffect(() => {
    const instance = new LocalDemoTransport();
    setTransport(instance);
    const sub = instance.connect(
      'station',
      { unidade_id: instance.getUnidadeId() },
      {
        onSnapshot: (s) => setSnapshot(s),
        onEvent: () => {},
      },
    );
    return () => {
      sub.close();
      instance.dispose();
    };
  }, []);

  const etapa1Mesa = useMemo(() => {
    if (!snapshot) return null;
    const etapa1 = [...snapshot.etapas].sort((a, b) => a.ordem - b.ordem)[0];
    return (
      snapshot.mesas.find((m) => m.etapa_id === etapa1?.id) ??
      snapshot.mesas[0] ??
      null
    );
  }, [snapshot]);

  const etapa2Mesa = useMemo(() => {
    if (!snapshot) return null;
    const etapa2 = [...snapshot.etapas].find((e) => e.ordem >= 2);
    if (!etapa2) return null;
    return snapshot.mesas.find((m) => m.etapa_id === etapa2.id) ?? null;
  }, [snapshot]);

  return (
    <SurfaceFrame surface="demo" root className="flex flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qf-border)] bg-[var(--qf-surface)] px-4 py-2">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <QFlowLogo size="sm" />
          <div className="max-w-full overflow-x-auto">
            <SegmentedControl
              ariaLabel="Superfície de demonstração"
              value={previewMode}
              options={SURFACE_OPTIONS}
              onChange={setPreviewMode}
            />
          </div>
          <div className="max-w-full overflow-x-auto">
            <SegmentedControl
              ariaLabel="Template de nicho"
              value={template}
              options={TEMPLATE_OPTIONS}
              onChange={(next) => {
                setTemplate(next);
                void transport?.trocarTemplateDemo(next);
              }}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="hidden text-[length:var(--qf-text-body-sm)] font-medium text-[var(--qf-ink-muted)] xl:inline">
            Modo demonstração local
          </span>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={() => void transport?.emitirSenhaTeste()}
          >
            Emitir senha de teste
          </PillButton>
          <PillButton
            variant="secondary"
            icon={<RotateCcw size={16} strokeWidth={2.25} />}
            onClick={() => void transport?.resetarCenario(template)}
          >
            Resetar cenário
          </PillButton>
        </div>
      </header>

      {!transport ? (
        <main className="mx-auto w-full max-w-5xl p-6">
          <p className="text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
            Inicializando demonstração local...
          </p>
        </main>
      ) : previewMode === 'resumo' ? (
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
      ) : previewMode === 'mesa_pin' ? (
        <MesaView
          key={`pin-${template}-${etapa1Mesa?.id ?? 'none'}`}
          transport={transport}
          unidadeId={transport.getUnidadeId()}
          entryMode="station"
          mesaPadraoId={etapa1Mesa?.id ?? null}
          isRoot={false}
        />
      ) : previewMode === 'mesa_etapa2' && etapa2Mesa ? (
        <MesaView
          key={`etapa2-${template}-${etapa2Mesa.id}`}
          transport={transport}
          unidadeId={transport.getUnidadeId()}
          entryMode="station"
          initialSeatedMesaId={etapa2Mesa.id}
          isRoot={false}
        />
      ) : previewMode === 'mesa_etapa2' && !etapa2Mesa ? (
        <main className="mx-auto w-full max-w-xl p-6">
          <section className="rounded-[24px] border-2 border-[var(--qf-border-assistive)] bg-[var(--qf-surface)] p-6">
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
              Template sem Etapa 2+
            </h1>
            <p className="mt-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              O template Direto opera em Etapa Única. Selecione Clínica ou Varejo para avaliar a Tela Enxuta de Etapa 2+.
            </p>
          </section>
        </main>
      ) : previewMode === 'tv' ? (
        <TvView
          key={`tv-${template}`}
          transport={transport}
          unidadeId={transport.getUnidadeId()}
          isRoot={false}
          initialMuted
        />
      ) : previewMode === 'noc' ? (
        <NocView
          key={`noc-${template}`}
          transport={transport}
          unidadeId={transport.getUnidadeId()}
          isRoot={false}
        />
      ) : (
        <MesaView
          key={`etapa1-${template}-${etapa1Mesa?.id ?? 'none'}`}
          transport={transport}
          unidadeId={transport.getUnidadeId()}
          entryMode="station"
          initialSeatedMesaId={etapa1Mesa?.id ?? null}
          isRoot={false}
        />
      )}
    </SurfaceFrame>
  );
}
