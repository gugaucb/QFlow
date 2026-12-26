import { create } from 'zustand';
import type {
  DispositivoPareadoDto,
  OrganizacaoResumoDto,
  UnidadeDto,
  UsuarioDto,
} from '@qflow/contracts';
import type { QFlowLocale } from '@qflow/domain';

export const DEVICE_META_STORAGE_KEY = 'qflow-device-meta-v1';

export function readPersistedDeviceMeta(): DispositivoPareadoDto | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    const raw = window.localStorage.getItem(DEVICE_META_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<DispositivoPareadoDto> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.id !== 'string' ||
      typeof parsed.organizacao_id !== 'string' ||
      typeof parsed.unidade_id !== 'string' ||
      typeof parsed.tipo !== 'string'
    ) {
      return null;
    }
    return parsed as DispositivoPareadoDto;
  } catch {
    return null;
  }
}

function writePersistedDeviceMeta(dispositivo: DispositivoPareadoDto | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    if (dispositivo === null) {
      window.localStorage.removeItem(DEVICE_META_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        DEVICE_META_STORAGE_KEY,
        JSON.stringify(dispositivo),
      );
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export interface AuthStoreState {
  accessToken: string | null;
  usuario: UsuarioDto | null;
  organizacao: OrganizacaoResumoDto | null;
  unidades: UnidadeDto[];
  selectedUnidadeId: string | null;
  dispositivo: DispositivoPareadoDto | null;
  setHumanSession: (params: {
    accessToken: string;
    usuario: UsuarioDto;
    organizacao?: OrganizacaoResumoDto | null;
    unidades: UnidadeDto[];
  }) => void;
  setAccessToken: (accessToken: string | null) => void;
  setSelectedUnidadeId: (unidadeId: string | null) => void;
  setUsuarioLocale: (locale: QFlowLocale | null) => void;
  clearHumanSession: () => void;
  setPairedDevice: (dispositivo: DispositivoPareadoDto | null) => void;
  clearPairedDevice: () => void;
}

export const useAuthStore = create<AuthStoreState>((set) => ({
  accessToken: null,
  usuario: null,
  organizacao: null,
  unidades: [],
  selectedUnidadeId: null,
  dispositivo: readPersistedDeviceMeta(),
  setHumanSession: ({ accessToken, usuario, organizacao = null, unidades }) =>
    set((state) => {
      const stillValid = unidades.some((u) => u.id === state.selectedUnidadeId);
      return {
        accessToken,
        usuario,
        organizacao,
        unidades,
        selectedUnidadeId: stillValid
          ? state.selectedUnidadeId
          : (unidades[0]?.id ?? null),
      };
    }),
  setAccessToken: (accessToken) => set({ accessToken }),
  setSelectedUnidadeId: (selectedUnidadeId) => set({ selectedUnidadeId }),
  setUsuarioLocale: (locale) =>
    set((state) =>
      state.usuario ? { usuario: { ...state.usuario, locale } } : state,
    ),
  clearHumanSession: () =>
    set({
      accessToken: null,
      usuario: null,
      organizacao: null,
      unidades: [],
      selectedUnidadeId: null,
    }),
  setPairedDevice: (dispositivo) => {
    writePersistedDeviceMeta(dispositivo);
    set({ dispositivo });
  },
  clearPairedDevice: () => {
    writePersistedDeviceMeta(null);
    set({ dispositivo: null });
  },
}));
