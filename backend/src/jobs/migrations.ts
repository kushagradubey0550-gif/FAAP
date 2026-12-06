/**
 * Idempotent data migrations, run on every server start (and by the seed script).
 * Each step only touches documents that still need it, so re-running is cheap.
 */
import { Episode } from '../models/Episode';
import { Progress } from '../models/Progress';
import { Series } from '../models/Series';
import { refreshSeriesStats } from '../services/series';
import { recomputeEpisodeBytes, recomputeSeriesBytes } from '../services/usage';
import { mapLimit } from '../utils/concurrency';

export async function runMigrations(log: (msg: string) => void = console.log): Promise<void> {
  // 1. Addendum Step 1: every episode before videos existed is a comic.
  const typed = await Episode.updateMany({ contentType: { $exists: false } }, { $set: { contentType: 'comic' } });
  if (typed.modifiedCount) log(`[migrate] set contentType=comic on ${typed.modifiedCount} episode(s)`);

  // 2. Unique index moved from (seriesId, number) to (seriesId, contentType, number).
  //    syncIndexes drops indexes that are no longer declared and creates the new ones.
  const dropped = await Episode.syncIndexes();
  if (dropped.length) log(`[migrate] episode indexes dropped: ${dropped.join(', ')}`);
  await Promise.all([Series.syncIndexes(), Progress.syncIndexes()]);

  // 3. Byte accounting for data created before storageBytes existed.
  const episodes = await Episode.find({ storageBytes: { $exists: false } }).select('_id');
  await mapLimit(episodes, 4, (e) => recomputeEpisodeBytes(e._id));
  const series = await Series.find({ storageBytes: { $exists: false } }).select('_id');
  await mapLimit(series, 4, (s) => recomputeSeriesBytes(s._id));
  if (episodes.length || series.length) {
    log(`[migrate] computed storageBytes for ${episodes.length} episode(s), ${series.length} series`);
  }

  // 4. hasComics / hasVideos flags for series created before they existed.
  const unflagged = await Series.find({ hasComics: { $exists: false } }).select('_id');
  await mapLimit(unflagged, 4, (s) => refreshSeriesStats(s._id));
  if (unflagged.length) log(`[migrate] refreshed stats for ${unflagged.length} series`);

  // 5. Phase 3 notifications: public series that already had episodes before announcements
  //    existed count as announced, so their next episode goes to favoriters, not to everyone as
  //    "new series". (A series made public later is announced at that moment.)
  const announced = await Series.updateMany(
    { isPublished: true, announcedAt: { $exists: false }, episodeCount: { $gt: 0 } },
    { $set: { announcedAt: new Date() } },
    { timestamps: false },
  );
  if (announced.modifiedCount) log(`[migrate] marked ${announced.modifiedCount} existing series as announced`);

  // 6. Phase 3 downloads: page bytes (the offline download size) for comics processed earlier.
  const unsized = await Episode.find({ contentType: 'comic', 'pages.0': { $exists: true }, pagesBytes: { $exists: false } }).select('_id');
  await mapLimit(unsized, 4, (e) => recomputeEpisodeBytes(e._id));
  if (unsized.length) log(`[migrate] computed download sizes for ${unsized.length} comic episode(s)`);
}
