import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type {
  DispositivoPareadoDto,
  OrganizacaoResumoDto,
  UnidadeDto,
} from '@qflow/contracts';
import { AuthPageLayout, SurfaceFrame } from '../components/ui/index.js';
import {
  DEVICE_SURFACE_BY_TYPE,
  DEVICE_TYPE_LABELS,
  SURFACE_LABELS,
  buildCanonicalUnitPath,
  type UnitSurfaceKey,
} from './canonical-paths.js';

function formatPairedContextLabel(dispositivo: DispositivoPareadoDto): string {
  const org = dispositivo.organizacao_nome?.trim();
  const unit = dispositivo.unidade_nome?.trim();
  if (org && unit) {
    return `${org} · ${unit}`;
  }
  return unit ?? org ?? 'Unidade pareada';
}

function surfaceWithArticle(surface: UnitSurfaceKey): string {
  switch (surface) {
    case 'tv':
      return 'a TV de Salão';
    case 'totem':
      return 'o Totem';
    case 'mesa':
      return 'o Painel da Mesa';
    case 'noc':
      return 'o NOC Gerencial';
    case 'admin':
      return 'o Painel Administrativo';
  }
}

const PRIMARY_LINK_CLASS =
  'qf-transition-colors inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full bg-[var(--qf-primary)] px-5 py-2.5 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-on-primary)] hover:opacity-90';

const SECONDARY_LINK_CLASS =
  'qf-transition-colors inline-flex min-h-[42px] items-center justify-center rounded-full px-4 py-2 text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)] underline underline-offset-4 hover:bg-[var(--qf-surface-hover)]';

interface DeviceFallbackNoticeProps {
  title: string;
  description: ReactNode;
  dispositivo: DispositivoPareadoDto;
  primaryTo: string;
  primaryLabel: string;
  showSecondaryPairLink: boolean;
}

function DeviceFallbackNotice({
  title,
  description,
  dispositivo,
  primaryTo,
  primaryLabel,
  showSecondaryPairLink,
}: DeviceFallbackNoticeProps) {
  const contextLabel = formatPairedContextLabel(dispositivo);

  return (
    <AuthPageLayout
      headerLinkTo="/parear"
      headerLinkLabel="Parear dispositivo"
      maxWidthClass="max-w-lg"
    >
      <h1 className="text-[clamp(1.625rem,3vw,2rem)] font-bold leading-tight tracking-[-0.025em] text-[var(--qf-ink)]">
        {title}
      </h1>
      <p className="mt-3 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        {description}
      </p>

      <div className="mt-5 border-y border-[var(--qf-border)] py-3.5">
        <p className="text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
          {contextLabel}
        </p>
        <p className="mt-0.5 text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
          Dispositivo: {dispositivo.apelido}
        </p>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Link to={primaryTo} className={PRIMARY_LINK_CLASS}>
          <span>{primaryLabel}</span>
          <ArrowRight size={17} strokeWidth={2.25} aria-hidden="true" />
        </Link>
        {showSecondaryPairLink ? (
          <Link to="/parear" className={SECONDARY_LINK_CLASS}>
            Parear outro dispositivo
          </Link>
        ) : null}
      </div>
    </AuthPageLayout>
  );
}

export interface DeviceContextMismatchScreenProps {
  dispositivo: DispositivoPareadoDto;
  pairedPath: string | null;
}

export function DeviceContextMismatchScreen({
  dispositivo,
  pairedPath,
}: DeviceContextMismatchScreenProps) {
  const pairedUnitLabel = dispositivo.unidade_nome?.trim() || 'Unidade pareada';

  return (
    <DeviceFallbackNotice
      title="Contexto divergente neste dispositivo"
      description={
        <>
          Este navegador está vinculado como{' '}
          <strong className="font-semibold text-[var(--qf-ink)]">
            {DEVICE_TYPE_LABELS[dispositivo.tipo]}
          </strong>{' '}
          em outro local. Para evitar exibição cruzada entre Unidades, o endereço
          solicitado não foi aberto.
        </>
      }
      dispositivo={dispositivo}
      primaryTo={pairedPath ?? '/parear'}
      primaryLabel={pairedPath ? `Ir para ${pairedUnitLabel}` : 'Parear dispositivo'}
      showSecondaryPairLink={Boolean(pairedPath)}
    />
  );
}

export interface DeviceIncompatibleSurfaceScreenProps {
  dispositivo: DispositivoPareadoDto;
  requestedSurface: UnitSurfaceKey;
  pairedPath: string | null;
}

export function DeviceIncompatibleSurfaceScreen({
  dispositivo,
  requestedSurface,
  pairedPath,
}: DeviceIncompatibleSurfaceScreenProps) {
  const allowedSurface = DEVICE_SURFACE_BY_TYPE[dispositivo.tipo];

  return (
    <DeviceFallbackNotice
      title="Superfície incompatível com este dispositivo"
      description={
        <>
          Este equipamento está pareado exclusivamente como{' '}
          <strong className="font-semibold text-[var(--qf-ink)]">
            {DEVICE_TYPE_LABELS[dispositivo.tipo]}
          </strong>{' '}
          e não tem permissão para abrir {SURFACE_LABELS[requestedSurface]}.
        </>
      }
      dispositivo={dispositivo}
      primaryTo={pairedPath ?? '/parear'}
      primaryLabel={
        pairedPath
          ? `Abrir ${SURFACE_LABELS[allowedSurface]}`
          : 'Parear dispositivo'
      }
      showSecondaryPairLink={Boolean(pairedPath)}
    />
  );
}

export interface UnitUnavailableScreenProps {
  title?: string;
  message?: string;
  safeDestination?: {
    readonly to: string;
    readonly label: string;
  };
}

export function UnitUnavailableScreen({
  title = 'Unidade indisponível ou sem permissão',
  message = 'Não foi possível abrir o endereço solicitado com a sua sessão atual. Confira o endereço ou acesse uma Unidade autorizada.',
  safeDestination,
}: UnitUnavailableScreenProps) {
  const dest = safeDestination ?? { to: '/login', label: 'Ir para o login' };

  return (
    <AuthPageLayout
      headerLinkTo="/login"
      headerLinkLabel="Entrar"
      maxWidthClass="max-w-lg"
    >
      <h1 className="text-[clamp(1.625rem,3vw,2rem)] font-bold leading-tight tracking-[-0.025em] text-[var(--qf-ink)]">
        {title}
      </h1>
      <p className="mt-3 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        {message}
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Link to={dest.to} className={PRIMARY_LINK_CLASS}>
          <span>{dest.label}</span>
          <ArrowRight size={17} strokeWidth={2.25} aria-hidden="true" />
        </Link>
      </div>
    </AuthPageLayout>
  );
}

export interface UnitSelectorScreenProps {
  surface: UnitSurfaceKey;
  organizacao: OrganizacaoResumoDto;
  unidades: readonly UnidadeDto[];
  searchSuffix?: string;
}

export function UnitSelectorScreen({
  surface,
  organizacao,
  unidades,
  searchSuffix = '',
}: UnitSelectorScreenProps) {
  return (
    <AuthPageLayout
      headerLinkTo="/login"
      headerLinkLabel="Trocar conta"
      maxWidthClass="max-w-xl"
    >
      <h1 className="text-[clamp(1.625rem,3vw,2rem)] font-bold leading-tight tracking-[-0.025em] text-[var(--qf-ink)]">
        Escolha a Unidade para abrir {surfaceWithArticle(surface)}
      </h1>
      <p className="mt-2 max-w-[65ch] text-[length:var(--qf-text-body-base)] text-[var(--qf-ink-muted)]">
        {organizacao.nome}
      </p>

      <nav
        aria-label="Unidades disponíveis"
        className="mt-6 divide-y divide-[var(--qf-border)] border-y border-[var(--qf-border)]"
      >
        {unidades.map((unidade) => {
          const targetPath = buildCanonicalUnitPath(
            organizacao.slug,
            unidade.slug,
            surface,
          );
          return (
            <Link
              key={unidade.id}
              to={`${targetPath}${searchSuffix}`}
              className="qf-transition-colors flex min-h-[64px] items-center justify-between gap-4 px-2 py-3 hover:bg-[var(--qf-surface-hover)]"
            >
              <div className="min-w-0">
                <div className="truncate text-[length:var(--qf-text-body-base)] font-semibold text-[var(--qf-ink)]">
                  {unidade.nome}
                </div>
                <div className="qf-mono mt-0.5 truncate text-[length:var(--qf-text-body-sm)] text-[var(--qf-ink-muted)]">
                  {targetPath}
                </div>
              </div>
              <ArrowRight
                size={18}
                strokeWidth={2.25}
                className="shrink-0 text-[var(--qf-ink-muted)]"
                aria-hidden="true"
              />
            </Link>
          );
        })}
      </nav>
    </AuthPageLayout>
  );
}

export interface ScopedAuthErrorScreenProps {
  readonly surface: Exclude<UnitSurfaceKey, 'admin'>;
  readonly title: string;
  readonly message: string;
  readonly primaryTo: string;
  readonly primaryLabel: string;
  readonly secondaryTo?: string;
  readonly secondaryLabel?: string;
}

export function ScopedAuthErrorScreen({
  surface,
  title,
  message,
  primaryTo,
  primaryLabel,
  secondaryTo,
  secondaryLabel,
}: ScopedAuthErrorScreenProps) {
  return (
    <SurfaceFrame
      surface={surface}
      root
      className="flex flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <h1 className="text-[length:var(--qf-text-page-title)] font-bold text-[var(--qf-ink)]">
        {title}
      </h1>
      <p
        role="alert"
        className="max-w-md text-[length:var(--qf-text-body-base)] text-[var(--qf-status-error-ink)]"
      >
        {message}
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <Link
          to={primaryTo}
          className="inline-flex min-h-[44px] items-center rounded-full bg-[var(--qf-primary)] px-5 py-2 font-semibold text-[var(--qf-on-primary)]"
        >
          {primaryLabel}
        </Link>
        {secondaryTo && secondaryLabel ? (
          <Link
            to={secondaryTo}
            className="inline-flex min-h-[44px] items-center rounded-full border border-[var(--qf-border-strong)] bg-[var(--qf-surface)] px-5 py-2 font-semibold text-[var(--qf-ink)]"
          >
            {secondaryLabel}
          </Link>
        ) : null}
      </div>
    </SurfaceFrame>
  );
}
