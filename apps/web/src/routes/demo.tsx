import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MesaDto, UnidadeDto } from '@qflow/contracts';
import { tryResolveQFlowLocale, type QFlowLocale, type TemplateNichoKey } from '@qflow/domain';
import { SurfaceFrame } from '../components/ui/index.js';
import { DemoWorkspace, type DemoSenhaOption } from '../features/demo/index.js';
import {
  getActiveQFlowLocale,
  i18n,
  readUrlLangHint,
  setQFlowLocale,
  useQFlowLocale,
} from '../i18n/index.js';
import { LocalDemoTransport } from '../transports/local-demo-transport.js';

const DEMO_NAMESPACES = [
  'demo',
  'totem',
  'celular',
  'mesa',
  'tv',
  'noc',
  'admin',
] as const;

/**
 * Isolated demonstration route (`/demo`). Only this route may import
 * `LocalDemoTransport`.
 */
export default function DemoRoute() {
  const { t } = useTranslation('demo');
  const [searchParams] = useSearchParams();
  const rawLangParam = searchParams.get('lang');
  const urlLangHint = useMemo(
    () => tryResolveQFlowLocale(rawLangParam) ?? readUrlLangHint(),
    [rawLangParam],
  );

  useQFlowLocale({
    consumeUrlHint: true,
    urlLangParam: rawLangParam,
    documentTitle: t('pageTitle'),
  });

  const [namespacesReady, setNamespacesReady] = useState(() =>
    DEMO_NAMESPACES.every((ns) => i18n.hasResourceBundle(getActiveQFlowLocale(), ns)),
  );
  const [transport, setTransport] = useState<LocalDemoTransport | null>(null);
  const [unidade, setUnidade] = useState<UnidadeDto | null>(null);
  const [senhas, setSenhas] = useState<readonly DemoSenhaOption[]>([]);
  const [mesas, setMesas] = useState<readonly MesaDto[]>([]);
  const [resetVersion, setResetVersion] = useState<number>(1);
  const [busy, setBusy] = useState(false);

  const initialLocaleRef = useRef<QFlowLocale>(urlLangHint ?? getActiveQFlowLocale());

  const adminApi = useMemo(
    () => (transport ? transport.createDemoAdminApi() : null),
    [transport],
  );

  useEffect(() => {
    let active = true;
    void i18n.loadNamespaces([...DEMO_NAMESPACES]).then(() => {
      if (active) {
        setNamespacesReady(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const instance = new LocalDemoTransport({
      initialLocale: initialLocaleRef.current,
    });
    setTransport(instance);

    const syncDemoSnapshot = () => {
      setUnidade(instance.getUnidade());
      setSenhas(instance.getDemoSenhasSummary());
      setResetVersion(instance.getResetVersion());
    };
    syncDemoSnapshot();

    const unsubDemo = instance.subscribeDemoState(syncDemoSnapshot);
    const unsubLocale = instance.subscribeDemoLocale((remoteLocale) => {
      if (remoteLocale !== getActiveQFlowLocale()) {
        void setQFlowLocale(remoteLocale, {
          persist: true,
          namespaces: DEMO_NAMESPACES,
        });
      }
    });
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
      unsubLocale();
      subStation.close();
      instance.dispose();
    };
  }, []);

  useEffect(() => {
    if (!transport || !urlLangHint) {
      return;
    }
    if (transport.getLocale() !== urlLangHint) {
      void transport.trocarIdiomaDemo(urlLangHint);
    }
  }, [transport, urlLangHint]);

  if (!namespacesReady || !transport || !adminApi || !unidade) {
    return (
      <SurfaceFrame surface="demo" root className="flex min-h-screen flex-col p-6">
        <p className="text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
          {t('loading')}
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

  const handleTrocarIdioma = async (nextLocale: QFlowLocale) => {
    setBusy(true);
    try {
      await transport.trocarIdiomaDemo(nextLocale);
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
      onChangeLocale={(loc) => void handleTrocarIdioma(loc)}
      onUnidadeUpdated={setUnidade}
    />
  );
}
