/** Favorite series ids, newest first. Local for guests; mirrored to the account when signed in. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

interface FavoritesState {
  ids: string[];
  setFavorite: (seriesId: string, on: boolean) => void;
  replace: (ids: string[]) => void;
  clear: () => void;
}

export const useFavorites = create<FavoritesState>()(
  persist(
    (set) => ({
      ids: [],
      setFavorite: (seriesId, on) =>
        set((s) => ({ ids: on ? [seriesId, ...s.ids.filter((id) => id !== seriesId)] : s.ids.filter((id) => id !== seriesId) })),
      replace: (ids) => set({ ids }),
      clear: () => set({ ids: [] }),
    }),
    { name: 'favorites', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
