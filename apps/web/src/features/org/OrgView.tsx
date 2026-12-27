import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowRight, LogOut, Moon, Plus, Sun } from 'lucide-react';
import { resolveQFlowLocale } from '@qflow/domain';
import type {
  UnidadeDto,
  UnidadeResumoDto,
  UsuarioDto,
} from '@qflow/contracts';
import {
  ACCENT_PILL_LINK_CLASS,
  ConnectionBanner,
  PillButton,
  QFlowLogo,
  SurfaceContextLockup,
  SurfaceFrame,
} from '../../components/ui/index.js';
import {
  getActiveQFlowLocale,
  readNavigatorLocales,
  readStoredLocale,
  resolveLocalePrecedence,
  setQFlowLocale,
  syncDocumentMeta,
} from '../../i18n/index.js';
import { UserLanguageSelector } from '../../i18n/UserLanguageSelector.js';
import {
  buildCanonicalUnitPath,
  isValidCanonicalSlug,
} from '../../routes/canonical-paths.js';
import { useUiStore } from '../../stores/ui-store.js';
import type { OrgApi } from '../../transports/org-api.js';
import { NewUnitWizardModal } from './NewUnitWizardModal.js';
import { OrgUsersSection } from './OrgUsersSection.js';

export interface OrgViewProps {
  orgApi: OrgApi;
  organizacaoNome?: string | null;
  organizacaoSlug?: string | null;
  usuarioLocale?: string | null;
  autoResolveLocale?: boolean;
  selectedUnidadeId: string | null;
  onSelectUnidadeForAdmin: (unidadeId: string) => void;
  onUnidadesLoaded?: (unidades: readonly UnidadeResumoDto[]) => void;
  onUnidadeCreated?: (unidade: UnidadeDto) => void;
  onLogout?: () => void;
  isRoot?: boolean;
}

export function OrgView({
  orgApi,
  organizacaoNome,
  organizacaoSlug,
  usuarioLocale = null,
  autoResolveLocale = false,
  selectedUnidadeId,
  onSelectUnidadeForAdmin,
  onUnidadesLoaded,
  onUnidadeCreated,
  onLogout,
  isRoot = false,
}: OrgViewProps) {
  const { t, i18n } = useTranslation('org');
  const activeLocale = resolveQFlowLocale(i18n.resolvedLanguage ?? i18n.language);
  const adminTheme = useUiStore((s) => s.adminThemePreference);
  const setAdminTheme = useUiStore((s) => s.setAdminThemePreference);

  useEffect(() => {
    const shouldResolve = Boolean(autoResolveLocale || usuarioLocale);
    if (!shouldResolve) {
      return;
    }
    const targetLocale = resolveLocalePrecedence({
      surface: 'workspace',
      usuarioLocale,
      storedLocale: readStoredLocale(),
      browserLocales: readNavigatorLocales(),
    });
    if (targetLocale !== getActiveQFlowLocale()) {
      void setQFlowLocale(targetLocale, {
        persist: false,
        namespaces: ['org'],
      });
    }
  }, [autoResolveLocale, usuarioLocale]);

  useEffect(() => {
    syncDocumentMeta({
      locale: activeLocale,
      title: t('pageTitle'),
    });
  }, [activeLocale, t]);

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
      onUnidadesLoaded?.(res.unidades);
    } catch {
      // Keep previous list on transient failure
    }
  }, [orgApi, onUnidadesLoaded]);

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

  const validOrgSlug = isValidCanonicalSlug(organizacaoSlug ?? undefined)
    ? organizacaoSlug
    : null;
  const displayOrgNome = organizacaoNome?.trim() || null;

  return (
    <SurfaceFrame surface="admin" root={isRoot} className="flex flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-2 gap-y-2.5 px-4 py-3 sm:px-6 sm:py-3.5 lg:flex-nowrap lg:gap-x-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-2 sm:gap-x-3 lg:flex-nowrap">
            <QFlowLogo size="md" />
            <SurfaceContextLockup
              testId="org-context-lockup"
              organizacaoNome={displayOrgNome}
              variant="divided"
            />
            {unidades.length > 1 ? (
              <select
                aria-label={t('header.selectUnitAriaLabel')}
                value=""
                onChange={(e) => {
                  if (e.target.value) {
                    onSelectUnidadeForAdmin(e.target.value);
                  }
                }}
                className="min-h-[38px] max-w-full shrink-0 rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3.5 py-1.5 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                <option value="" disabled>
                  {t('header.goToUnit')}
                </option>
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nome}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <UserLanguageSelector />

            <PillButton
              variant="secondary"
              title={adminTheme === 'dark' ? t('header.lightMode') : t('header.darkMode')}
              onClick={() =>
                setAdminTheme(adminTheme === 'dark' ? 'light' : 'dark')
              }
              className="whitespace-nowrap !gap-0 !px-3 sm:!gap-2 sm:!px-4"
              icon={
                adminTheme === 'dark' ? (
                  <Sun size={16} strokeWidth={2.25} />
                ) : (
                  <Moon size={16} strokeWidth={2.25} />
                )
              }
            >
              <span className="sr-only sm:not-sr-only">
                {adminTheme === 'dark' ? t('header.lightMode') : t('header.darkMode')}
              </span>
            </PillButton>

            {onLogout ? (
              <PillButton
                variant="secondary"
                onClick={onLogout}
                className="whitespace-nowrap !px-3 sm:!px-4"
                icon={<LogOut size={16} strokeWidth={2.25} />}
              >
                {t('header.signOut')}
              </PillButton>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl space-y-5 px-4 py-5 sm:px-6 sm:py-6">
        <ConnectionBanner />

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-[length:var(--qf-text-page-title)] font-bold tracking-[-0.02em] text-[var(--qf-ink)]">
              {displayOrgNome ?? t('title')}
            </h1>
            <p className="mt-1 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {t('subtitle')}
            </p>
          </div>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={() => setWizardOpen(true)}
          >
            {t('actions.newUnit')}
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
              {t('actions.dismiss')}
            </button>
          </div>
        ) : null}

        {/* Operational summary in 1 row per Unit */}
        <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-4 sm:p-6">
          <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)] qf-tabular-nums">
            {t('units.heading', { count: unidades.length })}
          </h2>

          <div className="mt-4 divide-y divide-[var(--qf-border)]">
            {unidades.length === 0 ? (
              <p className="py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                {t('units.empty')}
              </p>
            ) : (
              unidades.map((u) => {
                const canonicalUnitPath = validOrgSlug
                  ? buildCanonicalUnitPath(validOrgSlug, u.slug)
                  : `/u/${u.slug}`;
                const canonicalAdminPath = validOrgSlug
                  ? buildCanonicalUnitPath(validOrgSlug, u.slug, 'admin')
                  : null;
                const isSelected = selectedUnidadeId === u.id;

                return (
                  <div
                    key={u.id}
                    data-testid={`org-unit-row-${u.id}`}
                    className="flex flex-col justify-between gap-3 py-3.5 lg:flex-row lg:items-center"
                  >
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                        {u.nome}
                      </span>
                      <span className="qf-mono break-all text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] sm:break-normal">
                        {canonicalUnitPath}
                      </span>
                      <span className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                        {t(`templates.${u.template_nicho}.title`)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <span className="qf-tabular-nums text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
                        {t('units.summary', {
                          reception: u.recepcao_aberta
                            ? t('units.receptionOpen')
                            : t('units.receptionClosed'),
                          waiting: u.aguardando_count,
                          inService: u.em_atendimento_count,
                          openCounters: u.mesas_abertas,
                          offline: u.dispositivos_offline,
                        })}
                      </span>

                      {canonicalAdminPath ? (
                        <Link
                          to={canonicalAdminPath}
                          onClick={() => onSelectUnidadeForAdmin(u.id)}
                          aria-current={isSelected ? 'true' : undefined}
                          className={ACCENT_PILL_LINK_CLASS}
                        >
                          <span>{t('actions.openPanel')}</span>
                          <ArrowRight
                            size={15}
                            strokeWidth={2.25}
                            aria-hidden="true"
                            className="qf-transition-transform group-hover:translate-x-0.5"
                          />
                        </Link>
                      ) : (
                        <PillButton
                          variant="accent"
                          icon={<ArrowRight size={15} strokeWidth={2.25} />}
                          onClick={() => onSelectUnidadeForAdmin(u.id)}
                        >
                          {t('actions.openPanel')}
                        </PillButton>
                      )}
                    </div>
                  </div>
                );
              })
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
          organizacaoSlug={validOrgSlug}
          onClose={() => setWizardOpen(false)}
          onCreated={(created) => {
            setWizardOpen(false);
            onUnidadeCreated?.(created);
            handleFeedback(t('units.createdFeedback', { name: created.nome }));
            void refreshUnidades();
          }}
        />
      ) : null}
    </SurfaceFrame>
  );
}
