/**
 * Direct uploads: clients (admin panel, ingest CLI) send files straight to the bucket with
 * presigned URLs, then call `complete` so the API records metadata. Large files never pass
 * through the API process (addendum golden rules 1–3).
 *
 *   POST /admin/uploads/presign   { episodeId, files[] }            → presigned PUTs (pages, thumbs, small files)
 *                                 { episodeId, multipart }          → start a multipart video upload (+ part URLs)
 *                                 { episodeId, resume }             → fresh URLs for remaining parts (resume)
 *   POST /admin/uploads/complete  { episodeId, comic | video }      → verify objects exist, save metadata, mark ready
 *   POST /admin/uploads/abort     { episodeId, uploadId }           → abandon a multipart upload
 *
 * The server always chooses the storage keys; clients can't write anywhere else.
 */
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { Episode, episodeKeys, type EpisodeDoc, type IPage } from '../models/Episode';
import { refreshSeriesStats } from '../services/series';
import { storage, supportsDirectUploads, type DirectUploads, type StorageDriver } from '../services/storage';
import { recomputeEpisodeBytes } from '../services/usage';
import { AppError } from '../utils/AppError';
import { mapLimit } from '../utils/concurrency';
import { ok } from '../utils/response';
import { baseUrlOf, serializeEpisodeSummary } from '../utils/serializers';
import { assertObjectId, parse } from '../utils/validate';

const IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png'] as const;
const IMAGE_EXT: Record<(typeof IMAGE_TYPES)[number], string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};
const MAX_PARTS = 10_000; // S3/R2 limit

function directStorage(): StorageDriver & DirectUploads {
  if (!supportsDirectUploads(storage)) {
    throw new AppError(
      501,
      'Direct uploads need STORAGE_DRIVER=s3 (Backblaze B2, Cloudflare R2, or the local S3 emulator: npm run dev:s3)',
    );
  }
  return storage;
}

async function loadEpisode(id: string) {
  const episode = await Episode.findById(assertObjectId(id, 'Episode'));
  if (!episode) throw AppError.notFound('Episode not found');
  return episode;
}

// ── presign ─────────────────────────────────────────────────────────────────

const fileSchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('page'), index: z.number().int().min(1).max(5000), contentType: z.literal('image/webp') }),
  z.object({
    role: z.literal('pageThumb'),
    index: z.number().int().min(1).max(5000),
    contentType: z.literal('image/webp'),
  }),
  z.object({ role: z.literal('thumbnail'), contentType: z.enum(IMAGE_TYPES) }),
  z.object({ role: z.literal('video'), contentType: z.literal('video/mp4') }),
]);

const presignSchema = z
  .object({
    episodeId: z.string(),
    files: z.array(fileSchema).min(1).max(2000).optional(),
    multipart: z
      .object({ role: z.literal('video'), contentType: z.literal('video/mp4'), sizeBytes: z.number().int().positive() })
      .optional(),
    resume: z
      .object({ uploadId: z.string().min(1), partNumbers: z.array(z.number().int().min(1).max(MAX_PARTS)).min(1) })
      .optional(),
  })
  .refine((b) => [b.files, b.multipart, b.resume].filter(Boolean).length === 1, {
    message: 'Send exactly one of: files, multipart, resume',
  });

function keyFor(episodeId: string, file: z.infer<typeof fileSchema>): string {
  switch (file.role) {
    case 'page':
      return episodeKeys.page(episodeId, file.index);
    case 'pageThumb':
      return episodeKeys.thumb(episodeId, file.index);
    case 'video':
      return episodeKeys.video(episodeId);
    case 'thumbnail':
      // Unique key per upload so caches never show a stale thumbnail.
      return `${episodeKeys.publicPrefix(episodeId)}thumbnail-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${IMAGE_EXT[file.contentType]}`;
  }
}

function expectContentType(episode: EpisodeDoc, type: 'comic' | 'video') {
  if (episode.contentType !== type) throw AppError.badRequest(`This is a ${episode.contentType} episode`);
}

export async function presign(req: Request, res: Response) {
  const body = parse(presignSchema, req.body);
  const store = directStorage();
  const episode = await loadEpisode(body.episodeId);
  const id = String(episode._id);
  const ttl = env.UPLOAD_URL_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();

  if (body.files) {
    for (const f of body.files) {
      if (f.role === 'page' || f.role === 'pageThumb') expectContentType(episode, 'comic');
      if (f.role === 'video') expectContentType(episode, 'video');
    }
    const uploads = await mapLimit(body.files, 16, async (file) => {
      const key = keyFor(id, file);
      return {
        role: file.role,
        index: 'index' in file ? file.index : undefined,
        key,
        method: 'PUT' as const,
        url: await store.presignPut(key, file.contentType, ttl),
        headers: { 'Content-Type': file.contentType },
      };
    });
    return ok(res, { uploads, expiresAt });
  }

  expectContentType(episode, 'video');
  const key = episodeKeys.video(id);
  const partSize = env.UPLOAD_PART_SIZE_MB * 1024 * 1024;

  if (body.multipart) {
    const partCount = Math.ceil(body.multipart.sizeBytes / partSize);
    if (partCount > MAX_PARTS) throw AppError.badRequest('File too large for multipart upload');
    const uploadId = await store.createMultipartUpload(key, body.multipart.contentType);
    const parts = await mapLimit(
      Array.from({ length: partCount }, (_, i) => i + 1),
      16,
      async (partNumber) => ({ partNumber, url: await store.presignUploadPart(key, uploadId, partNumber, ttl) }),
    );
    return ok(res, { key, uploadId, partSize, partCount, parts, expiresAt }, { status: 201 });
  }

  // resume: re-sign the parts the client still needs (URLs may have expired).
  const { uploadId, partNumbers } = body.resume!;
  const parts = await mapLimit(partNumbers, 16, async (partNumber) => ({
    partNumber,
    url: await store.presignUploadPart(key, uploadId, partNumber, ttl),
  }));
  return ok(res, { key, uploadId, partSize, parts, expiresAt });
}

// ── complete ────────────────────────────────────────────────────────────────

/** Accepts a bare id or any common YouTube URL form. */
export function extractYoutubeId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    const host = url.hostname.replace(/^www\.|^m\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0] ?? null;
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = url.searchParams.get('v') ?? url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/)?.[1] ?? null;
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const thumbnailKeySchema = z.string().min(1).max(300).optional();

const completeSchema = z
  .object({
    episodeId: z.string(),
    comic: z
      .object({
        pages: z
          .array(
            z.object({
              number: z.number().int().min(1),
              width: z.number().int().positive(),
              height: z.number().int().positive(),
              /** Uploaded sizes (the CLI sends them): the API then needs no storage calls to check or count. */
              bytes: z.number().int().min(0).optional(),
              thumbBytes: z.number().int().min(0).optional(),
            }),
          )
          .min(1)
          .max(5000),
        thumbnailKey: thumbnailKeySchema,
        thumbnailBytes: z.number().int().min(0).optional(),
      })
      .optional(),
    video: z
      .discriminatedUnion('source', [
        z.object({
          source: z.literal('r2'),
          durationSec: z.number().min(0),
          width: z.number().int().min(0),
          height: z.number().int().min(0),
          sizeBytes: z.number().int().positive().optional(),
          thumbnailKey: thumbnailKeySchema,
          thumbnailBytes: z.number().int().min(0).optional(),
          multipart: z
            .object({
              uploadId: z.string().min(1),
              parts: z.array(z.object({ partNumber: z.number().int().min(1), etag: z.string().min(1) })).min(1),
            })
            .optional(),
        }),
        z.object({
          source: z.literal('youtube'),
          youtube: z.string().min(1),
          durationSec: z.number().min(0).default(0),
          width: z.number().int().min(0).default(0),
          height: z.number().int().min(0).default(0),
          thumbnailKey: thumbnailKeySchema,
          thumbnailBytes: z.number().int().min(0).optional(),
        }),
      ])
      .optional(),
  })
  .refine((b) => !!b.comic !== !!b.video, { message: 'Send exactly one of: comic, video' });

async function applyThumbnail(episode: EpisodeDoc, thumbnailKey: string | undefined, thumbnailBytes?: number) {
  if (!thumbnailKey) return;
  if (!thumbnailKey.startsWith(episodeKeys.publicPrefix(String(episode._id)))) {
    throw AppError.badRequest('thumbnailKey must come from presign');
  }
  // A reported size means the uploader got a 200 from storage for it: no HeadObject (B2 Class B) needed.
  const size = thumbnailBytes ?? (await storage.size(thumbnailKey));
  if (size === null) throw AppError.badRequest('Thumbnail was not uploaded');
  episode.thumbnailBytes = size;
  if (episode.thumbnailKey && episode.thumbnailKey !== thumbnailKey) {
    await storage.delete(episode.thumbnailKey).catch(() => undefined);
  }
  episode.thumbnailKey = thumbnailKey;
  // Generated by the CLI from the content, so a later re-ingest may replace it (admin uploads set false).
  episode.thumbnailAuto = true;
}

export async function complete(req: Request, res: Response) {
  const body = parse(completeSchema, req.body);
  const episode = await loadEpisode(body.episodeId);
  const id = String(episode._id);

  if (body.comic) {
    expectContentType(episode, 'comic');
    const numbers = body.comic.pages.map((p) => p.number).sort((a, b) => a - b);
    if (numbers.some((n, i) => n !== i + 1)) throw AppError.badRequest('Pages must be numbered 1..N without gaps');

    const pages: IPage[] = body.comic.pages
      .map((p) => ({ ...p, key: episodeKeys.page(id, p.number), thumbKey: episodeKeys.thumb(id, p.number) }))
      .sort((a, b) => a.number - b.number);
    // Uploaders that report every size (the ingest CLI) got a 200 from storage for each file, so the
    // API trusts them and makes no storage calls. Others are checked with a HeadObject per file
    // (2 B2 Class B calls per page), and the sizes found are saved.
    const reported = pages.every((p) => p.bytes !== undefined && p.thumbBytes !== undefined);
    if (!reported) {
      const missing = (
        await mapLimit(pages, 8, async (p) => {
          const [full, thumb] = await Promise.all([storage.size(p.key), storage.size(p.thumbKey)]);
          if (full !== null) p.bytes = full;
          if (thumb !== null) p.thumbBytes = thumb;
          return full === null || thumb === null ? p.number : null;
        })
      ).filter((n): n is number => n !== null);
      if (missing.length) throw AppError.badRequest('Some pages were not uploaded', { missingPages: missing });
    }

    // A shorter re-ingest leaves old pages behind: delete them.
    for (let n = pages.length + 1; n <= episode.pages.length; n++) {
      await storage.delete(episodeKeys.page(id, n)).catch(() => undefined);
      await storage.delete(episodeKeys.thumb(id, n)).catch(() => undefined);
    }
    await applyThumbnail(episode, body.comic.thumbnailKey, body.comic.thumbnailBytes);
    episode.pages = pages;
    episode.pagesVersion += 1;
  } else if (body.video) {
    expectContentType(episode, 'video');
    const v = body.video;
    const videoKey = episodeKeys.video(id);

    if (v.source === 'r2') {
      if (v.multipart) await directStorage().completeMultipartUpload(videoKey, v.multipart.uploadId, v.multipart.parts);
      const sizeBytes = v.sizeBytes ?? (await storage.size(videoKey));
      if (sizeBytes === null) throw AppError.badRequest('Video file was not uploaded');
      episode.video = {
        source: 'r2',
        key: videoKey,
        durationSec: v.durationSec,
        width: v.width,
        height: v.height,
        sizeBytes,
      };
    } else {
      const youtubeId = extractYoutubeId(v.youtube);
      if (!youtubeId) throw AppError.badRequest('Not a valid YouTube video id or URL');
      // Switching an episode from R2 to YouTube frees its storage.
      if (episode.video?.source === 'r2')
        await storage.deletePrefix(episodeKeys.videoPrefix(id)).catch(() => undefined);
      episode.video = {
        source: 'youtube',
        youtubeId,
        durationSec: v.durationSec,
        width: v.width,
        height: v.height,
        sizeBytes: 0,
      };
    }
    await applyThumbnail(episode, v.thumbnailKey, v.thumbnailBytes);
  }

  episode.processingStatus = 'ready';
  episode.errorMessage = undefined;
  await episode.save();
  episode.storageBytes = await recomputeEpisodeBytes(episode._id);
  await refreshSeriesStats(episode.seriesId);
  return ok(res, await serializeEpisodeSummary(episode, baseUrlOf(req)), { message: 'Upload complete' });
}

// ── abort ───────────────────────────────────────────────────────────────────

export async function abort(req: Request, res: Response) {
  const body = parse(z.object({ episodeId: z.string(), uploadId: z.string().min(1) }), req.body);
  const store = directStorage();
  const episode = await loadEpisode(body.episodeId);
  try {
    await store.abortMultipartUpload(episodeKeys.video(String(episode._id)), body.uploadId);
  } catch (err) {
    // Unknown/expired uploads (and emulators without AbortMultipartUpload) are fine to ignore.
    console.warn('[uploads] abort failed:', (err as Error).message);
  }
  return ok(res, null, { message: 'Upload aborted' });
}
