/**
 * Video flow (all heavy work on this PC):
 *   ffprobe → ffmpeg compression (720p, CRF 28, AAC 96k, +faststart; or two-pass --target-mb)
 *   → thumbnail from the frame at 10% → S3 multipart upload straight to storage (resumable)
 *   → /uploads/complete.
 * YouTube-hosted episodes skip compression/upload and only record the video id (+ thumbnail).
 *
 * Resumable: the compressed file is cached in WORK_DIR (keyed by source + settings), and every
 * finished multipart part (with its ETag) is written to the state file, so a re-run uploads only
 * the missing parts.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ApiError, api, putToStorage, type SeriesDto } from './api';
import { config } from './config';
import { ensureEpisode, findEpisode, maybePublish, type Outcome, type RunOptions } from './episodes';
import { StateStore, type VideoState } from './state';
import { fingerprint, formatBytes, formatDuration, log, mapLimit, progress, run, shortHash } from './util';

export interface VideoInfo {
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
  hasAudio: boolean;
}

export interface VideoJob {
  series: SeriesDto;
  number: number;
  title: string;
  file?: string;
  source: 'r2' | 'youtube';
  youtubeId?: string;
  publishAt?: string | null;
  targetMb?: number;
  allowOverBudget?: boolean;
}

export interface VideoOutcome extends Outcome {
  rawBytes: number;
}

// ── ffmpeg helpers ───────────────────────────────────────────────────────────

export async function probe(file: string): Promise<VideoInfo> {
  const { stdout } = await run(config().FFPROBE_PATH, [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    file,
  ]);
  const data = JSON.parse(stdout) as {
    format?: { duration?: string; size?: string };
    streams?: { codec_type?: string; width?: number; height?: number; duration?: string }[];
  };
  const v = data.streams?.find((s) => s.codec_type === 'video');
  if (!v) throw new Error('no video stream found');
  return {
    durationSec: Number(data.format?.duration ?? v.duration ?? 0),
    width: v.width ?? 0,
    height: v.height ?? 0,
    sizeBytes: Number(data.format?.size ?? (await fs.stat(file)).size),
    hasAudio: !!data.streams?.some((s) => s.codec_type === 'audio'),
  };
}

const NULL_OUT = process.platform === 'win32' ? 'NUL' : '/dev/null';

/** Runs ffmpeg with `-progress pipe:1` and shows encode progress against the input duration. */
function ffmpeg(args: string[], durationSec: number, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(config().FFMPEG_PATH, ['-hide_banner', '-y', ...args], { windowsHide: true });
    const bar = progress(label, 100, 'percent');
    let last = 0;
    let stderr = '';
    let buffer = '';
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
        if (m && durationSec > 0) {
          const pct = Math.min(100, Math.floor((Number(m[1]) / 1e6 / durationSec) * 100));
          if (pct > last) {
            last = pct;
            bar.set(pct);
          }
        }
      }
    });
    child.stderr.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-4000)));
    child.on('error', (err) =>
      reject((err as NodeJS.ErrnoException).code === 'ENOENT' ? new Error('ffmpeg not found (set FFMPEG_PATH)') : err),
    );
    child.on('close', (code) => {
      bar.set(100);
      bar.stop();
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed (${code}): ${stderr.trim().split('\n').slice(-3).join(' | ')}`));
    });
  });
}

/** Encoding settings; part of the cache key so changing them re-encodes. */
export function encodeSettings(targetMb?: number) {
  const c = config();
  return { maxHeight: c.VIDEO_MAX_HEIGHT, crf: c.VIDEO_CRF, preset: c.VIDEO_PRESET, audio: c.AUDIO_BITRATE, targetMb };
}

/** ffmpeg arguments for the addendum's profile. Never upscales: height = min(MAX, source). */
export function compressArgs(
  input: string,
  output: string,
  info: VideoInfo,
  targetMb?: number,
  pass?: 1 | 2,
  passLog?: string,
) {
  const s = encodeSettings(targetMb);
  const common = [
    '-i',
    input,
    '-vf',
    `scale=-2:'min(${s.maxHeight},ih)'`,
    '-c:v',
    'libx264',
    '-preset',
    s.preset,
    '-pix_fmt',
    'yuv420p',
  ];
  const audio = info.hasAudio ? ['-c:a', 'aac', '-b:a', s.audio] : ['-an'];
  const tail = ['-movflags', '+faststart', '-progress', 'pipe:1', '-nostats'];
  if (!targetMb) return [...common, '-crf', String(s.crf), ...audio, ...tail, output];

  // Two-pass to hit ~targetMb: video bitrate = total budget − audio.
  const audioKbps = info.hasAudio ? Number.parseInt(s.audio, 10) : 0;
  const totalKbps = (targetMb * 8 * 1024) / Math.max(1, info.durationSec);
  const videoKbps = Math.max(100, Math.floor(totalKbps - audioKbps));
  const rate = ['-b:v', `${videoKbps}k`, '-pass', String(pass), '-passlogfile', passLog!];
  return pass === 1
    ? [...common, ...rate, '-an', '-f', 'null', '-progress', 'pipe:1', '-nostats', NULL_OUT]
    : [...common, ...rate, ...audio, ...tail, output];
}

/** Compresses into WORK_DIR, reusing a finished encode of the same source + settings. */
async function compress(file: string, info: VideoInfo, workDir: string, targetMb?: number): Promise<string> {
  const out = path.join(workDir, 'video.mp4');
  if (await fs.stat(out).catch(() => null)) {
    log.step('reusing the compressed video from the previous run');
    return out;
  }
  await fs.mkdir(workDir, { recursive: true });
  const partial = path.join(workDir, 'video.partial.mp4');
  if (targetMb) {
    const passLog = path.join(workDir, 'ffpass');
    log.step(`two-pass encode to ~${targetMb} MB`);
    await ffmpeg(compressArgs(file, partial, info, targetMb, 1, passLog), info.durationSec, 'pass 1');
    await ffmpeg(compressArgs(file, partial, info, targetMb, 2, passLog), info.durationSec, 'pass 2');
  } else {
    const s = encodeSettings();
    log.step(`encoding ≤${s.maxHeight}p, CRF ${s.crf}, preset ${s.preset}, AAC ${s.audio}`);
    await ffmpeg(compressArgs(file, partial, info), info.durationSec, 'encoding');
  }
  await fs.rename(partial, out); // only a finished encode gets the final name
  return out;
}

/** Dry run: encode a 10 s sample from the middle and extrapolate. */
export async function estimateCompressed(file: string, info: VideoInfo, workDir: string, targetMb?: number) {
  if (targetMb) return targetMb * 1024 * 1024;
  await fs.mkdir(workDir, { recursive: true });
  const sampleLen = Math.min(10, info.durationSec);
  const start = Math.max(0, info.durationSec / 2 - sampleLen / 2);
  const out = path.join(workDir, 'sample.mp4');
  const s = encodeSettings();
  await run(config().FFMPEG_PATH, [
    '-hide_banner',
    '-y',
    '-ss',
    String(start),
    '-t',
    String(sampleLen),
    '-i',
    file,
    '-vf',
    `scale=-2:'min(${s.maxHeight},ih)'`,
    '-c:v',
    'libx264',
    '-preset',
    s.preset,
    '-crf',
    String(s.crf),
    '-pix_fmt',
    'yuv420p',
    ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', s.audio] : ['-an']),
    out,
  ]);
  const bytes = (await fs.stat(out)).size;
  await fs.rm(out, { force: true });
  return Math.round((bytes / Math.max(0.1, sampleLen)) * info.durationSec);
}

/** 16:9 WebP thumbnail from the frame at 10% of the duration. */
async function makeThumbnail(file: string, info: VideoInfo, workDir: string): Promise<string> {
  await fs.mkdir(workDir, { recursive: true });
  const jpg = path.join(workDir, 'frame.jpg');
  const out = path.join(workDir, 'thumbnail.webp');
  await run(config().FFMPEG_PATH, [
    '-hide_banner',
    '-y',
    '-ss',
    String(info.durationSec * 0.1),
    '-i',
    file,
    '-frames:v',
    '1',
    '-q:v',
    '2',
    jpg,
  ]);
  await sharp(jpg).resize({ width: 480, height: 270, fit: 'cover' }).webp({ quality: 78 }).toFile(out);
  await fs.rm(jpg, { force: true });
  return out;
}

async function uploadThumbnail(episodeId: string, file: string): Promise<string> {
  const { uploads } = await api.presignFiles(episodeId, [{ role: 'thumbnail', contentType: 'image/webp' }]);
  const up = uploads[0]!;
  await putToStorage(up.url, await fs.readFile(file), 'image/webp', 'upload thumbnail');
  return up.key;
}

// ── multipart upload ─────────────────────────────────────────────────────────

/** Test hook: exit after N uploaded parts to simulate a crash (used to verify resume). */
const CRASH_AFTER = Number(process.env.INGEST_SIMULATE_CRASH_AFTER_PARTS ?? 0);

async function uploadMultipart(episodeId: string, file: string, st: VideoState, save: () => void, isRetry = false) {
  const cfg = config();
  const size = (await fs.stat(file)).size;
  const fileFp = await fingerprint(file);
  let mp = st.multipart?.fileFingerprint === fileFp ? st.multipart : undefined;
  let urls: { partNumber: number; url: string }[];

  if (mp) {
    const done = new Set(mp.parts.map((p) => p.partNumber));
    const remaining = Array.from({ length: mp.partCount }, (_, i) => i + 1).filter((n) => !done.has(n));
    log.step(`resuming upload: ${done.size}/${mp.partCount} parts already uploaded`);
    try {
      urls = remaining.length ? (await api.resumeMultipart(episodeId, mp.uploadId, remaining)).parts : [];
    } catch (err) {
      if (isRetry) throw err;
      log.warn(`can't resume (${(err as Error).message}); starting the upload over`);
      st.multipart = undefined;
      save();
      return uploadMultipart(episodeId, file, st, save, true);
    }
  } else {
    if (st.multipart) await api.abort(episodeId, st.multipart.uploadId).catch(() => undefined);
    const started = await api.startMultipart(episodeId, size);
    mp = {
      uploadId: started.uploadId,
      partSize: started.partSize,
      partCount: started.partCount,
      fileFingerprint: fileFp,
      parts: [],
    };
    st.multipart = mp;
    save();
    urls = started.parts;
    log.step(`uploading ${formatBytes(size)} in ${mp.partCount} part(s) of ${formatBytes(mp.partSize)}`);
  }

  const handle = await fs.open(file, 'r');
  const bar = progress('uploading', size, 'bytes');
  bar.add(mp.parts.reduce((t, p) => t + Math.min(mp!.partSize, size - (p.partNumber - 1) * mp!.partSize), 0));
  let uploadedThisRun = 0;
  try {
    await mapLimit(urls, cfg.UPLOAD_CONCURRENCY, async ({ partNumber, url }) => {
      const offset = (partNumber - 1) * mp!.partSize;
      const length = Math.min(mp!.partSize, size - offset);
      const chunk = Buffer.alloc(length);
      await handle.read(chunk, 0, length, offset);
      const etag = await putToStorage(url, chunk, 'video/mp4', `part ${partNumber}`);
      mp!.parts.push({ partNumber, etag });
      save();
      bar.add(length);
      if (CRASH_AFTER && ++uploadedThisRun >= CRASH_AFTER) {
        bar.stop();
        log.error(`simulated crash after ${uploadedThisRun} part(s) (INGEST_SIMULATE_CRASH_AFTER_PARTS)`);
        process.exit(75);
      }
    });
  } catch (err) {
    // An expired/unknown multipart upload: start over once.
    if (!isRetry && err instanceof ApiError && (err.status === 404 || err.status === 403)) {
      bar.stop();
      log.warn('the storage upload session expired; starting the upload over');
      st.multipart = undefined;
      save();
      await handle.close();
      return uploadMultipart(episodeId, file, st, save, true);
    }
    throw err;
  } finally {
    bar.stop();
    await handle.close().catch(() => undefined);
  }
  return mp;
}

// ── main flow ────────────────────────────────────────────────────────────────

export async function ingestVideo(job: VideoJob, state: StateStore, opts: RunOptions): Promise<VideoOutcome> {
  const started = Date.now();
  const cfg = config();
  const stateKey = StateStore.key(job.series.slug, 'video', job.number);
  const base = { series: job.series.slug, type: 'video' as const, number: job.number };
  const done = (action: Outcome['action'], detail: string, bytes = 0, rawBytes = 0): VideoOutcome => ({
    ...base,
    action,
    detail,
    bytes,
    rawBytes,
    seconds: (Date.now() - started) / 1000,
  });
  log.info(
    `\n▶ ${job.series.slug} · video ${job.number} · ${job.file ? path.basename(job.file) : `YouTube ${job.youtubeId}`}`,
  );

  if (job.source === 'youtube' && !job.youtubeId) throw new Error('--source youtube needs --youtube-id');
  if (job.source === 'r2' && !job.file) throw new Error('an R2 video needs --file');

  const existing = await findEpisode(job.series.id, 'video', job.number);
  const sameSource =
    existing?.video?.source === job.source &&
    (job.source === 'r2' || state.get<VideoState>(stateKey)?.youtubeId === job.youtubeId);
  if (existing?.processingStatus === 'ready' && sameSource && !opts.force) {
    log.ok('already ready, skipped');
    return done('skipped', `ready (${existing.video?.source})`, existing.storageBytes);
  }

  const info = job.file ? await probe(job.file) : null;
  if (info)
    log.step(
      `source: ${info.width}×${info.height}, ${formatDuration(info.durationSec)}, ${formatBytes(info.sizeBytes)}`,
    );
  const fp = job.file ? await fingerprint(job.file) : `youtube:${job.youtubeId}`;
  const settingsKey = JSON.stringify(encodeSettings(job.targetMb));

  if (opts.dryRun) {
    if (job.source === 'youtube') {
      log.ok(`would record YouTube id ${job.youtubeId} (no storage used)`);
      return done('dry-run', `YouTube ${job.youtubeId}`, 0, info?.sizeBytes ?? 0);
    }
    const est = await estimateCompressed(job.file!, info!, path.join(cfg.workDir, 'estimate'), job.targetMb);
    log.ok(`would compress ${formatBytes(info!.sizeBytes)} → ~${formatBytes(est)} and upload`);
    return done('dry-run', `~${formatBytes(est)} compressed`, est, info!.sizeBytes);
  }

  // Encode and check the budget BEFORE creating/changing the episode, so a refused upload
  // leaves nothing half-made on the server. The cache key doesn't depend on the episode id.
  const workDir = path.join(cfg.workDir, `${job.series.slug}-video-${job.number}-${shortHash(fp + settingsKey)}`);
  let compressed: string | undefined;
  let out: VideoInfo | undefined;
  if (job.source === 'r2') {
    compressed = await compress(job.file!, info!, workDir, job.targetMb);
    out = await probe(compressed);
    const ratio = out.sizeBytes / info!.sizeBytes;
    log.step(
      `compressed ${formatBytes(info!.sizeBytes)} → ${formatBytes(out.sizeBytes)} (${Math.round(ratio * 100)}%), ${out.width}×${out.height}`,
    );

    // Budget guard: R2's free tier is the hard limit, so never go over silently.
    const usage = await api.usage();
    const after = usage.usedBytes - (existing?.storageBytes ?? 0) + out.sizeBytes;
    const pct = (after / usage.budgetBytes) * 100;
    if (after > usage.budgetBytes && !job.allowOverBudget) {
      throw new Error(
        `uploading would exceed the storage budget (${formatBytes(after)} > ${formatBytes(usage.budgetBytes)}). ` +
          'Host this episode on YouTube instead (--source youtube --youtube-id <id>), or pass --allow-over-budget.',
      );
    }
    if (pct >= usage.thresholds.warningPercent) {
      log.warn(`storage after this upload: ${pct.toFixed(1)}% of ${usage.budgetGb} GB`);
    }
  }

  const episode = await ensureEpisode(job.series, 'video', job.number, job.title, job.publishAt);
  let st = state.get<VideoState>(stateKey);
  if (!st || st.episodeId !== episode.id || st.fingerprint !== fp || st.source !== job.source || st.status === 'done') {
    st = {
      kind: 'video',
      episodeId: episode.id,
      fingerprint: fp,
      status: 'in-progress',
      source: job.source,
      youtubeId: job.youtubeId,
    };
    state.set(stateKey, st);
  }
  const save = () => state.set(stateKey, st!);

  // Thumbnail from the local file (also for YouTube episodes when a file is given).
  if (!st.thumbnailKey && job.file && info) {
    st.thumbnailKey = await uploadThumbnail(episode.id, await makeThumbnail(job.file, info, workDir));
    save();
  }

  // Size of the uploaded episode thumbnail, if its file is still here (otherwise the API checks it).
  const thumbnailSize = async (key: string | undefined) =>
    key
      ? fs.stat(path.join(workDir, 'thumbnail.webp')).then(
          (x) => x.size,
          () => undefined,
        )
      : undefined;

  let result;
  if (job.source === 'youtube') {
    result = await api.complete({
      episodeId: episode.id,
      video: {
        source: 'youtube',
        youtube: job.youtubeId,
        durationSec: info?.durationSec ?? 0,
        width: info?.width ?? 0,
        height: info?.height ?? 0,
        thumbnailKey: st.thumbnailKey,
        thumbnailBytes: await thumbnailSize(st.thumbnailKey),
      },
    });
  } else {
    const mp = await uploadMultipart(episode.id, compressed!, st, save);
    try {
      result = await api.complete({
        episodeId: episode.id,
        video: {
          source: 'r2',
          durationSec: out!.durationSec,
          width: out!.width,
          height: out!.height,
          thumbnailKey: st.thumbnailKey,
          // Reported sizes: the API needs no storage reads (B2 Class B) to record them.
          sizeBytes: out!.sizeBytes,
          thumbnailBytes: await thumbnailSize(st.thumbnailKey),
          multipart: { uploadId: mp.uploadId, parts: mp.parts },
        },
      });
    } catch (err) {
      // If the multipart session vanished, the next run starts the upload over.
      st.multipart = undefined;
      save();
      throw err;
    }
  }

  const publishStatus = await maybePublish(result, opts);
  state.set(stateKey, { ...st, status: 'done', completedAt: new Date().toISOString() });
  await fs.rm(workDir, { recursive: true, force: true });
  log.ok(
    `${job.source === 'r2' ? formatBytes(result.storageBytes) + ' in storage' : `YouTube ${job.youtubeId}`} · ${publishStatus}`,
  );
  return done('ingested', `${job.source} · ${publishStatus}`, result.storageBytes, info?.sizeBytes ?? 0);
}
