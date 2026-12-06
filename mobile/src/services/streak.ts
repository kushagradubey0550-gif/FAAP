/**
 * Reading streak and badges. A day counts when a signed-in reader opens an episode; the app sends
 * the phone's local date (POST /episodes/:id/read). Offline, the day waits in a small queue and is
 * sent at the next sync (the server accepts up to 2 days back).
 * Badges are worked out by the server when GET /me/badges is fetched; `checkBadges()` refetches it
 * after anything that could earn one, and <BadgeToast> shows the new ones.
 */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { ApiError, apiGet, apiSend } from '../api/client';
import type { BadgesData, Streak } from '../api/types';
import { useAppState } from '../store/appState';
import { useAuth } from '../store/auth';

export const badgesKey = ['me', 'badges'] as const;

let queryClient: QueryClient | null = null;
export function initStreak(qc: QueryClient) {
  queryClient = qc;
}

const signedIn = () => !!useAuth.getState().refreshToken;

/** The phone's local calendar date as YYYY-MM-DD. */
export function localDay(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Called when the reader reads or watches an episode (any local progress change). */
export function noteReading(episodeId: string) {
  if (!signedIn()) return;
  const today = localDay();
  const s = useAppState.getState();
  if (s.reportedDay === today || s.pendingReads.some((p) => p.localDate === today)) return;
  s.addPendingRead({ episodeId, localDate: today });
  void flushStreak();
}

let flushing: Promise<void> | null = null;

/** Sends waiting streak days, oldest first. Network errors keep them for later. */
export function flushStreak(): Promise<void> {
  if (!signedIn() || !useAppState.getState().pendingReads.length) return Promise.resolve();
  flushing ??= (async () => {
    let sent = false;
    for (const p of [...useAppState.getState().pendingReads]) {
      try {
        const r = await apiSend<{ streak: Streak }>('POST', `/episodes/${p.episodeId}/read`, {
          localDate: p.localDate,
        });
        useAppState.getState().markReported(p.localDate);
        const user = useAuth.getState().user;
        if (user && signedIn()) useAuth.getState().setUser({ ...user, streak: r.streak });
        sent = true;
      } catch (err) {
        // Refused (too old, episode gone): drop it. Offline or server trouble: try again later.
        const status = err instanceof ApiError ? err.status : 0;
        if (status >= 400 && status < 500 && status !== 401 && status !== 429) {
          useAppState.getState().dropPendingRead(p.localDate);
        } else break;
      }
    }
    if (sent) checkBadges();
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/** Refetches badges (if the badge watcher is active), so newly earned ones get announced. */
export function checkBadges() {
  if (signedIn()) void queryClient?.invalidateQueries({ queryKey: badgesKey });
}

export function useBadges() {
  const signedInNow = useAuth((s) => !!s.refreshToken);
  return useQuery({
    queryKey: badgesKey,
    enabled: signedInNow,
    queryFn: () => apiGet<BadgesData>('/me/badges', { localDate: localDay() }).then((r) => r.data),
    staleTime: 60_000,
  });
}
