import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { ReadingDirection, ReadingMode } from '../api/types';

interface SeriesOverride {
  mode?: ReadingMode;
  direction?: ReadingDirection;
}

interface ReaderPrefsState {
  /** Per-series choices made in the reader overlay; fall back to the series' defaults. */
  overrides: Record<string, SeriesOverride>;
  setOverride: (seriesId: string, patch: SeriesOverride) => void;
}

export const useReaderPrefs = create<ReaderPrefsState>()(
  persist(
    (set) => ({
      overrides: {},
      setOverride: (seriesId, patch) =>
        set((s) => ({ overrides: { ...s.overrides, [seriesId]: { ...s.overrides[seriesId], ...patch } } })),
    }),
    { name: 'reader-prefs', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
