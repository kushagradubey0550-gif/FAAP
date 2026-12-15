#!/usr/bin/env node
/**
 * fap-ingest: local ingest CLI (runs on the owner's PC; heavy work never touches the API host).
 *
 * Commands: comic, video, folder (bulk), usage, verify. Run with --help for options.
 */
import path from 'node:path';
import { Command } from 'commander';
import { egressAdvice, youtubeHelp } from './advice';
import { api } from './api';
import { BudgetStop, gmtDay, limits, setCalls, today } from './budget';
import { ingestComic } from './comic';
import { ingestFolder } from './folder';
import { config, envFileName, loadEnvFile, parseVideoSource } from './config';
import { requireSeries, type Outcome, type RunOptions } from './episodes';
import { StateStore } from './state';
import { formatBytes, formatDuration, log, table } from './util';
import { ingestVideo } from './video';

const program = new Command()
  .name('fap-ingest')
  .description('Convert comics/videos on this PC and upload them straight to storage')
  .option('--dry-run', 'show what would be converted/uploaded and the estimated size', false)
  .option('--force', 're-ingest episodes that are already ready', false)
  .option('--publish', 'publish episodes after a successful ingest', false)
  .option('--env <name>', 'settings file: .env.<name> instead of .env (e.g. --env production)')
  .hook('preAction', () => {
    const { env } = program.opts<{ env?: string }>();
    loadEnvFile(env);
    // Always say where this run is going, so production is never hit by accident.
    console.error(`→ API ${config().API_URL}  (${envFileName()})`);
  });

const runOpts = (): RunOptions => {
  const o = program.opts<{ dryRun: boolean; force: boolean; publish: boolean }>();
  return { dryRun: o.dryRun, force: o.force, publish: o.publish };
};

function summarize(outcomes: Outcome[]): number {
  console.log(
    '\n' +
      table(
        ['series', 'type', 'ep', 'result', 'detail', 'size', 'time'],
        outcomes.map((o) => [
          o.series,
          o.type,
          o.number,
          o.action,
          o.detail,
          formatBytes(o.bytes),
          formatDuration(o.seconds),
        ]),
      ),
  );
  return outcomes.some((o) => o.action === 'failed') ? 1 : 0;
}

async function guarded(series: string, type: 'comic' | 'video', number: number, fn: () => Promise<Outcome>) {
  const started = Date.now();
  try {
    return await fn();
  } catch (err) {
    if (err instanceof BudgetStop) throw err;
    log.error((err as Error).message);
    return {
      series,
      type,
      number,
      action: 'failed',
      detail: (err as Error).message.slice(0, 60),
      bytes: 0,
      seconds: (Date.now() - started) / 1000,
    } as Outcome;
  }
}

program
  .command('comic')
  .description('convert one comic PDF and upload it')
  .requiredOption('--series <slug>', 'series slug')
  .requiredOption('--episode <n>', 'episode number', Number)
  .requiredOption('--file <pdf>', 'PDF file')
  .option('--title <title>', 'episode title')
  .action(async (o: { series: string; episode: number; file: string; title?: string }) => {
    const state = StateStore.open(config().stateFile);
    const series = await requireSeries(o.series);
    const outcome = await guarded(o.series, 'comic', o.episode, () =>
      ingestComic(
        { series, number: o.episode, title: o.title ?? `Episode ${o.episode}`, file: path.resolve(o.file) },
        state,
        runOpts(),
      ),
    );
    process.exitCode = summarize([outcome]);
  });

program
  .command('video')
  .description('compress one video and upload it (or record a YouTube id)')
  .requiredOption('--series <slug>', 'series slug')
  .requiredOption('--episode <n>', 'episode number', Number)
  .option('--file <video>', 'video file (required for --source storage; optional thumbnail source for youtube)')
  .option('--title <title>', 'episode title')
  .option('--source <source>', 'storage | youtube (default: DEFAULT_VIDEO_SOURCE in the env file)')
  .option('--youtube-id <id>', 'YouTube video id or URL (for --source youtube)')
  .option('--target-mb <n>', 'two-pass encode to roughly this size', Number)
  .option('--allow-over-budget', 'upload even if it exceeds the storage budget', false)
  .action(
    async (o: {
      series: string;
      episode: number;
      file?: string;
      title?: string;
      source?: string;
      youtubeId?: string;
      targetMb?: number;
      allowOverBudget: boolean;
    }) => {
      const source = o.youtubeId ? 'youtube' : o.source ? parseVideoSource(o.source) : config().DEFAULT_VIDEO_SOURCE;
      if (source === 'youtube' && !o.youtubeId) throw new Error(youtubeHelp(o.file ?? 'the video'));
      const state = StateStore.open(config().stateFile);
      const series = await requireSeries(o.series);
      const outcome = await guarded(o.series, 'video', o.episode, () =>
        ingestVideo(
          {
            series,
            number: o.episode,
            title: o.title ?? `Episode ${o.episode}`,
            file: o.file ? path.resolve(o.file) : undefined,
            source,
            youtubeId: o.youtubeId,
            targetMb: o.targetMb,
            allowOverBudget: o.allowOverBudget,
          },
          state,
          runOpts(),
        ),
      );
      process.exitCode = summarize([outcome]);
    },
  );

program
  .command('folder')
  .description('ingest every series in a content folder (see README for the layout)')
  .requiredOption('--dir <dir>', 'content folder')
  .option('--series <slug>', 'only this series')
  .option('--only <kind>', 'comics | videos')
  .option('--source <source>', 'storage | youtube for videos without "youtubeId"/"source" in their ep-NNN.json')
  .option('--target-mb <n>', 'two-pass encode each video to roughly this size', Number)
  .option('--allow-over-budget', 'upload even if it exceeds the storage budget', false)
  .action(
    async (o: {
      dir: string;
      series?: string;
      only?: string;
      source?: string;
      targetMb?: number;
      allowOverBudget: boolean;
    }) => {
      if (o.only && o.only !== 'comics' && o.only !== 'videos') throw new Error('--only must be comics or videos');
      const state = StateStore.open(config().stateFile);
      const outcomes = await ingestFolder(o.dir, state, {
        ...runOpts(),
        series: o.series,
        only: o.only as 'comics' | 'videos' | undefined,
        videoSource: o.source ? parseVideoSource(o.source) : config().DEFAULT_VIDEO_SOURCE,
        targetMb: o.targetMb,
        allowOverBudget: o.allowOverBudget,
      });
      process.exitCode = summarize(outcomes);
    },
  );

program
  .command('usage')
  .description('storage used vs the storage budget (warns at 80% and 95%), and B2 download allowance')
  .action(async () => {
    const u = await api.usage();
    console.log(
      table(
        ['', 'size', 'episodes'],
        [
          ['comics', formatBytes(u.breakdown.comics.bytes), u.breakdown.comics.episodes],
          [
            'videos (storage)',
            formatBytes(u.breakdown.videos.bytes),
            u.breakdown.videos.episodes - u.breakdown.videos.youtubeEpisodes,
          ],
          ['videos (YouTube)', '0 B', u.breakdown.videos.youtubeEpisodes],
          ['series images', formatBytes(u.breakdown.images.bytes), ''],
          ['total', `${formatBytes(u.usedBytes)} of ${u.budgetGb} GB`, `${u.percent}%`],
        ],
      ),
    );
    if (u.level === 'critical')
      log.warn(`storage is at ${u.percent}% (≥ ${u.thresholds.criticalPercent}%): move videos to YouTube`);
    else if (u.level === 'warning') log.warn(`storage is at ${u.percent}% (≥ ${u.thresholds.warningPercent}%)`);
    for (const line of egressAdvice(u)) log.warn(line);
  });

program
  .command('verify')
  .description('check every episode of a series exists in storage')
  .requiredOption('--series <slug>', 'series slug')
  .option('--yes', 'run it even though it uses B2 Class B calls (one per file)', false)
  .action(async (o: { series: string; yes: boolean }) => {
    const series = await requireSeries(o.series);
    // The server checks each file with a HeadObject: 2 per page + thumbnails = B2 Class B calls.
    const [comics, videos] = await Promise.all([
      api.listEpisodes(series.id, 'comic'),
      api.listEpisodes(series.id, 'video'),
    ]);
    const estimate = 2 + comics.reduce((n, e) => n + e.pageCount * 2 + 1, 0) + videos.reduce((n) => n + 2, 0);
    const t = today();
    const left = limits().B - t.B;
    log.step(`verify costs about ${estimate} B2 Class B calls; ${Math.max(0, left)} left of today's ${limits().B}`);
    if (estimate > left) {
      throw new Error(
        'not enough B2 Class B budget left today. Use `fap-ingest status` (no B2 calls) instead, or run verify after 5:30 AM IST.',
      );
    }
    if (!o.yes) {
      log.warn(
        're-run with --yes to spend them, or use `fap-ingest status`, which checks the database only (no B2 calls)',
      );
      return;
    }
    const r = await api.verify(series.id);
    console.log(
      table(
        ['type', 'ep', 'status', 'files', 'result'],
        r.episodes.map((e) => [
          e.contentType,
          e.number,
          e.processingStatus ?? '-',
          e.objects,
          e.missing.length ? `MISSING ${e.missing.length}` : 'ok',
        ]),
      ),
    );
    for (const e of r.episodes.filter((x) => x.missing.length))
      log.error(`${e.contentType} ${e.number}: ${e.missing.join(', ')}`);
    if (r.series.missing.length) log.error(`series images missing: ${r.series.missing.join(', ')}`);
    process.exitCode = r.problems ? 1 : 0;
  });

program
  .command('status')
  .description('episodes of a series as the server records them (database only: no B2 calls)')
  .requiredOption('--series <slug>', 'series slug')
  .action(async (o: { series: string }) => {
    const series = await requireSeries(o.series);
    const comics = await api.listEpisodes(series.id, 'comic');
    const videos = await api.listEpisodes(series.id, 'video');
    const rows = [...comics, ...videos].map((e) => [
      e.contentType,
      e.number,
      e.processingStatus ?? '-',
      e.publishStatus,
      e.contentType === 'comic' ? e.pageCount : '',
      formatBytes(e.storageBytes),
    ]);
    console.log(table(['type', 'ep', 'processing', 'publish', 'pages', 'size'], rows));
    const ready = [...comics, ...videos].filter((e) => e.processingStatus === 'ready').length;
    log.step(`${ready} of ${comics.length + videos.length} episodes ready`);
  });

program
  .command('budget')
  .description("today's Backblaze B2 calls by class (GMT day) vs the stop limits")
  .option('--set <counts>', "overwrite today's counts, e.g. B=3579,C=0 (copy them from B2 → Caps & Alerts)")
  .action((o: { set?: string }) => {
    if (o.set) {
      const parsed: Record<string, number> = {};
      for (const part of o.set.split(',')) {
        const m = /^\s*([ABC])\s*=\s*(\d+)\s*$/i.exec(part);
        if (!m) throw new Error(`--set: expected e.g. B=3579,C=0, got "${part}"`);
        parsed[m[1]!.toUpperCase()] = Number(m[2]);
      }
      setCalls(parsed);
    }
    const t = today();
    const l = limits();
    console.log(
      table(
        ['class', 'used today', 'stop at', 'B2 free cap'],
        [
          ['A (uploads, deletes)', t.A, '-', 'free, unlimited'],
          ['B (downloads, HEAD)', t.B, l.B, 2500],
          ['C (listing)', t.C, l.C, 2500],
        ],
      ),
    );
    log.step(`day ${gmtDay()} (GMT); counts reset at 00:00 GMT = 5:30 AM IST. Reading in the app also uses Class B.`);
  });

program.parseAsync().catch((err: unknown) => {
  if (err instanceof BudgetStop) {
    log.warn(err.message);
    process.exitCode = 2;
    return;
  }
  log.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
