import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, LogOut, Moon, Plus, Sun } from 'lucide-react';
import type {
  UnidadeDto,
  UnidadeResumoDto,
  UsuarioDto,
} from '@qflow/contracts';
import {
  ConnectionBanner,
  PillButton,
  QFlowLogo,
  SurfaceFrame,
} from '../../components/ui/index.js';
import { useUiStore } from '../../stores/ui-store.js';
import type { OrgApi } from '../../transports/org-api.js';
import { TEMPLATE_NICHO_DESCRIPTIONS } from '../admin/admin-state.js';
import { NewUnitWizardModal } from './NewUnitWizardModal.js';
import { OrgUsersSection } from './OrgUsersSection.js';

export interface OrgViewProps {
  orgApi: OrgApi;
  selectedUnidadeId: string | null;
  onSelectUnidadeForAdmin: (unidadeId: string) => void;
  onUnidadeCreated?: (unidade: UnidadeDto) => void;
  onLogout?: () => void;
  isRoot?: boolean;
}

export function OrgView({
  orgApi,
  selectedUnidadeId,
  onSelectUnidadeForAdmin,
  onUnidadeCreated,
  onLogout,
  isRoot = false,
}: OrgViewProps) {
  const adminTheme = useUiStore((s) => s.adminThemePreference);
  const setAdminTheme = useUiStore((s) => s.setAdminThemePreference);

  const [unidades, setUnidades] = useState<UnidadeResumoDto[]>([]);
  const [usuarios, setUsuarios] = useState<UsuarioDto[]>([]);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; isError: boolean } | null>(
    null,
  );

  const handleFeedback = useCallback((message: string, isError = false) => {
    setFeedback({ message, isError });
  }, []);

  const refreshUnidades = useCallback(async () => {
    try {
      const res = await orgApi.listarUnidades();
      setUnidades(res.unidades);
    } catch {
      // Keep previous list on transient failure
    }
  }, [orgApi]);

  const refreshUsuarios = useCallback(async () => {
    try {
      const res = await orgApi.listarUsuarios();
      setUsuarios(res.usuarios);
    } catch {
      // Keep previous list on transient failure
    }
  }, [orgApi]);

  useEffect(() => {
    void refreshUnidades();
    void refreshUsuarios();
  }, [refreshUnidades, refreshUsuarios]);

  return (
    <SurfaceFrame surface="admin" root={isRoot} className="flex flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-6 py-3.5 lg:flex-nowrap">
          <div className="flex items-center gap-3">
            <QFlowLogo size="md" />
            {unidades.length > 1 ? (
              <select
                aria-label="Selecionar unidade no cabeçalho"
                value={selectedUnidadeId ?? unidades[0]?.id ?? ''}
                onChange={(e) => onSelectUnidadeForAdmin(e.target.value)}
                className="min-h-[38px] rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nome}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <PillButton
              variant="secondary"
              onClick={() =>
                setAdminTheme(adminTheme === 'dark' ? 'light' : 'dark')
              }
              icon={
                adminTheme === 'dark' ? (
                  <Sun size={16} strokeWidth={2.25} />
                ) : (
                  <Moon size={16} strokeWidth={2.25} />
                )
              }
            >
              {adminTheme === 'dark' ? 'Modo claro' : 'Modo escuro'}
            </PillButton>

            {onLogout ? (
              <PillButton
                variant="secondary"
                onClick={onLogout}
                icon={<LogOut size={16} strokeWidth={2.25} />}
              >
                Sair
              </PillButton>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl space-y-5 px-6 py-6">
        <ConnectionBanner />

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
              Organização
            </h1>
            <p className="mt-1 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              Visão consolidada das Unidades e gestão de acessos da rede.
            </p>
          </div>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={() => setWizardOpen(true)}
          >
            Nova unidade
          </PillButton>
        </div>

        {feedback ? (
          <div
            role={feedback.isError ? 'alert' : 'status'}
            className={`flex items-center justify-between gap-4 rounded-2xl border px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold ${
              feedback.isError
                ? 'border-[var(--qf-error)] bg-[var(--qf-error-container)] text-[var(--qf-error)]'
                : 'border-[var(--qf-border-strong)] bg-[var(--qf-surface)] text-[var(--qf-ink)]'
            }`}
          >
            <span>{feedback.message}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="cursor-pointer underline"
            >
              Dispensar
            </button>
          </div>
        ) : null}

        {/* Resumo operacional em 1 linha por Unidade */}
        <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6">
          <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)] qf-tabular-nums">
            Unidades ({unidades.length})
          </h2>

          <div className="mt-4 divide-y divide-[var(--qf-border)]">
            {unidades.length === 0 ? (
              <p className="py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                Nenhuma Unidade cadastrada ainda. Crie a primeira Unidade pelo botão acima.
              </p>
            ) : (
              unidades.map((u) => (
                <div
                  key={u.id}
                  data-testid={`org-unit-row-${u.id}`}
                  className="flex flex-col justify-between gap-3 py-3.5 lg:flex-row lg:items-center"
                >
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 min-w-0">
                    <span className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                      {u.nome}
                    </span>
                    <span className="qf-mono text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      /u/{u.slug}
                    </span>
                    <span className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      {TEMPLATE_NICHO_DESCRIPTIONS[u.template_nicho].titulo}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <span className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)] qf-tabular-nums">
                      {u.recepcao_aberta ? 'Recepção aberta' : 'Recepção fechada'} ·{' '}
                      {u.aguardando_count} esperando · {u.em_atendimento_count} em atendimento ·{' '}
                      {u.mesas_abertas} mesas abertas · {u.dispositivos_offline} offline
                    </span>

                    <PillButton
                      variant="secondary"
                      icon={<ArrowRight size={15} strokeWidth={2.25} />}
                      onClick={() => onSelectUnidadeForAdmin(u.id)}
                    >
                      Abrir painel
                    </PillButton>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <OrgUsersSection
          orgApi={orgApi}
          usuarios={usuarios}
          unidades={unidades}
          onRefreshUsuarios={refreshUsuarios}
          onFeedback={handleFeedback}
        />
      </main>

      {wizardOpen ? (
        <NewUnitWizardModal
          orgApi={orgApi}
          onClose={() => setWizardOpen(false)}
          onCreated={(created) => {
            setWizardOpen(false);
            onUnidadeCreated?.(created);
            handleFeedback(`Unidade ${created.nome} criada com sucesso.`);
            void refreshUnidades();
          }}
        />
      ) : null}
    </SurfaceFrame>
  );
}
