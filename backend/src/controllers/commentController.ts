/** Episode comments (one level of replies), deleting and reporting. */
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env';
import { Comment, type IComment } from '../models/Comment';
import { Episode, VISIBLE_EPISODE } from '../models/Episode';
import { Report, REPORT_REASONS } from '../models/Report';
import { User } from '../models/User';
import { assertSeriesAllowedById } from '../services/matureContent';
import { bumpDaily, markActive } from '../services/stats';
import { AppError } from '../utils/AppError';
import { cleanText, maskProfanity } from '../utils/profanity';
import { ok } from '../utils/response';
import { assertObjectId, paginationSchema, parse } from '../utils/validate';

const listSchema = paginationSchema.extend({ parentId: z.string().optional() });
const createSchema = z.object({
  text: z.string().max(2000),
  parentId: z.string().optional(),
});
const reportSchema = z.object({ reason: z.enum(REPORT_REASONS), note: z.string().trim().max(500).optional() });

type LeanComment = IComment & { _id: Types.ObjectId };

/** Shape returned to the app. `user` is null for deleted accounts. */
export async function serializeComments(list: LeanComment[], viewerId?: string, isAdmin = false) {
  const users = await User.find({
    _id: { $in: [...new Set(list.filter((c) => c.userId).map((c) => String(c.userId)))] },
  })
    .select('name')
    .lean();
  const names = new Map(users.map((u) => [String(u._id), u.name]));
  return list.map((c) => ({
    id: String(c._id),
    episodeId: String(c.episodeId),
    parentId: c.parentId ? String(c.parentId) : null,
    text: c.deletedAt ? '' : c.text,
    user: c.userId && names.has(String(c.userId)) ? { id: String(c.userId), name: names.get(String(c.userId))! } : null,
    /** "Comment deleted" placeholder: shown only to keep its replies in place. */
    deleted: !!c.deletedAt,
    replyCount: c.replyCount,
    createdAt: c.createdAt,
    isMine: !!viewerId && !!c.userId && String(c.userId) === viewerId,
    canDelete: !c.deletedAt && (isAdmin || (!!viewerId && !!c.userId && String(c.userId) === viewerId)),
    ...(isAdmin ? { isHidden: c.isHidden, reportCount: c.reportCount } : {}),
  }));
}

async function viewer(req: Request) {
  const id = req.user?.id;
  if (!id || !Types.ObjectId.isValid(id)) return { id: undefined, blocked: [] as Types.ObjectId[], isAdmin: false };
  const me = await User.findById(id).select('blockedUserIds').lean();
  return { id, blocked: me?.blockedUserIds ?? [], isAdmin: req.user!.role === 'admin' };
}

/** GET /episodes/:id/comments?parentId= — top-level newest first, or a thread's replies oldest first. */
export async function list(req: Request, res: Response) {
  const episodeId = assertObjectId(String(req.params.id), 'Episode');
  const q = parse(listSchema, req.query);
  const ep = await Episode.findOne({ _id: episodeId, ...VISIBLE_EPISODE })
    .select('seriesId')
    .lean();
  if (!ep) throw AppError.notFound('Episode not found');
  await assertSeriesAllowedById(req, ep.seriesId);
  const v = await viewer(req);

  const filter: Record<string, unknown> = {
    episodeId,
    parentId: q.parentId ? assertObjectId(q.parentId, 'Comment') : { $exists: false },
    isHidden: false,
  };
  if (v.blocked.length) filter.userId = { $nin: v.blocked };

  const [items, total] = await Promise.all([
    Comment.find(filter)
      .sort({ createdAt: q.parentId ? 1 : -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Comment.countDocuments(filter),
  ]);
  if (!q.parentId && v.blocked.length) await discountBlockedReplies(items, v.blocked);
  return ok(res, await serializeComments(items, v.id, v.isAdmin), {
    pagination: { page: q.page, limit: q.limit, total },
  });
}

/** Reply counts shown to a viewer leave out replies by people they blocked (those aren't listed either). */
async function discountBlockedReplies(items: LeanComment[], blocked: Types.ObjectId[]) {
  const withReplies = items.filter((c) => c.replyCount > 0).map((c) => c._id);
  if (!withReplies.length) return;
  const rows = await Comment.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { parentId: { $in: withReplies }, isHidden: false, userId: { $in: blocked } } },
    { $group: { _id: '$parentId', n: { $sum: 1 } } },
  ]);
  const hidden = new Map(rows.map((r) => [String(r._id), r.n]));
  for (const c of items) c.replyCount = Math.max(0, c.replyCount - (hidden.get(String(c._id)) ?? 0));
}

export async function create(req: Request, res: Response) {
  const episodeId = assertObjectId(String(req.params.id), 'Episode');
  const body = parse(createSchema, req.body);
  const text = maskProfanity(cleanText(body.text));
  if (!text) throw AppError.badRequest('Write something first');
  if (text.length > 1000) throw AppError.badRequest('Comments can be up to 1000 characters');

  const episode = await Episode.findOne({ _id: episodeId, ...VISIBLE_EPISODE })
    .select('seriesId')
    .lean();
  if (!episode) throw AppError.notFound('Episode not found');
  await assertSeriesAllowedById(req, episode.seriesId);

  let parentId: Types.ObjectId | undefined;
  if (body.parentId) {
    const parent = await Comment.findOne({ _id: assertObjectId(body.parentId, 'Comment'), episodeId }).lean();
    if (!parent || parent.isHidden) throw AppError.notFound('Comment not found');
    // Replying to a reply joins the same thread.
    parentId = parent.parentId ?? parent._id;
  }

  const comment = await Comment.create({
    episodeId,
    seriesId: episode.seriesId,
    userId: req.user!.id,
    parentId,
    text,
  });
  await Promise.all([
    Episode.updateOne({ _id: episodeId }, { $inc: { commentCount: 1 } }, { timestamps: false }),
    parentId ? Comment.updateOne({ _id: parentId }, { $inc: { replyCount: 1 } }, { timestamps: false }) : null,
  ]);
  void bumpDaily('comments');
  void markActive(req.user!.id);
  const [data] = await serializeComments([comment.toObject()], req.user!.id, req.user!.role === 'admin');
  return ok(res, data, { status: 201 });
}

/** Removes a comment (and its replies), fixing the counters. Shared with the admin panel. */
export async function deleteComment(comment: LeanComment) {
  const replies = comment.parentId ? [] : await Comment.find({ parentId: comment._id }).select('_id isHidden').lean();
  const ids = [comment._id, ...replies.map((r) => r._id)];
  const visibleRemoved = [comment, ...replies].filter((c) => !c.isHidden).length;
  await Comment.deleteMany({ _id: { $in: ids } });
  await Report.updateMany(
    { commentId: { $in: ids }, status: 'open' },
    { $set: { status: 'resolved', action: 'deleted', resolvedAt: new Date() } },
  );
  if (visibleRemoved) {
    await Episode.updateOne(
      { _id: comment.episodeId },
      { $inc: { commentCount: -visibleRemoved } },
      { timestamps: false },
    );
  }
  if (comment.parentId && !comment.isHidden) {
    await Comment.updateOne({ _id: comment.parentId }, { $inc: { replyCount: -1 } }, { timestamps: false });
  }
  // A "Comment deleted" placeholder goes away with its last reply.
  if (comment.parentId && !(await Comment.exists({ parentId: comment.parentId }))) {
    await Comment.deleteOne({ _id: comment.parentId, deletedAt: { $exists: true } });
  }
}

export async function remove(req: Request, res: Response) {
  const comment = await Comment.findById(assertObjectId(String(req.params.id), 'Comment')).lean();
  if (!comment) throw AppError.notFound('Comment not found');
  if (String(comment.userId) !== req.user!.id && req.user!.role !== 'admin') {
    throw AppError.forbidden('You can only delete your own comments');
  }
  await deleteComment(comment);
  return ok(res, null, { message: 'Comment deleted' });
}

/** Hides / shows a comment and keeps the visible counters right. Shared with the admin panel. */
export async function setHidden(comment: LeanComment, hidden: boolean, reason?: 'reports' | 'admin') {
  if (comment.isHidden === hidden) return;
  await Comment.updateOne(
    { _id: comment._id },
    hidden
      ? { $set: { isHidden: true, hiddenReason: reason } }
      : { $set: { isHidden: false }, $unset: { hiddenReason: '' } },
  );
  const d = hidden ? -1 : 1;
  await Episode.updateOne({ _id: comment.episodeId }, { $inc: { commentCount: d } }, { timestamps: false });
  if (comment.parentId)
    await Comment.updateOne({ _id: comment.parentId }, { $inc: { replyCount: d } }, { timestamps: false });
}

/** POST /comments/:id/report — one report per reader; enough reports hide the comment until reviewed. */
export async function report(req: Request, res: Response) {
  const { reason, note } = parse(reportSchema, req.body);
  const comment = await Comment.findById(assertObjectId(String(req.params.id), 'Comment')).lean();
  if (!comment || comment.deletedAt) throw AppError.notFound('Comment not found');
  if (String(comment.userId) === req.user!.id) throw AppError.badRequest("You can't report your own comment");

  await Report.updateOne(
    { reporterId: req.user!.id, commentId: comment._id },
    { $set: { reason, note, status: 'open' }, $unset: { action: '', resolvedAt: '' } },
    { upsert: true },
  );
  const reportCount = await Report.countDocuments({ commentId: comment._id, status: 'open' });
  await Comment.updateOne({ _id: comment._id }, { $set: { reportCount } }, { timestamps: false });
  if (reportCount >= env.COMMENT_AUTO_HIDE_REPORTS) await setHidden(comment, true, 'reports');
  return ok(res, { reported: true }, { message: 'Thanks, a moderator will review it.' });
}
