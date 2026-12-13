import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.INGEST_API_KEY ??= 'test-key-0123456789abcdefghijklmnopqrstuvwxyz';
process.env.VIDEO_MAX_HEIGHT = '720';
process.env.VIDEO_CRF = '28';
process.env.VIDEO_PRESET = 'slow';
process.env.AUDIO_BITRATE = '96k';

import { egressAdvice, youtubeHelp } from '../src/advice';
import { parseVideoSource } from '../src/config';
import { planBudget, scanContent, videoSourceFor } from '../src/folder';
import { StateStore } from '../src/state';
import { compressArgs } from '../src/video';

let tmp = '';
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fap-ingest-test-'));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

function write(rel: string, content = 'x') {
  const file = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

describe('scanContent', () => {
  it('reads the folder layout, episode numbers, metadata and YouTube-only entries', async () => {
    write('my-series/series.json', JSON.stringify({ title: 'My Series', cover: 'cover.jpg', genres: ['A'] }));
    write('my-series/cover.jpg');
    write('my-series/comics/ep-002.pdf');
    write('my-series/comics/ep-001.pdf');
    write('my-series/comics/ep-001.json', JSON.stringify({ title: 'First' }));
    write('my-series/comics/notes.txt');
    write('my-series/videos/ep-001.mp4');
    write('my-series/videos/ep-002.json', JSON.stringify({ title: 'Hosted', youtubeId: 'dQw4w9WgXcQ' }));
    write('not-a-series/readme.md');

    const [plan, ...rest] = await scanContent(tmp);
    expect(rest).toHaveLength(0);
    expect(plan!.slug).toBe('my-series');
    expect(plan!.meta).toMatchObject({ title: 'My Series', status: 'ongoing', published: false });
    expect(plan!.coverFile).toBe(path.join(tmp, 'my-series', 'cover.jpg'));
    expect(plan!.comics.map((c) => [c.number, c.meta.title ?? null])).toEqual([
      [1, 'First'],
      [2, null],
    ]);
    expect(plan!.videos.map((v) => [v.number, !!v.file, v.meta.youtubeId ?? null])).toEqual([
      [1, true, null],
      [2, false, 'dQw4w9WgXcQ'],
    ]);
    expect(plan!.skipped).toEqual([]);
  });

  it('lists media files that are not named ep-<number> instead of dropping them silently', async () => {
    write('my-series/series.json', JSON.stringify({ title: 'My Series' }));
    write('my-series/comics/Episode 1 final.pdf');
    write('my-series/comics/notes.txt');
    write('my-series/videos/My_Video_01.mp4');
    write('my-series/videos/ep-001.mp4');

    const [plan] = await scanContent(tmp);
    expect(plan!.comics).toHaveLength(0);
    expect(plan!.videos.map((v) => v.number)).toEqual([1]);
    expect(plan!.skipped.map((f) => path.basename(f)).sort()).toEqual(['Episode 1 final.pdf', 'My_Video_01.mp4']);
  });

  it('rejects bad series folders and metadata with a clear message', async () => {
    write('Bad Name/series.json', JSON.stringify({ title: 'x' }));
    await expect(scanContent(tmp)).rejects.toThrow(/must be a slug/);

    fs.rmSync(path.join(tmp, 'Bad Name'), { recursive: true });
    write('ok/series.json', JSON.stringify({ title: 'x', cover: 'missing.jpg' }));
    await expect(scanContent(tmp)).rejects.toThrow(/cover file "missing.jpg" not found/);

    write('ok/series.json', JSON.stringify({ description: 'no title' }));
    await expect(scanContent(tmp)).rejects.toThrow(/title/);
  });
});

describe('planBudget', () => {
  const GB = 1024 ** 3;
  it('fits when the projection is under budget', () => {
    const p = planBudget(1 * GB, 9 * GB, [{ label: 'a', rawBytes: 2 * GB }], 0.5);
    expect(p).toEqual({ projected: 2 * GB, fits: true, moveToYoutube: [] });
  });

  it('recommends moving the last episodes to YouTube until it fits (never decides itself)', () => {
    const remaining = ['ep1', 'ep2', 'ep3', 'ep4'].map((label) => ({ label, rawBytes: 4 * GB }));
    const p = planBudget(5 * GB, 9 * GB, remaining, 0.5); // 5 + 4×2 = 13 GB
    expect(p.fits).toBe(false);
    expect(p.projected).toBe(13 * GB);
    expect(p.moveToYoutube).toEqual(['ep3', 'ep4']); // 13 − 2 − 2 = 9 GB
  });
});

describe('compressArgs', () => {
  const info = { durationSec: 600, width: 1920, height: 1080, sizeBytes: 200e6, hasAudio: true };

  it('uses the addendum profile: ≤720p (no upscaling), x264 CRF 28, AAC 96k, faststart', () => {
    const args = compressArgs('in.mp4', 'out.mp4', info);
    const joined = args.join(' ');
    expect(joined).toContain("scale=-2:'min(720,ih)'");
    expect(joined).toContain('-c:v libx264 -preset slow -pix_fmt yuv420p -crf 28');
    expect(joined).toContain('-c:a aac -b:a 96k');
    expect(joined).toContain('-movflags +faststart');
    expect(args.at(-1)).toBe('out.mp4');
  });

  it('drops audio when the source has none, and does two-pass for --target-mb', () => {
    expect(compressArgs('in.mp4', 'out.mp4', { ...info, hasAudio: false })).toContain('-an');
    const pass2 = compressArgs('in.mp4', 'out.mp4', info, 60, 2, 'log').join(' ');
    // 60 MB over 600 s ≈ 819 kbps total − 96 kbps audio
    expect(pass2).toMatch(/-b:v 723k -pass 2 -passlogfile log/);
    expect(pass2).not.toContain('-crf');
  });
});

describe('StateStore', () => {
  it('persists entries atomically and reloads them', () => {
    const file = path.join(tmp, 'state.json');
    const a = new StateStore(file);
    a.set(StateStore.key('s', 'video', 3), {
      kind: 'video',
      episodeId: 'e',
      fingerprint: 'f',
      status: 'in-progress',
      source: 'r2',
      multipart: {
        uploadId: 'u',
        partSize: 10,
        partCount: 3,
        fileFingerprint: 'c',
        parts: [{ partNumber: 1, etag: 'x' }],
      },
    });
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
    const b = new StateStore(file);
    expect(b.get('s/video/3')).toMatchObject({ multipart: { parts: [{ partNumber: 1 }] } });
  });

  it('refuses a corrupt state file instead of silently starting over', () => {
    const file = path.join(tmp, 'state.json');
    fs.writeFileSync(file, '{ nope');
    expect(() => new StateStore(file)).toThrow(/delete it to start fresh/);
  });
});

describe('video source', () => {
  it('accepts storage/youtube (and the old r2 name) and rejects anything else', () => {
    expect(parseVideoSource('youtube')).toBe('youtube');
    expect(parseVideoSource('Storage')).toBe('r2');
    expect(parseVideoSource('r2')).toBe('r2');
    expect(parseVideoSource('b2')).toBe('r2');
    expect(() => parseVideoSource('vimeo')).toThrow(/youtube or storage/);
  });

  it('uses the youtubeId first, then the episode\'s "source", then the run default', () => {
    const ep = (meta: object) => ({ number: 1, file: 'ep-001.mp4', meta });
    expect(videoSourceFor(ep({ youtubeId: 'abc' }), 'r2')).toBe('youtube');
    expect(videoSourceFor(ep({ source: 'storage' }), 'youtube')).toBe('r2');
    expect(videoSourceFor(ep({ source: 'youtube' }), 'r2')).toBe('youtube');
    expect(videoSourceFor(ep({}), 'youtube')).toBe('youtube');
    expect(videoSourceFor(ep({}), 'r2')).toBe('r2');
  });

  it('reads "source" from ep-NNN.json', async () => {
    write('s/series.json', JSON.stringify({ title: 'S' }));
    write('s/videos/ep-001.mp4');
    write('s/videos/ep-001.json', JSON.stringify({ source: 'storage' }));
    const [plan] = await scanContent(tmp);
    expect(plan!.videos[0]!.meta.source).toBe('storage');
  });

  it('explains how to put a video on YouTube', () => {
    const msg = youtubeHelp('videos/ep-001.mp4');
    expect(msg).toMatch(/Unlisted/);
    expect(msg).toMatch(/"youtubeId"/);
    expect(msg).toMatch(/--source storage/);
  });
});

describe('egressAdvice (Backblaze B2 downloads)', () => {
  const usage = (provider: string, videos = { bytes: 0, episodes: 0, youtubeEpisodes: 0 }) => ({
    usedBytes: 1024 ** 3,
    budgetBytes: 9 * 1024 ** 3,
    budgetGb: 9,
    provider,
    freeEgressBytesPerMonth: provider === 'b2' ? 3 * 1024 ** 3 : null,
    percent: 11,
    level: 'ok' as const,
    thresholds: { warningPercent: 80, criticalPercent: 95 },
    breakdown: { comics: { bytes: 400 * 1024 ** 2, episodes: 100 }, videos, images: { bytes: 0 } },
  });

  it('says nothing for other providers', () => {
    expect(egressAdvice(usage('r2'))).toEqual([]);
  });

  it('shows the monthly allowance, comic reads and video views that fit on B2', () => {
    const lines = egressAdvice(usage('b2', { bytes: 600 * 1024 ** 2, episodes: 31, youtubeEpisodes: 1 })).join('\n');
    expect(lines).toMatch(/3× what you store, about 3\.00 GB a month/);
    expect(lines).toMatch(/about 768 first-time reads a month/); // 3 GB / 4 MB
    expect(lines).toMatch(/30 in storage, ~20\.0 MB per full view → only about 153 views/);
    expect(lines).toMatch(/Move them to YouTube/);
  });
});
