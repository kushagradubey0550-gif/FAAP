/**
 * Download queue: one episode at a time; a comic's pages three at a time. Everything is fetched
 * from the same signed URLs the reader uses, straight from storage (nothing runs on the backend).
 */
import { Directory, File, Paths } from 'expo-file-system';
import { fetchEpisode } from '../api/queries';
import type { EpisodeDetail, Page } from '../api/types';
import { useDownloads, type DownloadedPage, type DownloadItem, type EpisodeSnapshot } from '../store/downloads';
import { mapLimit } from '../utils/concurrency';

const PAGE_CONCURRENCY = 3;
const PROGRESS_EVERY_MS = 400;

const root = () => new Directory(Paths.document, 'downloads');
const dirOf = (episodeId: string) => new Directory(Paths.document, 'downloads', episodeId);

const queue: string[] = [];
const controllers = new Map<string, AbortController>();
let running = false;

export class DownloadError extends Error {}

function snapshotOf(ep: EpisodeDetail): EpisodeSnapshot {
  const { pages: _pages, playback: _playback, progress: _progress, engagement: _engagement, ...rest } = ep;
  return rest;
}

/** Adds an episode to the queue. Throws for YouTube episodes (never downloadable). */
export async function downloadEpisode(episodeId: string): Promise<void> {
  const existing = useDownloads.getState().items[episodeId];
  if (existing && existing.status !== 'failed') return;
  const ep = await fetchEpisode(episodeId);
  if (ep.contentType === 'video' && ep.playback?.source !== 'r2') {
    throw new DownloadError('YouTube videos can only be watched online.');
  }
  if (ep.contentType === 'comic' && !ep.pages.length) throw new DownloadError('This episode has no pages yet.');
  useDownloads.getState().put({
    episodeId,
    status: 'queued',
    progress: 0,
    bytes: 0,
    expectedBytes: ep.downloadBytes,
    snapshot: snapshotOf(ep),
    createdAt: Date.now(),
  });
  queue.push(episodeId);
  void pump();
}

/** Stops a running or queued download and deletes what was saved. */
export function cancelDownload(episodeId: string) {
  const i = queue.indexOf(episodeId);
  if (i >= 0) queue.splice(i, 1);
  controllers.get(episodeId)?.abort();
  removeDownload(episodeId);
}

export function removeDownload(episodeId: string) {
  try {
    const dir = dirOf(episodeId);
    if (dir.exists) dir.delete();
  } catch {
    // already gone
  }
  useDownloads.getState().remove(episodeId);
}

export function removeAllDownloads() {
  for (const id of [...queue]) cancelDownload(id);
  for (const c of controllers.values()) c.abort();
  try {
    const dir = root();
    if (dir.exists) dir.delete();
  } catch {
    // nothing to delete
  }
  useDownloads.getState().clear();
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      if (!useDownloads.getState().items[id]) continue; // cancelled while queued
      await run(id);
    }
  } finally {
    running = false;
  }
}

async function run(episodeId: string) {
  const { patch } = useDownloads.getState();
  const controller = new AbortController();
  controllers.set(episodeId, controller);
  patch(episodeId, { status: 'downloading', progress: 0, error: undefined });
  try {
    // Fresh signed URLs (the ones from queueing time may be old by now).
    const ep = await fetchEpisode(episodeId);
    const dir = dirOf(episodeId);
    if (dir.exists) dir.delete();
    dir.create({ intermediates: true, idempotent: true });

    let lastTick = 0;
    const report = (progress: number) => {
      const now = Date.now();
      if (now - lastTick < PROGRESS_EVERY_MS && progress < 1) return;
      lastTick = now;
      patch(episodeId, { progress });
    };

    const result: Partial<DownloadItem> =
      ep.contentType === 'video' && ep.playback?.source === 'r2'
        ? await downloadVideo(ep, ep.playback.streamUrl, dir, controller.signal, report)
        : await downloadPages(ep, dir, controller.signal, report);

    const thumbnailUri = ep.thumbnailUrl ? await saveThumbnail(ep.thumbnailUrl, dir, controller.signal) : null;
    if (!useDownloads.getState().items[episodeId]) return; // cancelled at the last moment
    patch(episodeId, {
      ...result,
      thumbnailUri,
      status: 'done',
      progress: 1,
      bytes: dir.size ?? result.bytes ?? 0,
      snapshot: snapshotOf(ep),
    });
  } catch (err) {
    if (controller.signal.aborted) return; // cancelled: already removed
    patch(episodeId, { status: 'failed', error: friendly(err) });
  } finally {
    controllers.delete(episodeId);
  }
}

async function downloadPages(
  ep: EpisodeDetail,
  dir: Directory,
  signal: AbortSignal,
  report: (p: number) => void,
): Promise<Partial<DownloadItem>> {
  let done = 0;
  const pages = await mapLimit(ep.pages, PAGE_CONCURRENCY, async (p: Page): Promise<DownloadedPage> => {
    const file = await File.downloadFileAsync(p.url, new File(dir, `${p.number}.webp`), { idempotent: true, signal });
    report(++done / ep.pages.length);
    return { number: p.number, width: p.width, height: p.height, uri: file.uri };
  });
  return { pages: pages.sort((a, b) => a.number - b.number) };
}

async function downloadVideo(
  ep: EpisodeDetail,
  url: string,
  dir: Directory,
  signal: AbortSignal,
  report: (p: number) => void,
): Promise<Partial<DownloadItem>> {
  const expected = ep.downloadBytes ?? 0;
  const file = await File.downloadFileAsync(url, new File(dir, 'video.mp4'), {
    idempotent: true,
    signal,
    onProgress: ({ bytesWritten, totalBytes }) => {
      const total = totalBytes > 0 ? totalBytes : expected;
      if (total > 0) report(Math.min(1, bytesWritten / total));
    },
  });
  return { video: { uri: file.uri, durationSec: ep.playback?.durationSec ?? ep.video?.durationSec ?? 0 }, bytes: file.size };
}

async function saveThumbnail(url: string, dir: Directory, signal: AbortSignal): Promise<string | null> {
  try {
    const file = await File.downloadFileAsync(url, new File(dir, 'thumbnail.webp'), { idempotent: true, signal });
    return file.uri;
  } catch {
    return null; // optional
  }
}

function friendly(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/space|ENOSPC|full/i.test(msg)) return 'Not enough storage space on this device.';
  if (/network|connect|timed out|host/i.test(msg)) return 'Connection lost. Tap to try again.';
  return 'Download failed. Tap to try again.';
}
