/** The in-app notification inbox (works for guests too; signed-in readers' read state syncs). */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { apiGet, apiSend } from '../api/client';
import type { InboxItem } from '../api/types';
import { useAuth } from '../store/auth';
import { useInboxSeen } from '../store/inbox';

export const inboxKey = ['inbox'] as const;

export function useInbox() {
  return useQuery({
    queryKey: inboxKey,
    queryFn: () => apiGet<{ items: InboxItem[]; unread: number }>('/notifications').then((r) => r.data),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

/** Unread count for the bell: the server's for readers, since the last visit for guests. */
export function useUnreadCount(): number {
  const inbox = useInbox();
  const signedIn = useAuth((s) => !!s.refreshToken);
  const seenAt = useInboxSeen((s) => s.seenAt);
  if (!inbox.data) return 0;
  if (signedIn) return inbox.data.unread;
  return inbox.data.items.filter((i) => new Date(i.createdAt).getTime() > seenAt).length;
}

/**
 * Marks everything read (the bell clears right away, then the account is updated). The items keep
 * their unread dots until the next fetch, so the inbox still shows what was new on this visit.
 */
export async function markInboxRead(qc: QueryClient) {
  useInboxSeen.getState().markSeen();
  const prev = qc.getQueryData<{ items: InboxItem[]; unread: number }>(inboxKey);
  if (!prev?.unread) return;
  qc.setQueryData(inboxKey, { ...prev, unread: 0 });
  if (useAuth.getState().refreshToken) await apiSend('POST', '/notifications/read').catch(() => undefined);
}
