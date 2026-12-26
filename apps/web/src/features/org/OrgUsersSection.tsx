import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, UserPlus } from 'lucide-react';
import type { UnidadeResumoDto, UsuarioDto } from '@qflow/contracts';
import { PillButton } from '../../components/ui/index.js';
import { translateApiError } from '../../i18n/index.js';
import type { OrgApi } from '../../transports/org-api.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { EditorialSwitch, ModalDialog } from '../admin/AdminPrimitives.js';

export interface OrgUsersSectionProps {
  orgApi: OrgApi;
  usuarios: readonly UsuarioDto[];
  unidades: readonly UnidadeResumoDto[];
  onRefreshUsuarios: () => Promise<void>;
  onFeedback: (msg: string, isError?: boolean) => void;
}

type OrgUserRole = 'org_admin' | 'unit_admin' | 'attendant';

export function OrgUsersSection({
  orgApi,
  usuarios,
  unidades,
  onRefreshUsuarios,
  onFeedback,
}: OrgUsersSectionProps) {
  const { t } = useTranslation(['org', 'errors']);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UsuarioDto | null>(null);
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [papel, setPapel] = useState<OrgUserRole>('unit_admin');
  const [unidadeIds, setUnidadeIds] = useState<string[]>([]);
  const [ativo, setAtivo] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function openNewUserModal() {
    setEditingUser(null);
    setNome('');
    setEmail('');
    setSenha('');
    setPapel('unit_admin');
    setUnidadeIds(unidades[0] ? [unidades[0].id] : []);
    setAtivo(true);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditUserModal(u: UsuarioDto) {
    setEditingUser(u);
    setNome(u.nome);
    setEmail(u.email);
    setSenha('');
    setPapel(
      u.papel === 'org_admin' || u.papel === 'unit_admin' || u.papel === 'attendant'
        ? u.papel
        : 'unit_admin',
    );
    setUnidadeIds([...u.unidade_ids]);
    setAtivo(u.ativo);
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (nome.trim().length < 2) {
      setFormError(t('org:users.modal.validation.nameMin'));
      return;
    }

    if (!editingUser && senha.length < 10) {
      setFormError(t('org:users.modal.validation.passwordMin'));
      return;
    }

    setBusy(true);
    try {
      if (editingUser) {
        await orgApi.atualizarUsuario(editingUser.id, {
          nome: nome.trim(),
          papel,
          ativo,
          unidade_ids: unidadeIds,
        });
        onFeedback(t('org:users.modal.updatedFeedback'));
      } else {
        await orgApi.criarUsuario({
          nome: nome.trim(),
          email: email.trim(),
          senha,
          papel,
          unidade_ids: unidadeIds,
        });
        onFeedback(t('org:users.modal.createdFeedback'));
      }
      setModalOpen(false);
      await onRefreshUsuarios();
    } catch (err) {
      const msg =
        err instanceof ApiTransportError
          ? translateApiError(t, err)
          : t('org:users.modal.validation.saveFailed');
      setFormError(msg);
      onFeedback(msg, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
            {t('org:users.heading')}
          </h2>
          <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            {t('org:users.subtitle')}
          </p>
        </div>
        <PillButton
          variant="primary"
          icon={<UserPlus size={16} strokeWidth={2.25} />}
          onClick={openNewUserModal}
        >
          {t('org:users.newUser')}
        </PillButton>
      </div>

      <div className="mt-4 divide-y divide-[var(--qf-border)]">
        {usuarios.length === 0 ? (
          <p className="py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            {t('org:users.empty')}
          </p>
        ) : (
          usuarios.map((u) => {
            const unitNames = u.unidade_ids
              .map((uid) => unidades.find((un) => un.id === uid)?.nome)
              .filter(Boolean)
              .join(', ');

            return (
              <div
                key={u.id}
                data-testid={`org-user-row-${u.id}`}
                className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                      {u.nome}
                    </span>
                    <span className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      {u.email}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                    {t(`org:users.roles.${u.papel}`)} ·{' '}
                    {u.ativo ? t('org:users.active') : t('org:users.inactive')}
                    {unitNames ? ` · ${t('org:users.linkedUnits', { units: unitNames })}` : ''}
                  </p>
                </div>

                <PillButton
                  variant="secondary"
                  icon={<Pencil size={15} strokeWidth={2.25} />}
                  onClick={() => openEditUserModal(u)}
                >
                  {t('org:actions.edit')}
                </PillButton>
              </div>
            );
          })
        )}
      </div>

      {modalOpen ? (
        <ModalDialog
          title={
            editingUser
              ? t('org:users.modal.editTitle', { name: editingUser.nome })
              : t('org:users.modal.newTitle')
          }
          onClose={() => setModalOpen(false)}
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            {formError ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
              >
                {formError}
              </div>
            ) : null}

            <div>
              <label
                htmlFor="org-user-nome"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('org:users.modal.fullNameLabel')}
              </label>
              <input
                id="org-user-nome"
                type="text"
                required
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              />
            </div>

            {!editingUser ? (
              <>
                <div>
                  <label
                    htmlFor="org-user-email"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    {t('org:users.modal.emailLabel')}
                  </label>
                  <input
                    id="org-user-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="org-user-senha"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    {t('org:users.modal.passwordLabel')}
                  </label>
                  <input
                    id="org-user-senha"
                    type="password"
                    required
                    minLength={10}
                    value={senha}
                    onChange={(e) => setSenha(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                  />
                </div>
              </>
            ) : null}

            <div>
              <label
                htmlFor="org-user-papel"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('org:users.modal.roleLabel')}
              </label>
              <select
                id="org-user-papel"
                value={papel}
                onChange={(e) => setPapel(e.target.value as OrgUserRole)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                <option value="org_admin">{t('org:users.roles.org_admin')}</option>
                <option value="unit_admin">{t('org:users.roles.unit_admin')}</option>
                <option value="attendant">{t('org:users.roles.attendant')}</option>
              </select>
            </div>

            {unidades.length > 0 ? (
              <div>
                <span className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
                  {t('org:users.modal.unitsLabel')}
                </span>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {unidades.map((un) => (
                    <label
                      key={un.id}
                      className="flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--qf-surface-recessed)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
                    >
                      <input
                        type="checkbox"
                        checked={unidadeIds.includes(un.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setUnidadeIds((prev) => [...prev, un.id]);
                          } else {
                            setUnidadeIds((prev) => prev.filter((id) => id !== un.id));
                          }
                        }}
                      />
                      <span>{un.nome}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            {editingUser ? (
              <EditorialSwitch
                id="org-user-ativo"
                checked={ativo}
                onChange={setAtivo}
                label={t('org:users.modal.activeSwitch')}
              />
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <PillButton variant="secondary" onClick={() => setModalOpen(false)}>
                {t('org:actions.cancel')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                {t('org:users.modal.save')}
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}
    </section>
  );
}
