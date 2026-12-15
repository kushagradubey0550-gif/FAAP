/**
 * CLI settings from tools/ingest/.env, or tools/ingest/.env.<name> with `--env <name>` (e.g.
 * `--env production` → .env.production). Loaded from the package folder, whatever the cwd.
 * Video compression settings live here (not in the API) because ffmpeg runs on this PC.
 */
import dotenv from 'dotenv';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

const PACKAGE_DIR = path.resolve(__dirname, '..');
let loadedFile: string | undefined;

/** Loads `.env` or `.env.<name>`. Call before config(); config() loads `.env` if nothing was loaded. */
export function loadEnvFile(name?: string): string {
  const file = path.join(PACKAGE_DIR, name ? `.env.${name}` : '.env');
  if (name && !fs.existsSync(file)) {
    throw new Error(
      `${path.basename(file)} not found in tools/ingest. Copy .env.${name}.example to .env.${name} and fill it in.`,
    );
  }
  dotenv.config({ path: file, quiet: true });
  loadedFile = file;
  return file;
}

/** Which env file the settings came from (for the "→ API …" line). */
export const envFileName = () => (loadedFile ? path.basename(loadedFile) : '(environment)');

/** Where videos go by default: `youtube` (only the id is stored) or `storage` (our S3 bucket; `r2` = old name). */
export type VideoSource = 'r2' | 'youtube';
export function parseVideoSource(v: string): VideoSource {
  const s = v.trim().toLowerCase();
  if (s === 'youtube') return 'youtube';
  if (s === 'storage' || s === 'r2' || s === 'b2' || s === 's3') return 'r2';
  throw new Error(`video source must be youtube or storage (got "${v}")`);
}

const int = (def: number) => z.coerce.number().int().positive().default(def);

const schema = z.object({
  API_URL: z.string().url().default('http://localhost:5000/api'),
  INGEST_API_KEY: z.string().min(32, 'set INGEST_API_KEY in tools/ingest/.env (same value as backend/.env)'),

  PDFTOPPM_PATH: z.string().default('pdftoppm'),
  PDFINFO_PATH: z.string().default('pdfinfo'),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),

  PDF_DPI: int(130),
  WEBP_QUALITY: int(80),
  THUMB_WIDTH: int(300),

  VIDEO_MAX_HEIGHT: int(720),
  VIDEO_CRF: z.coerce.number().int().min(0).max(51).default(28),
  VIDEO_PRESET: z
    .enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'])
    .default('slow'),
  AUDIO_BITRATE: z
    .string()
    .regex(/^\d+k$/)
    .default('96k'),

  /**
   * Default for videos that have no "youtubeId" and no "source" in their ep-NNN.json:
   * `storage` = compress and upload to the bucket, `youtube` = you upload to YouTube yourself and put
   * the id in ep-NNN.json (production default: B2's free downloads run out fast with video).
   */
  DEFAULT_VIDEO_SOURCE: z
    .string()
    .default('storage')
    .transform((v, ctx) => {
      try {
        return parseVideoSource(v);
      } catch (err) {
        ctx.addIssue({ code: 'custom', message: (err as Error).message });
        return z.NEVER;
      }
    }),

  PAGE_CONCURRENCY: int(4),
  UPLOAD_CONCURRENCY: int(2),
  /** Pause after each API call (ms). API calls run one at a time, so a sleeping free host isn't flooded. */
  API_DELAY_MS: z.coerce.number().int().min(0).default(300),
  /** Stop a run before Backblaze B2's free daily caps (2,500 each; resets 00:00 GMT = 5:30 AM IST). */
  B2_DAILY_LIMIT_B: int(2000),
  B2_DAILY_LIMIT_C: int(2000),

  /** Resume state (which episodes/parts are done). Relative paths resolve against the cwd. */
  STATE_FILE: z.string().default('.ingest-state.json'),
  /** Converted pages / compressed videos are cached here until their upload completes. */
  WORK_DIR: z.string().default(path.join(os.tmpdir(), 'fap-ingest')),
});

export type Config = z.infer<typeof schema> & { stateFile: string; workDir: string };

let cached: Config | undefined;

/** Validates settings on first use (so `--help` works without a configured .env). */
export function config(): Config {
  if (cached) return cached;
  if (!loadedFile) loadEnvFile();
  const parsed = schema.safeParse(
    Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v !== '')),
  );
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration in ${envFileName()} (see tools/ingest/.env.example):\n${lines}`);
  }
  cached = {
    ...parsed.data,
    stateFile: path.resolve(parsed.data.STATE_FILE),
    workDir: path.resolve(parsed.data.WORK_DIR),
  };
  return cached;
}
