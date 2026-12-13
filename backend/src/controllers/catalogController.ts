/** Public (reader-facing) series and episode endpoints. Guests allowed. */
import type { Request, Response } from 'express';
import { isValidObjectId, type QueryFilter, type SortOrder } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env';
import { CONTENT_TYPES, Episode, VISIBLE_EPISODE, type ContentType, type IEpisode } from '../models/Episode';
import { Series, SERIES_STATUSES, type ISeries } from '../models/Series';
import { assertMatureAllowed, matureSeriesExclusion, visibleSeriesFilter } from '../services/matureContent';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';
import { baseUrlOf, serializeEpisodeDetail, serializeEpisodeSummary, serializeSeries } from '../utils/serializers';
import { escapeRegex } from '../utils/slug';
import { assertObjectId, paginationSchema, parse } from '../utils/validate';
import { isFavorite } from './favoriteController';
import { engagementFor } from './engagementController';
import { progressFor } from './progressController';

const isAdmin = (req: Request) => req.user?.role === 'admin';

const listQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  genre: z.string().trim().max(50).optional(),
  status: z.enum(SERIES_STATUSES).optional(),
  /** Only series that have published comics / videos. */
  type: z.enum(CONTENT_TYPES).optional(),
  /** Comma-separated series ids (e.g. a guest's local favorites). */
  ids: z
    .string()
    .max(100 * 25)
    .transform((v) =>
      v
        .split(',')
        .map((x) => x.trim())
        .filter((x) => isValidObjectId(x))
        .slice(0, 100),
    )
    .optional(),
  sort: z.enum(['latest', 'popular', 'az', 'updated']).default('latest'),
});

const SORTS: Record<z.infer<typeof listQuerySchema>['sort'], Record<string, SortOrder>> = {
  latest: { createdAt: -1 },
  updated: { updatedAt: -1 },
  popular: { totalReads: -1, createdAt: -1 },
  az: { title: 1 },
};

export async function listSeries(req: Request, res: Response) {
  const q = parse(listQuerySchema, req.query);
  const filter: QueryFilter<ISeries> = await visibleSeriesFilter(req);
  if (q.search) filter.title = { $regex: escapeRegex(q.search), $options: 'i' };
  if (q.genre) filter.genres = { $regex: `^${escapeRegex(q.genre)}$`, $options: 'i' };
  if (q.status) filter.status = q.status;
  if (q.type === 'comic') filter.hasComics = true;
  if (q.type === 'video') filter.hasVideos = true;
  if (q.ids) filter._id = { $in: q.ids };

  const [items, total] = await Promise.all([
    Series.find(filter)
      .sort(SORTS[q.sort])
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Series.countDocuments(filter),
  ]);
  const base = baseUrlOf(req);
  return ok(res, await Promise.all(items.map((s) => serializeSeries(s, base))), {
    pagination: { page: q.page, limit: q.limit, total },
  });
}

/** Accepts either an ObjectId or a slug. Mature series → 403 MATURE_CONTENT unless this reader may see them. */
async function findVisibleSeries(req: Request, idOrSlug: string) {
  const filter: QueryFilter<ISeries> = isValidObjectId(idOrSlug) ? { _id: idOrSlug } : { slug: idOrSlug };
  if (!isAdmin(req)) filter.isPublished = true;
  const series = await Series.findOne(filter).lean();
  if (!series) throw AppError.notFound('Series not found');
  await assertMatureAllowed(req, series);
  return series;
}

export async function getSeries(req: Request, res: Response) {
  const series = await findVisibleSeries(req, String(req.params.id));
  return ok(res, {
    ...(await serializeSeries(series, baseUrlOf(req))),
    isFavorite: await isFavorite(req.user?.id, series._id),
  });
}

const RECOMMENDATION_POOL = 60;

/**
 * GET /series/:id/recommendations?limit= — "More like this": published series sharing the most
 * genres with this one (ties: most read). Topped up with popular series when there are too few.
 */
export async function recommendations(req: Request, res: Response) {
  const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(20).default(10) }), req.query);
  const series = await findVisibleSeries(req, String(req.params.id));
  const base: QueryFilter<ISeries> = {
    ...(await visibleSeriesFilter(req)),
    _id: { $ne: series._id },
    $or: [{ hasComics: true }, { hasVideos: true }],
  };
  const genres = (series.genres ?? []).map((g) => g.toLowerCase());

  const similar = genres.length
    ? await Series.find({ ...base, genres: { $in: series.genres } })
        .sort({ totalReads: -1 })
        .limit(RECOMMENDATION_POOL)
        .lean()
    : [];
  const shared = (s: ISeries) => (s.genres ?? []).filter((g) => genres.includes(g.toLowerCase())).length;
  const picked = similar
    .map((s, i) => ({ s, score: shared(s), i }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.s);

  if (picked.length < limit) {
    const more = await Series.find({ ...base, _id: { $nin: [series._id, ...picked.map((s) => s._id)] } })
      .sort({ totalReads: -1, createdAt: -1 })
      .limit(limit - picked.length)
      .lean();
    picked.push(...more);
  }
  const url = baseUrlOf(req);
  return ok(res, await Promise.all(picked.map((s) => serializeSeries(s, url))));
}

/** GET /genres — genres of published series with counts, for search filters. */
export async function listGenres(req: Request, res: Response) {
  const rows = await Series.aggregate<{ _id: string; count: number }>([
    { $match: await visibleSeriesFilter(req) },
    { $unwind: '$genres' },
    { $group: { _id: '$genres', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
  ]);
  return ok(
    res,
    rows.map((r) => ({ genre: r._id, count: r.count })),
  );
}

export async function listSeriesEpisodes(req: Request, res: Response) {
  const { order, type } = parse(
    z.object({
      order: z.enum(['asc', 'desc']).default('asc'),
      // Defaults to comics so older app builds (comic reader only) never receive videos.
      type: z.enum(CONTENT_TYPES).default('comic'),
    }),
    req.query,
  );
  const series = await findVisibleSeries(req, String(req.params.id));
  const filter: QueryFilter<IEpisode> = {
    seriesId: series._id,
    contentType: type,
    ...(isAdmin(req) ? {} : VISIBLE_EPISODE),
  };
  const episodes = await Episode.find(filter)
    .sort({ number: order === 'asc' ? 1 : -1 })
    .lean();
  const base = baseUrlOf(req);
  return ok(res, await Promise.all(episodes.map((e) => serializeEpisodeSummary(e, base))));
}

export async function getEpisode(req: Request, res: Response) {
  const id = assertObjectId(String(req.params.id), 'Episode');
  const admin = isAdmin(req);
  const episode = await Episode.findOne({ _id: id, ...(admin ? {} : VISIBLE_EPISODE) }).lean();
  if (!episode) throw AppError.notFound('Episode not found');

  const series = await Series.findOne({ _id: episode.seriesId, ...(admin ? {} : { isPublished: true }) }).lean();
  if (!series) throw AppError.notFound('Episode not found');
  await assertMatureAllowed(req, series);

  // Monetization is behind a feature flag; when off, every episode is free to read.
  if (env.MONETIZATION_ENABLED && episode.accessType !== 'free' && !admin) {
    throw new AppError(402, 'This episode requires an unlock', { accessType: episode.accessType });
  }

  // Prev/next stay within the same list (comics and videos are numbered separately).
  const siblingFilter = {
    seriesId: episode.seriesId,
    contentType: episode.contentType ?? 'comic',
    ...(admin ? {} : VISIBLE_EPISODE),
  };
  const [prev, next] = await Promise.all([
    Episode.findOne({ ...siblingFilter, number: { $lt: episode.number } })
      .sort({ number: -1 })
      .select('_id')
      .lean(),
    Episode.findOne({ ...siblingFilter, number: { $gt: episode.number } })
      .sort({ number: 1 })
      .select('_id')
      .lean(),
  ]);

  const base = baseUrlOf(req);
  return ok(res, {
    ...(await serializeEpisodeDetail(episode, base)),
    series: {
      id: String(series._id),
      title: series.title,
      readingMode: series.readingMode,
      readingDirection: series.readingDirection,
      isMature: series.isMature ?? false,
    },
    prevEpisodeId: prev ? String(prev._id) : null,
    nextEpisodeId: next ? String(next._id) : null,
    /** The signed-in reader's saved page / position (null for guests), so any device resumes. */
    progress: req.user && req.user.via !== 'ingest-key' ? await progressFor(req.user.id, id) : null,
    /** Likes, rating and comment count, plus the reader's own like / rating. */
    engagement: await engagementFor(req.user?.id, episode),
  });
}

/** Small runtime config for the apps. */
export async function getConfig(_req: Request, res: Response) {
  return ok(res, {
    appName: env.APP_NAME,
    readerScreenshotBlock: env.READER_SCREENSHOT_BLOCK,
    monetizationEnabled: env.MONETIZATION_ENABLED,
  });
}

const HOME_ROW = 12;

/** Latest visible episodes of one type, each with a small series card (published series only). */
async function latestEpisodes(
  type: ContentType,
  base: string,
  seriesFilter: QueryFilter<ISeries>,
  episodeExclusion: QueryFilter<IEpisode>,
) {
  const episodes = await Episode.find({ contentType: type, ...VISIBLE_EPISODE, ...episodeExclusion })
    .sort({ publishedAt: -1 })
    .limit(HOME_ROW * 3)
    .lean();
  const seriesIds = [...new Set(episodes.map((e) => String(e.seriesId)))];
  const seriesList = await Series.find({ ...seriesFilter, _id: { $in: seriesIds } }).lean();
  const seriesById = new Map(seriesList.map((s) => [String(s._id), s]));
  const rows = episodes.filter((e) => seriesById.has(String(e.seriesId))).slice(0, HOME_ROW);
  return Promise.all(
    rows.map(async (e) => {
      const s = seriesById.get(String(e.seriesId))!;
      const card = await serializeSeries(s, base);
      return {
        ...(await serializeEpisodeSummary(e, base)),
        series: { id: card.id, title: card.title, slug: card.slug, coverUrl: card.coverUrl, isMature: card.isMature },
      };
    }),
  );
}

/**
 * GET /home: featured series, separate rows of latest comics and latest videos, popular series
 * and a few genre rows. ("Continue reading" needs reader accounts and arrives in Phase 2.)
 */
export async function getHome(req: Request, res: Response) {
  const base = baseUrlOf(req);
  const [published, exclusion] = await Promise.all([visibleSeriesFilter(req), matureSeriesExclusion(req)]);
  const [featured, popular, latestComics, latestVideos, topGenres] = await Promise.all([
    Series.find({ ...published, isFeatured: true })
      .sort({ updatedAt: -1 })
      .limit(10)
      .lean(),
    Series.find(published).sort({ totalReads: -1, createdAt: -1 }).limit(HOME_ROW).lean(),
    latestEpisodes('comic', base, published, exclusion),
    latestEpisodes('video', base, published, exclusion),
    Series.aggregate<{ _id: string; count: number }>([
      { $match: published },
      { $unwind: '$genres' },
      { $group: { _id: '$genres', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 4 },
    ]),
  ]);
  const genres = await Promise.all(
    topGenres.map(async (g) => ({
      genre: g._id,
      series: await Promise.all(
        (
          await Series.find({ ...published, genres: g._id })
            .sort({ totalReads: -1 })
            .limit(HOME_ROW)
            .lean()
        ).map((s) => serializeSeries(s, base)),
      ),
    })),
  );
  return ok(res, {
    featured: await Promise.all(featured.map((s) => serializeSeries(s, base))),
    latestComics,
    latestVideos,
    popular: await Promise.all(popular.map((s) => serializeSeries(s, base))),
    genres,
  });
}
