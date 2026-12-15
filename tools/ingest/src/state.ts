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

/** Storage calls made today (GMT day), by Backblaze B2 transaction class. See budget.ts. */
export interface B2CallsState {
  kind: 'b2calls';
  /** YYYY-MM-DD in GMT: B2 resets its daily caps at 00:00 GMT. */
  day: string;
  A: number;
  B: number;
  C: number;
}

type Entry = ComicState | VideoState | SeriesState | B2CallsState;

/** Waits synchronously (the state file is written synchronously). */
function pause(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export class StateStore {
  private data: Record<string, Entry> = {};
  private static readonly open_ = new Map<string, StateStore>();

  /** One store per file, so every part of a run (episodes, budget) writes the same data. */
  static open(file: string): StateStore {
    const abs = path.resolve(file);
    let store = StateStore.open_.get(abs);
    if (!store) {
      store = new StateStore(abs);
      StateStore.open_.set(abs, store);
    }
    return store;
  }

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
    // Windows: antivirus or the search indexer can hold the file for a moment (EPERM/EBUSY on
    // rename). Retry briefly instead of failing the episode.
    for (let attempt = 1; ; attempt++) {
      try {
        fs.renameSync(tmp, this.file);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '') || attempt >= 8) throw err;
        pause(100 * attempt);
      }
    }
  }
}
