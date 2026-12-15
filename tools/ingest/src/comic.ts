/**
 * Comic flow (all heavy work on this PC):
 *   pdftoppm -r <DPI> → sharp WebP (q80) + 300px thumbnail + 16:9 episode thumbnail
 *   → presigned PUTs straight to storage → /uploads/complete with every file's size, so the server
 *   needs no storage reads (no Backblaze B2 Class B/C calls) to check or count them.
 *
 * Resumable: converted pages are cached in WORK_DIR, and uploaded keys are recorded in the state
 * file, so a re-run after a crash converts and uploads only what's missing.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { api, putToStorage, type FileRole, type SeriesDto } from './api';
import { config } from './config';
import { ensureEpisode, findEpisode, maybePublish, type Outcome, type RunOptions } from './episodes';
import { StateStore, type ComicState } from './state';
import { fingerprint, formatBytes, log, mapLimit, progress, run, shortHash } from './util';

const WEBP_MAX_DIMENSION = 16383;
sharp.cache(false);

interface PageMeta {
  number: number;
  width: number;
  height: number;
}

export interface ComicJob {
  series: SeriesDto;
  number: number;
  title: string;
  file: string;
  publishAt?: string | null;
}

async function pageCount(pdf: string): Promise<number> {
  const { stdout } = await run(config().PDFINFO_PATH, [pdf]);
  const m = /^Pages:\s+(\d+)/m.exec(stdout);
  if (!m) throw new Error('pdfinfo could not read the page count');
  return Number(m[1]);
}

async function convertPage(png: string, outDir: string, n: number, withEpisodeThumb: boolean): Promise<PageMeta> {
  const cfg = config();
  const full = await sharp(png, { limitInputPixels: false })
    .resize({ width: WEBP_MAX_DIMENSION, height: WEBP_MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: cfg.WEBP_QUALITY })
    .toFile(path.join(outDir, 'pages', `${n}.webp`));
  await sharp(png, { limitInputPixels: false })
    .resize({ width: cfg.THUMB_WIDTH, height: cfg.THUMB_WIDTH * 4, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 70 })
    .toFile(path.join(outDir, 'thumbs', `${n}.webp`));
  if (withEpisodeThumb) {
    await sharp(png, { limitInputPixels: false })
      .resize({ width: 480, height: 270, fit: 'cover', position: 'top' })
      .webp({ quality: 75 })
      .toFile(path.join(outDir, 'thumbnail.webp'));
  }
  return { number: n, width: full.width, height: full.height };
}

/** Converts the PDF into WORK_DIR (or reuses a finished conversion of the same file). */
async function convert(file: string, outDir: string): Promise<PageMeta[]> {
  const metaFile = path.join(outDir, 'pages.json');
  const cached = await fs.readFile(metaFile, 'utf8').catch(() => null);
  if (cached) {
    log.step('reusing converted pages from the previous run');
    return JSON.parse(cached) as PageMeta[];
  }
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(path.join(outDir, 'pages'), { recursive: true });
  await fs.mkdir(path.join(outDir, 'thumbs'), { recursive: true });
  const pngDir = path.join(outDir, 'png');
  await fs.mkdir(pngDir);

  const total = await pageCount(file);
  log.step(`rendering ${total} pages with pdftoppm at ${config().PDF_DPI} DPI`);
  await run(config().PDFTOPPM_PATH, ['-r', String(config().PDF_DPI), '-png', file, path.join(pngDir, 'page')]);
  const pngs = (await fs.readdir(pngDir))
    .map((f) => ({ f, m: /^page-(\d+)\.png$/.exec(f) }))
    .filter((x): x is { f: string; m: RegExpExecArray } => x.m !== null)
    .sort((a, b) => Number(a.m[1]) - Number(b.m[1]))
    .map((x) => path.join(pngDir, x.f));
  if (!pngs.length) throw new Error('the PDF produced no pages');

  const bar = progress('converting', pngs.length);
  const meta = await mapLimit(pngs, config().PAGE_CONCURRENCY, async (png, i) => {
    const m = await convertPage(png, outDir, i + 1, i === 0);
    await fs.rm(png, { force: true });
    bar.add(1);
    return m;
  });
  bar.stop();
  await fs.rm(pngDir, { recursive: true, force: true });
  await fs.writeFile(metaFile, JSON.stringify(meta)); // written last = conversion complete
  return meta;
}

/** Dry run: page count + an estimate from converting page 1 only. */
async function estimate(file: string): Promise<{ pages: number; bytes: number }> {
  const pages = await pageCount(file);
  const tmp = await fs.mkdtemp(path.join(config().workDir, 'estimate-'));
  try {
    await run(config().PDFTOPPM_PATH, [
      '-r',
      String(config().PDF_DPI),
      '-png',
      '-f',
      '1',
      '-l',
      '1',
      file,
      path.join(tmp, 'p'),
    ]);
    const png = (await fs.readdir(tmp)).find((f) => f.endsWith('.png'))!;
    await fs.mkdir(path.join(tmp, 'pages'));
    await fs.mkdir(path.join(tmp, 'thumbs'));
    await convertPage(path.join(tmp, png), tmp, 1, false);
    const one =
      (await fs.stat(path.join(tmp, 'pages', '1.webp'))).size +
      (await fs.stat(path.join(tmp, 'thumbs', '1.webp'))).size;
    return { pages, bytes: one * pages };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

export async function ingestComic(job: ComicJob, state: StateStore, opts: RunOptions): Promise<Outcome> {
  const started = Date.now();
  const base = { series: job.series.slug, type: 'comic' as const, number: job.number };
  const done = (action: Outcome['action'], detail: string, bytes = 0): Outcome => ({
    ...base,
    action,
    detail,
    bytes,
    seconds: (Date.now() - started) / 1000,
  });
  const cfg = config();
  const stateKey = StateStore.key(job.series.slug, 'comic', job.number);
  const fp = await fingerprint(job.file);
  log.info(`\n▶ ${job.series.slug} · comic ${job.number} · ${path.basename(job.file)}`);

  const existing = await findEpisode(job.series.id, 'comic', job.number);
  if (existing?.processingStatus === 'ready' && existing.pageCount > 0 && !opts.force) {
    const prev = state.get<ComicState>(stateKey);
    const note = prev && prev.fingerprint !== fp ? ' (source file changed; use --force to re-ingest)' : '';
    log.ok(`already ready, skipped${note}`);
    return done('skipped', `ready (${existing.pageCount} pages)${note}`, existing.storageBytes);
  }

  if (opts.dryRun) {
    await fs.mkdir(cfg.workDir, { recursive: true });
    const est = await estimate(job.file);
    log.ok(`would convert ${est.pages} pages, ~${formatBytes(est.bytes)}`);
    return done('dry-run', `${est.pages} pages`, est.bytes);
  }

  const episode = await ensureEpisode(job.series, 'comic', job.number, job.title, job.publishAt);
  let st = state.get<ComicState>(stateKey);
  if (!st || st.episodeId !== episode.id || st.fingerprint !== fp || st.status === 'done') {
    st = { kind: 'comic', episodeId: episode.id, fingerprint: fp, status: 'in-progress', uploaded: [] };
    state.set(stateKey, st);
  }

  const workDir = path.join(cfg.workDir, `${episode.id}-${shortHash(fp)}`);
  const pages = await convert(job.file, workDir);

  // Presign only what's still missing (the thumbnail key is reused from the earlier run).
  const uploaded = new Set(st.uploaded);
  const wanted: FileRole[] = [];
  for (const p of pages) {
    if (!uploaded.has(`page:${p.number}`)) wanted.push({ role: 'page', index: p.number, contentType: 'image/webp' });
    if (!uploaded.has(`thumb:${p.number}`))
      wanted.push({ role: 'pageThumb', index: p.number, contentType: 'image/webp' });
  }
  if (!st.thumbnailKey) wanted.push({ role: 'thumbnail', contentType: 'image/webp' });
  if (uploaded.size) log.step(`resuming: ${uploaded.size} files already uploaded`);

  if (wanted.length) {
    const { uploads } = await api.presignFiles(episode.id, wanted);
    const files = uploads.map((u) => ({
      ...u,
      local:
        u.role === 'thumbnail'
          ? path.join(workDir, 'thumbnail.webp')
          : path.join(workDir, u.role === 'page' ? 'pages' : 'thumbs', `${u.index}.webp`),
      marker: u.role === 'thumbnail' ? 'thumbnail' : `${u.role === 'page' ? 'page' : 'thumb'}:${u.index}`,
    }));
    const sizes = await Promise.all(files.map((f) => fs.stat(f.local).then((s) => s.size)));
    const bar = progress(
      'uploading',
      sizes.reduce((a, b) => a + b, 0),
      'bytes',
    );
    await mapLimit(files, cfg.UPLOAD_CONCURRENCY, async (f, i) => {
      await putToStorage(f.url, await fs.readFile(f.local), 'image/webp', `upload ${f.marker}`);
      if (f.role === 'thumbnail') st.thumbnailKey = f.key;
      else st.uploaded.push(f.marker);
      state.set(stateKey, st);
      bar.add(sizes[i]!);
    });
    bar.stop();
  }

  // Sizes come from the local files we uploaded (each PUT returned 200), so the API trusts them.
  const sizeOf = async (f: string) => (await fs.stat(f)).size;
  const sizedPages = await Promise.all(
    pages.map(async (p) => ({
      ...p,
      bytes: await sizeOf(path.join(workDir, 'pages', `${p.number}.webp`)),
      thumbBytes: await sizeOf(path.join(workDir, 'thumbs', `${p.number}.webp`)),
    })),
  );
  const result = await api.complete({
    episodeId: episode.id,
    comic: {
      pages: sizedPages,
      thumbnailKey: st.thumbnailKey,
      thumbnailBytes: st.thumbnailKey ? await sizeOf(path.join(workDir, 'thumbnail.webp')) : undefined,
    },
  });
  const publishStatus = await maybePublish(result, opts);
  state.set(stateKey, { ...st, status: 'done', completedAt: new Date().toISOString() });
  await fs.rm(workDir, { recursive: true, force: true });
  log.ok(`${pages.length} pages, ${formatBytes(result.storageBytes)} · ${publishStatus}`);
  return done('ingested', `${pages.length} pages · ${publishStatus}`, result.storageBytes);
}
