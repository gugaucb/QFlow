import {
  SLUG_MAX_LENGTH,
  SLUG_MIN_LENGTH,
  SLUG_PATTERN,
  type DispositivoPareadoDto,
  type OrganizacaoResumoDto,
  type UnidadeDto,
  type UsuarioDto,
} from '@qflow/contracts';
import type { DispositivoTipo, UsuarioPapel } from '@qflow/domain';

export type UnitSurfaceKey = 'totem' | 'mesa' | 'tv' | 'noc' | 'admin';

export const UNIT_SURFACE_KEYS: readonly UnitSurfaceKey[] = [
  'totem',
  'mesa',
  'tv',
  'noc',
  'admin',
];

export const DEVICE_SURFACE_BY_TYPE: Record<
  DispositivoTipo,
  Exclude<UnitSurfaceKey, 'admin'>
> = {
  totem: 'totem',
  tv: 'tv',
  station: 'mesa',
  noc: 'noc',
};

export const DEVICE_TYPE_BY_SURFACE: Record<
  Exclude<UnitSurfaceKey, 'admin'>,
  DispositivoTipo
> = {
  totem: 'totem',
  tv: 'tv',
  mesa: 'station',
  noc: 'noc',
};

export const SURFACE_ALLOWED_HUMAN_ROLES: Record<
  UnitSurfaceKey,
  readonly UsuarioPapel[]
> = {
  totem: ['org_admin', 'unit_admin'],
  tv: ['org_admin', 'unit_admin'],
  noc: ['org_admin', 'unit_admin'],
  admin: ['org_admin', 'unit_admin'],
  mesa: ['org_admin', 'unit_admin', 'attendant'],
};

export const SURFACE_LABELS: Record<UnitSurfaceKey, string> = {
  totem: 'Totem',
  mesa: 'Painel da Mesa',
  tv: 'TV de Salão',
  noc: 'NOC Gerencial',
  admin: 'Painel Administrativo',
};

export const DEVICE_TYPE_LABELS: Record<DispositivoTipo, string> = {
  totem: 'Totem',
  tv: 'TV de Salão',
  station: 'Estação de Mesa',
  noc: 'NOC Gerencial',
};

export function isValidCanonicalSlug(value: string | undefined): value is string {
  return (
    typeof value === 'string' &&
    value.length >= SLUG_MIN_LENGTH &&
    value.length <= SLUG_MAX_LENGTH &&
    SLUG_PATTERN.test(value)
  );
}

export function buildCanonicalUnitPath(
  orgSlug: string,
  unitSlug: string,
  surface?: UnitSurfaceKey,
): string {
  const base = `/o/${orgSlug}/u/${unitSlug}`;
  return surface ? `${base}/${surface}` : base;
}

export function buildCanonicalOrgPath(orgSlug: string): string {
  return `/o/${orgSlug}/org`;
}

export function isCanonicalOrgManagementPath(
  pathname: string,
  orgSlug: string,
): boolean {
  const expected = buildCanonicalOrgPath(orgSlug);
  return pathname === expected || pathname === `${expected}/`;
}

export function resolveHumanLandingRoute(params: {
  readonly papel: UsuarioPapel;
  readonly organizacao: OrganizacaoResumoDto | null;
  readonly unidades: readonly UnidadeDto[];
}): string {
  const { papel, organizacao, unidades } = params;
  const orgSlug = isValidCanonicalSlug(organizacao?.slug) ? organizacao.slug : null;
  const onlyUnitSlug =
    unidades.length === 1 && isValidCanonicalSlug(unidades[0]?.slug)
      ? unidades[0].slug
      : null;

  switch (papel) {
    case 'super_admin':
      return '/platform';
    case 'org_admin':
      if (orgSlug) {
        return onlyUnitSlug
          ? buildCanonicalUnitPath(orgSlug, onlyUnitSlug, 'admin')
          : buildCanonicalOrgPath(orgSlug);
      }
      return '/org';
    case 'unit_admin':
      if (orgSlug && onlyUnitSlug) {
        return buildCanonicalUnitPath(orgSlug, onlyUnitSlug, 'admin');
      }
      return '/admin';
    case 'attendant':
      if (orgSlug && onlyUnitSlug) {
        return buildCanonicalUnitPath(orgSlug, onlyUnitSlug, 'mesa');
      }
      return '/mesa';
  }
}

export function buildDeviceCanonicalPath(
  dispositivo: DispositivoPareadoDto,
): string | null {
  if (
    !isValidCanonicalSlug(dispositivo.organizacao_slug) ||
    !isValidCanonicalSlug(dispositivo.unidade_slug)
  ) {
    return null;
  }
  return buildCanonicalUnitPath(
    dispositivo.organizacao_slug,
    dispositivo.unidade_slug,
    DEVICE_SURFACE_BY_TYPE[dispositivo.tipo],
  );
}

export function computeSafeHumanHome(
  usuario: UsuarioDto,
  organizacao: OrganizacaoResumoDto | null,
  unidades: readonly UnidadeDto[],
): { readonly to: string; readonly label: string } {
  const orgSlug = isValidCanonicalSlug(organizacao?.slug) ? organizacao.slug : null;
  const onlyUnitSlug =
    unidades.length === 1 && isValidCanonicalSlug(unidades[0]?.slug)
      ? unidades[0].slug
      : null;

  if (usuario.papel === 'super_admin') {
    return { to: '/platform', label: 'Ir para a plataforma' };
  }
  if (usuario.papel === 'attendant') {
    if (unidades.length === 0) {
      return { to: '/login', label: 'Ir para o login' };
    }
    return orgSlug && onlyUnitSlug
      ? {
          to: buildCanonicalUnitPath(orgSlug, onlyUnitSlug, 'mesa'),
          label: 'Ir para o Painel da Mesa',
        }
      : { to: '/mesa', label: 'Ir para o Painel da Mesa' };
  }
  if (usuario.papel === 'unit_admin') {
    if (unidades.length === 0) {
      return { to: '/login', label: 'Ir para o login' };
    }
    return orgSlug && onlyUnitSlug
      ? {
          to: buildCanonicalUnitPath(orgSlug, onlyUnitSlug, 'admin'),
          label: 'Ir para minha Unidade',
        }
      : { to: '/admin', label: 'Ir para minha Unidade' };
  }
  if (usuario.papel === 'org_admin') {
    if (orgSlug && onlyUnitSlug) {
      return {
        to: buildCanonicalUnitPath(orgSlug, onlyUnitSlug, 'admin'),
        label: 'Ir para minha Unidade',
      };
    }
    if (orgSlug) {
      return {
        to: buildCanonicalOrgPath(orgSlug),
        label: 'Ir para a Organização',
      };
    }
    return { to: '/login', label: 'Ir para o login' };
  }
  return { to: '/login', label: 'Ir para o login' };
}

export function resolveUnitSurfaceFromPath(
  pathname: string,
  orgSlug: string,
  unitSlug: string,
): UnitSurfaceKey | 'unknown' | null {
  const prefix = `/o/${orgSlug}/u/${unitSlug}`;
  if (pathname === prefix || pathname === `${prefix}/`) {
    return null;
  }
  if (!pathname.startsWith(`${prefix}/`)) {
    return 'unknown';
  }
  const rest = pathname.slice(prefix.length + 1).replace(/\/+$/, '');
  if (!rest) {
    return null;
  }
  if ((UNIT_SURFACE_KEYS as readonly string[]).includes(rest)) {
    return rest as UnitSurfaceKey;
  }
  return 'unknown';
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Validates `?next=` strictly as an internal same-origin relative path
 * (must begin with `/` and never `//`, contain no backslashes or control characters,
 * and resolve to the synthetic same-origin base). Prevents open redirects.
 */
export function sanitizeNextPath(rawNext: string | null | undefined): string | null {
  if (typeof rawNext !== 'string' || rawNext.length === 0) {
    return null;
  }
  if (rawNext !== rawNext.trim()) {
    return null;
  }
  if (!rawNext.startsWith('/') || rawNext.startsWith('//')) {
    return null;
  }
  if (rawNext.includes('\\') || CONTROL_CHAR_RE.test(rawNext)) {
    return null;
  }
  try {
    const parsed = new URL(rawNext, 'https://qflow.local');
    if (parsed.origin !== 'https://qflow.local') {
      return null;
    }
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) {
      return null;
    }
    if (parsed.pathname === '/login') {
      return null;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}
