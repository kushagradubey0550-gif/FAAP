/**
 * Offline downloads (comics and stored videos; YouTube episodes can't be downloaded).
 * Files live in the app's document directory (downloads/<episodeId>/); this store keeps what's
 * there plus a snapshot of the episode so it opens without a connection.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { EpisodeDetail } from '../api/types';

export interface DownloadedPage {
  number: number;
  width: number;
  height: number;
  /** file:// URI on the device */
  uri: string;
}

/** The episode as it was when downloaded, without anything that expires or is per-visit. */
export type EpisodeSnapshot = Omit<EpisodeDetail, 'pages' | 'playback' | 'progress' | 'engagement'>;

export interface DownloadItem {
  episodeId: string;
  status: 'queued' | 'downloading' | 'done' | 'failed';
  /** 0–1 */
  progress: number;
  /** Bytes on disk (final once done). */
  bytes: number;
  /** Size announced by the server before downloading. */
  expectedBytes: number | null;
  snapshot: EpisodeSnapshot;
  pages?: DownloadedPage[];
  video?: { uri: string; durationSec: number };
  /** Local copy of the episode thumbnail (for the Downloads list). */
  thumbnailUri?: string | null;
  error?: string;
  createdAt: number;
}

interface DownloadsState {
  items: Record<string, DownloadItem>;
  put: (item: DownloadItem) => void;
  patch: (episodeId: string, patch: Partial<DownloadItem>) => void;
  remove: (episodeId: string) => void;
  clear: () => void;
}

export const useDownloads = create<DownloadsState>()(
  persist(
    (set) => ({
      items: {},
      put: (item) => set((s) => ({ items: { ...s.items, [item.episodeId]: item } })),
      patch: (episodeId, patch) =>
        set((s) => (s.items[episodeId] ? { items: { ...s.items, [episodeId]: { ...s.items[episodeId], ...patch } } } : s)),
      remove: (episodeId) =>
        set((s) => {
          const items = { ...s.items };
          delete items[episodeId];
          return { items };
        }),
      clear: () => set({ items: {} }),
    }),
    {
      name: 'downloads',
      storage: createJSONStorage(() => AsyncStorage),
      // A download that was running when the app closed can't continue: offer a retry.
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        for (const item of Object.values(state.items)) {
          if (item.status === 'queued' || item.status === 'downloading') {
            state.patch(item.episodeId, { status: 'failed', error: 'Interrupted. Tap to try again.' });
          }
        }
      },
    },
  ),
);

/** A finished download of this episode, if any. */
export function useDownloaded(episodeId: string): DownloadItem | undefined {
  return useDownloads((s) => (s.items[episodeId]?.status === 'done' ? s.items[episodeId] : undefined));
}

export function totalDownloadedBytes(items: Record<string, DownloadItem>): number {
  return Object.values(items).reduce((t, i) => t + (i.status === 'done' ? i.bytes : 0), 0);
}
