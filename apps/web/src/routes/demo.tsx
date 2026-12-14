import { useEffect, useMemo, useState } from 'react';
import type { MesaDto, UnidadeDto } from '@qflow/contracts';
import type { TemplateNichoKey } from '@qflow/domain';
import { SurfaceFrame } from '../components/ui/index.js';
import { DemoWorkspace, type DemoSenhaOption } from '../features/demo/index.js';
import { LocalDemoTransport } from '../transports/local-demo-transport.js';

/**
 * Isolated demonstration route (`/demo`). Only this route may import
 * `LocalDemoTransport`.
 */
export default function DemoRoute() {
  const [transport, setTransport] = useState<LocalDemoTransport | null>(null);
  const [unidade, setUnidade] = useState<UnidadeDto | null>(null);
  const [senhas, setSenhas] = useState<readonly DemoSenhaOption[]>([]);
  const [mesas, setMesas] = useState<readonly MesaDto[]>([]);
  const [resetVersion, setResetVersion] = useState<number>(1);
  const [busy, setBusy] = useState(false);

  const adminApi = useMemo(
    () => (transport ? transport.createDemoAdminApi() : null),
    [transport],
  );

  useEffect(() => {
    const instance = new LocalDemoTransport();
    setTransport(instance);

    const syncDemoSnapshot = () => {
      setUnidade(instance.getUnidade());
      setSenhas(instance.getDemoSenhasSummary());
      setResetVersion(instance.getResetVersion());
    };
    syncDemoSnapshot();

    const unsubDemo = instance.subscribeDemoState(syncDemoSnapshot);
    const subStation = instance.connect(
      'station',
      { unidade_id: instance.getUnidadeId() },
      {
        onSnapshot: (snap) => {
          setMesas(snap.mesas);
        },
        onEvent: (ev) => {
          if (ev.type === 'mesa_updated') {
            setMesas((prev) =>
              prev.map((m) => (m.id === ev.data.mesa.id ? ev.data.mesa : m)),
            );
          }
        },
      },
    );

    return () => {
      unsubDemo();
      subStation.close();
      instance.dispose();
    };
  }, []);

  if (!transport || !adminApi || !unidade) {
    return (
      <SurfaceFrame surface="demo" root className="flex min-h-screen flex-col p-6">
        <p className="text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
          Inicializando demonstração local...
        </p>
      </SurfaceFrame>
    );
  }

  const handleEmitirSenhaTeste = async () => {
    setBusy(true);
    try {
      await transport.emitirSenhaTeste();
    } finally {
      setBusy(false);
    }
  };

  const handleResetarCenario = async () => {
    setBusy(true);
    try {
      await transport.resetarCenario(unidade.template_nicho);
    } finally {
      setBusy(false);
    }
  };

  const handleTrocarTemplate = async (nextTemplate: TemplateNichoKey) => {
    setBusy(true);
    try {
      await transport.trocarTemplateDemo(nextTemplate);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DemoWorkspace
      transport={transport}
      adminApi={adminApi}
      unidade={unidade}
      mesas={mesas}
      senhas={senhas}
      resetVersion={resetVersion}
      busy={busy}
      onEmitirSenhaTeste={() => void handleEmitirSenhaTeste()}
      onResetarCenario={() => void handleResetarCenario()}
      onTrocarTemplate={(tpl) => void handleTrocarTemplate(tpl)}
      onUnidadeUpdated={setUnidade}
    />
  );
}
