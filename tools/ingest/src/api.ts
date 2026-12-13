/**
 * Thin client for the FAP admin API, authenticated with the ingest key (X-Ingest-Key).
 * Network errors and 5xx responses are retried; 4xx errors are reported immediately.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config';
import { retry } from './util';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
    public readonly retryable = status === 0 || status >= 500,
  ) {
    super(message);
  }
}

export interface SeriesDto {
  id: string;
  slug: string;
  title: string;
  coverUrl: string | null;
  storageBytes: number;
  isMature?: boolean;
}

export interface EpisodeDto {
  id: string;
  seriesId: string;
  contentType: 'comic' | 'video';
  number: number;
  title: string;
  pageCount: number;
  processingStatus: 'uploaded' | 'processing' | 'ready' | 'failed' | null;
  publishStatus: 'draft' | 'scheduled' | 'published';
  video: { source: 'r2' | 'youtube'; durationSec: number; sizeBytes: number } | null;
  storageBytes: number;
}

export interface PresignedFile {
  role: string;
  index?: number;
  key: string;
  url: string;
  headers: Record<string, string>;
}

export interface UsageDto {
  usedBytes: number;
  budgetBytes: number;
  budgetGb: number;
  /** b2 | r2 | s3 | local (older servers don't send it). */
  provider?: string;
  /** Backblaze B2: free downloads per month (3× stored); null elsewhere. */
  freeEgressBytesPerMonth?: number | null;
  percent: number;
  level: 'ok' | 'warning' | 'critical';
  thresholds: { warningPercent: number; criticalPercent: number };
  breakdown: {
    comics: { bytes: number; episodes: number };
    videos: { bytes: number; episodes: number; youtubeEpisodes: number };
    images: { bytes: number };
  };
}

export interface VerifyDto {
  series: { id: string; slug: string; missing: string[] };
  episodes: {
    id: string;
    contentType: 'comic' | 'video';
    number: number;
    title: string;
    processingStatus: string | null;
    source: string | null;
    objects: number;
    missing: string[];
  }[];
  problems: number;
}

export type FileRole =
  | { role: 'page' | 'pageThumb'; index: number; contentType: 'image/webp' }
  | { role: 'thumbnail'; contentType: 'image/webp' | 'image/jpeg' | 'image/png' };

async function request<T>(method: string, urlPath: string, body?: unknown | FormData): Promise<T> {
  const { API_URL, INGEST_API_KEY } = config();
  return retry(`${method} ${urlPath}`, async () => {
    let res: Response;
    try {
      const isForm = body instanceof FormData;
      res = await fetch(`${API_URL}${urlPath}`, {
        method,
        headers: { 'X-Ingest-Key': INGEST_API_KEY, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      throw new ApiError(`can't reach the API at ${API_URL} (${(err as Error).message})`, 0);
    }
    const json = (await res.json().catch(() => null)) as {
      success?: boolean;
      data?: T;
      message?: string;
      details?: unknown;
    } | null;
    if (!res.ok || !json?.success) {
      throw new ApiError(json?.message ?? `HTTP ${res.status}`, res.status, json?.details);
    }
    return json.data as T;
  });
}

export const api = {
  async getSeries(slug: string): Promise<SeriesDto | null> {
    try {
      return await request<SeriesDto>('GET', `/admin/series/${encodeURIComponent(slug)}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },
  createSeries: (input: Record<string, unknown>) => request<SeriesDto>('POST', '/admin/series', input),
  updateSeries: (id: string, patch: Record<string, unknown>) =>
    request<SeriesDto>('PATCH', `/admin/series/${encodeURIComponent(id)}`, patch),
  async uploadCover(seriesId: string, file: string): Promise<SeriesDto> {
    const form = new FormData();
    const ext = path.extname(file).toLowerCase();
    const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    form.append('image', new Blob([await fs.readFile(file)], { type }), path.basename(file));
    return request<SeriesDto>('POST', `/admin/series/${seriesId}/cover`, form);
  },
  listEpisodes: (seriesId: string, type: 'comic' | 'video') =>
    request<EpisodeDto[]>('GET', `/admin/episodes?seriesId=${seriesId}&type=${type}`),
  createEpisode: (input: { seriesId: string; contentType: 'comic' | 'video'; number: number; title: string }) =>
    request<EpisodeDto>('POST', '/admin/episodes', input),
  updateEpisode: (id: string, input: { title?: string; publishAt?: string | null }) =>
    request<EpisodeDto>('PATCH', `/admin/episodes/${id}`, input),
  publish: (id: string) => request<EpisodeDto>('POST', `/admin/episodes/${id}/publish`),

  presignFiles: (episodeId: string, files: FileRole[]) =>
    request<{ uploads: PresignedFile[] }>('POST', '/admin/uploads/presign', { episodeId, files }),
  startMultipart: (episodeId: string, sizeBytes: number) =>
    request<{
      key: string;
      uploadId: string;
      partSize: number;
      partCount: number;
      parts: { partNumber: number; url: string }[];
    }>('POST', '/admin/uploads/presign', {
      episodeId,
      multipart: { role: 'video', contentType: 'video/mp4', sizeBytes },
    }),
  resumeMultipart: (episodeId: string, uploadId: string, partNumbers: number[]) =>
    request<{ partSize: number; parts: { partNumber: number; url: string }[] }>('POST', '/admin/uploads/presign', {
      episodeId,
      resume: { uploadId, partNumbers },
    }),
  complete: (body: Record<string, unknown>) => request<EpisodeDto>('POST', '/admin/uploads/complete', body),
  abort: (episodeId: string, uploadId: string) =>
    request<null>('POST', '/admin/uploads/abort', { episodeId, uploadId }),

  usage: () => request<UsageDto>('GET', '/admin/storage/usage'),
  verify: (seriesId: string) => request<VerifyDto>('GET', `/admin/storage/verify?seriesId=${seriesId}`),
};

/** PUT a body to a presigned storage URL (with retries); returns the ETag. */
export async function putToStorage(url: string, body: Buffer, contentType: string, label: string): Promise<string> {
  return retry(label, async () => {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'PUT',
        body,
        headers: { 'Content-Type': contentType },
        signal: AbortSignal.timeout(10 * 60_000),
      });
    } catch (err) {
      throw new ApiError(`upload failed (${(err as Error).message})`, 0);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      // 403/404 usually mean the presigned URL expired or the multipart upload is gone: not retryable here.
      throw new ApiError(`storage rejected the upload: HTTP ${res.status} ${text.slice(0, 200)}`, res.status);
    }
    return res.headers.get('etag') ?? '';
  });
}
