/**
 * Scheduled publishing: every minute, publishes episodes whose publishAt has passed, then
 * notifies readers. Also runs at boot (catch-up) and on POST /internal/cron, so a free host that
 * sleeps can be woken by an external pinger (e.g. cron-job.org) and still publish on time.
 */
import { env } from '../config/env';
import { Episode } from '../models/Episode';
import { announceEpisode } from '../services/notify';
import { refreshSeriesStats } from '../services/series';

const TICK_MS = 60_000;
let running: Promise<number> | null = null;

export function publishDueEpisodes(now = new Date()): Promise<number> {
  running ??= (async () => {
    // Only processed episodes; one that is still processing publishes on a later tick.
    const due = await Episode.find({ publishStatus: 'scheduled', publishAt: { $lte: now }, processingStatus: 'ready' })
      .select('_id seriesId publishAt')
      .lean();
    let published = 0;
    for (const ep of due) {
      const r = await Episode.updateOne(
        { _id: ep._id, publishStatus: 'scheduled' },
        { $set: { publishStatus: 'published', publishedAt: ep.publishAt ?? now }, $unset: { publishAt: '' } },
      );
      if (!r.modifiedCount) continue; // someone else got it
      published++;
      await refreshSeriesStats(ep.seriesId);
      await announceEpisode(ep._id).catch((err) => console.error('[scheduler] notify failed:', err));
    }
    if (published && !env.isTest) console.log(`[scheduler] published ${published} scheduled episode(s)`);
    return published;
  })().finally(() => {
    running = null;
  });
  return running;
}

export function startScheduler() {
  const tick = () => void publishDueEpisodes().catch((err) => console.error('[scheduler] failed:', err));
  tick();
  return setInterval(tick, TICK_MS).unref();
}
