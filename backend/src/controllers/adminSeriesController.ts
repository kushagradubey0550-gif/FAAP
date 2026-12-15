import type { Request, Response } from 'express';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { Episode, episodeKeys } from '../models/Episode';
import { Series, SERIES_STATUSES } from '../models/Series';
import { READING_DIRECTIONS, READING_MODES } from '../models/User';
import { storePublicImageSized } from '../services/images';
import { uniqueSlug } from '../services/series';
import { env } from '../config/env';
import { storage, supportsDirectUploads } from '../services/storage';
import { recomputeSeriesBytes } from '../services/usage';
import { announceSeries, runInBackground } from '../services/notify';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';
import { baseUrlOf, serializeSeries } from '../utils/serializers';
import { escapeRegex } from '../utils/slug';
import { assertObjectId, paginationSchema, parse } from '../utils/validate';

const genresSchema = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((g) => [...new Set(g)]);

const seriesBody = z.object({
  title: z.string().trim().min(1).max(200),
  /** Optional explicit slug (the ingest CLI uses the content folder name). Generated from title otherwise. */
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and dashes')
    .max(80)
    .optional(),
  description: z.string().max(5000).default(''),
  genres: genresSchema.default([]),
  status: z.enum(SERIES_STATUSES).default('ongoing'),
  readingMode: z.enum(READING_MODES).default('vertical'),
  readingDirection: z.enum(READING_DIRECTIONS).default('ltr'),
  isFeatured: z.boolean().default(false),
  isPublished: z.boolean().default(false),
  /** 18+: only adults who turned on "Show mature content" see it. */
  isMature: z.boolean().default(false),
});

// For PATCH every field is optional and nothing gets a default.
const seriesPatch = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5000),
    genres: genresSchema,
    status: z.enum(SERIES_STATUSES),
    readingMode: z.enum(READING_MODES),
    readingDirection: z.enum(READING_DIRECTIONS),
    isFeatured: z.boolean(),
    isPublished: z.boolean(),
    isMature: z.boolean(),
  })
  .partial();

async function loadSeries(id: string | undefined) {
  const series = await Series.findById(assertObjectId(id, 'Series'));
  if (!series) throw AppError.notFound('Series not found');
  return series;
}

export async function list(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ search: z.string().trim().max(100).optional() }), req.query);
  const filter = q.search ? { title: { $regex: escapeRegex(q.search), $options: 'i' } } : {};
  const [items, total] = await Promise.all([
    Series.find(filter)
      .sort({ updatedAt: -1 })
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

/** GET /admin/series/:idOrSlug — the ingest CLI looks series up by slug. */
export async function get(req: Request, res: Response) {
  const param = String(req.params.id);
  const series = isValidObjectId(param) ? await loadSeries(param) : await Series.findOne({ slug: param });
  if (!series) throw AppError.notFound('Series not found');
  return ok(res, await serializeSeries(series, baseUrlOf(req)));
}

export async function create(req: Request, res: Response) {
  const { slug, ...body } = parse(seriesBody, req.body);
  if (slug && (await Series.exists({ slug }))) throw AppError.conflict(`Slug "${slug}" is already used`);
  const series = await Series.create({ ...body, slug: slug ?? (await uniqueSlug(body.title)) });
  return ok(res, await serializeSeries(series, baseUrlOf(req)), { status: 201, message: 'Series created' });
}

export async function update(req: Request, res: Response) {
  const series = await loadSeries(req.params.id as string);
  const body = parse(seriesPatch, req.body);
  if (body.title && body.title !== series.title) series.slug = await uniqueSlug(body.title, String(series._id));
  series.set(body);
  await series.save();
  // Going public with episodes already out → one "new series" announcement.
  if (series.isPublished && !series.announcedAt) runInBackground(() => announceSeries(series._id));
  return ok(res, await serializeSeries(series, baseUrlOf(req)), { message: 'Series updated' });
}

/** Deletes the series, all its episodes and every stored file belonging to them. */
export async function remove(req: Request, res: Response) {
  const series = await loadSeries(req.params.id as string);
  const episodes = await Episode.find({ seriesId: series._id }).select('_id');
  for (const e of episodes) {
    const id = String(e._id);
    await storage.deletePrefix(episodeKeys.pagesPrefix(id));
    await storage.deletePrefix(episodeKeys.privatePrefix(id));
    await storage.deletePrefix(episodeKeys.publicPrefix(id));
    await storage.deletePrefix(episodeKeys.videoPrefix(id));
  }
  await storage.deletePrefix(`public/series/${series._id}/`);
  await Episode.deleteMany({ seriesId: series._id });
  await series.deleteOne();
  return ok(res, null, { message: 'Series deleted' });
}

function imageHandler(kind: 'cover' | 'banner') {
  return async (req: Request, res: Response) => {
    const series = await loadSeries(req.params.id as string);
    if (!req.file) throw AppError.badRequest('Attach an image in the "image" field');
    const field = kind === 'cover' ? 'coverKey' : 'bannerKey';
    const stored = await storePublicImageSized({
      buffer: req.file.buffer,
      keyPrefix: `public/series/${series._id}/${kind}`,
      preset: kind,
      previousKey: series[field],
    });
    series[field] = stored.key;
    series[kind === 'cover' ? 'coverBytes' : 'bannerBytes'] = stored.bytes;
    await series.save();
    series.storageBytes = await recomputeSeriesBytes(series._id);
    return ok(res, await serializeSeries(series, baseUrlOf(req)), { message: `${kind} updated` });
  };
}

const imageRole = z.enum(['cover', 'banner']);

/**
 * POST /admin/series/:id/image/presign { role } — a presigned PUT for a cover or banner the uploader
 * has already resized to WebP itself (the ingest CLI), so the image never passes through the API.
 */
export async function presignImage(req: Request, res: Response) {
  const series = await loadSeries(req.params.id as string);
  if (!supportsDirectUploads(storage)) throw new AppError(501, 'Direct uploads need STORAGE_DRIVER=s3');
  const { role } = parse(z.object({ role: imageRole }), req.body);
  const key = `public/series/${series._id}/${role}-${Date.now()}.webp`;
  const url = await storage.presignPut(key, 'image/webp', env.UPLOAD_URL_TTL_SECONDS);
  return ok(res, { role, key, url, contentType: 'image/webp' });
}

/**
 * POST /admin/series/:id/image/complete { role, key, bytes } — records an image uploaded with
 * presignImage. Trusts the reported size (the uploader got a 200 from storage), so no storage reads.
 */
export async function completeImage(req: Request, res: Response) {
  const series = await loadSeries(req.params.id as string);
  const body = parse(
    z.object({ role: imageRole, key: z.string().min(1).max(300), bytes: z.number().int().positive() }),
    req.body,
  );
  const prefix = `public/series/${series._id}/${body.role}-`;
  if (!body.key.startsWith(prefix) || !/^[0-9]+\.webp$/.test(body.key.slice(prefix.length))) {
    throw AppError.badRequest('key must come from /image/presign');
  }
  const field = body.role === 'cover' ? 'coverKey' : 'bannerKey';
  const previous = series[field];
  series[field] = body.key;
  series[body.role === 'cover' ? 'coverBytes' : 'bannerBytes'] = body.bytes;
  await series.save();
  if (previous && previous !== body.key) await storage.delete(previous).catch(() => undefined); // B2 Class A
  series.storageBytes = await recomputeSeriesBytes(series._id);
  return ok(res, await serializeSeries(series, baseUrlOf(req)), { message: `${body.role} updated` });
}

export const uploadCover = imageHandler('cover');
export const uploadBanner = imageHandler('banner');
