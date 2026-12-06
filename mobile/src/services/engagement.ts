/**
 * Likes, ratings, comments, reports and blocking. Like and rating update the cached episode
 * optimistically and roll back if the server refuses.
 */
import { useInfiniteQuery, useQuery, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { apiGet, apiSend } from '../api/client';
import { queryKeys } from '../api/queries';
import { checkBadges } from './streak';
import type { BlockedUser, Comment, Engagement, Envelope, EpisodeDetail, ReportReason } from '../api/types';

const PAGE_SIZE = 20;

export const engagementKeys = {
  comments: (episodeId: string) => ['comments', episodeId] as const,
  replies: (commentId: string) => ['comments', 'replies', commentId] as const,
  blocked: ['blocked'] as const,
};

function patchEngagement(qc: QueryClient, episodeId: string, patch: (e: Engagement) => Partial<Engagement>) {
  const key = queryKeys.episode(episodeId);
  const prev = qc.getQueryData<EpisodeDetail>(key);
  if (prev?.engagement) qc.setQueryData<EpisodeDetail>(key, { ...prev, engagement: { ...prev.engagement, ...patch(prev.engagement) } });
  return () => qc.setQueryData(key, prev);
}

export async function setLiked(qc: QueryClient, episodeId: string, liked: boolean) {
  const rollback = patchEngagement(qc, episodeId, (e) => ({
    liked,
    likes: Math.max(0, e.likes + (liked === e.liked ? 0 : liked ? 1 : -1)),
  }));
  try {
    const r = await apiSend<{ liked: boolean; likes: number }>(liked ? 'POST' : 'DELETE', `/episodes/${episodeId}/like`);
    patchEngagement(qc, episodeId, () => r);
  } catch (err) {
    rollback();
    throw err;
  }
}

/** value 1–5, or null to remove the rating. */
export async function setRating(qc: QueryClient, episodeId: string, value: number | null) {
  const rollback = patchEngagement(qc, episodeId, () => ({ myRating: value }));
  try {
    const r = await apiSend<{ myRating: number | null; ratingAvg: number; ratingCount: number }>(
      value ? 'PUT' : 'DELETE',
      `/episodes/${episodeId}/rating`,
      value ? { value } : undefined,
    );
    patchEngagement(qc, episodeId, () => r);
    if (value) checkBadges();
  } catch (err) {
    rollback();
    throw err;
  }
}

// ── Comments ─────────────────────────────────────────────────────────
function nextPage(last: Envelope<Comment[]>) {
  const p = last.pagination;
  return p && p.page * p.limit < p.total ? p.page + 1 : undefined;
}

/** Top-level comments, newest first. */
export function useComments(episodeId: string) {
  return useInfiniteQuery({
    queryKey: engagementKeys.comments(episodeId),
    queryFn: ({ pageParam }) => apiGet<Comment[]>(`/episodes/${episodeId}/comments`, { page: pageParam, limit: PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });
}

/** Replies of one thread, oldest first (loaded when the thread is opened). */
export function useReplies(episodeId: string, commentId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: engagementKeys.replies(commentId),
    enabled,
    queryFn: ({ pageParam }) =>
      apiGet<Comment[]>(`/episodes/${episodeId}/comments`, { parentId: commentId, page: pageParam, limit: 50 }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });
}

export const flatten = (d: InfiniteData<Envelope<Comment[]>> | undefined) => d?.pages.flatMap((p) => p.data) ?? [];

function refreshComments(qc: QueryClient, episodeId: string, parentId?: string | null) {
  void qc.invalidateQueries({ queryKey: engagementKeys.comments(episodeId), exact: true });
  if (parentId) void qc.invalidateQueries({ queryKey: engagementKeys.replies(parentId) });
  void qc.invalidateQueries({ queryKey: queryKeys.episode(episodeId) });
}

export async function postComment(qc: QueryClient, episodeId: string, text: string, parentId?: string) {
  const c = await apiSend<Comment>('POST', `/episodes/${episodeId}/comments`, { text, parentId });
  refreshComments(qc, episodeId, c.parentId);
  checkBadges();
  return c;
}

export async function deleteComment(qc: QueryClient, c: Comment) {
  await apiSend('DELETE', `/comments/${c.id}`);
  refreshComments(qc, c.episodeId, c.parentId);
}

export async function reportComment(commentId: string, reason: ReportReason) {
  await apiSend('POST', `/comments/${commentId}/report`, { reason });
}

// ── Blocking ─────────────────────────────────────────────────────────
export function useBlocked(enabled = true) {
  return useQuery({
    queryKey: engagementKeys.blocked,
    enabled,
    queryFn: () => apiGet<BlockedUser[]>('/me/blocked').then((r) => r.data),
  });
}

export async function setBlocked(qc: QueryClient, userId: string, blocked: boolean) {
  await apiSend(blocked ? 'POST' : 'DELETE', `/users/${userId}/block`);
  void qc.invalidateQueries({ queryKey: engagementKeys.blocked });
  // Their comments disappear from (or come back to) every thread.
  void qc.invalidateQueries({ queryKey: ['comments'] });
}
