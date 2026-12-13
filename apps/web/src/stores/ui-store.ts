import { create } from 'zustand';
import type { ThemePolarity } from '../styles/polarity.js';

export type AssistiveSurfaceId = 'totem' | 'celular' | 'mesa';

export interface UiStoreState {
  textScaleXl: Record<AssistiveSurfaceId, boolean>;
  tvThemePreference: ThemePolarity;
  adminThemePreference: ThemePolarity;
  reducedMotion: boolean;
  setSurfaceTextScaleXl: (surface: AssistiveSurfaceId, enabled: boolean) => void;
  toggleSurfaceTextScaleXl: (surface: AssistiveSurfaceId) => void;
  resetTotemTextScale: (unitDefault: boolean) => void;
  setTvThemePreference: (theme: ThemePolarity) => void;
  setAdminThemePreference: (theme: ThemePolarity) => void;
  setReducedMotion: (enabled: boolean) => void;
}

export const useUiStore = create<UiStoreState>((set) => ({
  textScaleXl: {
    totem: false,
    celular: false,
    mesa: false,
  },
  tvThemePreference: 'dark',
  adminThemePreference: 'light',
  reducedMotion: false,
  setSurfaceTextScaleXl: (surface, enabled) =>
    set((state) => ({
      textScaleXl: { ...state.textScaleXl, [surface]: enabled },
    })),
  toggleSurfaceTextScaleXl: (surface) =>
    set((state) => ({
      textScaleXl: {
        ...state.textScaleXl,
        [surface]: !state.textScaleXl[surface],
      },
    })),
  resetTotemTextScale: (unitDefault) =>
    set((state) => ({
      textScaleXl: { ...state.textScaleXl, totem: unitDefault },
    })),
  setTvThemePreference: (theme) => set({ tvThemePreference: theme }),
  setAdminThemePreference: (theme) => set({ adminThemePreference: theme }),
  setReducedMotion: (enabled) => set({ reducedMotion: enabled }),
}));
