import type { Types } from 'mongoose';
import { Episode } from '../models/Episode';
import { Series } from '../models/Series';
import { slugify } from '../utils/slug';

const VISIBLE = { publishStatus: 'published', processingStatus: 'ready' } as const;

/**
 * Recomputes the series' maintained fields from its episodes:
 * episodeCount (published, both types) and hasComics / hasVideos (a visible episode exists).
 */
export async function refreshSeriesStats(seriesId: Types.ObjectId | string): Promise<void> {
  const [episodeCount, hasComics, hasVideos] = await Promise.all([
    Episode.countDocuments({ seriesId, publishStatus: 'published' }),
    Episode.exists({ seriesId, contentType: 'comic', ...VISIBLE }),
    Episode.exists({ seriesId, contentType: 'video', ...VISIBLE }),
  ]);
  await Series.updateOne({ _id: seriesId }, { $set: { episodeCount, hasComics: !!hasComics, hasVideos: !!hasVideos } });
}

/** Returns a slug for `title` that is not used by any other series. */
export async function uniqueSlug(title: string, excludeId?: string): Promise<string> {
  const base = slugify(title);
  for (let i = 0; ; i++) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    const clash = await Series.exists({ slug: candidate, ...(excludeId ? { _id: { $ne: excludeId } } : {}) });
    if (!clash) return candidate;
  }
}
