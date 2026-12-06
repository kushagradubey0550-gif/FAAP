/**
 * CLI settings from tools/ingest/.env (loaded from the package folder, whatever the cwd).
 * Video compression settings live here (not in the API) because ffmpeg runs on this PC.
 */
import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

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

  PAGE_CONCURRENCY: int(4),
  UPLOAD_CONCURRENCY: int(2),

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
  const parsed = schema.safeParse(
    Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v !== '')),
  );
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration (see tools/ingest/.env.example):\n${lines}`);
  }
  cached = {
    ...parsed.data,
    stateFile: path.resolve(parsed.data.STATE_FILE),
    workDir: path.resolve(parsed.data.WORK_DIR),
  };
  return cached;
}
