/**
 * Reading / watching progress, kept on the device. Drives "Continue", History, resume points and
 * progress bars, and works offline and for guests. When signed in, `services/sync` mirrors it to
 * the account (newest write wins per episode), so another device resumes at the same place.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { ContentType, EpisodeDetail, EpisodeProgress, ServerProgressItem } from '../api/types';

export interface ProgressEntry {
  episodeId: string;
  seriesId: string;
  seriesTitle: string;
  /** Mature (18+) series: hidden from lists unless the account may see it, thumbnail blurred until confirmed. */
  seriesIsMature?: boolean;
  contentType: ContentType;
  number: number;
  title: string;
  thumbnailUrl: string | null;
  /** Comics: 0-based page and page count. */
  lastPage?: number;
  totalPages?: number;
  /** Videos: playback position and duration (seconds). */
  lastPositionSec?: number;
  durationSec?: number;
  completed: boolean;
  /** Epoch ms of the last change (device clock, or the server's for synced entries). */
  updatedAt: number;
}

interface ProgressState {
  entries: Record<string, ProgressEntry>;
  saveComic: (ep: EpisodeDetail, page: number) => void;
  saveVideo: (ep: EpisodeDetail, positionSec: number, durationSec: number, ended?: boolean) => void;
  /** Applies server entries that are newer than ours. Returns how many changed. */
  mergeServer: (items: ServerProgressItem[]) => number;
  clear: () => void;
}

const MAX_ENTRIES = 300;
const WATCHED_FRACTION = 0.95;

function base(ep: EpisodeDetail) {
  return {
    episodeId: ep.id,
    seriesId: ep.series.id,
    seriesTitle: ep.series.title,
    seriesIsMature: ep.series.isMature ?? false,
    contentType: ep.contentType,
    number: ep.number,
    title: ep.title,
    thumbnailUrl: ep.thumbnailUrl,
    updatedAt: Date.now(),
  };
}

function prune(entries: Record<string, ProgressEntry>) {
  const list = Object.values(entries);
  if (list.length <= MAX_ENTRIES) return entries;
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  return Object.fromEntries(list.slice(0, MAX_ENTRIES).map((e) => [e.episodeId, e]));
}

function fromServer(i: ServerProgressItem): ProgressEntry {
  return {
    episodeId: i.episodeId,
    seriesId: i.seriesId,
    seriesTitle: i.seriesTitle,
    seriesIsMature: i.seriesIsMature ?? false,
    contentType: i.contentType,
    number: i.number,
    title: i.title,
    thumbnailUrl: i.thumbnailUrl,
    lastPage: i.lastPage ?? undefined,
    totalPages: i.totalPages ?? undefined,
    lastPositionSec: i.lastPositionSec ?? undefined,
    durationSec: i.durationSec ?? undefined,
    completed: i.completed,
    updatedAt: new Date(i.updatedAt).getTime(),
  };
}

export const useProgress = create<ProgressState>()(
  persist(
    (set, get) => ({
      entries: {},
      saveComic: (ep, page) =>
        set((s) => ({
          entries: prune({
            ...s.entries,
            [ep.id]: {
              ...base(ep),
              lastPage: page,
              totalPages: ep.pages.length,
              completed: s.entries[ep.id]?.completed || page >= ep.pages.length - 1,
            },
          }),
        })),
      saveVideo: (ep, positionSec, durationSec, ended = false) =>
        set((s) => ({
          entries: prune({
            ...s.entries,
            [ep.id]: {
              ...base(ep),
              lastPositionSec: positionSec,
              durationSec,
              // Counts as watched near the end; a finished video restarts from 0 next time.
              completed: ended || (durationSec > 0 && positionSec >= durationSec * WATCHED_FRACTION),
            },
          }),
        })),
      mergeServer: (items) => {
        const entries = { ...get().entries };
        let changed = 0;
        for (const item of items) {
          const next = fromServer(item);
          const prev = entries[item.episodeId];
          if (!prev || prev.updatedAt < next.updatedAt) {
            entries[item.episodeId] = next;
            changed++;
          }
        }
        if (changed) set({ entries: prune(entries) });
        return changed;
      },
      clear: () => set({ entries: {} }),
    }),
    {
      name: 'progress',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      // v0 stored the video position as `positionSec`.
      migrate: (persisted, version) => {
        const state = persisted as { entries?: Record<string, ProgressEntry & { positionSec?: number }> };
        if (version < 1 && state.entries) {
          for (const e of Object.values(state.entries)) {
            if (e.positionSec !== undefined && e.lastPositionSec === undefined) e.lastPositionSec = e.positionSec;
            delete e.positionSec;
          }
        }
        return state as ProgressState;
      },
    },
  ),
);

/**
 * Where to resume an episode: the newer of this device's entry and the account's saved progress
 * (from GET /episodes/:id). Finished episodes start over.
 */
export function resumePoint(
  local: ProgressEntry | undefined,
  server: EpisodeProgress | null | undefined,
): { page: number; positionSec: number } {
  const serverAt = server ? new Date(server.updatedAt).getTime() : -1;
  const useServer = !!server && (!local || serverAt > local.updatedAt);
  const completed = useServer ? server!.completed : (local?.completed ?? false);
  if (completed) return { page: 0, positionSec: 0 };
  return useServer
    ? { page: server!.lastPage ?? 0, positionSec: server!.lastPositionSec ?? 0 }
    : { page: local?.lastPage ?? 0, positionSec: local?.lastPositionSec ?? 0 };
}

/** 0..1 for progress bars. */
export function progressFraction(e: ProgressEntry | undefined): number {
  if (!e) return 0;
  if (e.completed) return 1;
  if (e.contentType === 'comic') return e.totalPages ? ((e.lastPage ?? 0) + 1) / e.totalPages : 0;
  return e.durationSec ? (e.lastPositionSec ?? 0) / e.durationSec : 0;
}

/** Unfinished episodes, newest first, one per series. */
export function continueList(entries: Record<string, ProgressEntry>, limit = 12, allowMature = false): ProgressEntry[] {
  const seen = new Set<string>();
  return Object.values(entries)
    .filter((e) => !e.completed && (allowMature || !e.seriesIsMature))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((e) => (seen.has(e.seriesId) ? false : (seen.add(e.seriesId), true)))
    .slice(0, limit);
}
