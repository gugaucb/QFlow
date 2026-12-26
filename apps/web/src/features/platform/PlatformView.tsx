import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  Copy,
  LogOut,
  MailPlus,
  Moon,
  Plus,
  RotateCcw,
  Sun,
} from 'lucide-react';
import { resolveQFlowLocale } from '@qflow/domain';
import { slugSchema, type OrganizacaoDto } from '@qflow/contracts';
import {
  ConnectionBanner,
  PillButton,
  QFlowLogo,
  SurfaceFrame,
} from '../../components/ui/index.js';
import {
  formatDateTime,
  getActiveQFlowLocale,
  readNavigatorLocales,
  readStoredLocale,
  resolveLocalePrecedence,
  setQFlowLocale,
  syncDocumentMeta,
  translateApiError,
} from '../../i18n/index.js';
import { UserLanguageSelector } from '../../i18n/UserLanguageSelector.js';
import { useUiStore } from '../../stores/ui-store.js';
import { withAppBase } from '../../lib/app-base.js';
import type { PlatformApi } from '../../transports/platform-api.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { ModalDialog } from '../admin/AdminPrimitives.js';
import { slugifyName } from '../admin/admin-state.js';

const INVITED_ORGS_STORAGE_KEY = 'qflow-platform-invited-orgs-v1';

function readInvitedOrgs(): Record<string, boolean> {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return {};
    }
    const raw = window.sessionStorage.getItem(INVITED_ORGS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function writeInvitedOrgs(map: Record<string, boolean>): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(INVITED_ORGS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage unavailability
  }
}

export interface PlatformViewProps {
  platformApi: PlatformApi;
  usuarioLocale?: string | null;
  autoResolveLocale?: boolean;
  onLogout?: () => void;
  isRoot?: boolean;
}

export function PlatformView({
  platformApi,
  usuarioLocale = null,
  autoResolveLocale = false,
  onLogout,
  isRoot = false,
}: PlatformViewProps) {
  const { t, i18n } = useTranslation(['platform', 'errors']);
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
        namespaces: ['platform'],
      });
    }
  }, [autoResolveLocale, usuarioLocale]);

  useEffect(() => {
    syncDocumentMeta({
      locale: activeLocale,
      title: t('platform:pageTitle'),
    });
  }, [activeLocale, t]);

  const [organizacoes, setOrganizacoes] = useState<OrganizacaoDto[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; isError: boolean } | null>(
    null,
  );

  // Create org modal
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [orgNome, setOrgNome] = useState('');
  const [orgSlug, setOrgSlug] = useState('');
  const [orgSlugTouched, setOrgSlugTouched] = useState(false);
  const [orgFormError, setOrgFormError] = useState<string | null>(null);

  // Invite 24h modal (first org_admin)
  const [inviteTargetOrg, setInviteTargetOrg] = useState<OrganizacaoDto | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState<string | null>(null);
  const [invitedOrgIds, setInvitedOrgIds] = useState<Record<string, boolean>>(
    readInvitedOrgs,
  );

  // Suspend confirmation modal
  const [suspendTarget, setSuspendTarget] = useState<OrganizacaoDto | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await platformApi.listarOrganizacoes();
      setOrganizacoes(res.organizacoes);
    } catch {
      // Keep current list on transient failure
    }
  }, [platformApi]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    setOrgFormError(null);
    if (orgNome.trim().length < 2) {
      setOrgFormError(t('platform:createOrgModal.validation.nameRequired'));
      return;
    }
    const parsedSlug = slugSchema.safeParse(orgSlug);
    if (!parsedSlug.success) {
      setOrgFormError(t('platform:createOrgModal.validation.slugInvalid'));
      return;
    }
    const cleanSlug = parsedSlug.data;
    setBusy(true);
    try {
      await platformApi.criarOrganizacao({
        nome: orgNome.trim(),
        slug: cleanSlug,
      });
      setCreateOrgOpen(false);
      setOrgNome('');
      setOrgSlug('');
      setOrgSlugTouched(false);
      setFeedback({
        message: t('platform:feedback.orgCreated', { name: orgNome.trim() }),
        isError: false,
      });
      await loadData();
    } catch (err) {
      const msg =
        err instanceof ApiTransportError
          ? translateApiError(t, err)
          : t('platform:createOrgModal.validation.createFailed');
      setOrgFormError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleSendInvite(e: FormEvent) {
    e.preventDefault();
    if (!inviteTargetOrg) {
      return;
    }
    setInviteError(null);
    setBusy(true);
    try {
      const res = await platformApi.enviarConvite(inviteTargetOrg.id, {
        email: inviteEmail.trim(),
        papel: 'org_admin',
      });
      const path = withAppBase(`/convites/${res.token_convite}`);
      const fullUrl =
        typeof window !== 'undefined' && window.location?.origin
          ? `${window.location.origin}${path}`
          : path;
      setGeneratedInviteUrl(fullUrl);
      const nextInvited = { ...invitedOrgIds, [inviteTargetOrg.id]: true };
      setInvitedOrgIds(nextInvited);
      writeInvitedOrgs(nextInvited);
      setFeedback({
        message: t('platform:feedback.inviteGenerated', {
          email: res.convite.email,
        }),
        isError: false,
      });
      await loadData();
    } catch (err) {
      const msg =
        err instanceof ApiTransportError
          ? translateApiError(t, err)
          : t('platform:inviteModal.generateFailed');
      setInviteError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleStatus(org: OrganizacaoDto, status: 'ativa' | 'suspensa') {
    setBusy(true);
    try {
      await platformApi.atualizarStatusOrganizacao(org.id, status);
      setSuspendTarget(null);
      setFeedback({
        message:
          status === 'suspensa'
            ? t('platform:feedback.orgSuspended', { name: org.nome })
            : t('platform:feedback.orgReactivated', { name: org.nome }),
        isError: false,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        message:
          err instanceof ApiTransportError
            ? translateApiError(t, err)
            : t('platform:feedback.statusUpdateFailed'),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  function handleCopyInvite() {
    if (!generatedInviteUrl) {
      return;
    }
    void navigator.clipboard?.writeText(generatedInviteUrl).catch(() => {});
    setFeedback({ message: t('platform:feedback.inviteCopied'), isError: false });
  }

  return (
    <SurfaceFrame surface="admin" root={isRoot} className="flex flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-2 gap-y-2.5 px-4 py-3 sm:px-6 sm:py-3.5 lg:flex-nowrap lg:gap-x-3">
          <QFlowLogo size="md" />
          <div className="flex shrink-0 items-center gap-2">
            <UserLanguageSelector />
            <PillButton
              variant="secondary"
              title={
                adminTheme === 'dark'
                  ? t('platform:header.lightMode')
                  : t('platform:header.darkMode')
              }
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
                {adminTheme === 'dark'
                  ? t('platform:header.lightMode')
                  : t('platform:header.darkMode')}
              </span>
            </PillButton>
            {onLogout ? (
              <PillButton
                variant="secondary"
                onClick={onLogout}
                className="whitespace-nowrap !px-3 sm:!px-4"
                icon={<LogOut size={16} strokeWidth={2.25} />}
              >
                {t('platform:header.signOut')}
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
              {t('platform:title')}
            </h1>
            <p className="mt-1 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              {t('platform:subtitle')}
            </p>
          </div>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={() => {
              setOrgFormError(null);
              setCreateOrgOpen(true);
            }}
          >
            {t('platform:actions.newOrg')}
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
              {t('platform:actions.dismiss')}
            </button>
          </div>
        ) : null}

        {/* Organizations */}
        <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6">
          <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)] qf-tabular-nums">
            {t('platform:table.heading', { count: organizacoes.length })}
          </h2>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-[length:var(--qf-text-table-compact)]">
              <thead>
                <tr className="border-b border-[var(--qf-border-strong)] text-[var(--qf-ink-muted)]">
                  <th className="py-2.5 pr-4 font-semibold">{t('platform:table.colOrg')}</th>
                  <th className="py-2.5 pr-4 font-semibold">{t('platform:table.colSlug')}</th>
                  <th className="py-2.5 pr-4 font-semibold">{t('platform:table.colStatus')}</th>
                  <th className="py-2.5 pr-4 font-semibold">{t('platform:table.colCreatedAt')}</th>
                  <th className="py-2.5 text-right font-semibold">{t('platform:table.colActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--qf-border)]">
                {organizacoes.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-[var(--qf-ink-muted)]">
                      {t('platform:table.empty')}
                    </td>
                  </tr>
                ) : (
                  organizacoes.map((org) => {
                    const suspensa = org.status === 'suspensa';
                    return (
                      <tr key={org.id} data-testid={`org-row-${org.id}`}>
                        <td className="py-3 pr-4 text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                          {org.nome}
                        </td>
                        <td className="qf-mono py-3 pr-4 text-[var(--qf-ink-muted)]">
                          {org.slug}
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`font-semibold ${
                              suspensa
                                ? 'text-[var(--qf-status-error-ink)]'
                                : 'text-[var(--qf-status-ok-ink)]'
                            }`}
                          >
                            {suspensa
                              ? t('platform:table.statusSuspended')
                              : t('platform:table.statusActive')}
                          </span>
                        </td>
                        <td className="py-3 pr-4 qf-tabular-nums text-[var(--qf-ink-muted)]">
                          {formatDateTime(org.criado_em, activeLocale)}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-2">
                            <PillButton
                              variant="secondary"
                              icon={<MailPlus size={15} strokeWidth={2.25} />}
                              disabled={suspensa || busy}
                              onClick={() => {
                                setInviteTargetOrg(org);
                                setInviteEmail('');
                                setInviteError(null);
                                setGeneratedInviteUrl(null);
                              }}
                            >
                              {invitedOrgIds[org.id]
                                ? t('platform:actions.resendInvite')
                                : t('platform:actions.sendInvite')}
                            </PillButton>
                            {suspensa ? (
                              <PillButton
                                variant="secondary"
                                icon={<RotateCcw size={15} strokeWidth={2.25} />}
                                onClick={() => void handleToggleStatus(org, 'ativa')}
                                disabled={busy}
                              >
                                {t('platform:actions.reactivate')}
                              </PillButton>
                            ) : (
                              <PillButton
                                variant="danger"
                                icon={<Ban size={15} strokeWidth={2.25} />}
                                onClick={() => setSuspendTarget(org)}
                                disabled={busy}
                              >
                                {t('platform:actions.suspend')}
                              </PillButton>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Create Organization Modal */}
      {createOrgOpen ? (
        <ModalDialog
          title={t('platform:createOrgModal.title')}
          onClose={() => setCreateOrgOpen(false)}
        >
          <form onSubmit={handleCreateOrg} className="space-y-4">
            {orgFormError ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
              >
                {orgFormError}
              </div>
            ) : null}

            <div>
              <label
                htmlFor="platform-org-nome"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('platform:createOrgModal.nameLabel')}
              </label>
              <input
                id="platform-org-nome"
                type="text"
                required
                value={orgNome}
                onChange={(e) => {
                  const val = e.target.value;
                  setOrgNome(val);
                  if (!orgSlugTouched) {
                    setOrgSlug(slugifyName(val));
                  }
                }}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                placeholder={t('platform:createOrgModal.namePlaceholder')}
              />
            </div>

            <div>
              <label
                htmlFor="platform-org-slug"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('platform:createOrgModal.slugLabel')}
              </label>
              <input
                id="platform-org-slug"
                type="text"
                required
                value={orgSlug}
                onChange={(e) => {
                  setOrgSlugTouched(true);
                  setOrgSlug(e.target.value.toLowerCase());
                }}
                className="qf-mono mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                placeholder={t('platform:createOrgModal.slugPlaceholder')}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <PillButton variant="secondary" onClick={() => setCreateOrgOpen(false)}>
                {t('platform:actions.cancel')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                {t('platform:createOrgModal.submit')}
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Send / Resend 24h Invite Modal */}
      {inviteTargetOrg ? (
        <ModalDialog
          title={t('platform:inviteModal.title', { name: inviteTargetOrg.nome })}
          description={t('platform:inviteModal.description')}
          onClose={() => setInviteTargetOrg(null)}
        >
          {generatedInviteUrl ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[var(--qf-surface-recessed)] p-4">
                <p className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
                  {t('platform:inviteModal.linkLabel')}
                </p>
                <p
                  data-testid="generated-invite-url"
                  className="qf-mono mt-2 break-all text-[length:var(--qf-text-body-sm)] font-bold text-[var(--qf-ink)]"
                >
                  {generatedInviteUrl}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <PillButton
                  variant="secondary"
                  icon={<Copy size={15} strokeWidth={2.25} />}
                  onClick={handleCopyInvite}
                >
                  {t('platform:actions.copyLink')}
                </PillButton>
                <PillButton
                  variant="primary"
                  onClick={() => setInviteTargetOrg(null)}
                >
                  {t('platform:actions.done')}
                </PillButton>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSendInvite} className="space-y-4">
              {inviteError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
                >
                  {inviteError}
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="platform-invite-email"
                  className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                >
                  {t('platform:inviteModal.emailLabel')}
                </label>
                <input
                  id="platform-invite-email"
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                  placeholder={t('platform:inviteModal.emailPlaceholder')}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <PillButton
                  variant="secondary"
                  onClick={() => setInviteTargetOrg(null)}
                >
                  {t('platform:actions.cancel')}
                </PillButton>
                <PillButton type="submit" variant="primary" disabled={busy}>
                  {t('platform:inviteModal.submit')}
                </PillButton>
              </div>
            </form>
          )}
        </ModalDialog>
      ) : null}

      {/* Confirm Suspension Modal */}
      {suspendTarget ? (
        <ModalDialog
          title={t('platform:suspendModal.title', { name: suspendTarget.nome })}
          description={t('platform:suspendModal.description')}
          onClose={() => setSuspendTarget(null)}
        >
          <div className="flex justify-end gap-2 pt-2">
            <PillButton variant="secondary" onClick={() => setSuspendTarget(null)}>
              {t('platform:actions.cancel')}
            </PillButton>
            <PillButton
              variant="danger"
              onClick={() => void handleToggleStatus(suspendTarget, 'suspensa')}
              disabled={busy}
            >
              {t('platform:suspendModal.confirm')}
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}
    </SurfaceFrame>
  );
}
