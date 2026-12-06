/**
 * Local resume state (.ingest-state.json). Lets re-runs skip finished work and resume a crashed or
 * interrupted upload: which page files were already uploaded, and which multipart parts (with
 * their ETags) are done. Writes are atomic (temp file + rename) so a crash can't corrupt it.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface ComicState {
  kind: 'comic';
  episodeId: string;
  fingerprint: string;
  status: 'in-progress' | 'done';
  /** Storage keys already uploaded for this fingerprint. */
  uploaded: string[];
  thumbnailKey?: string;
  completedAt?: string;
}

export interface VideoState {
  kind: 'video';
  episodeId: string;
  fingerprint: string;
  status: 'in-progress' | 'done';
  source: 'r2' | 'youtube';
  youtubeId?: string;
  compressed?: { file: string; fingerprint: string; sizeBytes: number };
  thumbnailKey?: string;
  multipart?: {
    uploadId: string;
    partSize: number;
    partCount: number;
    /** Fingerprint of the compressed file these parts belong to. */
    fileFingerprint: string;
    parts: { partNumber: number; etag: string }[];
  };
  completedAt?: string;
}

export interface SeriesState {
  kind: 'series';
  seriesId: string;
  coverFingerprint?: string;
}

type Entry = ComicState | VideoState | SeriesState;

export class StateStore {
  private data: Record<string, Entry> = {};

  constructor(private readonly file: string) {
    if (fs.existsSync(file)) {
      try {
        this.data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Entry>;
      } catch {
        throw new Error(`Can't read ${file}; delete it to start fresh`);
      }
    }
  }

  static key(seriesSlug: string, type: 'comic' | 'video' | 'series', number?: number) {
    return type === 'series' ? `${seriesSlug}/series` : `${seriesSlug}/${type}/${number}`;
  }

  get<T extends Entry>(key: string): T | undefined {
    return this.data[key] as T | undefined;
  }

  set(key: string, value: Entry): void {
    this.data[key] = value;
    this.flush();
  }

  delete(key: string): void {
    delete this.data[key];
    this.flush();
  }

  private flush(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}
