import { useState, type FormEvent } from 'react';
import { Pencil, UserPlus } from 'lucide-react';
import type { UnidadeResumoDto, UsuarioDto } from '@qflow/contracts';
import { PillButton } from '../../components/ui/index.js';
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

const ROLE_LABELS: Record<UsuarioDto['papel'], string> = {
  super_admin: 'Administrador da plataforma',
  org_admin: 'Administrador da Organização',
  unit_admin: 'Gestor de Unidade',
  attendant: 'Atendente',
};

export function OrgUsersSection({
  orgApi,
  usuarios,
  unidades,
  onRefreshUsuarios,
  onFeedback,
}: OrgUsersSectionProps) {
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
      setFormError('Informe o nome completo.');
      return;
    }

    if (!editingUser && senha.length < 10) {
      setFormError('A senha inicial deve ter no mínimo 10 caracteres.');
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
        onFeedback('Usuário atualizado.');
      } else {
        await orgApi.criarUsuario({
          nome: nome.trim(),
          email: email.trim(),
          senha,
          papel,
          unidade_ids: unidadeIds,
        });
        onFeedback('Usuário cadastrado na Organização.');
      }
      setModalOpen(false);
      await onRefreshUsuarios();
    } catch (err) {
      const msg =
        err instanceof ApiTransportError ? err.message : 'Falha ao salvar usuário.';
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
            Usuários da organização
          </h2>
          <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            Controle os administradores, gestores de Unidade e atendentes com conta individual.
          </p>
        </div>
        <PillButton
          variant="primary"
          icon={<UserPlus size={16} strokeWidth={2.25} />}
          onClick={openNewUserModal}
        >
          Novo usuário
        </PillButton>
      </div>

      <div className="mt-4 divide-y divide-[var(--qf-border)]">
        {usuarios.length === 0 ? (
          <p className="py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            Nenhum usuário listado.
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
                    {ROLE_LABELS[u.papel]} · {u.ativo ? 'Ativo' : 'Inativo'}
                    {unitNames ? ` · Unidades: ${unitNames}` : ''}
                  </p>
                </div>

                <PillButton
                  variant="secondary"
                  icon={<Pencil size={15} strokeWidth={2.25} />}
                  onClick={() => openEditUserModal(u)}
                >
                  Editar
                </PillButton>
              </div>
            );
          })
        )}
      </div>

      {modalOpen ? (
        <ModalDialog
          title={editingUser ? `Editar usuário: ${editingUser.nome}` : 'Novo usuário'}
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
                Nome completo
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
                    E-mail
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
                    Senha inicial (mínimo 10 caracteres)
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
                Papel de acesso
              </label>
              <select
                id="org-user-papel"
                value={papel}
                onChange={(e) => setPapel(e.target.value as OrgUserRole)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                <option value="org_admin">Administrador da Organização</option>
                <option value="unit_admin">Gestor de Unidade</option>
                <option value="attendant">Atendente</option>
              </select>
            </div>

            {unidades.length > 0 ? (
              <div>
                <span className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
                  Unidades vinculadas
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
                label="Usuário ativo"
              />
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <PillButton variant="secondary" onClick={() => setModalOpen(false)}>
                Cancelar
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                Salvar usuário
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}
    </section>
  );
}
