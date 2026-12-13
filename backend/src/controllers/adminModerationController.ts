/** Admin: reported comments, browsing/hiding/deleting comments, and readers (ban). */
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Comment } from '../models/Comment';
import { Episode } from '../models/Episode';
import { Report } from '../models/Report';
import { Series } from '../models/Series';
import { User } from '../models/User';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';
import { assertObjectId, paginationSchema, parse } from '../utils/validate';
import { deleteAccount } from '../services/accountDeletion';
import { deleteComment, serializeComments, setHidden } from './commentController';
import { ageOf, dateOfBirthSchema, toIsoDate } from '../utils/age';

type CommentLike = { _id: Types.ObjectId; episodeId: Types.ObjectId; seriesId: Types.ObjectId };

/** Adds where each comment was posted (series title, episode number/type). */
async function withContext<T extends { episodeId: string }>(items: T[], raw: CommentLike[]) {
  const [episodes, series] = await Promise.all([
    Episode.find({ _id: { $in: raw.map((c) => c.episodeId) } })
      .select('number title contentType')
      .lean(),
    Series.find({ _id: { $in: raw.map((c) => c.seriesId) } })
      .select('title')
      .lean(),
  ]);
  const ep = new Map(episodes.map((e) => [String(e._id), e]));
  const se = new Map(series.map((s) => [String(s._id), s]));
  return items.map((item, i) => {
    const e = ep.get(item.episodeId);
    return {
      ...item,
      seriesId: String(raw[i].seriesId),
      seriesTitle: se.get(String(raw[i].seriesId))?.title ?? '(deleted series)',
      episode: e ? { number: e.number, title: e.title, contentType: e.contentType } : null,
    };
  });
}

/** GET /admin/reports?status=open — reported comments, most reported first, with their reports. */
export async function reports(req: Request, res: Response) {
  const q = parse(
    paginationSchema.extend({ status: z.enum(['open', 'resolved', 'dismissed']).default('open') }),
    req.query,
  );
  const groups = await Report.aggregate<{ _id: Types.ObjectId; count: number; latest: Date }>([
    { $match: { status: q.status } },
    { $group: { _id: '$commentId', count: { $sum: 1 }, latest: { $max: '$createdAt' } } },
    { $sort: q.status === 'open' ? { count: -1, latest: -1 } : { latest: -1 } },
    { $facet: { page: [{ $skip: (q.page - 1) * q.limit }, { $limit: q.limit }], total: [{ $count: 'n' }] } },
  ]).then(
    (r) => r[0] as unknown as { page: { _id: Types.ObjectId; count: number; latest: Date }[]; total: { n: number }[] },
  );

  const ids = groups.page.map((g) => g._id);
  const [comments, reportRows] = await Promise.all([
    Comment.find({ _id: { $in: ids } }).lean(),
    Report.find({ commentId: { $in: ids }, status: q.status })
      .sort({ createdAt: -1 })
      .lean(),
  ]);
  const reporters = await User.find({ _id: { $in: reportRows.map((r) => r.reporterId) } })
    .select('name')
    .lean();
  const reporterName = new Map(reporters.map((u) => [String(u._id), u.name]));
  const byId = new Map(comments.map((c) => [String(c._id), c]));
  const present = ids.map((id) => byId.get(String(id))).filter((c): c is NonNullable<typeof c> => !!c);
  const serialized = await withContext(await serializeComments(present, undefined, true), present);
  const authors = await User.find({ _id: { $in: present.map((c) => c.userId) } })
    .select('isBanned')
    .lean();
  const banned = new Set(authors.filter((u) => u.isBanned).map((u) => String(u._id)));

  const data = serialized.map((c) => ({
    comment: { ...c, authorBanned: c.user ? banned.has(c.user.id) : false },
    reports: reportRows
      .filter((r) => String(r.commentId) === c.id)
      .map((r) => ({
        id: String(r._id),
        reason: r.reason,
        note: r.note ?? null,
        reporter: reporterName.get(String(r.reporterId)) ?? '(deleted user)',
        createdAt: r.createdAt,
        action: r.action ?? null,
      })),
  }));
  return ok(res, data, { pagination: { page: q.page, limit: q.limit, total: groups.total[0]?.n ?? 0 } });
}

const resolveSchema = z.object({
  action: z.enum(['dismiss', 'hide', 'delete']),
  banAuthor: z.boolean().default(false),
});

/** POST /admin/reports/:commentId/resolve — dismiss (keep + unhide), hide, or delete; optionally ban the author. */
export async function resolve(req: Request, res: Response) {
  const { action, banAuthor } = parse(resolveSchema, req.body);
  const comment = await Comment.findById(assertObjectId(String(req.params.commentId), 'Comment')).lean();
  if (!comment) throw AppError.notFound('Comment not found');

  if (action === 'delete') await deleteComment(comment);
  else await setHidden(comment, action === 'hide', 'admin');

  await Report.updateMany(
    { commentId: comment._id, status: 'open' },
    {
      $set: {
        status: action === 'dismiss' ? 'dismissed' : 'resolved',
        action: action === 'dismiss' ? 'dismissed' : action === 'hide' ? 'hidden' : 'deleted',
        resolvedAt: new Date(),
      },
    },
  );
  if (action !== 'delete')
    await Comment.updateOne({ _id: comment._id }, { $set: { reportCount: 0 } }, { timestamps: false });
  if (banAuthor && comment.userId) await setBanned(String(comment.userId), true);
  return ok(res, { action, banAuthor }, { message: 'Report handled' });
}

/** GET /admin/comments?episodeId=&userId=&hidden=&search= — newest first. */
export async function comments(req: Request, res: Response) {
  const q = parse(
    paginationSchema.extend({
      episodeId: z.string().optional(),
      userId: z.string().optional(),
      hidden: z.enum(['true', 'false']).optional(),
      search: z.string().trim().max(100).optional(),
    }),
    req.query,
  );
  const filter: Record<string, unknown> = { deletedAt: { $exists: false } };
  if (q.episodeId) filter.episodeId = assertObjectId(q.episodeId, 'Episode');
  if (q.userId) filter.userId = assertObjectId(q.userId, 'User');
  if (q.hidden) filter.isHidden = q.hidden === 'true';
  if (q.search) filter.text = { $regex: q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const [list, total] = await Promise.all([
    Comment.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Comment.countDocuments(filter),
  ]);
  const data = await withContext(await serializeComments(list, undefined, true), list);
  return ok(res, data, { pagination: { page: q.page, limit: q.limit, total } });
}

export async function updateComment(req: Request, res: Response) {
  const { isHidden } = parse(z.object({ isHidden: z.boolean() }), req.body);
  const comment = await Comment.findById(assertObjectId(String(req.params.id), 'Comment')).lean();
  if (!comment) throw AppError.notFound('Comment not found');
  await setHidden(comment, isHidden, 'admin');
  return ok(res, { id: String(comment._id), isHidden });
}

export async function removeComment(req: Request, res: Response) {
  const comment = await Comment.findById(assertObjectId(String(req.params.id), 'Comment')).lean();
  if (!comment) throw AppError.notFound('Comment not found');
  await deleteComment(comment);
  return ok(res, null, { message: 'Comment deleted' });
}

// ── Readers ───────────────────────────────────────────────────────────
async function setBanned(userId: string, banned: boolean) {
  const user = await User.findById(userId).select('role');
  if (!user) throw AppError.notFound('User not found');
  if (user.role === 'admin') throw AppError.badRequest("Admins can't be banned");
  // Banning also signs the reader out everywhere and stops push to their devices.
  await User.updateOne(
    { _id: userId },
    banned ? { $set: { isBanned: true, refreshTokens: [], fcmTokens: [] } } : { $set: { isBanned: false } },
  );
}

/** GET /admin/users?search=&banned= */
export async function users(req: Request, res: Response) {
  const q = parse(
    paginationSchema.extend({
      search: z.string().trim().max(100).optional(),
      banned: z.enum(['true', 'false']).optional(),
    }),
    req.query,
  );
  const filter: Record<string, unknown> = {};
  if (q.search) {
    const rx = { $regex: q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    filter.$or = [{ name: rx }, { email: rx }];
  }
  if (q.banned) filter.isBanned = q.banned === 'true';
  const [list, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    User.countDocuments(filter),
  ]);
  const ids = list.map((u) => u._id);
  const commentCounts = await Comment.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { userId: { $in: ids } } },
    { $group: { _id: '$userId', n: { $sum: 1 } } },
  ]);
  const counts = new Map(commentCounts.map((c) => [String(c._id), c.n]));
  const data = list.map((u) => ({
    id: String(u._id),
    name: u.name,
    email: u.email,
    role: u.role,
    isBanned: u.isBanned,
    dateOfBirth: toIsoDate(u.dateOfBirth),
    age: u.dateOfBirth ? ageOf(u.dateOfBirth) : null,
    showMature: u.settings?.showMature ?? false,
    createdAt: u.createdAt,
    lastActiveAt: u.lastActiveAt ?? null,
    comments: counts.get(String(u._id)) ?? 0,
  }));
  return ok(res, data, { pagination: { page: q.page, limit: q.limit, total } });
}

export async function ban(req: Request, res: Response) {
  const { banned } = parse(z.object({ banned: z.boolean() }), req.body);
  const id = assertObjectId(String(req.params.id), 'User');
  await setBanned(id, banned);
  return ok(res, { id, isBanned: banned }, { message: banned ? 'User banned' : 'User unbanned' });
}

/**
 * DELETE /api/admin/users/:id — deletes a reader's account and data, exactly like "Delete account" in
 * the app. For readers who ask by email (e.g. after uninstalling). Signed-in admins only, not the
 * ingest key; admin accounts can't be deleted here.
 */
/**
 * PATCH /admin/users/:id/date-of-birth {dateOfBirth: 'YYYY-MM-DD' | null} — corrects a reader's date of birth
 * (readers can only add it once). null removes it, so they're asked again before seeing mature content.
 */
export async function setDateOfBirth(req: Request, res: Response) {
  const id = assertObjectId(String(req.params.id), 'User');
  const { dateOfBirth } = parse(z.object({ dateOfBirth: dateOfBirthSchema.nullable() }), req.body);
  const user = await User.findByIdAndUpdate(
    id,
    dateOfBirth ? { $set: { dateOfBirth } } : { $unset: { dateOfBirth: '' } },
    { returnDocument: 'after' },
  ).lean();
  if (!user) throw AppError.notFound('User not found');
  return ok(
    res,
    { id, dateOfBirth: toIsoDate(user.dateOfBirth), age: user.dateOfBirth ? ageOf(user.dateOfBirth) : null },
    { message: 'Date of birth saved' },
  );
}

export async function removeUser(req: Request, res: Response) {
  if (req.user?.via === 'ingest-key') throw AppError.forbidden('Sign in as an admin to delete accounts');
  const id = assertObjectId(String(req.params.id), 'User');
  const user = await User.findById(id).select('role').lean();
  if (!user) throw AppError.notFound('User not found');
  if (user.role === 'admin') throw AppError.forbidden("Admin accounts can't be deleted here");
  await deleteAccount(id);
  return ok(res, { id }, { message: 'Account deleted' });
}
