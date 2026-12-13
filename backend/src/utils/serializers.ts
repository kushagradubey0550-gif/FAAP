/**
 * Converts DB documents to API shapes. Storage keys become URLs here, so the
 * DB never stores host-specific or expiring URLs.
 */
import type { Request } from 'express';
import { env } from '../config/env';
import type { IEpisode } from '../models/Episode';
import type { ISeries } from '../models/Series';
import { pageUrl, publicUrl, videoUrl } from '../services/storage';

type WithId<T> = T & { _id: unknown };

/** Origin used to build local media URLs — the host the client used to reach us (LAN IP on phones). */
export function baseUrlOf(req: Request): string {
  if (env.PUBLIC_BASE_URL) return env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

export async function serializeSeries(s: WithId<ISeries>, base: string) {
  const [coverUrl, bannerUrl] = await Promise.all([publicUrl(s.coverKey, base), publicUrl(s.bannerKey, base)]);
  return {
    id: String(s._id),
    title: s.title,
    slug: s.slug,
    description: s.description,
    coverUrl,
    bannerUrl,
    genres: s.genres,
    status: s.status,
    readingMode: s.readingMode,
    readingDirection: s.readingDirection,
    isFeatured: s.isFeatured,
    isPublished: s.isPublished,
    isMature: s.isMature ?? false,
    episodeCount: s.episodeCount,
    hasComics: s.hasComics ?? false,
    hasVideos: s.hasVideos ?? false,
    storageBytes: s.storageBytes ?? 0,
    totalReads: s.totalReads,
    ratingAvg: s.ratingAvg,
    ratingCount: s.ratingCount,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export async function serializeEpisodeSummary(e: WithId<IEpisode>, base: string) {
  return {
    id: String(e._id),
    seriesId: String(e.seriesId),
    contentType: e.contentType ?? 'comic',
    number: e.number,
    title: e.title,
    thumbnailUrl: await publicUrl(e.thumbnailKey, base),
    pageCount: e.pages?.length ?? 0,
    // Safe video metadata only — never the storage key; stream URLs come from the detail endpoint.
    video: e.video
      ? {
          source: e.video.source,
          durationSec: e.video.durationSec,
          width: e.video.width,
          height: e.video.height,
          sizeBytes: e.video.sizeBytes,
        }
      : null,
    storageBytes: e.storageBytes ?? 0,
    /** Size of an offline download (pages, or the stored video); null when it can't be downloaded (YouTube). */
    downloadBytes:
      (e.contentType ?? 'comic') === 'comic'
        ? (e.pagesBytes ?? null)
        : e.video?.source === 'r2'
          ? e.video.sizeBytes
          : null,
    processingStatus: e.processingStatus ?? null,
    errorMessage: e.errorMessage ?? null,
    publishStatus: e.publishStatus,
    publishAt: e.publishAt ?? null,
    publishedAt: e.publishedAt ?? null,
    accessType: e.accessType,
    reads: e.reads,
    likes: e.likes,
    ratingAvg: e.ratingAvg,
    ratingCount: e.ratingCount,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
}

/** Episode with page URLs (signed, short-lived). `cacheKey` is stable across re-signing so clients can cache. */
export async function serializeEpisodeWithPages(e: WithId<IEpisode>, base: string) {
  const pages = await Promise.all(
    e.pages.map(async (p) => ({
      number: p.number,
      width: p.width,
      height: p.height,
      url: await pageUrl(p.key, base),
      thumbUrl: await pageUrl(p.thumbKey, base),
      cacheKey: `${p.key}@v${e.pagesVersion}`,
    })),
  );
  return { ...(await serializeEpisodeSummary(e, base)), pagesVersion: e.pagesVersion, pages };
}

/** Episode detail: comic pages, or the playable video source (signed R2 stream URL / YouTube id). */
export async function serializeEpisodeDetail(e: WithId<IEpisode>, base: string) {
  const withPages = await serializeEpisodeWithPages(e, base);
  if (e.contentType !== 'video' || !e.video) return { ...withPages, playback: null };
  const v = e.video;
  const playback =
    v.source === 'r2' && v.key
      ? { source: 'r2' as const, streamUrl: await videoUrl(v.key, base), durationSec: v.durationSec }
      : { source: 'youtube' as const, youtubeId: v.youtubeId ?? null, durationSec: v.durationSec };
  return { ...withPages, playback };
}
