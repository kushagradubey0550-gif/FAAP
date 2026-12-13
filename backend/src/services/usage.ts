/**
 * Storage accounting against the free-tier budget (STORAGE_BUDGET_GB).
 *
 * Byte counts are not tracked by hand: `recompute*Bytes` ask storage for the real size of every
 * object an episode/series references, so the totals always match what is actually stored.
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

async function sumSizes(keys: (string | undefined | null)[]): Promise<number> {
  const unique = [...new Set(keys.filter((k): k is string => !!k))];
  const sizes = await mapLimit(unique, 8, (k) => storage.size(k));
  return sizes.reduce<number>((total, s) => total + (s ?? 0), 0);
}

/** Recomputes and saves Episode.storageBytes (pages, thumbs, thumbnail, original PDF, video) and pagesBytes. */
export async function recomputeEpisodeBytes(episodeId: Types.ObjectId | string): Promise<number> {
  const ep = await Episode.findById(episodeId).select('+pdfKey pages thumbnailKey video');
  if (!ep) return 0;
  const pagesBytes = await sumSizes(ep.pages.map((p) => p.key));
  const otherBytes = await sumSizes([
    ...ep.pages.map((p) => p.thumbKey),
    ep.thumbnailKey,
    ep.pdfKey,
    ep.video?.source === 'r2' ? ep.video.key : undefined,
  ]);
  const bytes = pagesBytes + otherBytes;
  await Episode.updateOne({ _id: ep._id }, { $set: { storageBytes: bytes, pagesBytes } });
  return bytes;
}

/** Recomputes and saves Series.storageBytes (cover + banner). */
export async function recomputeSeriesBytes(seriesId: Types.ObjectId | string): Promise<number> {
  const series = await Series.findById(seriesId).select('coverKey bannerKey');
  if (!series) return 0;
  const bytes = await sumSizes([series.coverKey, series.bannerKey]);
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
