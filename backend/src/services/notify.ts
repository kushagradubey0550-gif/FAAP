/**
 * Reader notifications: one Notification row per announcement (shown in the in-app inbox) plus
 * FCM pushes to the devices of readers who want them.
 *
 * - First published episode of a public series → "new series" for everyone (settings.notifications.newSeries)
 * - Any later episode → "new episode" for readers who favorite the series (settings.notifications.newEpisodes)
 * - Admin broadcast → everyone with push enabled
 * - About a mature (18+) series → only adults who turned on "Show mature content" (push and inbox)
 */
import { Types } from 'mongoose';
import { Episode } from '../models/Episode';
import { Favorite } from '../models/Favorite';
import { Notification, type INotification, type NotificationDoc } from '../models/Notification';
import { Series } from '../models/Series';
import { User } from '../models/User';
import { sendPush, type PushMessage } from './push';
import { matureAudienceFilter } from './matureContent';

// ── Background work (publishing must not wait for push delivery) ─────
const inflight = new Set<Promise<unknown>>();

export function runInBackground(task: () => Promise<unknown>) {
  const p = task()
    .catch((err) => console.error('[notify] background task failed:', err))
    .finally(() => inflight.delete(p));
  inflight.add(p);
}

/** Waits for queued notification work (tests, graceful shutdown). */
export async function settleBackground() {
  while (inflight.size) await Promise.all([...inflight]);
}

// ── Deep links (handled by the app's linking config) ─────────────────
export function deepLink(n: Pick<INotification, 'seriesId' | 'episodeId' | 'contentType'>): string {
  if (n.episodeId) return `fap://${n.contentType === 'video' ? 'watch' : 'read'}/${n.episodeId}`;
  if (n.seriesId) return `fap://series/${n.seriesId}`;
  return 'fap://home';
}

function pushMessage(n: NotificationDoc): PushMessage {
  const data: Record<string, string> = { notificationId: String(n._id), type: n.type, url: deepLink(n) };
  if (n.seriesId) data.seriesId = String(n.seriesId);
  if (n.episodeId) data.episodeId = String(n.episodeId);
  if (n.contentType) data.contentType = n.contentType;
  return { title: n.title, body: n.body, data };
}

const TOKEN_BATCH_USERS = 1000;

/** Collects device tokens of matching users in batches and sends the push. */
async function deliver(n: NotificationDoc, userFilter: Record<string, unknown>) {
  const filter = { ...userFilter, isBanned: false, 'fcmTokens.0': { $exists: true } };
  let sent = 0;
  let failed = 0;
  let lastId: Types.ObjectId | undefined;
  for (;;) {
    const users = await User.find(lastId ? { $and: [filter, { _id: { $gt: lastId } }] } : filter)
      .sort({ _id: 1 })
      .limit(TOKEN_BATCH_USERS)
      .select('+fcmTokens')
      .lean();
    if (!users.length) break;
    lastId = users[users.length - 1]._id;
    const r = await sendPush(
      users.flatMap((u) => u.fcmTokens ?? []),
      pushMessage(n),
    );
    sent += r.sent;
    failed += r.failed;
    if (users.length < TOKEN_BATCH_USERS) break;
  }
  await Notification.updateOne({ _id: n._id }, { $set: { sentCount: sent, failedCount: failed } });
}

/** Announces a newly published episode (once). Call after the episode is published. */
export async function announceEpisode(episodeId: Types.ObjectId | string): Promise<NotificationDoc | null> {
  // Claim the episode atomically so two publishers (API + scheduler) never notify twice.
  const episode = await Episode.findOneAndUpdate(
    { _id: episodeId, publishStatus: 'published', notifiedAt: { $exists: false } },
    { $set: { notifiedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!episode) return null;
  const series = await Series.findById(episode.seriesId).lean();
  // Hidden series: announced as a whole when it goes public (announceSeries).
  if (!series?.isPublished) return null;

  if (!series.announcedAt) return announceSeries(series._id);

  const kind = episode.contentType === 'video' ? 'video' : 'episode';
  const n = await Notification.create({
    type: 'new_episode',
    audience: 'favorites',
    title: series.title,
    body: `New ${kind}: Ep ${episode.number} · ${episode.title}`,
    seriesId: series._id,
    episodeId: episode._id,
    contentType: episode.contentType,
  });
  const fans = await Favorite.find({ seriesId: series._id }).distinct('userId');
  if (fans.length)
    await deliver(n, {
      _id: { $in: fans },
      'settings.notifications.newEpisodes': { $ne: false },
      ...(series.isMature ? matureAudienceFilter() : {}),
    });
  return n;
}

/** "New series" announcement, once, when a public series has its first published episode. */
export async function announceSeries(seriesId: Types.ObjectId | string): Promise<NotificationDoc | null> {
  const hasEpisode = await Episode.exists({ seriesId, publishStatus: 'published' });
  if (!hasEpisode) return null;
  const series = await Series.findOneAndUpdate(
    { _id: seriesId, isPublished: true, announcedAt: { $exists: false } },
    { $set: { announcedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!series) return null;
  // Episodes already out are covered by this announcement.
  await Episode.updateMany(
    { seriesId, publishStatus: 'published', notifiedAt: { $exists: false } },
    { $set: { notifiedAt: new Date() } },
  );
  const n = await Notification.create({
    type: 'new_series',
    audience: 'all',
    title: `New series: ${series.title}`,
    body: series.description ? series.description.slice(0, 140) : 'Start reading now.',
    seriesId: series._id,
  });
  await deliver(n, {
    'settings.notifications.newSeries': { $ne: false },
    ...(series.isMature ? matureAudienceFilter() : {}),
  });
  return n;
}

/** Admin broadcast to every reader (inbox) and every device with push enabled. */
export async function broadcast(input: {
  title: string;
  body: string;
  seriesId?: string;
  episodeId?: string;
  createdBy?: string;
}): Promise<NotificationDoc> {
  let contentType: INotification['contentType'];
  let seriesId = input.seriesId;
  if (input.episodeId) {
    const ep = await Episode.findById(input.episodeId).select('seriesId contentType').lean();
    contentType = ep?.contentType;
    seriesId ??= ep ? String(ep.seriesId) : undefined;
  }
  const n = await Notification.create({
    type: 'broadcast',
    audience: 'all',
    title: input.title,
    body: input.body,
    seriesId,
    episodeId: input.episodeId,
    contentType,
    createdBy: input.createdBy && Types.ObjectId.isValid(input.createdBy) ? input.createdBy : undefined,
  });
  const mature = seriesId ? !!(await Series.exists({ _id: seriesId, isMature: true })) : false;
  runInBackground(() => deliver(n, mature ? matureAudienceFilter() : {}));
  return n;
}
