/** Likes, ratings and blocking other readers. */
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Episode, VISIBLE_EPISODE } from '../models/Episode';
import { Like } from '../models/Like';
import { Rating } from '../models/Rating';
import { Series } from '../models/Series';
import { User } from '../models/User';
import { assertSeriesAllowedById } from '../services/matureContent';
import { bumpDaily, markActive } from '../services/stats';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';
import { assertObjectId, parse } from '../utils/validate';

async function visibleEpisode(req: Request) {
  const ep = await Episode.findOne({ _id: assertObjectId(String(req.params.id), 'Episode'), ...VISIBLE_EPISODE })
    .select('_id seriesId likes ratingAvg ratingCount commentCount')
    .lean();
  if (!ep) throw AppError.notFound('Episode not found');
  await assertSeriesAllowedById(req, ep.seriesId);
  return ep;
}

/** Engagement block for GET /episodes/:id. */
export async function engagementFor(
  userId: string | undefined,
  ep: { _id: Types.ObjectId; likes?: number; ratingAvg?: number; ratingCount?: number; commentCount?: number },
) {
  const signedIn = !!userId && Types.ObjectId.isValid(userId);
  const [liked, rating] = signedIn
    ? await Promise.all([
        Like.exists({ userId, episodeId: ep._id }),
        Rating.findOne({ userId, episodeId: ep._id }).select('value').lean(),
      ])
    : [null, null];
  return {
    likes: ep.likes ?? 0,
    liked: !!liked,
    ratingAvg: Math.round((ep.ratingAvg ?? 0) * 10) / 10,
    ratingCount: ep.ratingCount ?? 0,
    myRating: rating?.value ?? null,
    commentCount: ep.commentCount ?? 0,
  };
}

export async function like(req: Request, res: Response) {
  const ep = await visibleEpisode(req);
  const r = await Like.updateOne(
    { userId: req.user!.id, episodeId: ep._id },
    { $setOnInsert: { userId: req.user!.id, episodeId: ep._id } },
    { upsert: true },
  );
  let likes = ep.likes ?? 0;
  if (r.upsertedCount) {
    const updated = await Episode.findByIdAndUpdate(
      ep._id,
      { $inc: { likes: 1 } },
      { returnDocument: 'after', timestamps: false },
    );
    likes = updated?.likes ?? likes + 1;
    void bumpDaily('likes');
    void markActive(req.user!.id);
  }
  return ok(res, { liked: true, likes });
}

export async function unlike(req: Request, res: Response) {
  const ep = await visibleEpisode(req);
  const r = await Like.deleteOne({ userId: req.user!.id, episodeId: ep._id });
  let likes = ep.likes ?? 0;
  if (r.deletedCount) {
    const updated = await Episode.findOneAndUpdate(
      { _id: ep._id, likes: { $gt: 0 } },
      { $inc: { likes: -1 } },
      { returnDocument: 'after', timestamps: false },
    );
    likes = updated?.likes ?? 0;
  }
  return ok(res, { liked: false, likes });
}

/** Recomputes the average for an episode and its series from the Rating collection. */
export async function refreshRatings(episodeId: Types.ObjectId, seriesId: Types.ObjectId) {
  const avg = async (match: Record<string, unknown>) => {
    const [r] = await Rating.aggregate<{ avg: number; count: number }>([
      { $match: match },
      { $group: { _id: null, avg: { $avg: '$value' }, count: { $sum: 1 } } },
    ]);
    return { ratingAvg: r?.avg ?? 0, ratingCount: r?.count ?? 0 };
  };
  const [e, s] = await Promise.all([avg({ episodeId }), avg({ seriesId })]);
  await Promise.all([
    Episode.updateOne({ _id: episodeId }, { $set: e }, { timestamps: false }),
    Series.updateOne({ _id: seriesId }, { $set: s }, { timestamps: false }),
  ]);
  return e;
}

export async function rate(req: Request, res: Response) {
  const { value } = parse(z.object({ value: z.number().int().min(1).max(5) }), req.body);
  const ep = await visibleEpisode(req);
  await Rating.updateOne(
    { userId: req.user!.id, episodeId: ep._id },
    { $set: { value, seriesId: ep.seriesId } },
    { upsert: true },
  );
  const r = await refreshRatings(ep._id, ep.seriesId);
  void markActive(req.user!.id);
  return ok(res, { myRating: value, ratingAvg: Math.round(r.ratingAvg * 10) / 10, ratingCount: r.ratingCount });
}

export async function unrate(req: Request, res: Response) {
  const ep = await visibleEpisode(req);
  await Rating.deleteOne({ userId: req.user!.id, episodeId: ep._id });
  const r = await refreshRatings(ep._id, ep.seriesId);
  return ok(res, { myRating: null, ratingAvg: Math.round(r.ratingAvg * 10) / 10, ratingCount: r.ratingCount });
}

// ── Blocking (Play Store: users must be able to block others) ────────
export async function block(req: Request, res: Response) {
  const otherId = assertObjectId(String(req.params.id), 'User');
  if (otherId === req.user!.id) throw AppError.badRequest("You can't block yourself");
  if (!(await User.exists({ _id: otherId }))) throw AppError.notFound('User not found');
  await User.updateOne({ _id: req.user!.id }, { $addToSet: { blockedUserIds: new Types.ObjectId(otherId) } });
  return ok(res, { userId: otherId, blocked: true });
}

export async function unblock(req: Request, res: Response) {
  const otherId = assertObjectId(String(req.params.id), 'User');
  await User.updateOne({ _id: req.user!.id }, { $pull: { blockedUserIds: new Types.ObjectId(otherId) } });
  return ok(res, { userId: otherId, blocked: false });
}

export async function listBlocked(req: Request, res: Response) {
  const me = await User.findById(req.user!.id).select('blockedUserIds').lean();
  const users = await User.find({ _id: { $in: me?.blockedUserIds ?? [] } })
    .select('name')
    .lean();
  return ok(
    res,
    users.map((u) => ({ id: String(u._id), name: u.name })),
  );
}
