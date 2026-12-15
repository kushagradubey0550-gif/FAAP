/**
 * Bulk mode: `fap-ingest folder --dir ./content`
 *
 *   content/<series-slug>/series.json   { title, description, genres[], status, cover, readingMode?, readingDirection?, published?, mature? }
 *                        /cover.jpg
 *                        /comics/ep-001.pdf  (+ optional ep-001.json { title, publishAt })
 *                        /videos/ep-001.mp4  (+ optional ep-001.json { title, publishAt, youtubeId, source })
 *
 * A videos/ep-NNN.json with a youtubeId and no media file is a YouTube-only episode.
 * Re-running is safe: finished episodes are skipped and interrupted ones resume.
 */
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { youtubeHelp } from './advice';
import { api, putToStorage, type SeriesDto } from './api';
import { BudgetStop } from './budget';
import { parseVideoSource, type VideoSource } from './config';
import { ingestComic } from './comic';
import { findEpisode, type Outcome, type RunOptions } from './episodes';
import { StateStore, type SeriesState } from './state';
import { fingerprint, formatBytes, log } from './util';
import { ingestVideo } from './video';

const VIDEO_EXT = /\.(mp4|mkv|mov|webm|m4v|avi)$/i;

const seriesJsonSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(''),
  genres: z.array(z.string()).default([]),
  status: z.enum(['ongoing', 'completed', 'hiatus']).default('ongoing'),
  cover: z.string().optional(),
  readingMode: z.enum(['vertical', 'horizontal']).optional(),
  readingDirection: z.enum(['ltr', 'rtl']).optional(),
  published: z.boolean().default(false),
  /** 18+ series: only adults who turned on "Show mature content" see it. */
  mature: z.boolean().optional(),
});

const episodeJsonSchema = z.object({
  title: z.string().min(1).optional(),
  publishAt: z.string().datetime({ offset: true }).nullable().optional(),
  youtubeId: z.string().min(1).optional(),
  /** Videos only: "storage" or "youtube", overriding DEFAULT_VIDEO_SOURCE / --source for this episode. */
  source: z.enum(['storage', 'youtube', 'r2']).optional(),
});

export type SeriesMeta = z.infer<typeof seriesJsonSchema>;
export type EpisodeMeta = z.infer<typeof episodeJsonSchema>;

export interface PlannedEpisode {
  number: number;
  file?: string;
  meta: EpisodeMeta;
}

export interface PlannedSeries {
  slug: string;
  dir: string;
  meta: SeriesMeta;
  coverFile?: string;
  comics: PlannedEpisode[];
  videos: PlannedEpisode[];
  /** Media files that were not picked up because their name isn't `ep-<number>.<ext>`. */
  skipped: string[];
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function readJson<T>(file: string, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file}: invalid JSON (${(err as Error).message})`, { cause: err });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}

async function scanEpisodes(
  dir: string,
  isMedia: (f: string) => boolean,
  allowJsonOnly: boolean,
  skipped: string[],
): Promise<PlannedEpisode[]> {
  if (!fsSync.existsSync(dir)) return [];
  const files = await fs.readdir(dir);
  const byNumber = new Map<number, PlannedEpisode>();
  for (const f of files) {
    const m = /^ep-(\d+)\.([a-z0-9]+)$/i.exec(f);
    if (!m) {
      if (isMedia(f)) skipped.push(path.join(dir, f));
      continue;
    }
    const number = Number(m[1]);
    const entry = byNumber.get(number) ?? { number, meta: {} };
    if (f.toLowerCase().endsWith('.json')) entry.meta = await readJson(path.join(dir, f), episodeJsonSchema);
    else if (isMedia(f)) {
      if (entry.file) throw new Error(`${dir}: more than one media file for episode ${number}`);
      entry.file = path.join(dir, f);
    } else continue;
    byNumber.set(number, entry);
  }
  return [...byNumber.values()]
    .filter((e) => e.file || (allowJsonOnly && e.meta.youtubeId))
    .sort((a, b) => a.number - b.number);
}

/** Reads the content folder layout (no network, no conversion). */
export async function scanContent(root: string): Promise<PlannedSeries[]> {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const plans: PlannedSeries[] = [];
  for (const e of entries.filter((x) => x.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = path.join(root, e.name);
    const seriesFile = path.join(dir, 'series.json');
    if (!fsSync.existsSync(seriesFile)) continue;
    if (!SLUG.test(e.name)) throw new Error(`${dir}: folder name must be a slug (lowercase letters, digits, dashes)`);
    const meta = await readJson(seriesFile, seriesJsonSchema);
    const coverFile = meta.cover ? path.join(dir, meta.cover) : undefined;
    if (coverFile && !fsSync.existsSync(coverFile))
      throw new Error(`${seriesFile}: cover file "${meta.cover}" not found`);
    const skipped: string[] = [];
    plans.push({
      slug: e.name,
      dir,
      meta,
      coverFile,
      comics: await scanEpisodes(path.join(dir, 'comics'), (f) => f.toLowerCase().endsWith('.pdf'), false, skipped),
      videos: await scanEpisodes(path.join(dir, 'videos'), (f) => VIDEO_EXT.test(f), true, skipped),
      skipped,
    });
  }
  return plans;
}

/**
 * Projects total storage after the remaining R2 uploads, using the compression ratio measured so
 * far. If it doesn't fit, lists episodes (from the end) to move to YouTube. It only recommends.
 */
export function planBudget(
  usedBytes: number,
  budgetBytes: number,
  remaining: { label: string; rawBytes: number }[],
  ratio: number,
): { projected: number; fits: boolean; moveToYoutube: string[] } {
  const est = remaining.map((r) => ({ ...r, est: r.rawBytes * ratio }));
  let projected = usedBytes + est.reduce((t, r) => t + r.est, 0);
  const fits = projected <= budgetBytes;
  const moveToYoutube: string[] = [];
  for (let i = est.length - 1; i >= 0 && projected > budgetBytes; i--) {
    projected -= est[i]!.est;
    moveToYoutube.unshift(est[i]!.label);
  }
  return { projected: usedBytes + est.reduce((t, r) => t + r.est, 0), fits, moveToYoutube };
}

const DEFAULT_RATIO = 0.35; // until the first video of this run has been measured

export interface FolderOptions extends RunOptions {
  only?: 'comics' | 'videos';
  series?: string;
  /** Where videos without "youtubeId"/"source" in their ep-NNN.json go (DEFAULT_VIDEO_SOURCE or --source). */
  videoSource: VideoSource;
  targetMb?: number;
  allowOverBudget: boolean;
}

/** A video with a youtubeId always uses it; otherwise its ep-NNN.json "source", else the run's default. */
export function videoSourceFor(ep: PlannedEpisode, fallback: VideoSource): VideoSource {
  if (ep.meta.youtubeId) return 'youtube';
  return ep.meta.source ? parseVideoSource(ep.meta.source) : fallback;
}

async function ensureSeries(plan: PlannedSeries, state: StateStore, opts: RunOptions): Promise<SeriesDto> {
  let series = await api.getSeries(plan.slug);
  if (!series) {
    if (opts.dryRun) {
      log.step(`would create series "${plan.meta.title}"`);
      return { id: '', slug: plan.slug, title: plan.meta.title, coverUrl: null, storageBytes: 0 };
    }
    const m = plan.meta;
    series = await api.createSeries({
      slug: plan.slug,
      title: m.title,
      description: m.description,
      genres: m.genres,
      status: m.status,
      isPublished: m.published,
      isMature: m.mature ?? false,
      ...(m.readingMode ? { readingMode: m.readingMode } : {}),
      ...(m.readingDirection ? { readingDirection: m.readingDirection } : {}),
    });
    log.ok(`created series "${series.title}"`);
  } else if (plan.meta.mature !== undefined && plan.meta.mature !== (series.isMature ?? false) && !opts.dryRun) {
    // The 18+ flag is the one series setting kept in sync with series.json (it decides who may see the series).
    series = await api.updateSeries(series.id, { isMature: plan.meta.mature });
    log.ok(`marked series "${series.title}" as ${plan.meta.mature ? 'mature (18+)' : 'not mature'}`);
  }
  if (plan.coverFile && !opts.dryRun) {
    const key = StateStore.key(plan.slug, 'series');
    const st = state.get<SeriesState>(key);
    const fp = await fingerprint(plan.coverFile);
    if (!series.coverUrl || st?.coverFingerprint !== fp) {
      series = await uploadSeriesImage(series.id, 'cover', plan.coverFile);
      state.set(key, { kind: 'series', seriesId: series.id, coverFingerprint: fp });
      log.ok('cover uploaded');
    }
  }
  return series;
}

export async function ingestFolder(root: string, state: StateStore, opts: FolderOptions): Promise<Outcome[]> {
  const plans = (await scanContent(path.resolve(root))).filter((p) => !opts.series || p.slug === opts.series);
  if (!plans.length) throw new Error(`no series found in ${root} (each needs a <slug>/series.json)`);
  const outcomes: Outcome[] = [];
  let measured = { raw: 0, compressed: 0 };

  for (const plan of plans) {
    log.info(`\n━━ ${plan.slug}: ${plan.comics.length} comic(s), ${plan.videos.length} video(s)`);
    for (const f of plan.skipped) {
      const ext = path.extname(f).toLowerCase();
      log.warn(`skipped ${path.relative(path.resolve(root), f)}: rename it to ep-<number>${ext}, e.g. ep-001${ext}`);
    }
    const series = await ensureSeries(plan, state, opts);

    if (opts.only !== 'videos') {
      for (const ep of plan.comics) {
        outcomes.push(
          await guard(plan.slug, 'comic', ep.number, () =>
            ingestComic(
              {
                series,
                number: ep.number,
                title: ep.meta.title ?? `Episode ${ep.number}`,
                file: ep.file!,
                publishAt: ep.meta.publishAt,
              },
              state,
              opts,
            ),
          ),
        );
      }
    }

    if (opts.only !== 'comics') {
      for (let i = 0; i < plan.videos.length; i++) {
        const ep = plan.videos[i]!;
        const source = videoSourceFor(ep, opts.videoSource);

        // Budget projection for the storage videos still to go in this series.
        if (source === 'r2' && !opts.dryRun) await projectBudget(plan, i, series, measured, opts.videoSource);

        const outcome = await guard(plan.slug, 'video', ep.number, async () => {
          if (source === 'youtube' && !ep.meta.youtubeId) {
            log.info(`\n▶ ${plan.slug} · video ${ep.number} · ${ep.file ? path.basename(ep.file) : ''}`);
            throw new Error(youtubeHelp(`videos/${ep.file ? path.basename(ep.file) : `ep-${ep.number}`}`));
          }
          return ingestVideo(
            {
              series,
              number: ep.number,
              title: ep.meta.title ?? `Episode ${ep.number}`,
              file: ep.file,
              source,
              youtubeId: ep.meta.youtubeId,
              publishAt: ep.meta.publishAt,
              targetMb: opts.targetMb,
              allowOverBudget: opts.allowOverBudget,
            },
            state,
            opts,
          );
        });
        if (outcome.action === 'ingested' && source === 'r2' && 'rawBytes' in outcome) {
          measured = {
            raw: measured.raw + (outcome as { rawBytes: number }).rawBytes,
            compressed: measured.compressed + outcome.bytes,
          };
        }
        outcomes.push(outcome);
      }
    }
  }
  return outcomes;
}

async function projectBudget(
  plan: PlannedSeries,
  fromIndex: number,
  series: SeriesDto,
  measured: { raw: number; compressed: number },
  fallback: VideoSource,
) {
  const remaining: { label: string; rawBytes: number }[] = [];
  for (const ep of plan.videos.slice(fromIndex)) {
    if (videoSourceFor(ep, fallback) !== 'r2' || !ep.file) continue;
    const existing = await findEpisode(series.id, 'video', ep.number);
    if (existing?.processingStatus === 'ready') continue;
    remaining.push({ label: `${plan.slug}/videos/${path.basename(ep.file)}`, rawBytes: (await fs.stat(ep.file)).size });
  }
  if (!remaining.length) return;
  const usage = await api.usage();
  if (usage.provider === 'b2') {
    log.warn(
      'videos in Backblaze B2 use up its free downloads quickly (3× what you store, per month); YouTube is free',
    );
  }
  const ratio = measured.raw ? measured.compressed / measured.raw : DEFAULT_RATIO;
  const plan2 = planBudget(usage.usedBytes, usage.budgetBytes, remaining, ratio);
  log.step(
    `projected storage after ${remaining.length} remaining video(s): ${formatBytes(plan2.projected)} of ${formatBytes(usage.budgetBytes)}` +
      ` (compression ratio ${Math.round(ratio * 100)}%${measured.raw ? '' : ', estimated'})`,
  );
  if (!plan2.fits) {
    log.warn('that exceeds the storage budget. Recommendation (nothing is changed automatically):');
    log.warn('host these on YouTube (Unlisted) by adding "youtubeId" to their ep-NNN.json:');
    for (const label of plan2.moveToYoutube) log.warn(`  - ${label}`);
  }
}

/**
 * Resizes a cover/banner here (same as the API's preset: WebP, cover-fit) and PUTs it straight to
 * storage, so the image never passes through the API and no storage reads are needed.
 */
async function uploadSeriesImage(seriesId: string, role: 'cover' | 'banner', file: string): Promise<SeriesDto> {
  const size = role === 'cover' ? { width: 600, height: 900 } : { width: 1600, height: 900 };
  const webp = await sharp(file)
    .rotate()
    .resize({ ...size, fit: 'cover' })
    .webp({ quality: 82 })
    .toBuffer();
  const { key, url } = await api.presignSeriesImage(seriesId, role);
  await putToStorage(url, webp, 'image/webp', `upload ${role}`);
  return api.completeSeriesImage(seriesId, role, key, webp.length);
}

async function guard(
  series: string,
  type: 'comic' | 'video',
  number: number,
  fn: () => Promise<Outcome>,
): Promise<Outcome> {
  const started = Date.now();
  try {
    return await fn();
  } catch (err) {
    if (err instanceof BudgetStop) throw err; // stop the whole run, not just this episode
    log.error((err as Error).message);
    return {
      series,
      type,
      number,
      action: 'failed',
      detail: (err as Error).message.slice(0, 70),
      bytes: 0,
      seconds: (Date.now() - started) / 1000,
    };
  }
}
