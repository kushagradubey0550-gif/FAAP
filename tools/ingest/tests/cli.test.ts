import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.INGEST_API_KEY ??= 'test-key-0123456789abcdefghijklmnopqrstuvwxyz';
process.env.VIDEO_MAX_HEIGHT = '720';
process.env.VIDEO_CRF = '28';
process.env.VIDEO_PRESET = 'slow';
process.env.AUDIO_BITRATE = '96k';

import { planBudget, scanContent } from '../src/folder';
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
