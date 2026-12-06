/**
 * PDF → page images pipeline.
 *
 *   1. download the private PDF to a temp dir
 *   2. `pdftoppm -r <DPI> -png` renders every page to PNG
 *   3. sharp converts each PNG to WebP (+ a small thumbnail), with limited concurrency
 *   4. upload to storage, save page metadata, mark the episode ready (or failed)
 *   5. temp files are always removed
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { env } from '../config/env';
import { Episode, episodeKeys, type IPage } from '../models/Episode';
import { mapLimit } from '../utils/concurrency';
import { storage } from './storage';
import { recomputeEpisodeBytes } from './usage';

const execFileAsync = promisify(execFile);

// WebP cannot encode images larger than 16383px on either side.
const WEBP_MAX_DIMENSION = 16383;

// Lower sharp's memory use: no operation cache, we process each file once.
sharp.cache(false);

/** Renders every PDF page to `<outDir>/page-<n>.png` and returns the PNG paths in page order. */
export async function renderPdfToPngs(pdfPath: string, outDir: string): Promise<string[]> {
  try {
    await execFileAsync(env.PDFTOPPM_PATH, ['-r', String(env.PDF_DPI), '-png', pdfPath, path.join(outDir, 'page')], {
      timeout: 30 * 60 * 1000,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    if (e.code === 'ENOENT') {
      throw new Error(`pdftoppm not found (PDFTOPPM_PATH=${env.PDFTOPPM_PATH}). Install poppler-utils.`, {
        cause: err,
      });
    }
    throw new Error(`pdftoppm failed: ${(e.stderr || e.message).trim()}`, { cause: err });
  }

  // pdftoppm zero-pads numbers depending on page count (page-1.png or page-01.png…).
  return (await fs.readdir(outDir))
    .map((file) => ({ file, match: /^page-(\d+)\.png$/.exec(file) }))
    .filter((x): x is { file: string; match: RegExpExecArray } => x.match !== null)
    .sort((a, b) => Number(a.match[1]) - Number(b.match[1]))
    .map((x) => path.join(outDir, x.file));
}

/** Converts one rendered PNG to a full-size WebP and a thumbnail. */
export async function convertPage(pngPath: string) {
  const full = await sharp(pngPath, { limitInputPixels: false })
    .resize({ width: WEBP_MAX_DIMENSION, height: WEBP_MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: env.WEBP_QUALITY })
    .toBuffer({ resolveWithObject: true });

  // Cap thumbnail height too, so very tall webtoon strips stay small.
  const thumb = await sharp(pngPath, { limitInputPixels: false })
    .resize({ width: env.THUMB_WIDTH, height: env.THUMB_WIDTH * 4, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 70 })
    .toBuffer();

  return { full: full.data, width: full.info.width, height: full.info.height, thumb };
}

/** 16:9-ish crop of the top of page 1, used as the episode list thumbnail. */
async function makeEpisodeThumbnail(pngPath: string): Promise<Buffer> {
  return sharp(pngPath, { limitInputPixels: false })
    .resize({ width: 480, height: 270, fit: 'cover', position: 'top' })
    .webp({ quality: 75 })
    .toBuffer();
}

/** Job handler: processes the episode's uploaded PDF. Never throws — failures are saved on the episode. */
export async function processEpisodePdf(episodeId: string): Promise<void> {
  const episode = await Episode.findById(episodeId).select('+pdfKey');
  if (!episode?.pdfKey) return;

  const previousPageCount = episode.pages.length;
  episode.processingStatus = 'processing';
  episode.errorMessage = undefined;
  await episode.save();

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fap-pdf-'));
  const startedAt = Date.now();
  try {
    const pdfPath = path.join(workDir, 'source.pdf');
    await storage.downloadToFile(episode.pdfKey, pdfPath);

    const pngs = await renderPdfToPngs(pdfPath, workDir);
    if (pngs.length === 0) throw new Error('The PDF did not produce any pages');

    const generated: { episodeThumb: Buffer | null } = { episodeThumb: null };
    const pages = await mapLimit(pngs, env.PDF_PAGE_CONCURRENCY, async (png, index): Promise<IPage> => {
      const number = index + 1;
      const { full, thumb, width, height } = await convertPage(png);
      if (number === 1) generated.episodeThumb = await makeEpisodeThumbnail(png);
      const key = episodeKeys.page(episodeId, number);
      const thumbKey = episodeKeys.thumb(episodeId, number);
      await storage.putBuffer(key, full, 'image/webp');
      await storage.putBuffer(thumbKey, thumb, 'image/webp');
      await fs.rm(png, { force: true }); // free disk as we go
      return { number, key, thumbKey, width, height };
    });

    // A re-processed PDF may have fewer pages: delete the leftovers.
    for (let n = pages.length + 1; n <= previousPageCount; n++) {
      await storage.delete(episodeKeys.page(episodeId, n));
      await storage.delete(episodeKeys.thumb(episodeId, n));
    }

    const update: Record<string, unknown> = { pages, processingStatus: 'ready' };

    // Auto-generate a public episode thumbnail from page 1 unless the admin uploaded one.
    const current = await Episode.findById(episodeId).select('thumbnailKey thumbnailAuto');
    const episodeThumb = generated.episodeThumb;
    if (episodeThumb && current && (!current.thumbnailKey || current.thumbnailAuto)) {
      // New key each time so clients/CDNs never show a stale thumbnail.
      const thumbKey = `${episodeKeys.publicPrefix(episodeId)}thumbnail-auto-${Date.now()}.webp`;
      await storage.putBuffer(thumbKey, episodeThumb, 'image/webp');
      if (current.thumbnailKey) await storage.delete(current.thumbnailKey);
      update.thumbnailKey = thumbKey;
      update.thumbnailAuto = true;
    }

    await Episode.updateOne(
      { _id: episodeId },
      { $set: update, $inc: { pagesVersion: 1 }, $unset: { errorMessage: 1 } },
    );
    await recomputeEpisodeBytes(episodeId);
    console.log(`[pdf] episode ${episodeId}: ${pages.length} pages in ${Date.now() - startedAt}ms`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[pdf] episode ${episodeId} failed:`, message);
    await Episode.updateOne(
      { _id: episodeId },
      { $set: { processingStatus: 'failed', errorMessage: message.slice(0, 500) } },
    );
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}
