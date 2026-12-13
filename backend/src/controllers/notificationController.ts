/** Device push tokens, the in-app notifications inbox and admin broadcasts. */
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Favorite } from '../models/Favorite';
import { Notification, type INotification } from '../models/Notification';
import { Series } from '../models/Series';
import { User } from '../models/User';
import { publicUrl } from '../services/storage';
import { broadcast as sendBroadcast, deepLink } from '../services/notify';
import { pushConfigured } from '../services/push';
import { ok } from '../utils/response';
import { baseUrlOf } from '../utils/serializers';
import { assertObjectId, paginationSchema, parse } from '../utils/validate';
import { matureSeriesExclusion } from '../services/matureContent';

const MAX_DEVICES = 10;
const INBOX_LIMIT = 50;
/** Readers also see what was announced shortly before they joined. */
const BACKFILL_MS = 14 * 24 * 3600 * 1000;
const GUEST_WINDOW_MS = 30 * 24 * 3600 * 1000;

const tokenSchema = z.object({ token: z.string().trim().min(10).max(4096) });

/** POST /me/fcm-token — registers this device for push (moves it off any other account). */
export async function addToken(req: Request, res: Response) {
  const { token } = parse(tokenSchema, req.body);
  await User.updateMany({ _id: { $ne: req.user!.id }, fcmTokens: token }, { $pull: { fcmTokens: token } });
  await User.updateOne({ _id: req.user!.id }, { $pull: { fcmTokens: token } });
  await User.updateOne({ _id: req.user!.id }, { $push: { fcmTokens: { $each: [token], $slice: -MAX_DEVICES } } });
  return ok(res, { registered: true, pushEnabled: pushConfigured() });
}

/** DELETE /me/fcm-token — call before signing out. */
export async function removeToken(req: Request, res: Response) {
  const { token } = parse(tokenSchema, req.body);
  await User.updateOne({ _id: req.user!.id }, { $pull: { fcmTokens: token } });
  return ok(res, { registered: false });
}

async function serialize(list: (INotification & { _id: Types.ObjectId })[], base: string, readAt?: Date) {
  const series = await Series.find({ _id: { $in: list.map((n) => n.seriesId).filter(Boolean) } })
    .select('coverKey isMature')
    .lean();
  const covers = new Map(
    await Promise.all(series.map(async (s) => [String(s._id), await publicUrl(s.coverKey, base)] as const)),
  );
  const mature = new Set(series.filter((s) => s.isMature).map((s) => String(s._id)));
  return list.map((n) => ({
    id: String(n._id),
    type: n.type,
    title: n.title,
    body: n.body,
    seriesId: n.seriesId ? String(n.seriesId) : null,
    episodeId: n.episodeId ? String(n.episodeId) : null,
    contentType: n.contentType ?? null,
    imageUrl: n.seriesId ? (covers.get(String(n.seriesId)) ?? null) : null,
    /** The image is a mature series' cover (the app blurs it until the reader confirms). */
    isMature: n.seriesId ? mature.has(String(n.seriesId)) : false,
    url: deepLink(n),
    createdAt: n.createdAt,
    read: readAt ? n.createdAt <= readAt : false,
  }));
}

/** GET /notifications — guests: announcements for everyone; readers: plus their favorites' episodes. */
export async function inbox(req: Request, res: Response) {
  const userId = req.user?.id && Types.ObjectId.isValid(req.user.id) ? req.user.id : undefined;
  let filter: Record<string, unknown>;
  let readAt: Date | undefined;
  if (userId) {
    const [user, favs] = await Promise.all([
      User.findById(userId).select('createdAt notificationsReadAt').lean(),
      Favorite.find({ userId }).distinct('seriesId'),
    ]);
    readAt = user?.notificationsReadAt;
    filter = {
      $or: [{ audience: 'all' }, { audience: 'favorites', seriesId: { $in: favs } }],
      createdAt: { $gte: new Date((user?.createdAt ?? new Date()).getTime() - BACKFILL_MS) },
    };
  } else {
    filter = { audience: 'all', createdAt: { $gte: new Date(Date.now() - GUEST_WINDOW_MS) } };
  }
  Object.assign(filter, await matureSeriesExclusion(req));
  const list = await Notification.find(filter).sort({ createdAt: -1 }).limit(INBOX_LIMIT).lean();
  const items = await serialize(list, baseUrlOf(req), readAt);
  return ok(res, { items, unread: userId ? items.filter((i) => !i.read).length : 0 });
}

/** POST /notifications/read — marks everything up to now as read. */
export async function markRead(req: Request, res: Response) {
  await User.updateOne({ _id: req.user!.id }, { $set: { notificationsReadAt: new Date() } });
  return ok(res, { unread: 0 });
}

// ── Admin ─────────────────────────────────────────────────────────────
const broadcastSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().max(500).default(''),
  seriesId: z.string().optional(),
  episodeId: z.string().optional(),
});

export async function adminBroadcast(req: Request, res: Response) {
  const body = parse(broadcastSchema, req.body);
  if (body.seriesId) assertObjectId(body.seriesId, 'Series');
  if (body.episodeId) assertObjectId(body.episodeId, 'Episode');
  const n = await sendBroadcast({ ...body, createdBy: req.user!.id });
  const [data] = await serialize([n.toObject()], baseUrlOf(req));
  return ok(res, { ...data, pushEnabled: pushConfigured() }, { status: 201, message: 'Notification sent' });
}

export async function adminList(req: Request, res: Response) {
  const q = parse(paginationSchema, req.query);
  const [list, total] = await Promise.all([
    Notification.find()
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Notification.countDocuments(),
  ]);
  const items = await serialize(list, baseUrlOf(req));
  const data = items.map((it, i) => ({ ...it, sentCount: list[i].sentCount, failedCount: list[i].failedCount }));
  return ok(res, data, { pagination: { page: q.page, limit: q.limit, total } });
}

export async function pushStatus(_req: Request, res: Response) {
  const devices = await User.aggregate<{ n: number }>([
    { $project: { n: { $size: { $ifNull: ['$fcmTokens', []] } } } },
    { $group: { _id: null, n: { $sum: '$n' } } },
  ]);
  return ok(res, { pushEnabled: pushConfigured(), devices: devices[0]?.n ?? 0 });
}
