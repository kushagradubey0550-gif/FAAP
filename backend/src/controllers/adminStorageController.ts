import type { Request, Response } from 'express';
import { z } from 'zod';
import { Episode } from '../models/Episode';
import { Series } from '../models/Series';
import { env } from '../config/env';
import { storage, supportsDirectUploads } from '../services/storage';
import { storageUsage } from '../services/usage';
import { AppError } from '../utils/AppError';
import { mapLimit } from '../utils/concurrency';
import { assertObjectId, parse } from '../utils/validate';
import { ok } from '../utils/response';

/** GET /admin/storage/usage: bytes used vs STORAGE_BUDGET_GB, with warning levels (80% / 95%). */
export async function usage(_req: Request, res: Response) {
  return ok(res, await storageUsage());
}

async function missingKeys(keys: (string | undefined | null)[]): Promise<string[]> {
  const list = [...new Set(keys.filter((k): k is string => !!k))];
  const sizes = await mapLimit(list, 8, (k) => storage.size(k));
  return list.filter((_, i) => sizes[i] === null);
}

/**
 * GET /admin/storage/verify?seriesId= — checks that every file the database references for a
 * series (cover, banner, pages, thumbnails, videos) actually exists in storage.
 */
export async function verify(req: Request, res: Response) {
  const { seriesId } = parse(z.object({ seriesId: z.string() }), req.query);
  const series = await Series.findById(assertObjectId(seriesId, 'Series'));
  if (!series) throw AppError.notFound('Series not found');
  const episodes = await Episode.find({ seriesId: series._id }).sort({ contentType: 1, number: 1 });

  const report = await mapLimit(episodes, 2, async (e) => {
    const keys = [
      ...e.pages.flatMap((p) => [p.key, p.thumbKey]),
      e.thumbnailKey,
      e.video?.source === 'r2' ? e.video.key : undefined,
    ];
    return {
      id: String(e._id),
      contentType: e.contentType,
      number: e.number,
      title: e.title,
      processingStatus: e.processingStatus ?? null,
      source: e.video?.source ?? null,
      objects: keys.filter(Boolean).length,
      missing: await missingKeys(keys),
    };
  });
  const seriesMissing = await missingKeys([series.coverKey, series.bannerKey]);
  const problems = report.filter((r) => r.missing.length).length + (seriesMissing.length ? 1 : 0);
  return ok(res, {
    series: { id: String(series._id), slug: series.slug, missing: seriesMissing },
    episodes: report,
    problems,
  });
}

/** GET /admin/config — what the admin panel can offer on this server. */
export async function adminConfig(_req: Request, res: Response) {
  return ok(res, {
    /** Browser → storage uploads (needs STORAGE_DRIVER=s3). */
    directUploads: supportsDirectUploads(storage),
    /** Server-side PDF conversion (off in production: use the ingest CLI). */
    serverPdfProcessing: env.serverPdfProcessing,
    budgetGb: env.budgetGb,
    storageProvider: env.storageProvider,
    uploadPartSizeMb: env.UPLOAD_PART_SIZE_MB,
  });
}
