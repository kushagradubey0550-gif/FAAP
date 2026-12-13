/**
 * Reader accounts: reading / watching progress, "Continue", history.
 * Devices keep their own copy and sync it: every write carries a time, and the newest wins.
 */
import type { Request, Response } from 'express';
import { Types, type QueryFilter } from 'mongoose';
import { z } from 'zod';
import { CONTENT_TYPES, Episode, VISIBLE_EPISODE, type IEpisode } from '../models/Episode';
import { Progress, type IProgress } from '../models/Progress';
import { Series } from '../models/Series';
import { bumpDaily, markActive } from '../services/stats';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';
import { baseUrlOf } from '../utils/serializers';
import { publicUrl } from '../services/storage';
import { assertObjectId, paginationSchema, parse } from '../utils/validate';
import { canSeeMature } from '../services/matureContent';

/** A video counts as watched from this fraction on (same rule as the app). */
const WATCHED_FRACTION = 0.95;
const MAX_SYNC_ITEMS = 500;
const MAX_LIST = 300;

const fieldsSchema = z.object({
  lastPage: z.number().int().min(0).optional(),
  totalPages: z.number().int().min(0).optional(),
  lastPositionSec: z.number().min(0).optional(),
  /** Alias of lastPositionSec (wording used in the addendum). */
  lastPosition: z.number().min(0).optional(),
  durationSec: z.number().min(0).optional(),
  completed: z.boolean().optional(),
});
type Fields = z.infer<typeof fieldsSchema>;

const syncSchema = z.object({
  items: z
    .array(
      fieldsSchema.extend({
        episodeId: z.string(),
        /** When the device recorded it (ISO string or epoch ms). */
        updatedAt: z.union([z.string().datetime(), z.number().int().positive()]),
      }),
    )
    .max(MAX_SYNC_ITEMS)
    .default([]),
  /** Only return server entries changed after this time (the previous sync's serverTime). */
  since: z.string().datetime().optional(),
});

type VisibleEpisode = IEpisode & { _id: Types.ObjectId };

/** Fills defaults from the episode and decides `completed`. Throws 400 if the body doesn't fit the episode type. */
function progressFields(ep: VisibleEpisode, body: Fields) {
  if ((ep.contentType ?? 'comic') === 'video') {
    const position = body.lastPositionSec ?? body.lastPosition;
    if (position === undefined) throw AppError.badRequest('lastPositionSec is required for video episodes');
    const duration = body.durationSec ?? ep.video?.durationSec ?? 0;
    return {
      contentType: 'video' as const,
      lastPositionSec: position,
      durationSec: duration,
      completed: body.completed ?? (duration > 0 && position >= duration * WATCHED_FRACTION),
    };
  }
  if (body.lastPage === undefined) throw AppError.badRequest('lastPage is required for comic episodes');
  const total = body.totalPages ?? ep.pages?.length ?? 0;
  return {
    contentType: 'comic' as const,
    lastPage: body.lastPage,
    totalPages: total,
    completed: body.completed ?? (total > 0 && body.lastPage >= total - 1),
  };
}

/** Episodes readers may see, keyed by id (episode published + series published). */
async function visibleEpisodes(ids: string[]) {
  const valid = ids.filter((id) => Types.ObjectId.isValid(id));
  const episodes = await Episode.find({ _id: { $in: valid }, ...VISIBLE_EPISODE }).lean<VisibleEpisode[]>();
  const published = await Series.find({
    _id: { $in: [...new Set(episodes.map((e) => e.seriesId))] },
    isPublished: true,
  })
    .select('_id')
    .lean();
  const ok = new Set(published.map((s) => String(s._id)));
  return new Map(episodes.filter((e) => ok.has(String(e.seriesId))).map((e) => [String(e._id), e]));
}

/** First progress for a user + episode counts as one read (drives "Popular"). */
async function countReads(episodes: VisibleEpisode[]) {
  if (!episodes.length) return;
  const perSeries = new Map<string, number>();
  for (const e of episodes) perSeries.set(String(e.seriesId), (perSeries.get(String(e.seriesId)) ?? 0) + 1);
  void bumpDaily('reads', episodes.length);
  await Promise.all([
    Episode.updateMany({ _id: { $in: episodes.map((e) => e._id) } }, { $inc: { reads: 1 } }),
    ...[...perSeries].map(([id, n]) => Series.updateOne({ _id: id }, { $inc: { totalReads: n } })),
  ]);
}

/** API shape: the progress plus what a list row needs (titles, thumbnail). Drops entries for hidden episodes. */
async function serializeProgressList(rows: (IProgress & { _id: unknown })[], base: string, req: Request) {
  const episodes = await visibleEpisodes(rows.map((r) => String(r.episodeId)));
  const series = await Series.find({
    _id: { $in: [...new Set([...episodes.values()].map((e) => e.seriesId))] },
    ...((await canSeeMature(req)) ? {} : { isMature: { $ne: true } }),
  })
    .select('title coverKey isMature')
    .lean();
  const seriesById = new Map(series.map((s) => [String(s._id), s]));
  const out = [];
  for (const r of rows) {
    const ep = episodes.get(String(r.episodeId));
    const s = ep && seriesById.get(String(ep.seriesId));
    if (!ep || !s) continue;
    out.push({
      episodeId: String(ep._id),
      seriesId: String(ep.seriesId),
      seriesTitle: s.title,
      seriesCoverUrl: await publicUrl(s.coverKey, base),
      seriesIsMature: s.isMature ?? false,
      contentType: ep.contentType ?? 'comic',
      number: ep.number,
      title: ep.title,
      thumbnailUrl: await publicUrl(ep.thumbnailKey, base),
      lastPage: r.lastPage ?? null,
      totalPages: r.totalPages ?? null,
      lastPositionSec: r.lastPositionSec ?? null,
      durationSec: r.durationSec ?? null,
      completed: r.completed,
      updatedAt: r.updatedAt,
    });
  }
  return out;
}

/** The signed-in user's progress for one episode (used by GET /episodes/:id). */
export async function progressFor(userId: string, episodeId: string) {
  if (!Types.ObjectId.isValid(userId)) return null;
  const p = await Progress.findOne({ userId, episodeId }).lean();
  if (!p) return null;
  return {
    lastPage: p.lastPage ?? null,
    totalPages: p.totalPages ?? null,
    lastPositionSec: p.lastPositionSec ?? null,
    durationSec: p.durationSec ?? null,
    completed: p.completed,
    updatedAt: p.updatedAt,
  };
}

/** PUT /progress/:episodeId — live save from the reader / player. */
export async function saveProgress(req: Request, res: Response) {
  const episodeId = assertObjectId(String(req.params.episodeId), 'Episode');
  const body = parse(fieldsSchema, req.body);
  const ep = (await visibleEpisodes([episodeId])).get(episodeId);
  if (!ep) throw AppError.notFound('Episode not found');

  const result = await Progress.findOneAndUpdate(
    { userId: req.user!.id, episodeId },
    { $set: { ...progressFields(ep, body), seriesId: ep.seriesId, updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after', includeResultMetadata: true, timestamps: false, runValidators: true },
  );
  if (!result.lastErrorObject?.updatedExisting) await countReads([ep]);
  void markActive(req.user!.id);
  return ok(res, await progressFor(req.user!.id, episodeId));
}

/**
 * POST /progress/sync — merges a device's progress (e.g. guest reading done before signing in,
 * or saves made offline) and returns the server's entries changed since `since`.
 * Per episode, the newer write wins.
 */
export async function syncProgress(req: Request, res: Response) {
  const body = parse(syncSchema, req.body);
  const userId = new Types.ObjectId(req.user!.id);
  const serverTime = new Date();

  const episodes = await visibleEpisodes(body.items.map((i) => i.episodeId));
  const existing = await Progress.find({ userId, episodeId: { $in: [...episodes.keys()] } })
    .select('episodeId updatedAt')
    .lean();
  const existingAt = new Map(existing.map((p) => [String(p.episodeId), p.updatedAt.getTime()]));

  const ops = [];
  const firstReads: VisibleEpisode[] = [];
  for (const item of body.items) {
    const ep = episodes.get(item.episodeId);
    if (!ep) continue;
    // Never trust a device clock that runs ahead of ours.
    const at = new Date(Math.min(new Date(item.updatedAt).getTime(), serverTime.getTime()));
    const prev = existingAt.get(item.episodeId);
    if (prev !== undefined && prev >= at.getTime()) continue;
    let fields;
    try {
      fields = progressFields(ep, item);
    } catch {
      continue; // malformed item for this episode type: skip, don't fail the whole sync
    }
    if (prev === undefined) firstReads.push(ep);
    existingAt.set(item.episodeId, at.getTime());
    ops.push({
      updateOne: {
        filter: { userId, episodeId: ep._id },
        update: { $set: { ...fields, seriesId: ep.seriesId, updatedAt: at } },
        upsert: true,
        timestamps: false,
      },
    });
  }
  if (ops.length) await Progress.bulkWrite(ops, { ordered: false });
  await countReads(firstReads);

  const filter: QueryFilter<IProgress> = { userId };
  if (body.since) filter.updatedAt = { $gt: new Date(body.since) };
  const rows = await Progress.find(filter).sort({ updatedAt: -1 }).limit(MAX_LIST).lean();
  return ok(res, {
    items: await serializeProgressList(rows, baseUrlOf(req), req),
    applied: ops.length,
    serverTime: serverTime.toISOString(),
  });
}

/** GET /progress/continue — unfinished episodes, newest first, one per series. */
export async function continueList(req: Request, res: Response) {
  const rows = await Progress.find({ userId: req.user!.id, completed: false })
    .sort({ updatedAt: -1 })
    .limit(100)
    .lean();
  const items = await serializeProgressList(rows, baseUrlOf(req), req);
  const seen = new Set<string>();
  const unique = items.filter((i) => (seen.has(i.seriesId) ? false : (seen.add(i.seriesId), true)));
  return ok(res, unique.slice(0, 12));
}

/** GET /history?type=comic|video&page=&limit= — everything read or watched, newest first. */
export async function history(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ type: z.enum(CONTENT_TYPES).optional() }), req.query);
  const filter: QueryFilter<IProgress> = { userId: req.user!.id };
  if (q.type) filter.contentType = q.type;
  const [rows, total] = await Promise.all([
    Progress.find(filter)
      .sort({ updatedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Progress.countDocuments(filter),
  ]);
  return ok(res, await serializeProgressList(rows, baseUrlOf(req), req), {
    pagination: { page: q.page, limit: q.limit, total },
  });
}
