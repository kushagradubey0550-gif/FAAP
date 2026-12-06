import type { EpisodeDetail } from '../api/types';
import type { DownloadItem } from '../store/downloads';

/**
 * The episode to show: downloaded files when there's a current download (no data used), the
 * server's copy for everything else, and the download's snapshot when the server can't be reached.
 */
export function withDownload(server: EpisodeDetail | undefined, dl: DownloadItem | undefined): EpisodeDetail | undefined {
  if (!dl) return server;
  // Reprocessed since it was downloaded: the download is out of date, read online.
  if (server && server.pagesVersion !== dl.snapshot.pagesVersion) return server;
  const base: EpisodeDetail = server ?? { ...dl.snapshot, pages: [], playback: null, progress: null };
  if (dl.pages) {
    return {
      ...base,
      pages: dl.pages.map((p) => ({
        number: p.number,
        width: p.width,
        height: p.height,
        url: p.uri,
        thumbUrl: p.uri,
        cacheKey: `dl:${dl.episodeId}:${dl.snapshot.pagesVersion}:${p.number}`,
      })),
    };
  }
  if (dl.video) return { ...base, playback: { source: 'r2', streamUrl: dl.video.uri, durationSec: dl.video.durationSec } };
  return base;
}
