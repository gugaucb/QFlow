import { useEffect, useMemo, useState } from 'react';
import { Minimize2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  EmitirSenhaResponse,
  MesaDto,
  QueueTransport,
  UnidadeDto,
} from '@qflow/contracts';
import type { QFlowLocale, TemplateNichoKey } from '@qflow/domain';
import {
  PillButton,
  SegmentedControl,
  SurfaceFrame,
} from '../../components/ui/index.js';
import type { AdminUnitApi } from '../../transports/admin-api.js';
import { AdminView } from '../admin/index.js';
import { CelularView } from '../celular/CelularView.js';
import { MesaView } from '../mesa/index.js';
import { NocView } from '../noc/index.js';
import { TotemView } from '../totem/TotemView.js';
import { TvView } from '../tv/index.js';
import { DemoQuadrant } from './DemoQuadrant.js';
import { DemoTopbar } from './DemoTopbar.js';
import type {
  DemoSenhaOption,
  DemoTopTab,
  DemoVisao1Mode,
  DemoVisao3Mode,
} from './types.js';

export const DEMO_SPLIT_MIN_WIDTH = 1280;
const PIN_ENTRY_OPTION = '__pin__';

export interface DemoWorkspaceProps {
  readonly transport: QueueTransport;
  readonly adminApi: AdminUnitApi;
  readonly unidade: UnidadeDto;
  readonly mesas: readonly MesaDto[];
  readonly senhas: readonly DemoSenhaOption[];
  readonly resetVersion?: number;
  readonly busy: boolean;
  readonly onEmitirSenhaTeste: () => void;
  readonly onResetarCenario: () => void;
  readonly onTrocarTemplate: (template: TemplateNichoKey) => void;
  readonly onChangeLocale?: (locale: QFlowLocale) => void;
  readonly onUnidadeUpdated: (unidade: UnidadeDto) => void;
}

function getViewportWidth(): number {
  return typeof window !== 'undefined' ? window.innerWidth : 1440;
}

export function DemoWorkspace({
  transport,
  adminApi,
  unidade,
  mesas,
  senhas,
  resetVersion = 1,
  busy,
  onEmitirSenhaTeste,
  onResetarCenario,
  onTrocarTemplate,
  onChangeLocale,
  onUnidadeUpdated,
}: DemoWorkspaceProps) {
  const { t } = useTranslation('demo');
  const [viewportWidth, setViewportWidth] = useState<number>(getViewportWidth);
  const isDesktopSplit = viewportWidth >= DEMO_SPLIT_MIN_WIDTH;

  const [activeTab, setActiveTab] = useState<DemoTopTab>(() =>
    getViewportWidth() >= DEMO_SPLIT_MIN_WIDTH ? 'split' : 'visao1',
  );
  const [visao1Mode, setVisao1Mode] = useState<DemoVisao1Mode>('totem');
  const [visao3Mode, setVisao3Mode] = useState<DemoVisao3Mode>('noc');
  const [selectedToken, setSelectedToken] = useState<string>(
    () => senhas[0]?.tokenPublico ?? '',
  );
  const [selectedMesaOption, setSelectedMesaOption] = useState<string>(
    () =>
      mesas.find((m) => m.status === 'aberta')?.id ??
      mesas[0]?.id ??
      PIN_ENTRY_OPTION,
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handleResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!isDesktopSplit && activeTab === 'split') {
      setActiveTab('visao1');
    }
  }, [isDesktopSplit, activeTab]);

  // Keep selected senha token synchronized when scenario resets or template changes
  useEffect(() => {
    if (senhas.length === 0) {
      return;
    }
    if (!senhas.some((s) => s.tokenPublico === selectedToken)) {
      const preferred =
        senhas.find((s) => s.estado === 'esperando') ?? senhas[0];
      if (preferred) {
        setSelectedToken(preferred.tokenPublico);
      }
    }
  }, [senhas, selectedToken]);

  // Keep selected mesa synchronized when template changes
  useEffect(() => {
    if (selectedMesaOption === PIN_ENTRY_OPTION) {
      return;
    }
    if (!mesas.some((m) => m.id === selectedMesaOption)) {
      const preferred =
        mesas.find((m) => m.status === 'aberta') ?? mesas[0];
      if (preferred) {
        setSelectedMesaOption(preferred.id);
      }
    }
  }, [mesas, selectedMesaOption]);

  const defaultPinMesaId = useMemo(
    () => mesas.find((m) => m.status === 'aberta')?.id ?? mesas[0]?.id ?? null,
    [mesas],
  );

  const handleTotemIssued = (issued: EmitirSenhaResponse) => {
    setSelectedToken(issued.token_publico);
  };

  const handleFollowInCelular = (issued: EmitirSenhaResponse) => {
    setSelectedToken(issued.token_publico);
    setVisao1Mode('celular');
  };

  const visao1Controls = (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl
        ariaLabel={t('controls.visao1ModeAriaLabel')}
        value={visao1Mode}
        options={[
          { value: 'totem', label: t('controls.totem') },
          { value: 'celular', label: t('controls.celular') },
        ]}
        onChange={setVisao1Mode}
      />
      {visao1Mode === 'celular' && senhas.length > 0 ? (
        <select
          aria-label={t('controls.trackedTicketAriaLabel')}
          value={selectedToken}
          onChange={(e) => setSelectedToken(e.target.value)}
          className="min-h-[34px] rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
        >
          {senhas.map((s) => (
            <option key={s.senhaId} value={s.tokenPublico}>
              {s.codigo} — {s.filaNome}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );

  const visao2Controls = (
    <select
      aria-label={t('controls.deskSelectAriaLabel')}
      value={selectedMesaOption}
      onChange={(e) => setSelectedMesaOption(e.target.value)}
      className="min-h-[34px] rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-1 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
    >
      {mesas.map((m) => (
        <option key={m.id} value={m.id}>
          {m.nome} ({t(`mesaStatus.${m.status}`)})
        </option>
      ))}
      <option value={PIN_ENTRY_OPTION}>{t('controls.pinEntry')}</option>
    </select>
  );

  const visao3Controls = (
    <SegmentedControl
      ariaLabel={t('controls.visao3ModeAriaLabel')}
      value={visao3Mode}
      options={[
        { value: 'noc', label: t('controls.noc') },
        { value: 'tv', label: t('controls.tv') },
      ]}
      onChange={setVisao3Mode}
    />
  );

  const unitLocale = unidade.locale ?? null;

  const renderVisao1 = () =>
    visao1Mode === 'totem' ? (
      <TotemView
        key={`totem-${unidade.template_nicho}-${unitLocale ?? 'default'}`}
        transport={transport}
        unidadeId={unidade.id}
        unitLocale={unitLocale}
        isRoot={false}
        onSenhaEmitida={handleTotemIssued}
        postEmitAction={{
          label: t('controls.followInCelular'),
          onClick: handleFollowInCelular,
        }}
      />
    ) : selectedToken ? (
      <CelularView
        key={`celular-${selectedToken}`}
        transport={transport}
        token={selectedToken}
        isRoot={false}
        unidadeNome={unidade.nome}
        unidadeSlug={unidade.slug}
        unidadeLocale={unitLocale}
      />
    ) : (
      <div className="p-6 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        {t('controls.emptyCelularHint')}
      </div>
    );

  const renderVisao2 = () =>
    selectedMesaOption === PIN_ENTRY_OPTION ? (
      <MesaView
        key={`mesa-pin-${unidade.template_nicho}-${defaultPinMesaId ?? 'none'}`}
        transport={transport}
        unidadeId={unidade.id}
        unidadeLocale={unitLocale}
        unidadeTimezone={unidade.timezone}
        entryMode="station"
        mesaPadraoId={defaultPinMesaId}
        isRoot={false}
      />
    ) : (
      <MesaView
        key={`mesa-${unidade.template_nicho}-${selectedMesaOption}`}
        transport={transport}
        unidadeId={unidade.id}
        unidadeLocale={unitLocale}
        unidadeTimezone={unidade.timezone}
        entryMode="station"
        initialSeatedMesaId={selectedMesaOption}
        isRoot={false}
      />
    );

  const renderVisao3 = (compactNoc: boolean) =>
    visao3Mode === 'noc' ? (
      <NocView
        key={`noc-${unidade.template_nicho}`}
        transport={transport}
        unidadeId={unidade.id}
        unidadeLocale={unitLocale}
        unidades={[unidade]}
        isRoot={false}
        compactSectionToggle={compactNoc}
      />
    ) : (
      <TvView
        key={`tv-${unidade.template_nicho}`}
        transport={transport}
        unidadeId={unidade.id}
        unitLocale={unitLocale}
        unitTimezone={unidade.timezone}
        isRoot={false}
        initialMuted
      />
    );

  const renderVisao4 = () => (
    <AdminView
      key={`admin-${unidade.template_nicho}-${resetVersion}`}
      transport={transport}
      adminApi={adminApi}
      unidade={unidade}
      onUnidadeUpdated={onUnidadeUpdated}
      hideExternalNavLinks
      isRoot={false}
    />
  );

  return (
    <SurfaceFrame
      surface="demo"
      root
      className={`flex flex-col ${
        isDesktopSplit && activeTab === 'split' ? 'h-screen overflow-hidden' : 'min-h-screen'
      }`}
    >
      <DemoTopbar
        activeTab={activeTab}
        isDesktopSplit={isDesktopSplit}
        template={unidade.template_nicho}
        busy={busy}
        onChangeTab={setActiveTab}
        onChangeTemplate={onTrocarTemplate}
        {...(onChangeLocale ? { onChangeLocale } : {})}
        onEmitirSenhaTeste={onEmitirSenhaTeste}
        onResetarCenario={onResetarCenario}
      />

      {isDesktopSplit && activeTab === 'split' ? (
        <main
          data-testid="demo-split-grid"
          className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2.5 overflow-hidden bg-[var(--qf-bg)] p-2.5"
        >
          <DemoQuadrant
            testId="demo-quadrant-visao1"
            title={t('quadrants.visao1Title')}
            headerControls={visao1Controls}
            onExpand={() => setActiveTab('visao1')}
          >
            {renderVisao1()}
          </DemoQuadrant>

          <DemoQuadrant
            testId="demo-quadrant-visao2"
            title={t('quadrants.visao2Title')}
            headerControls={visao2Controls}
            onExpand={() => setActiveTab('visao2')}
          >
            {renderVisao2()}
          </DemoQuadrant>

          <DemoQuadrant
            testId="demo-quadrant-visao3"
            title={t('quadrants.visao3Title')}
            darkHeader
            headerControls={visao3Controls}
            onExpand={() => setActiveTab('visao3')}
          >
            {renderVisao3(true)}
          </DemoQuadrant>

          <DemoQuadrant
            testId="demo-quadrant-visao4"
            title={t('quadrants.visao4Title')}
            onExpand={() => setActiveTab('visao4')}
          >
            {renderVisao4()}
          </DemoQuadrant>
        </main>
      ) : (
        <main className="@container flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qf-border)] bg-[var(--qf-surface-low)] px-4 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {activeTab === 'visao1' ? visao1Controls : null}
              {activeTab === 'visao2' ? visao2Controls : null}
              {activeTab === 'visao3' ? visao3Controls : null}
              {activeTab === 'visao4' ? (
                <span className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
                  {t('controls.adminBanner')}
                </span>
              ) : null}
            </div>

            {isDesktopSplit ? (
              <PillButton
                variant="secondary"
                icon={<Minimize2 size={14} strokeWidth={2.25} />}
                onClick={() => setActiveTab('split')}
                className="!min-h-[34px] !px-3 !py-1 !text-[length:var(--qf-text-body-sm)]"
              >
                {t('quadrants.backToSplit')}
              </PillButton>
            ) : null}
          </div>

          <div className="flex min-h-0 flex-1 flex-col">
            {activeTab === 'visao1'
              ? renderVisao1()
              : activeTab === 'visao2'
                ? renderVisao2()
                : activeTab === 'visao3'
                  ? renderVisao3(!isDesktopSplit)
                  : renderVisao4()}
          </div>
        </main>
      )}
    </SurfaceFrame>
  );
}
