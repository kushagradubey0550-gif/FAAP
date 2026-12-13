/** Reader accounts: favorite series. */
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Favorite } from '../models/Favorite';
import { Series } from '../models/Series';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';
import { baseUrlOf, serializeSeries } from '../utils/serializers';
import { assertObjectId, paginationSchema, parse } from '../utils/validate';
import { visibleSeriesFilter } from '../services/matureContent';

const MAX_FAVORITES = 1000;

async function assertPublishedSeries(id: string) {
  if (!(await Series.exists({ _id: id, isPublished: true }))) throw AppError.notFound('Series not found');
}

/** GET /favorites — favorite series, most recently added first. */
export async function list(req: Request, res: Response) {
  const q = parse(paginationSchema, req.query);
  const favs = await Favorite.find({ userId: req.user!.id }).sort({ createdAt: -1 }).limit(MAX_FAVORITES).lean();
  // Favorites of mature series stay saved but are only listed while the reader may see them.
  const series = await Series.find({
    ...(await visibleSeriesFilter(req)),
    _id: { $in: favs.map((f) => f.seriesId) },
  }).lean();
  const byId = new Map(series.map((s) => [String(s._id), s]));
  const visible = favs.filter((f) => byId.has(String(f.seriesId)));
  const page = visible.slice((q.page - 1) * q.limit, q.page * q.limit);
  const base = baseUrlOf(req);
  const data = await Promise.all(
    page.map(async (f) => ({
      ...(await serializeSeries(byId.get(String(f.seriesId))!, base)),
      isFavorite: true,
      favoritedAt: f.createdAt,
    })),
  );
  return ok(res, data, { pagination: { page: q.page, limit: q.limit, total: visible.length } });
}

export async function add(req: Request, res: Response) {
  const seriesId = assertObjectId(String(req.params.seriesId), 'Series');
  await assertPublishedSeries(seriesId);
  await Favorite.updateOne(
    { userId: req.user!.id, seriesId },
    { $setOnInsert: { userId: req.user!.id, seriesId } },
    { upsert: true },
  );
  return ok(res, { seriesId, isFavorite: true });
}

export async function remove(req: Request, res: Response) {
  const seriesId = assertObjectId(String(req.params.seriesId), 'Series');
  await Favorite.deleteOne({ userId: req.user!.id, seriesId });
  return ok(res, { seriesId, isFavorite: false });
}

/**
 * POST /favorites/sync { seriesIds } — adds a device's favorites (e.g. saved as a guest) and
 * returns every favorite series id of the account, newest first.
 */
export async function sync(req: Request, res: Response) {
  const { seriesIds } = parse(z.object({ seriesIds: z.array(z.string()).max(MAX_FAVORITES).default([]) }), req.body);
  const valid = seriesIds.filter((id) => Types.ObjectId.isValid(id));
  const published = await Series.find({ _id: { $in: valid }, isPublished: true })
    .select('_id')
    .lean();
  if (published.length) {
    await Favorite.bulkWrite(
      published.map((s) => ({
        updateOne: {
          filter: { userId: new Types.ObjectId(req.user!.id), seriesId: s._id },
          update: {
            $setOnInsert: { userId: new Types.ObjectId(req.user!.id), seriesId: s._id, createdAt: new Date() },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }
  const all = await Favorite.find({ userId: req.user!.id }).sort({ createdAt: -1 }).select('seriesId').lean();
  return ok(res, { seriesIds: all.map((f) => String(f.seriesId)) });
}

/** Used by GET /series/:id. */
export async function isFavorite(userId: string | undefined, seriesId: Types.ObjectId | string) {
  if (!userId || !Types.ObjectId.isValid(userId)) return false; // guests and the ingest CLI
  return !!(await Favorite.exists({ userId, seriesId }));
}
