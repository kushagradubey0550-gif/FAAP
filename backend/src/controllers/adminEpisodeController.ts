import type { Request, Response } from 'express';
import fs from 'node:fs/promises';
import { z } from 'zod';
import { enqueuePdfJob } from '../jobs/pdfQueue';
import { ACCESS_TYPES, CONTENT_TYPES, Episode, episodeKeys, type EpisodeDoc } from '../models/Episode';
import { env } from '../config/env';
import { Series } from '../models/Series';
import { storePublicImageSized } from '../services/images';
import { refreshSeriesStats } from '../services/series';
import { storage } from '../services/storage';
import { recomputeEpisodeBytes } from '../services/usage';
import { announceEpisode, runInBackground } from '../services/notify';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';
import { baseUrlOf, serializeEpisodeSummary, serializeEpisodeDetail } from '../utils/serializers';
import { assertObjectId, parse } from '../utils/validate';

const createSchema = z.object({
  seriesId: z.string(),
  contentType: z.enum(CONTENT_TYPES).default('comic'),
  /** Omit to use "last episode number + 1". */
  number: z.number().min(0).optional(),
  title: z.string().trim().min(1).max(200),
  accessType: z.enum(ACCESS_TYPES).default('free'),
});

const updateSchema = z
  .object({
    number: z.number().min(0),
    title: z.string().trim().min(1).max(200),
    accessType: z.enum(ACCESS_TYPES),
    /** Future date → `scheduled` (auto-published by the Phase 3 scheduler); null clears it. */
    publishAt: z.coerce.date().nullable(),
  })
  .partial();

async function loadEpisode(id: string | undefined, withPdfKey = false) {
  const query = Episode.findById(assertObjectId(id, 'Episode'));
  if (withPdfKey) query.select('+pdfKey');
  const episode = await query;
  if (!episode) throw AppError.notFound('Episode not found');
  return episode;
}

export async function list(req: Request, res: Response) {
  const { seriesId, type } = parse(
    z.object({ seriesId: z.string(), type: z.enum(CONTENT_TYPES).optional() }),
    req.query,
  );
  assertObjectId(seriesId, 'Series');
  const episodes = await Episode.find({ seriesId, ...(type ? { contentType: type } : {}) })
    .sort({ contentType: 1, number: 1 })
    .lean();
  const base = baseUrlOf(req);
  return ok(res, await Promise.all(episodes.map((e) => serializeEpisodeSummary(e, base))));
}

export async function get(req: Request, res: Response) {
  const episode = await loadEpisode(req.params.id as string);
  return ok(res, await serializeEpisodeDetail(episode, baseUrlOf(req)));
}

export async function create(req: Request, res: Response) {
  const body = parse(createSchema, req.body);
  const series = await Series.findById(assertObjectId(body.seriesId, 'Series'));
  if (!series) throw AppError.notFound('Series not found');

  let number = body.number;
  if (number === undefined) {
    const last = await Episode.findOne({ seriesId: series._id, contentType: body.contentType })
      .sort({ number: -1 })
      .select('number')
      .lean();
    number = (last?.number ?? 0) + 1;
  }
  const episode = await Episode.create({ ...body, seriesId: series._id, number });
  return ok(res, await serializeEpisodeSummary(episode, baseUrlOf(req)), { status: 201, message: 'Episode created' });
}

export async function update(req: Request, res: Response) {
  const episode = await loadEpisode(req.params.id as string);
  const { publishAt, ...fields } = parse(updateSchema, req.body);
  episode.set(fields);
  if (publishAt !== undefined && episode.publishStatus !== 'published') {
    episode.publishAt = publishAt ?? undefined;
    episode.publishStatus = publishAt && publishAt.getTime() > Date.now() ? 'scheduled' : 'draft';
  }
  await episode.save();
  return ok(res, await serializeEpisodeSummary(episode, baseUrlOf(req)), { message: 'Episode updated' });
}

export async function remove(req: Request, res: Response) {
  const episode = await loadEpisode(req.params.id as string);
  const id = String(episode._id);
  await storage.deletePrefix(episodeKeys.pagesPrefix(id));
  await storage.deletePrefix(episodeKeys.privatePrefix(id));
  await storage.deletePrefix(episodeKeys.publicPrefix(id));
  await storage.deletePrefix(episodeKeys.videoPrefix(id));
  await episode.deleteOne();
  await refreshSeriesStats(episode.seriesId);
  return ok(res, null, { message: 'Episode deleted' });
}

/** POST /admin/episodes/:id/pdf — stores the PDF privately and queues conversion. */
/**
 * Server-side PDF conversion runs pdftoppm on the API host, which free hosts can't afford.
 * It's allowed in development only (SERVER_PDF_PROCESSING); production uses the ingest CLI.
 */
function assertServerPdfAllowed(episode: EpisodeDoc) {
  if (!env.serverPdfProcessing) {
    throw AppError.conflict(
      'Server-side PDF processing is disabled on this server. Convert and upload with the ingest CLI: fap-ingest comic …',
    );
  }
  if (episode.contentType !== 'comic') throw AppError.badRequest('PDF upload is only for comic episodes');
}

export async function uploadPdf(req: Request, res: Response) {
  const file = req.file;
  try {
    const episode = await loadEpisode(req.params.id as string, true);
    assertServerPdfAllowed(episode);
    if (!file) throw AppError.badRequest('Attach a PDF in the "pdf" field');

    // Don't trust the extension/mimetype alone: check the PDF magic bytes.
    const handle = await fs.open(file.path, 'r');
    const header = Buffer.alloc(5);
    await handle.read(header, 0, 5, 0);
    await handle.close();
    if (header.toString('latin1') !== '%PDF-') throw AppError.badRequest('File is not a valid PDF');

    const pdfKey = episodeKeys.pdf(String(episode._id));
    await storage.putFile(pdfKey, file.path, 'application/pdf');
    episode.pdfKey = pdfKey;
    episode.processingStatus = 'uploaded';
    episode.errorMessage = undefined;
    await episode.save();

    enqueuePdfJob(String(episode._id));
    return ok(res, await serializeEpisodeSummary(episode, baseUrlOf(req)), {
      status: 202,
      message: 'PDF uploaded; processing started',
    });
  } finally {
    if (file) await fs.rm(file.path, { force: true });
  }
}

export async function reprocess(req: Request, res: Response) {
  const episode = await loadEpisode(req.params.id as string, true);
  assertServerPdfAllowed(episode);
  if (!episode.pdfKey) throw AppError.badRequest('Upload a PDF first');
  if (episode.processingStatus === 'processing') throw AppError.conflict('Episode is already processing');
  episode.processingStatus = 'uploaded';
  episode.errorMessage = undefined;
  await episode.save();
  enqueuePdfJob(String(episode._id));
  return ok(res, await serializeEpisodeSummary(episode, baseUrlOf(req)), {
    status: 202,
    message: 'Reprocessing started',
  });
}

export async function uploadThumbnail(req: Request, res: Response) {
  const episode = await loadEpisode(req.params.id as string);
  if (!req.file) throw AppError.badRequest('Attach an image in the "image" field');
  const stored = await storePublicImageSized({
    buffer: req.file.buffer,
    keyPrefix: `${episodeKeys.publicPrefix(String(episode._id))}thumbnail`,
    preset: 'thumbnail',
    previousKey: episode.thumbnailKey,
  });
  episode.thumbnailKey = stored.key;
  episode.thumbnailBytes = stored.bytes;
  episode.thumbnailAuto = false;
  await episode.save();
  episode.storageBytes = await recomputeEpisodeBytes(episode._id);
  return ok(res, await serializeEpisodeSummary(episode, baseUrlOf(req)), { message: 'Thumbnail updated' });
}

export async function publish(req: Request, res: Response) {
  const episode = await loadEpisode(req.params.id as string);
  const hasContent = episode.contentType === 'video' ? !!episode.video : episode.pages.length > 0;
  if (episode.processingStatus !== 'ready' || !hasContent) {
    throw AppError.badRequest('Only processed (ready) episodes can be published');
  }
  episode.publishStatus = 'published';
  episode.publishedAt ??= new Date();
  episode.publishAt = undefined;
  await episode.save();
  await refreshSeriesStats(episode.seriesId);
  // Tell readers (once per episode); push delivery runs in the background.
  runInBackground(() => announceEpisode(episode._id));
  return ok(res, await serializeEpisodeSummary(episode, baseUrlOf(req)), { message: 'Episode published' });
}

export async function unpublish(req: Request, res: Response) {
  const episode = await loadEpisode(req.params.id as string);
  episode.publishStatus = 'draft';
  await episode.save();
  await refreshSeriesStats(episode.seriesId);
  return ok(res, await serializeEpisodeSummary(episode, baseUrlOf(req)), { message: 'Episode moved to draft' });
}
