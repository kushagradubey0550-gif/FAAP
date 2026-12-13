/** Messages shared by the commands: YouTube instructions and the Backblaze B2 download allowance. */
import type { UsageDto } from './api';
import { formatBytes } from './util';

/** Shown when a video should go to YouTube but its ep-NNN.json has no id yet. */
export function youtubeHelp(file: string): string {
  return (
    `${file} has no YouTube id. Upload it to YouTube as Unlisted, copy the id from its link ` +
    `(https://youtu.be/<ID>), and put {"youtubeId": "<ID>"} in its ep-NNN.json; or pass --source storage ` +
    `to upload it to the bucket instead. Steps: tools/ingest/README.md, "Videos on YouTube".`
  );
}

/**
 * Backblaze B2 gives free downloads up to 3× the data stored per month and charges for the rest.
 * Video uses that up quickly (a reader downloads every minute they watch), comic pages much less
 * (the app keeps pages it has shown in its image cache).
 */
export function egressAdvice(u: UsageDto): string[] {
  if (u.provider !== 'b2' || u.freeEgressBytesPerMonth == null) return [];
  const free = u.freeEgressBytesPerMonth;
  const lines = [
    `Backblaze B2: downloads are free up to 3× what you store, about ${formatBytes(free)} a month right now; ` +
      'B2 charges for more. Set a download cap in B2 → Caps & Alerts so a busy day can’t run up a bill.',
  ];
  const { comics, videos } = u.breakdown;
  if (comics.episodes > 0 && comics.bytes > 0) {
    const perRead = comics.bytes / comics.episodes;
    lines.push(
      `  comics: ~${formatBytes(perRead)} per episode read → about ${Math.floor(free / perRead)} first-time reads a month fit.`,
    );
  }
  const storedVideos = videos.episodes - videos.youtubeEpisodes;
  if (storedVideos > 0 && videos.bytes > 0) {
    const perView = videos.bytes / storedVideos;
    lines.push(
      `  videos: ${storedVideos} in storage, ~${formatBytes(perView)} per full view → only about ${Math.floor(free / perView)} views a month fit.` +
        ' Move them to YouTube (add "youtubeId" to their ep-NNN.json and ingest again; that frees the storage).',
    );
  }
  return lines;
}
