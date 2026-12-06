/**
 * Browser → storage uploads with presigned URLs (the API never receives the file).
 * The bucket must allow this origin and expose the ETag header (see backend/README.md, CORS).
 * This is the manual path for small, already-compressed MP4s; big or raw videos go through
 * the ingest CLI, which compresses them first.
 */
import { adminApi, uploadsApi } from '../api/endpoints';
import type { Episode } from '../api/types';
import { formatBytes } from './format';

const PART_CONCURRENCY = 3;

/** PUT with upload progress (fetch can't report it); resolves with the ETag. */
export function putWithProgress(
  url: string,
  body: Blob,
  contentType: string,
  onProgress: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader('ETag');
        if (!etag)
          reject(new Error('Storage did not expose the ETag header: check the bucket CORS rule (ExposeHeaders: ETag)'));
        else resolve(etag);
      } else reject(new Error(`Storage rejected the upload (HTTP ${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Network error while uploading (or the bucket CORS rule blocks this origin)'));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

function withVideo<T>(
  file: File,
  fn: (video: HTMLVideoElement, done: (v: T) => void, fail: (e: Error) => void) => void,
) {
  return new Promise<T>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    const cleanup = () => URL.revokeObjectURL(url);
    video.onerror = () => {
      cleanup();
      reject(new Error("This browser can't read the video. Use an H.264/AAC MP4, or the ingest CLI."));
    };
    fn(
      video,
      (v) => {
        cleanup();
        resolve(v);
      },
      (e) => {
        cleanup();
        reject(e);
      },
    );
    video.src = url;
  });
}

export function readVideoMetadata(file: File) {
  return withVideo<{ durationSec: number; width: number; height: number }>(file, (video, done) => {
    video.onloadedmetadata = () =>
      done({ durationSec: video.duration, width: video.videoWidth, height: video.videoHeight });
  });
}

/** 480×270 WebP frame at `atSec` (cover-cropped). */
export function captureFrame(file: File, atSec: number) {
  return withVideo<Blob>(file, (video, done, fail) => {
    video.onloadedmetadata = () => {
      video.currentTime = Math.min(atSec, Math.max(0, video.duration - 0.1));
    };
    video.onseeked = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 270;
      const ctx = canvas.getContext('2d')!;
      const scale = Math.max(480 / video.videoWidth, 270 / video.videoHeight);
      const w = video.videoWidth * scale;
      const h = video.videoHeight * scale;
      ctx.drawImage(video, (480 - w) / 2, (270 - h) / 2, w, h);
      canvas.toBlob((b) => (b ? done(b) : fail(new Error('Could not capture a thumbnail'))), 'image/webp', 0.78);
    };
  });
}

export interface VideoUploadProgress {
  phase: 'checking' | 'uploading' | 'thumbnail' | 'finishing';
  loaded: number;
  total: number;
}

/**
 * Uploads an MP4 straight to storage (multipart, resumable within the session) and records it on
 * the episode. Refuses uploads that would exceed the storage budget, like the CLI.
 */
export async function uploadVideo(opts: {
  episode: Episode;
  file: File;
  onProgress: (p: VideoUploadProgress) => void;
  signal: AbortSignal;
}): Promise<Episode> {
  const { episode, file, onProgress, signal } = opts;
  if (file.type !== 'video/mp4' && !file.name.toLowerCase().endsWith('.mp4')) {
    throw new Error('Only MP4 (H.264/AAC) files can be uploaded here. Convert other formats with the ingest CLI.');
  }
  onProgress({ phase: 'checking', loaded: 0, total: file.size });
  const meta = await readVideoMetadata(file);

  const usage = await adminApi.usage();
  const after = usage.usedBytes - episode.storageBytes + file.size;
  if (after > usage.budgetBytes) {
    throw new Error(
      `Uploading would exceed the storage budget (${formatBytes(after)} > ${formatBytes(usage.budgetBytes)}). ` +
        'Host this episode on YouTube instead.',
    );
  }

  const mp = await uploadsApi.startMultipart(episode.id, file.size);
  const loadedByPart = new Map<number, number>();
  const report = () =>
    onProgress({ phase: 'uploading', loaded: [...loadedByPart.values()].reduce((a, b) => a + b, 0), total: file.size });
  const parts: { partNumber: number; etag: string }[] = [];
  try {
    const queue = [...mp.parts];
    await Promise.all(
      Array.from({ length: Math.min(PART_CONCURRENCY, queue.length) }, async () => {
        for (let p = queue.shift(); p; p = queue.shift()) {
          const start = (p.partNumber - 1) * mp.partSize;
          const blob = file.slice(start, Math.min(file.size, start + mp.partSize));
          const partNumber = p.partNumber;
          const etag = await putWithProgress(
            p.url,
            blob,
            'video/mp4',
            (loaded) => {
              loadedByPart.set(partNumber, loaded);
              report();
            },
            signal,
          );
          parts.push({ partNumber, etag });
        }
      }),
    );

    onProgress({ phase: 'thumbnail', loaded: file.size, total: file.size });
    let thumbnailKey: string | undefined;
    try {
      const frame = await captureFrame(file, meta.durationSec * 0.1);
      const { uploads } = await uploadsApi.presignThumbnail(episode.id, 'image/webp');
      await putWithProgress(uploads[0]!.url, frame, 'image/webp', () => undefined, signal);
      thumbnailKey = uploads[0]!.key;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      // A thumbnail is nice to have; the video upload still counts.
    }

    onProgress({ phase: 'finishing', loaded: file.size, total: file.size });
    return await uploadsApi.complete({
      episodeId: episode.id,
      video: {
        source: 'r2',
        durationSec: meta.durationSec,
        width: meta.width,
        height: meta.height,
        thumbnailKey,
        multipart: { uploadId: mp.uploadId, parts },
      },
    });
  } catch (err) {
    await uploadsApi.abort(episode.id, mp.uploadId);
    throw err;
  }
}

/** Accepts a bare id or any common YouTube URL; mirrors the server's validation. */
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
