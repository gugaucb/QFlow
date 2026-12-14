import { useCallback, useEffect, useState, type FormEvent } from 'react';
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
import type {
  AuditoriaPlataformaDto,
  OrganizacaoDto,
} from '@qflow/contracts';
import {
  ConnectionBanner,
  PillButton,
  QFlowLogo,
  SurfaceFrame,
} from '../../components/ui/index.js';
import { useUiStore } from '../../stores/ui-store.js';
import type { PlatformApi } from '../../transports/platform-api.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { ModalDialog } from '../admin/AdminPrimitives.js';
import { formatIsoDateTimePtBr, slugifyName } from '../admin/admin-state.js';

export interface PlatformViewProps {
  platformApi: PlatformApi;
  onLogout?: () => void;
  isRoot?: boolean;
}

export function PlatformView({
  platformApi,
  onLogout,
  isRoot = false,
}: PlatformViewProps) {
  const adminTheme = useUiStore((s) => s.adminThemePreference);
  const setAdminTheme = useUiStore((s) => s.setAdminThemePreference);

  const [organizacoes, setOrganizacoes] = useState<OrganizacaoDto[]>([]);
  const [auditoria, setAuditoria] = useState<AuditoriaPlataformaDto[]>([]);
  const [nextCursorSeq, setNextCursorSeq] = useState<number | null>(null);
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

  // Invite modal
  const [inviteTargetOrg, setInviteTargetOrg] = useState<OrganizacaoDto | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [invitePapel, setInvitePapel] = useState<'org_admin' | 'unit_admin'>('org_admin');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState<string | null>(null);
  const [invitedOrgIds, setInvitedOrgIds] = useState<Record<string, boolean>>({});

  // Suspend confirmation modal
  const [suspendTarget, setSuspendTarget] = useState<OrganizacaoDto | null>(null);

  const loadData = useCallback(async () => {
    const [orgsRes, auditRes] = await Promise.allSettled([
      platformApi.listarOrganizacoes(),
      platformApi.listarAuditoria({ limite: 25 }),
    ]);
    if (orgsRes.status === 'fulfilled') {
      setOrganizacoes(orgsRes.value.organizacoes);
    }
    if (auditRes.status === 'fulfilled') {
      setAuditoria(auditRes.value.registros);
      setNextCursorSeq(auditRes.value.next_cursor_seq);
    }
  }, [platformApi]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    setOrgFormError(null);
    if (orgNome.trim().length < 2) {
      setOrgFormError('Informe o nome da Organização.');
      return;
    }
    const cleanSlug = orgSlug.trim().toLowerCase();
    if (!/^[a-z0-9-]{2,120}$/.test(cleanSlug)) {
      setOrgFormError('O slug deve conter apenas letras minúsculas, números e hífens.');
      return;
    }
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
      setFeedback({ message: `Organização ${orgNome.trim()} criada.`, isError: false });
      await loadData();
    } catch (err) {
      const msg =
        err instanceof ApiTransportError ? err.message : 'Falha ao criar Organização.';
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
        papel: invitePapel,
      });
      const path = `/convites/${res.token_convite}`;
      const fullUrl =
        typeof window !== 'undefined' && window.location?.origin
          ? `${window.location.origin}${path}`
          : path;
      setGeneratedInviteUrl(fullUrl);
      setInvitedOrgIds((prev) => ({ ...prev, [inviteTargetOrg.id]: true }));
      setFeedback({
        message: `Convite válido por 24h gerado para ${res.convite.email}.`,
        isError: false,
      });
      await loadData();
    } catch (err) {
      const msg =
        err instanceof ApiTransportError ? err.message : 'Falha ao gerar convite.';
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
            ? `Organização ${org.nome} suspensa.`
            : `Organização ${org.nome} reativada.`,
        isError: false,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        message:
          err instanceof ApiTransportError ? err.message : 'Falha ao atualizar status.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadMoreAuditoria() {
    if (nextCursorSeq === null) {
      return;
    }
    setBusy(true);
    try {
      const res = await platformApi.listarAuditoria({
        cursor_seq: nextCursorSeq,
        limite: 25,
      });
      setAuditoria((prev) => [...prev, ...res.registros]);
      setNextCursorSeq(res.next_cursor_seq);
    } finally {
      setBusy(false);
    }
  }

  function handleCopyInvite() {
    if (!generatedInviteUrl) {
      return;
    }
    void navigator.clipboard?.writeText(generatedInviteUrl).catch(() => {});
    setFeedback({ message: 'Link de convite copiado.', isError: false });
  }

  return (
    <SurfaceFrame surface="admin" root={isRoot} className="flex flex-col">
      <header className="w-full border-b border-[var(--qf-border)] bg-[var(--qf-surface)]">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-6 py-3.5">
          <QFlowLogo size="md" />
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
              Plataforma QFlow
            </h1>
            <p className="mt-1 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
              Provisionamento de Organizações, convites de 24h e governança multi-tenant.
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
            Nova organização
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

        {/* Organizações */}
        <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6">
          <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
            Organizações ({organizacoes.length})
          </h2>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-[length:var(--qf-text-table-compact)]">
              <thead>
                <tr className="border-b border-[var(--qf-border-strong)] text-[var(--qf-ink-muted)]">
                  <th className="py-2.5 pr-4 font-semibold">Organização</th>
                  <th className="py-2.5 pr-4 font-semibold">Slug</th>
                  <th className="py-2.5 pr-4 font-semibold">Status</th>
                  <th className="py-2.5 pr-4 font-semibold">Criada em</th>
                  <th className="py-2.5 text-right font-semibold">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--qf-border)]">
                {organizacoes.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-[var(--qf-ink-muted)]">
                      Nenhuma Organização provisionada ainda.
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
                                ? 'text-[var(--qf-error)]'
                                : 'text-[var(--qf-action-next)]'
                            }`}
                          >
                            {suspensa ? 'Suspensa' : 'Ativa'}
                          </span>
                        </td>
                        <td className="py-3 pr-4 qf-tabular-nums text-[var(--qf-ink-muted)]">
                          {formatIsoDateTimePtBr(org.criado_em)}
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
                                setInvitePapel('org_admin');
                                setInviteError(null);
                                setGeneratedInviteUrl(null);
                              }}
                            >
                              {invitedOrgIds[org.id] ? 'Reenviar convite' : 'Enviar convite'}
                            </PillButton>
                            {suspensa ? (
                              <PillButton
                                variant="secondary"
                                icon={<RotateCcw size={15} strokeWidth={2.25} />}
                                onClick={() => void handleToggleStatus(org, 'ativa')}
                                disabled={busy}
                              >
                                Reativar
                              </PillButton>
                            ) : (
                              <PillButton
                                variant="danger"
                                icon={<Ban size={15} strokeWidth={2.25} />}
                                onClick={() => setSuspendTarget(org)}
                                disabled={busy}
                              >
                                Suspender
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

        {/* Auditoria da Plataforma */}
        <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6">
          <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
            Auditoria da plataforma
          </h2>
          <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            Trilha imutável de provisionamento, convites e alterações de status.
          </p>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-[length:var(--qf-text-table-compact)]">
              <thead>
                <tr className="border-b border-[var(--qf-border-strong)] text-[var(--qf-ink-muted)]">
                  <th className="py-2.5 pr-4 font-semibold">Sequência</th>
                  <th className="py-2.5 pr-4 font-semibold">Ação</th>
                  <th className="py-2.5 pr-4 font-semibold">Origem</th>
                  <th className="py-2.5 font-semibold">Data e hora</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--qf-border)]">
                {auditoria.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-4 text-[var(--qf-ink-muted)]">
                      Nenhum registro administrativo ainda.
                    </td>
                  </tr>
                ) : (
                  auditoria.map((reg) => (
                    <tr key={reg.id}>
                      <td className="py-2.5 pr-4 qf-tabular-nums text-[var(--qf-ink-muted)]">
                        #{reg.seq}
                      </td>
                      <td className="py-2.5 pr-4 font-semibold text-[var(--qf-ink)]">
                        {reg.acao}
                      </td>
                      <td className="qf-mono py-2.5 pr-4 text-[var(--qf-ink-muted)]">
                        {reg.ip}
                      </td>
                      <td className="py-2.5 qf-tabular-nums text-[var(--qf-ink-muted)]">
                        {formatIsoDateTimePtBr(reg.criado_em)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {nextCursorSeq !== null ? (
            <div className="mt-4">
              <PillButton
                variant="secondary"
                onClick={() => void handleLoadMoreAuditoria()}
                disabled={busy}
              >
                Carregar mais
              </PillButton>
            </div>
          ) : null}
        </section>
      </main>

      {/* Modal Criar Organização */}
      {createOrgOpen ? (
        <ModalDialog
          title="Nova organização"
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
                Nome da organização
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
                placeholder="Ex.: Rede Saúde Paulista"
              />
            </div>

            <div>
              <label
                htmlFor="platform-org-slug"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                Slug identificador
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
                placeholder="rede-saude-paulista"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <PillButton variant="secondary" onClick={() => setCreateOrgOpen(false)}>
                Cancelar
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                Criar organização
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Enviar / Reenviar Convite 24h */}
      {inviteTargetOrg ? (
        <ModalDialog
          title={`Convidar administrador: ${inviteTargetOrg.nome}`}
          description="Gera um convite de uso único válido por 24 horas. Reenviar para o mesmo e-mail invalida o token anterior."
          onClose={() => setInviteTargetOrg(null)}
        >
          {generatedInviteUrl ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[var(--qf-surface-recessed)] p-4">
                <p className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
                  Link do convite (expira em 24 horas)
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
                  Copiar link
                </PillButton>
                <PillButton
                  variant="primary"
                  onClick={() => setInviteTargetOrg(null)}
                >
                  Concluir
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
                  E-mail do convidado
                </label>
                <input
                  id="platform-invite-email"
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                  placeholder="gestor@organizacao.com.br"
                />
              </div>

              <div>
                <label
                  htmlFor="platform-invite-papel"
                  className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                >
                  Papel inicial
                </label>
                <select
                  id="platform-invite-papel"
                  value={invitePapel}
                  onChange={(e) =>
                    setInvitePapel(e.target.value as 'org_admin' | 'unit_admin')
                  }
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                >
                  <option value="org_admin">Administrador da Organização</option>
                  <option value="unit_admin">Gestor de Unidade</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <PillButton
                  variant="secondary"
                  onClick={() => setInviteTargetOrg(null)}
                >
                  Cancelar
                </PillButton>
                <PillButton type="submit" variant="primary" disabled={busy}>
                  Gerar convite de 24h
                </PillButton>
              </div>
            </form>
          )}
        </ModalDialog>
      ) : null}

      {/* Modal Confirmar Suspensão */}
      {suspendTarget ? (
        <ModalDialog
          title={`Suspender organização: ${suspendTarget.nome}`}
          description="Usuários e dispositivos desta Organização ficarão bloqueados até a reativação."
          onClose={() => setSuspendTarget(null)}
        >
          <div className="flex justify-end gap-2 pt-2">
            <PillButton variant="secondary" onClick={() => setSuspendTarget(null)}>
              Cancelar
            </PillButton>
            <PillButton
              variant="danger"
              onClick={() => void handleToggleStatus(suspendTarget, 'suspensa')}
              disabled={busy}
            >
              Confirmar suspensão
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}
    </SurfaceFrame>
  );
}
