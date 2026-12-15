/**
 * Storage accounting against the free-tier budget (STORAGE_BUDGET_GB).
 *
 * `recompute*Bytes` add up the sizes saved with each object (reported by the uploader), and ask
 * storage only for objects saved before sizes were recorded, so normal use makes no B2 Class B calls.
 * The admin dashboard and `fap-ingest usage` both read `storageUsage()`.
 */
import type { Types } from 'mongoose';
import { env } from '../config/env';
import { Episode } from '../models/Episode';
import { Series } from '../models/Series';
import { mapLimit } from '../utils/concurrency';
import { storage } from './storage';

export const WARN_PERCENT = 80;
export const CRITICAL_PERCENT = 95;

/** A storage key and its size when already known (reported by the uploader and saved in the database). */
type Sized = [key: string | undefined | null, bytes?: number | null];

/**
 * Total size of the given objects. Known sizes come from the database; storage is asked (a HeadObject,
 * B2 Class B) only for keys saved before sizes were recorded.
 */
async function sumSizes(items: Sized[]): Promise<number> {
  const seen = new Set<string>();
  let total = 0;
  const unknown: string[] = [];
  for (const [key, bytes] of items) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (typeof bytes === 'number') total += bytes;
    else unknown.push(key);
  }
  const sizes = await mapLimit(unknown, 8, (k) => storage.size(k));
  return sizes.reduce<number>((sum, s) => sum + (s ?? 0), total);
}

/** Recomputes and saves Episode.storageBytes (pages, thumbs, thumbnail, original PDF, video) and pagesBytes. */
export async function recomputeEpisodeBytes(episodeId: Types.ObjectId | string): Promise<number> {
  const ep = await Episode.findById(episodeId).select('+pdfKey pages thumbnailKey thumbnailBytes video');
  if (!ep) return 0;
  const pagesBytes = await sumSizes(ep.pages.map((p) => [p.key, p.bytes]));
  const otherBytes = await sumSizes([
    ...ep.pages.map((p): Sized => [p.thumbKey, p.thumbBytes]),
    [ep.thumbnailKey, ep.thumbnailBytes],
    [ep.pdfKey],
    ep.video?.source === 'r2' ? [ep.video.key, ep.video.sizeBytes || undefined] : [undefined],
  ]);
  const bytes = pagesBytes + otherBytes;
  await Episode.updateOne({ _id: ep._id }, { $set: { storageBytes: bytes, pagesBytes } });
  return bytes;
}

/** Recomputes and saves Series.storageBytes (cover + banner). */
export async function recomputeSeriesBytes(seriesId: Types.ObjectId | string): Promise<number> {
  const series = await Series.findById(seriesId).select('coverKey bannerKey coverBytes bannerBytes');
  if (!series) return 0;
  const bytes = await sumSizes([
    [series.coverKey, series.coverBytes],
    [series.bannerKey, series.bannerBytes],
  ]);
  await Series.updateOne({ _id: series._id }, { $set: { storageBytes: bytes } });
  return bytes;
}

/** Backblaze B2: "free egress up to 3x storage" (monthly, averaged), backblaze.com/cloud-storage/pricing. */
export const B2_FREE_EGRESS_MULTIPLIER = 3;

export function usageLevel(percent: number): 'ok' | 'warning' | 'critical' {
  return percent >= CRITICAL_PERCENT ? 'critical' : percent >= WARN_PERCENT ? 'warning' : 'ok';
}

export interface StorageUsage {
  usedBytes: number;
  budgetBytes: number;
  budgetGb: number;
  /** b2 | r2 | s3 | local (from S3_ENDPOINT, or STORAGE_PROVIDER). */
  provider: string;
  /**
   * Backblaze B2 only: downloads are free up to 3× the data stored (per month); more is billed, and
   * an account without a card can't pay for it. null for other providers (R2 egress is free).
   */
  freeEgressBytesPerMonth: number | null;
  percent: number;
  level: 'ok' | 'warning' | 'critical';
  thresholds: { warningPercent: number; criticalPercent: number };
  breakdown: {
    comics: { bytes: number; episodes: number };
    videos: { bytes: number; episodes: number; youtubeEpisodes: number };
    images: { bytes: number };
  };
}

export async function storageUsage(): Promise<StorageUsage> {
  const [byType, youtubeEpisodes, images] = await Promise.all([
    Episode.aggregate<{ _id: string | null; bytes: number; count: number }>([
      { $group: { _id: '$contentType', bytes: { $sum: '$storageBytes' }, count: { $sum: 1 } } },
    ]),
    Episode.countDocuments({ contentType: 'video', 'video.source': 'youtube' }),
    Series.aggregate<{ bytes: number }>([{ $group: { _id: null, bytes: { $sum: '$storageBytes' } } }]),
  ]);

  const comics = { bytes: 0, episodes: 0 };
  const videos = { bytes: 0, episodes: 0, youtubeEpisodes };
  for (const row of byType) {
    const target = row._id === 'video' ? videos : comics; // legacy docs without contentType are comics
    target.bytes += row.bytes;
    target.episodes += row.count;
  }
  const imageBytes = images[0]?.bytes ?? 0;
  const usedBytes = comics.bytes + videos.bytes + imageBytes;
  const percent = Math.round((usedBytes / env.budgetBytes) * 1000) / 10;

  return {
    usedBytes,
    budgetBytes: env.budgetBytes,
    budgetGb: env.budgetGb,
    provider: env.storageProvider,
    freeEgressBytesPerMonth: env.storageProvider === 'b2' ? usedBytes * B2_FREE_EGRESS_MULTIPLIER : null,
    percent,
    level: usageLevel(percent),
    thresholds: { warningPercent: WARN_PERCENT, criticalPercent: CRITICAL_PERCENT },
    breakdown: { comics, videos, images: { bytes: imageBytes } },
  };
}
