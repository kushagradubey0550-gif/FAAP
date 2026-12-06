/**
 * App settings, persisted on the device. When signed in they're also saved to the account
 * (PATCH /me) and restored from it on sign-in, so they follow the reader across devices.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { NotificationSettings, ReadingDirection, ReadingMode } from '../api/types';

export type ThemePref = 'dark' | 'light' | 'system';

export interface Settings {
  theme: ThemePref;
  /** null = follow each series' default. */
  readingMode: ReadingMode | null;
  readingDirection: ReadingDirection | null;
  /** Count down to the next video when one ends. */
  autoplayNext: boolean;
  /** Don't prefetch the next episode. */
  dataSaver: boolean;
  /** Which push notifications to receive (the server filters by these). */
  notifications: NotificationSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  readingMode: null,
  readingDirection: null,
  autoplayNext: true,
  dataSaver: false,
  notifications: { newEpisodes: true, newSeries: true },
};

interface SettingsState extends Settings {
  update: (patch: Partial<Settings>) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      update: (patch) => set(patch),
    }),
    { name: 'settings', storage: createJSONStorage(() => AsyncStorage) },
  ),
);

/** The settings values only (no actions), e.g. to send to the server. */
export function currentSettings(): Settings {
  const s = useSettings.getState();
  return {
    theme: s.theme,
    readingMode: s.readingMode,
    readingDirection: s.readingDirection,
    autoplayNext: s.autoplayNext,
    dataSaver: s.dataSaver,
    notifications: s.notifications,
  };
}
