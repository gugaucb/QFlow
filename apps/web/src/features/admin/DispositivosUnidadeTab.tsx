import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  Monitor,
  Pencil,
  Plus,
  ShieldAlert,
  Tv,
  UserPlus,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  AtendenteDto,
  DestinoDto,
  DispositivoPareadoDto,
  DispositivoStatusDto,
  EtapaDto,
  MesaDto,
  UnidadeDto,
} from '@qflow/contracts';
import {
  DISPOSITIVO_TIPOS,
  QFLOW_LOCALES,
  QFLOW_LOCALE_LABELS,
  formatHorariosFuncionamentoResumo,
  validateHorariosFuncionamento,
  type AtendenteAuthModo,
  type DispositivoTipo,
  type HorariosFuncionamentoPorDia,
  type QFlowLocale,
} from '@qflow/domain';
import {
  PillButton,
  SECONDARY_PILL_LINK_CLASS,
} from '../../components/ui/index.js';
import { isValidCanonicalSlug } from '../../routes/canonical-paths.js';
import { withAppBase } from '../../lib/app-base.js';
import type { AdminUnitApi } from '../../transports/admin-api.js';
import { ApiTransportError } from '../../transports/transport-error.js';
import { EditorialSwitch, ModalDialog } from './AdminPrimitives.js';
import { OperatingHoursEditor } from './OperatingHoursEditor.js';
import {
  TIMEZONE_OPTIONS_BR,
  buildCanonicalUnitSurfaceLinks,
  isDeviceOnline,
  validateAtendentePin,
  validatePairingCode,
} from './admin-state.js';

export interface DispositivosUnidadeTabProps {
  unidade: UnidadeDto;
  adminApi: AdminUnitApi;
  atendentes: readonly AtendenteDto[];
  dispositivos: readonly DispositivoPareadoDto[];
  dispositivosStatus: readonly DispositivoStatusDto[];
  mesas: readonly MesaDto[];
  etapas: readonly EtapaDto[];
  destinos: readonly DestinoDto[];
  nowMs: number;
  organizacaoSlug?: string | null;
  hideExternalNavLinks?: boolean;
  onUnidadeUpdated: (unidade: UnidadeDto) => void;
  onRefreshAtendentes: () => Promise<void>;
  onRefreshDispositivos: () => Promise<void>;
  onFeedback: (msg: string, isError?: boolean) => void;
}

export function DispositivosUnidadeTab({
  unidade,
  adminApi,
  atendentes,
  dispositivos,
  dispositivosStatus,
  mesas,
  etapas,
  destinos,
  nowMs,
  organizacaoSlug,
  hideExternalNavLinks = false,
  onUnidadeUpdated,
  onRefreshAtendentes,
  onRefreshDispositivos,
  onFeedback,
}: DispositivosUnidadeTabProps) {
  const { t } = useTranslation('admin');
  const [busy, setBusy] = useState(false);

  // Attendant modals & single-display PIN reveal
  const [atendenteModalOpen, setAtendenteModalOpen] = useState(false);
  const [editingAtendente, setEditingAtendente] = useState<AtendenteDto | null>(null);
  const [atendenteNome, setAtendenteNome] = useState('');
  const [atendenteModo, setAtendenteModo] = useState<AtendenteAuthModo>('pin');
  const [atendentePin, setAtendentePin] = useState('');
  const [atendenteUsuarioId, setAtendenteUsuarioId] = useState('');
  const [atendenteError, setAtendenteError] = useState<string | null>(null);
  const [revealedPin, setRevealedPin] = useState<{
    atendenteNome: string;
    pin: string;
  } | null>(null);

  // Device pairing & edit modals
  const [pairModalOpen, setPairModalOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<DispositivoPareadoDto | null>(null);
  const [pairCode, setPairCode] = useState('');
  const [deviceTipo, setDeviceTipo] = useState<DispositivoTipo>('totem');
  const [deviceApelido, setDeviceApelido] = useState('');
  const [deviceLocale, setDeviceLocale] = useState<QFlowLocale | ''>('');
  const [deviceMesaPadraoId, setDeviceMesaPadraoId] = useState<string>('');
  const [deviceEtapaIds, setDeviceEtapaIds] = useState<string[]>([]);
  const [deviceDestinoIds, setDeviceDestinoIds] = useState<string[]>([]);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<DispositivoPareadoDto | null>(null);

  // Global unit config form
  const [unitNome, setUnitNome] = useState(unidade.nome);
  const [unitLocale, setUnitLocale] = useState<QFlowLocale>(unidade.locale ?? 'en');
  const [unitTimezone, setUnitTimezone] = useState(unidade.timezone);
  const [unitHoraVirada, setUnitHoraVirada] = useState(
    unidade.hora_virada_expediente.slice(0, 5),
  );
  const [unitHorariosFuncionamento, setUnitHorariosFuncionamento] =
    useState<HorariosFuncionamentoPorDia | null>(
      unidade.horarios_funcionamento ?? null,
    );
  const [vozSintetizada, setVozSintetizada] = useState(unidade.voz_sintetizada);
  const [fonteExtraGrande, setFonteExtraGrande] = useState(
    unidade.fonte_extra_grande_padrao,
  );
  const [impressaoTermica, setImpressaoTermica] = useState(unidade.impressao_termica);
  const [midiaTv, setMidiaTv] = useState(unidade.midia_tv);
  const [videoUrl, setVideoUrl] = useState(unidade.video_propaganda_url ?? '');
  const [privacidadeLgpd, setPrivacidadeLgpd] = useState(unidade.modo_privacidade_lgpd);

  useEffect(() => {
    setUnitNome(unidade.nome);
    setUnitLocale(unidade.locale ?? 'en');
    setUnitTimezone(unidade.timezone);
    setUnitHoraVirada(unidade.hora_virada_expediente.slice(0, 5));
    setUnitHorariosFuncionamento(unidade.horarios_funcionamento ?? null);
    setVozSintetizada(unidade.voz_sintetizada);
    setFonteExtraGrande(unidade.fonte_extra_grande_padrao);
    setImpressaoTermica(unidade.impressao_termica);
    setMidiaTv(unidade.midia_tv);
    setVideoUrl(unidade.video_propaganda_url ?? '');
    setPrivacidadeLgpd(unidade.modo_privacidade_lgpd);
  }, [unidade]);

  const activeMesas = useMemo(() => mesas.filter((m) => m.ativo), [mesas]);
  const activeEtapas = useMemo(
    () => [...etapas].filter((e) => e.ativo).sort((a, b) => a.ordem - b.ordem),
    [etapas],
  );
  const activeDestinos = useMemo(() => destinos.filter((d) => d.ativo), [destinos]);

  function openNewAtendenteModal() {
    setEditingAtendente(null);
    setAtendenteNome('');
    setAtendenteModo('pin');
    setAtendentePin('');
    setAtendenteUsuarioId('');
    setAtendenteError(null);
    setAtendenteModalOpen(true);
  }

  function openEditAtendenteModal(at: AtendenteDto) {
    setEditingAtendente(at);
    setAtendenteNome(at.nome);
    setAtendenteModo(at.modo_autenticacao);
    setAtendentePin('');
    setAtendenteUsuarioId(at.usuario_id ?? '');
    setAtendenteError(null);
    setAtendenteModalOpen(true);
  }

  async function handleSubmitAtendente(e: FormEvent) {
    e.preventDefault();
    setAtendenteError(null);

    if (atendenteNome.trim().length < 2) {
      setAtendenteError(t('dispositivosUnidade.feedback.atendenteNameRequired'));
      return;
    }

    if (!editingAtendente && atendenteModo === 'pin') {
      const pinErr = validateAtendentePin(atendentePin.trim());
      if (pinErr) {
        setAtendenteError(pinErr);
        return;
      }
    }

    if (!editingAtendente && atendenteModo === 'conta_individual' && !atendenteUsuarioId.trim()) {
      setAtendenteError(t('dispositivosUnidade.feedback.userIdRequired'));
      return;
    }

    setBusy(true);
    try {
      if (editingAtendente) {
        await adminApi.atualizarAtendente(unidade.id, editingAtendente.id, {
          nome: atendenteNome.trim(),
        });
        onFeedback(t('dispositivosUnidade.feedback.atendenteUpdated'));
      } else {
        await adminApi.criarAtendente(unidade.id, {
          nome: atendenteNome.trim(),
          modo_autenticacao: atendenteModo,
          ...(atendenteModo === 'pin'
            ? { pin: atendentePin.trim() }
            : { usuario_id: atendenteUsuarioId.trim() }),
        });
        onFeedback(t('dispositivosUnidade.feedback.atendenteCreated'));
      }
      setAtendenteModalOpen(false);
      await onRefreshAtendentes();
    } catch (err) {
      const msg =
        err instanceof ApiTransportError ? err.message : t('dispositivosUnidade.feedback.atendenteSaveError');
      setAtendenteError(msg);
      onFeedback(msg, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleAtendenteAtivo(at: AtendenteDto) {
    setBusy(true);
    try {
      await adminApi.atualizarAtendente(unidade.id, at.id, { ativo: !at.ativo });
      onFeedback(
        at.ativo
          ? t('dispositivosUnidade.feedback.atendenteDisabled', { name: at.nome })
          : t('dispositivosUnidade.feedback.atendenteEnabled', { name: at.nome }),
      );
      await onRefreshAtendentes();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('dispositivosUnidade.feedback.atendenteToggleError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRedefinirPin(at: AtendenteDto) {
    setBusy(true);
    try {
      const res = await adminApi.redefinirPinAtendente(unidade.id, at.id);
      setRevealedPin({ atendenteNome: res.atendente.nome, pin: res.pin_gerado });
      onFeedback(t('dispositivosUnidade.feedback.pinReset', { name: res.atendente.nome }));
      await onRefreshAtendentes();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('dispositivosUnidade.feedback.pinResetError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  function openNewPairModal() {
    setEditingDevice(null);
    setPairCode('');
    setDeviceTipo('totem');
    setDeviceApelido('');
    setDeviceLocale('');
    setDeviceMesaPadraoId('');
    setDeviceEtapaIds([]);
    setDeviceDestinoIds([]);
    setDeviceError(null);
    setPairModalOpen(true);
  }

  function openEditDeviceModal(disp: DispositivoPareadoDto) {
    setEditingDevice(disp);
    setPairCode('');
    setDeviceTipo(disp.tipo);
    setDeviceApelido(disp.apelido);
    setDeviceLocale(disp.locale ?? '');
    setDeviceMesaPadraoId(disp.mesa_padrao_id ?? '');
    setDeviceEtapaIds(
      disp.escopos.map((e) => e.etapa_id).filter((id): id is string => Boolean(id)),
    );
    setDeviceDestinoIds(
      disp.escopos.map((e) => e.destino_id).filter((id): id is string => Boolean(id)),
    );
    setDeviceError(null);
    setPairModalOpen(true);
  }

  async function handleSubmitDevice(e: FormEvent) {
    e.preventDefault();
    setDeviceError(null);

    if (!deviceApelido.trim()) {
      setDeviceError(t('dispositivosUnidade.feedback.deviceAliasRequired'));
      return;
    }

    if (!editingDevice) {
      const codeErr = validatePairingCode(pairCode);
      if (codeErr) {
        setDeviceError(codeErr);
        return;
      }
    }

    const escopos =
      deviceTipo === 'tv'
        ? [
            ...deviceEtapaIds.map((etapa_id) => ({ etapa_id })),
            ...deviceDestinoIds.map((destino_id) => ({ destino_id })),
          ]
        : undefined;

    const normalizedDeviceLocale: QFlowLocale | null = deviceLocale === '' ? null : deviceLocale;

    setBusy(true);
    try {
      if (editingDevice) {
        await adminApi.atualizarDispositivo(unidade.id, editingDevice.id, {
          apelido: deviceApelido.trim(),
          locale: normalizedDeviceLocale,
          ...(editingDevice.tipo === 'station'
            ? { mesa_padrao_id: deviceMesaPadraoId || null }
            : {}),
          ...(editingDevice.tipo === 'tv' ? { escopos: escopos ?? [] } : {}),
        });
        onFeedback(t('dispositivosUnidade.feedback.deviceUpdated'));
      } else {
        await adminApi.confirmarDispositivo(unidade.id, {
          codigo: pairCode.trim().toUpperCase(),
          tipo: deviceTipo,
          apelido: deviceApelido.trim(),
          ...(normalizedDeviceLocale !== null ? { locale: normalizedDeviceLocale } : {}),
          ...(deviceTipo === 'station'
            ? { mesa_padrao_id: deviceMesaPadraoId || null }
            : {}),
          ...(deviceTipo === 'tv' ? { escopos: escopos ?? [] } : {}),
        });
        onFeedback(t('dispositivosUnidade.feedback.devicePaired'));
      }
      setPairModalOpen(false);
      await onRefreshDispositivos();
    } catch (err) {
      const msg =
        err instanceof ApiTransportError ? err.message : t('dispositivosUnidade.feedback.deviceSaveError');
      setDeviceError(msg);
      onFeedback(msg, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleRevogarDispositivo() {
    if (!revokeTarget) {
      return;
    }
    setBusy(true);
    try {
      await adminApi.revogarDispositivo(unidade.id, revokeTarget.id);
      onFeedback(t('dispositivosUnidade.feedback.deviceRevoked', { name: revokeTarget.apelido }));
      setRevokeTarget(null);
      await onRefreshDispositivos();
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('dispositivosUnidade.feedback.deviceRevokeError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveUnitSettings(e: FormEvent) {
    e.preventDefault();
    const trimmedNome = unitNome.trim();
    if (!trimmedNome) {
      onFeedback(t('dispositivosUnidade.feedback.unitNameRequired'), true);
      return;
    }
    let normalizedHorarios: HorariosFuncionamentoPorDia | null = null;
    if (unitHorariosFuncionamento !== null) {
      const validation = validateHorariosFuncionamento(unitHorariosFuncionamento);
      if (!validation.ok) {
        onFeedback(validation.error, true);
        return;
      }
      normalizedHorarios = validation.normalized;
    }
    setBusy(true);
    try {
      const trimmedVideo = videoUrl.trim();
      const res = await adminApi.atualizarConfiguracoes(unidade.id, {
        nome: trimmedNome,
        locale: unitLocale,
        timezone: unitTimezone,
        hora_virada_expediente: unitHoraVirada,
        horarios_funcionamento: normalizedHorarios,
        horario_funcionamento: normalizedHorarios
          ? formatHorariosFuncionamentoResumo(normalizedHorarios)
          : '',
        voz_sintetizada: vozSintetizada,
        fonte_extra_grande_padrao: fonteExtraGrande,
        impressao_termica: impressaoTermica,
        midia_tv: midiaTv,
        video_propaganda_url: trimmedVideo === '' ? null : trimmedVideo,
        modo_privacidade_lgpd: privacidadeLgpd,
      });
      onUnidadeUpdated(res.unidade);
      onFeedback(t('dispositivosUnidade.feedback.unitSettingsSaved'));
    } catch (err) {
      onFeedback(
        err instanceof ApiTransportError ? err.message : t('dispositivosUnidade.feedback.unitSettingsSaveError'),
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';

  const canShowExternalNav =
    !hideExternalNavLinks && isValidCanonicalSlug(organizacaoSlug ?? undefined);

  const surfaceUrls = useMemo(
    () =>
      canShowExternalNav && organizacaoSlug
        ? buildCanonicalUnitSurfaceLinks(organizacaoSlug, unidade.slug)
        : [],
    [canShowExternalNav, organizacaoSlug, unidade.slug],
  );

  async function handleCopySurfaceUrl(label: string, path: string) {
    const fullUrl = `${origin}${withAppBase(path)}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
        onFeedback(t('common.urlCopied', { label, url: fullUrl }));
        return;
      }
      onFeedback(t('common.urlFallback', { label, url: fullUrl }));
    } catch {
      onFeedback(t('common.urlFallback', { label, url: fullUrl }));
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 @4xl:grid-cols-12">
      {/* Atendentes & PIN */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              {t('dispositivosUnidade.atendentes.title')}
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('dispositivosUnidade.atendentes.subtitle')}
            </p>
          </div>
          <PillButton
            variant="primary"
            icon={<UserPlus size={16} strokeWidth={2.25} />}
            onClick={openNewAtendenteModal}
          >
            {t('dispositivosUnidade.atendentes.new')}
          </PillButton>
        </div>

        <div className="mt-4 divide-y divide-[var(--qf-border)]">
          {atendentes.length === 0 ? (
            <p className="py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('dispositivosUnidade.atendentes.empty')}
            </p>
          ) : (
            atendentes.map((at) => (
              <div
                key={at.id}
                data-testid={`atendente-row-${at.id}`}
                className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <p className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                    {at.nome}
                  </p>
                  <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                    {at.modo_autenticacao === 'pin'
                      ? t('dispositivosUnidade.atendentes.modePin')
                      : t('dispositivosUnidade.atendentes.modeIndividual')}{' '}
                    · {at.ativo ? t('common.active') : t('common.inactive')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {at.modo_autenticacao === 'pin' && at.ativo ? (
                    <PillButton
                      variant="secondary"
                      icon={<KeyRound size={15} strokeWidth={2.25} />}
                      onClick={() => void handleRedefinirPin(at)}
                      disabled={busy}
                    >
                      {t('dispositivosUnidade.atendentes.resetPin')}
                    </PillButton>
                  ) : null}
                  <PillButton
                    variant="secondary"
                    icon={<Pencil size={15} strokeWidth={2.25} />}
                    onClick={() => openEditAtendenteModal(at)}
                  >
                    {t('common.edit')}
                  </PillButton>
                  <PillButton
                    variant="secondary"
                    onClick={() => void handleToggleAtendenteAtivo(at)}
                    disabled={busy}
                  >
                    {at.ativo ? t('common.disable') : t('common.enable')}
                  </PillButton>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Dispositivos Pareados */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              {t('dispositivosUnidade.dispositivos.title')}
            </h2>
            <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('dispositivosUnidade.dispositivos.subtitle')}
            </p>
          </div>
          <PillButton
            variant="primary"
            icon={<Plus size={16} strokeWidth={2.25} />}
            onClick={openNewPairModal}
          >
            {t('dispositivosUnidade.dispositivos.pair')}
          </PillButton>
        </div>

        <div className="mt-4 divide-y divide-[var(--qf-border)]">
          {dispositivos.length === 0 ? (
            <p className="py-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
              {t('dispositivosUnidade.dispositivos.empty')}
            </p>
          ) : (
            dispositivos.map((disp) => {
              const online = isDeviceOnline(disp, dispositivosStatus, nowMs);
              const revogado = Boolean(disp.revogado_em);
              const mesaPadrao = disp.mesa_padrao_id
                ? mesas.find((m) => m.id === disp.mesa_padrao_id)?.nome
                : null;
              const escopoCount = disp.escopos.length;

              return (
                <div
                  key={disp.id}
                  data-testid={`device-row-${disp.id}`}
                  className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    {disp.tipo === 'tv' ? (
                      <Tv
                        size={18}
                        strokeWidth={2.25}
                        className="mt-1 shrink-0 text-[var(--qf-ink-muted)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Monitor
                        size={18}
                        strokeWidth={2.25}
                        className="mt-1 shrink-0 text-[var(--qf-ink-muted)]"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                          {disp.apelido}
                        </span>
                        <span
                          className={`text-[length:var(--qf-text-body-sm)] font-semibold ${
                            revogado
                              ? 'text-[var(--qf-status-error-ink)]'
                              : online
                                ? 'text-[var(--qf-status-ok-ink)]'
                                : 'text-[var(--qf-ink-muted)]'
                          }`}
                        >
                          {revogado
                            ? t('dispositivosUnidade.dispositivos.revoked')
                            : online
                              ? t('dispositivosUnidade.dispositivos.online')
                              : t('dispositivosUnidade.dispositivos.offline')}
                        </span>
                      </div>
                      <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)] qf-tabular-nums">
                        {t(`deviceTypes.${disp.tipo}`)}
                        {disp.locale
                          ? t('dispositivosUnidade.dispositivos.localeOverride', {
                              locale: QFLOW_LOCALE_LABELS[disp.locale],
                            })
                          : ''}
                        {mesaPadrao
                          ? t('dispositivosUnidade.dispositivos.defaultMesa', {
                              name: mesaPadrao,
                            })
                          : ''}
                        {disp.tipo === 'tv' && escopoCount > 0
                          ? t('dispositivosUnidade.dispositivos.scopeCount', {
                              count: escopoCount,
                            })
                          : ''}
                      </p>
                    </div>
                  </div>

                  {!revogado ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <PillButton
                        variant="secondary"
                        icon={<Pencil size={15} strokeWidth={2.25} />}
                        onClick={() => openEditDeviceModal(disp)}
                      >
                        {t('common.edit')}
                      </PillButton>
                      <PillButton
                        variant="danger"
                        onClick={() => setRevokeTarget(disp)}
                        disabled={busy}
                      >
                        {t('dispositivosUnidade.dispositivos.revoke')}
                      </PillButton>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Acessos e URLs da Unidade */}
      {canShowExternalNav && surfaceUrls.length > 0 ? (
        <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-12">
          <div className="flex items-center gap-2.5">
            <Link2 size={18} strokeWidth={2.25} className="text-[var(--qf-ink-muted)]" aria-hidden="true" />
            <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
              {t('dispositivosUnidade.urls.title')}
            </h2>
          </div>
          <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
            {t('dispositivosUnidade.urls.subtitle')}
          </p>

          <div className="mt-4 divide-y divide-[var(--qf-border)]">
            {surfaceUrls.map((item) => {
              const label = t(`surfaces.${item.key}.label`);
              const description = t(`surfaces.${item.key}.description`);
              return (
                <div
                  key={item.path}
                  className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <p className="text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]">
                      {label}
                    </p>
                    <p className="text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      {description}
                    </p>
                    <p className="qf-mono mt-0.5 truncate text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]">
                      {origin}
                      {withAppBase(item.path)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <PillButton
                      variant="secondary"
                      icon={<Copy size={15} strokeWidth={2.25} />}
                      onClick={() => void handleCopySurfaceUrl(label, item.path)}
                    >
                      {t('common.copyUrl')}
                    </PillButton>
                    <a
                      href={withAppBase(item.path)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t('common.openLinkAria', { label })}
                      className={SECONDARY_PILL_LINK_CLASS}
                    >
                      <ExternalLink size={15} strokeWidth={2.25} aria-hidden="true" />
                      <span>{t('common.open')}</span>
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Configurações globais da Unidade */}
      <section className="rounded-[24px] border border-[var(--qf-border)] bg-[var(--qf-surface)] p-6 @4xl:col-span-12">
        <h2 className="text-[length:var(--qf-text-body-lg)] font-bold text-[var(--qf-ink)]">
          {t('dispositivosUnidade.config.title')}
        </h2>
        <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
          {t('dispositivosUnidade.config.subtitle')}
        </p>

        <form onSubmit={handleSaveUnitSettings} className="mt-5 space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="unit-nome-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('dispositivosUnidade.config.unitNameLabel')}
              </label>
              <input
                id="unit-nome-input"
                type="text"
                required
                maxLength={160}
                value={unitNome}
                onChange={(e) => setUnitNome(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              />
            </div>

            <div>
              <label
                htmlFor="unit-locale-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('dispositivosUnidade.config.localeLabel')}
              </label>
              <select
                id="unit-locale-select"
                value={unitLocale}
                onChange={(e) => setUnitLocale(e.target.value as QFlowLocale)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {QFLOW_LOCALES.map((loc) => (
                  <option key={loc} value={loc}>
                    {QFLOW_LOCALE_LABELS[loc]}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                {t('dispositivosUnidade.config.localeHint')}
              </p>
            </div>

            <div>
              <label
                htmlFor="unit-timezone-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('dispositivosUnidade.config.timezoneLabel')}
              </label>
              <select
                id="unit-timezone-select"
                value={unitTimezone}
                onChange={(e) => setUnitTimezone(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                {!TIMEZONE_OPTIONS_BR.some((tz) => tz.value === unitTimezone) ? (
                  <option value={unitTimezone}>{unitTimezone}</option>
                ) : null}
                {TIMEZONE_OPTIONS_BR.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="unit-hora-virada-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('dispositivosUnidade.config.rolloverLabel')}
              </label>
              <input
                id="unit-hora-virada-input"
                type="time"
                required
                value={unitHoraVirada}
                onChange={(e) => setUnitHoraVirada(e.target.value)}
                className="qf-tabular-nums mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              />
            </div>
          </div>

          <OperatingHoursEditor
            idPrefix="unit-operating-hours"
            value={unitHorariosFuncionamento}
            onChange={setUnitHorariosFuncionamento}
            disabled={busy}
          />

          <div className="divide-y divide-[var(--qf-border)] border-t border-[var(--qf-border)]">
            <EditorialSwitch
              id="toggle-voz-sintetizada"
              checked={vozSintetizada}
              onChange={setVozSintetizada}
              label={t('dispositivosUnidade.config.voiceLabel')}
              description={t('dispositivosUnidade.config.voiceDescription')}
            />
            <EditorialSwitch
              id="toggle-fonte-extra-grande"
              checked={fonteExtraGrande}
              onChange={setFonteExtraGrande}
              label={t('dispositivosUnidade.config.xlFontLabel')}
              description={t('dispositivosUnidade.config.xlFontDescription')}
            />
            <EditorialSwitch
              id="toggle-impressao-termica"
              checked={impressaoTermica}
              onChange={setImpressaoTermica}
              label={t('dispositivosUnidade.config.thermalPrintLabel')}
              description={t('dispositivosUnidade.config.thermalPrintDescription')}
            />
            <EditorialSwitch
              id="toggle-midia-tv"
              checked={midiaTv}
              onChange={setMidiaTv}
              label={t('dispositivosUnidade.config.tvMediaLabel')}
              description={t('dispositivosUnidade.config.tvMediaDescription')}
            />
            <EditorialSwitch
              id="toggle-privacidade-lgpd"
              checked={privacidadeLgpd}
              onChange={setPrivacidadeLgpd}
              label={t('dispositivosUnidade.config.privacyLabel')}
              description={t('dispositivosUnidade.config.privacyDescription')}
            />
          </div>

          <div className="border-t border-[var(--qf-border)] pt-4">
            <label
              htmlFor="unit-video-url-input"
              className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
            >
              {t('dispositivosUnidade.config.videoUrlLabel')}
            </label>
            <input
              id="unit-video-url-input"
              type="url"
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              placeholder="https://..."
              className="mt-1 min-h-[42px] w-full max-w-xl rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
            />
          </div>

          <div className="flex justify-end">
            <PillButton type="submit" variant="primary" disabled={busy}>
              {t('dispositivosUnidade.config.saveButton')}
            </PillButton>
          </div>
        </form>
      </section>

      {/* Modal Criar/Editar Atendente */}
      {atendenteModalOpen ? (
        <ModalDialog
          title={
            editingAtendente
              ? t('dispositivosUnidade.modals.editAtendenteTitle', { name: editingAtendente.nome })
              : t('dispositivosUnidade.modals.newAtendenteTitle')
          }
          onClose={() => setAtendenteModalOpen(false)}
        >
          <form onSubmit={handleSubmitAtendente} className="space-y-4">
            {atendenteError ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
              >
                {atendenteError}
              </div>
            ) : null}

            <div>
              <label
                htmlFor="atendente-nome-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('dispositivosUnidade.modals.atendenteNameLabel')}
              </label>
              <input
                id="atendente-nome-input"
                type="text"
                required
                value={atendenteNome}
                onChange={(e) => setAtendenteNome(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              />
            </div>

            {!editingAtendente ? (
              <>
                <div>
                  <label
                    htmlFor="atendente-modo-select"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    {t('dispositivosUnidade.modals.accessModeLabel')}
                  </label>
                  <select
                    id="atendente-modo-select"
                    value={atendenteModo}
                    onChange={(e) => setAtendenteModo(e.target.value as AtendenteAuthModo)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                  >
                    <option value="pin">{t('dispositivosUnidade.modals.accessModePin')}</option>
                    <option value="conta_individual">{t('dispositivosUnidade.modals.accessModeIndividual')}</option>
                  </select>
                </div>

                {atendenteModo === 'pin' ? (
                  <div>
                    <label
                      htmlFor="atendente-pin-input"
                      className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                    >
                      {t('dispositivosUnidade.modals.pinLabel')}
                    </label>
                    <input
                      id="atendente-pin-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      required
                      value={atendentePin}
                      onChange={(e) => setAtendentePin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      className="qf-mono mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]"
                      placeholder={t('dispositivosUnidade.modals.pinPlaceholder')}
                    />
                    <p className="mt-1 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                      {t('dispositivosUnidade.modals.pinHint')}
                    </p>
                  </div>
                ) : (
                  <div>
                    <label
                      htmlFor="atendente-usuario-id-input"
                      className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                    >
                      {t('dispositivosUnidade.modals.userIdLabel')}
                    </label>
                    <input
                      id="atendente-usuario-id-input"
                      type="text"
                      required
                      value={atendenteUsuarioId}
                      onChange={(e) => setAtendenteUsuarioId(e.target.value)}
                      className="qf-mono mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
                      placeholder={t('dispositivosUnidade.modals.userIdPlaceholder')}
                    />
                  </div>
                )}
              </>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <PillButton
                variant="secondary"
                onClick={() => setAtendenteModalOpen(false)}
              >
                {t('common.cancel')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                {editingAtendente
                  ? t('filasFluxo.modals.saveChanges')
                  : t('dispositivosUnidade.modals.createAtendente')}
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Exibição Única de PIN Redefinido */}
      {revealedPin ? (
        <ModalDialog
          title={t('dispositivosUnidade.modals.pinRevealedTitle', { name: revealedPin.atendenteNome })}
          description={t('dispositivosUnidade.modals.pinRevealedDescription')}
          onClose={() => setRevealedPin(null)}
        >
          <div className="rounded-2xl bg-[var(--qf-surface-recessed)] p-6 text-center">
            <p className="text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink-muted)]">
              {t('dispositivosUnidade.modals.pinRevealedLabel')}
            </p>
            <p
              data-testid="revealed-pin-value"
              className="qf-mono mt-2 text-[length:var(--qf-text-page-title)] font-bold tracking-widest text-[var(--qf-ink)]"
            >
              {revealedPin.pin}
            </p>
          </div>
          <div className="mt-5 flex justify-end">
            <PillButton variant="primary" onClick={() => setRevealedPin(null)}>
              {t('dispositivosUnidade.modals.pinRevealedAck')}
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}

      {/* Modal Parear / Editar Dispositivo */}
      {pairModalOpen ? (
        <ModalDialog
          title={
            editingDevice
              ? t('dispositivosUnidade.modals.editDeviceTitle', { name: editingDevice.apelido })
              : t('dispositivosUnidade.modals.pairDeviceTitle')
          }
          onClose={() => setPairModalOpen(false)}
        >
          <form onSubmit={handleSubmitDevice} className="space-y-4">
            {deviceError ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--qf-error)] bg-[var(--qf-error-container)] px-4 py-3 text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-error)]"
              >
                {deviceError}
              </div>
            ) : null}

            {!editingDevice ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="device-pair-code-input"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    {t('dispositivosUnidade.modals.pairCodeLabel')}
                  </label>
                  <input
                    id="device-pair-code-input"
                    type="text"
                    required
                    maxLength={6}
                    value={pairCode}
                    onChange={(e) => setPairCode(e.target.value.toUpperCase().slice(0, 6))}
                    className="qf-mono mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] font-bold text-[var(--qf-ink)]"
                    placeholder="K7M9P2"
                  />
                </div>
                <div>
                  <label
                    htmlFor="device-tipo-select"
                    className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                  >
                    {t('dispositivosUnidade.modals.deviceTypeLabel')}
                  </label>
                  <select
                    id="device-tipo-select"
                    value={deviceTipo}
                    onChange={(e) => setDeviceTipo(e.target.value as DispositivoTipo)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                  >
                    {DISPOSITIVO_TIPOS.map((tipo) => (
                      <option key={tipo} value={tipo}>
                        {t(`deviceTypes.${tipo}`)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}

            <div>
              <label
                htmlFor="device-apelido-input"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('dispositivosUnidade.modals.deviceAliasLabel')}
              </label>
              <input
                id="device-apelido-input"
                type="text"
                required
                value={deviceApelido}
                onChange={(e) => setDeviceApelido(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                placeholder={t('dispositivosUnidade.modals.deviceAliasPlaceholder')}
              />
            </div>

            <div>
              <label
                htmlFor="device-locale-select"
                className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
              >
                {t('dispositivosUnidade.modals.deviceLocaleLabel')}
              </label>
              <select
                id="device-locale-select"
                value={deviceLocale}
                onChange={(e) => setDeviceLocale(e.target.value as QFlowLocale | '')}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
              >
                <option value="">
                  {t('dispositivosUnidade.modals.deviceLocaleInherit', {
                    locale: QFLOW_LOCALE_LABELS[unidade.locale ?? 'en'],
                  })}
                </option>
                {QFLOW_LOCALES.map((loc) => (
                  <option key={loc} value={loc}>
                    {QFLOW_LOCALE_LABELS[loc]}
                  </option>
                ))}
              </select>
            </div>

            {deviceTipo === 'station' ? (
              <div>
                <label
                  htmlFor="device-mesa-padrao-select"
                  className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]"
                >
                  {t('dispositivosUnidade.modals.defaultMesaLabel')}
                </label>
                <select
                  id="device-mesa-padrao-select"
                  value={deviceMesaPadraoId}
                  onChange={(e) => setDeviceMesaPadraoId(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-3 py-2 text-[length:var(--qf-text-body-base)] text-[var(--qf-ink)]"
                >
                  <option value="">{t('dispositivosUnidade.modals.noDefaultMesa')}</option>
                  {activeMesas.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {deviceTipo === 'tv' ? (
              <div className="space-y-3">
                <span className="block text-[length:var(--qf-text-body-sm)] font-semibold text-[var(--qf-ink)]">
                  {t('dispositivosUnidade.modals.tvScopesLabel')}
                </span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {activeEtapas.map((et) => (
                    <label
                      key={et.id}
                      className="flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--qf-surface-recessed)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
                    >
                      <input
                        type="checkbox"
                        checked={deviceEtapaIds.includes(et.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setDeviceEtapaIds((prev) => [...prev, et.id]);
                          } else {
                            setDeviceEtapaIds((prev) => prev.filter((id) => id !== et.id));
                          }
                        }}
                      />
                      <span>{t('dispositivosUnidade.modals.scopeStage', { name: et.nome })}</span>
                    </label>
                  ))}
                  {activeDestinos.map((dest) => (
                    <label
                      key={dest.id}
                      className="flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--qf-surface-recessed)] px-3 py-2 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]"
                    >
                      <input
                        type="checkbox"
                        checked={deviceDestinoIds.includes(dest.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setDeviceDestinoIds((prev) => [...prev, dest.id]);
                          } else {
                            setDeviceDestinoIds((prev) => prev.filter((id) => id !== dest.id));
                          }
                        }}
                      />
                      <span>{t('dispositivosUnidade.modals.scopeDestination', { name: dest.nome })}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <PillButton variant="secondary" onClick={() => setPairModalOpen(false)}>
                {t('common.cancel')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy}>
                {editingDevice
                  ? t('dispositivosUnidade.modals.saveDevice')
                  : t('dispositivosUnidade.modals.confirmPair')}
              </PillButton>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal Confirmar Revogação */}
      {revokeTarget ? (
        <ModalDialog
          title={t('dispositivosUnidade.modals.revokeTitle', { name: revokeTarget.apelido })}
          description={t('dispositivosUnidade.modals.revokeDescription')}
          onClose={() => setRevokeTarget(null)}
        >
          <div className="flex items-start gap-3 rounded-2xl bg-[var(--qf-surface-recessed)] p-4 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink)]">
            <ShieldAlert size={18} strokeWidth={2.25} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{t('dispositivosUnidade.modals.revokeWarning')}</span>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <PillButton variant="secondary" onClick={() => setRevokeTarget(null)}>
              {t('common.cancel')}
            </PillButton>
            <PillButton
              variant="danger"
              onClick={() => void handleRevogarDispositivo()}
              disabled={busy}
            >
              {t('dispositivosUnidade.modals.confirmRevoke')}
            </PillButton>
          </div>
        </ModalDialog>
      ) : null}
    </div>
  );
}
