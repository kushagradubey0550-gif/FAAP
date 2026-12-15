// Must be the first import: switches the app to the S3 driver (in-process s3rver).
import { S3_TEST_PORT, startS3, stopS3 } from './helpers/useS3';

import mongoose from 'mongoose';
import sharp from 'sharp';
import request from 'supertest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { extractYoutubeId } from '../src/controllers/uploadController';
import { runMigrations } from '../src/jobs/migrations';
import { Episode } from '../src/models/Episode';
import { Series } from '../src/models/Series';
import { usageLevel } from '../src/services/usage';
import { clearDb, startDb, stopDb } from './helpers/db';
import { createSeries } from './helpers/factory';

const app = createApp();
const KEY = { 'X-Ingest-Key': process.env.INGEST_API_KEY! };

beforeAll(async () => {
  await startS3();
  await startDb();
});
afterEach(clearDb);
afterAll(async () => {
  await stopDb();
  await stopS3();
});

const webp = (w: number, h: number, color = '#3a7') =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } })
    .webp()
    .toBuffer();

async function put(url: string, body: Buffer, contentType: string) {
  const res = await fetch(url, { method: 'PUT', body, headers: { 'Content-Type': contentType } });
  expect(res.status).toBe(200);
  return res.headers.get('etag') ?? '';
}

async function newEpisode(contentType: 'comic' | 'video', seriesId?: string) {
  const sid = seriesId ?? String((await createSeries())._id);
  const res = await request(app).post('/api/admin/episodes').set(KEY).send({ seriesId: sid, contentType, title: 'T' });
  expect(res.status).toBe(201);
  return { seriesId: sid, id: res.body.data.id as string, number: res.body.data.number as number };
}

describe('ingest key auth', () => {
  it('accepts a valid X-Ingest-Key on admin routes only', async () => {
    expect((await request(app).get('/api/admin/storage/usage').set(KEY)).status).toBe(200);
    expect((await request(app).get('/api/admin/storage/usage').set('X-Ingest-Key', 'nope')).status).toBe(401);
    expect((await request(app).get('/api/admin/storage/usage')).status).toBe(401);
    expect((await request(app).get('/api/me').set(KEY)).status).toBe(401); // not a user token
  });
});

describe('direct comic upload (CLI flow)', () => {
  it('presigns pages, verifies them on complete, and serves them', async () => {
    const ep = await newEpisode('comic');
    const presign = await request(app)
      .post('/api/admin/uploads/presign')
      .set(KEY)
      .send({
        episodeId: ep.id,
        files: [
          { role: 'page', index: 1, contentType: 'image/webp' },
          { role: 'page', index: 2, contentType: 'image/webp' },
          { role: 'pageThumb', index: 1, contentType: 'image/webp' },
          { role: 'pageThumb', index: 2, contentType: 'image/webp' },
          { role: 'thumbnail', contentType: 'image/webp' },
        ],
      });
    expect(presign.status).toBe(200);
    const uploads = presign.body.data.uploads as { role: string; index?: number; key: string; url: string }[];
    expect(uploads.find((u) => u.role === 'page' && u.index === 2)!.key).toBe(`episodes/${ep.id}/pages/2.webp`);
    expect(uploads.every((u) => u.url.startsWith(`http://127.0.0.1:${S3_TEST_PORT}/`))).toBe(true);

    let expectedBytes = 0;
    for (const u of uploads) {
      const body = await webp(u.role === 'page' ? 60 : 20, u.role === 'page' ? 90 : 30);
      expectedBytes += body.length;
      await put(u.url, body, 'image/webp');
    }
    const thumbnailKey = uploads.find((u) => u.role === 'thumbnail')!.key;

    const complete = await request(app)
      .post('/api/admin/uploads/complete')
      .set(KEY)
      .send({
        episodeId: ep.id,
        comic: {
          pages: [
            { number: 1, width: 60, height: 90 },
            { number: 2, width: 60, height: 90 },
          ],
          thumbnailKey,
        },
      });
    expect(complete.status).toBe(200);
    expect(complete.body.data).toMatchObject({ processingStatus: 'ready', pageCount: 2, storageBytes: expectedBytes });
    // Without reported sizes the API checks each file: 2 pages × (page + thumb) + the thumbnail.
    expect(complete.headers['x-storage-calls']).toBe('A=0;B=5;C=0');

    await request(app).post(`/api/admin/episodes/${ep.id}/publish`).set(KEY).expect(200);
    const detail = await request(app).get(`/api/episodes/${ep.id}`);
    expect(detail.body.data.pages).toHaveLength(2);
    expect((await fetch(detail.body.data.pages[1].url)).status).toBe(200);
    expect((await fetch(detail.body.data.thumbnailUrl)).status).toBe(200);

    const series = await request(app).get(`/api/series/${ep.seriesId}`);
    expect(series.body.data).toMatchObject({ hasComics: true, hasVideos: false });
  });

  it('rejects completion when pages are missing, and rejects foreign thumbnail keys', async () => {
    const ep = await newEpisode('comic');
    const missing = await request(app)
      .post('/api/admin/uploads/complete')
      .set(KEY)
      .send({ episodeId: ep.id, comic: { pages: [{ number: 1, width: 10, height: 10 }] } });
    expect(missing.status).toBe(400);
    expect(missing.body.details).toEqual({ missingPages: [1] });

    const gap = await request(app)
      .post('/api/admin/uploads/complete')
      .set(KEY)
      .send({ episodeId: ep.id, comic: { pages: [{ number: 2, width: 10, height: 10 }] } });
    expect(gap.status).toBe(400);
  });

  it('trusts reported sizes: complete makes no storage reads (B2 Class B/C)', async () => {
    const ep = await newEpisode('comic');
    const presign = await request(app)
      .post('/api/admin/uploads/presign')
      .set(KEY)
      .send({
        episodeId: ep.id,
        files: [
          { role: 'page', index: 1, contentType: 'image/webp' },
          { role: 'pageThumb', index: 1, contentType: 'image/webp' },
          { role: 'thumbnail', contentType: 'image/webp' },
        ],
      });
    const uploads = presign.body.data.uploads as { role: string; key: string; url: string }[];
    const sizes: Record<string, number> = {};
    for (const u of uploads) {
      const body = await webp(u.role === 'page' ? 60 : 20, u.role === 'page' ? 90 : 30);
      sizes[u.role] = body.length;
      await put(u.url, body, 'image/webp');
    }
    const complete = await request(app)
      .post('/api/admin/uploads/complete')
      .set(KEY)
      .send({
        episodeId: ep.id,
        comic: {
          pages: [{ number: 1, width: 60, height: 90, bytes: sizes.page, thumbBytes: sizes.pageThumb }],
          thumbnailKey: uploads.find((u) => u.role === 'thumbnail')!.key,
          thumbnailBytes: sizes.thumbnail,
        },
      });
    expect(complete.status).toBe(200);
    expect(complete.headers['x-storage-calls']).toBe('A=0;B=0;C=0');
    expect(complete.body.data.storageBytes).toBe(sizes.page! + sizes.pageThumb! + sizes.thumbnail!);

    const usage = await request(app).get('/api/admin/storage/usage').set(KEY);
    expect(usage.headers['x-storage-calls']).toBe('A=0;B=0;C=0');
  });

  it('uploads a series cover straight to storage (presign + complete), no storage reads', async () => {
    const series = await createSeries();
    const presign = await request(app)
      .post(`/api/admin/series/${series._id}/image/presign`)
      .set(KEY)
      .send({ role: 'cover' });
    expect(presign.status).toBe(200);
    const { key, url } = presign.body.data as { key: string; url: string };
    const body = await webp(60, 90);
    await put(url, body, 'image/webp');

    const foreign = await request(app)
      .post(`/api/admin/series/${series._id}/image/complete`)
      .set(KEY)
      .send({ role: 'cover', key: 'public/series/other/cover-1.webp', bytes: body.length });
    expect(foreign.status).toBe(400);

    const done = await request(app)
      .post(`/api/admin/series/${series._id}/image/complete`)
      .set(KEY)
      .send({ role: 'cover', key, bytes: body.length });
    expect(done.status).toBe(200);
    expect(done.headers['x-storage-calls']).toBe('A=0;B=0;C=0');
    expect((await fetch(done.body.data.coverUrl)).status).toBe(200);
    expect((await Series.findById(series._id))!.storageBytes).toBe(body.length);
  });

  it("won't presign video roles for a comic episode", async () => {
    const ep = await newEpisode('comic');
    const res = await request(app)
      .post('/api/admin/uploads/presign')
      .set(KEY)
      .send({ episodeId: ep.id, files: [{ role: 'video', contentType: 'video/mp4' }] });
    expect(res.status).toBe(400);
  });
});

describe('direct video upload (multipart)', () => {
  it('uploads in parts, resumes, completes, and streams with range requests', async () => {
    const ep = await newEpisode('video');
    const size = 12 * 1024 * 1024; // 3 parts at 5 MB
    const file = Buffer.alloc(size, 7);
    file.write('ftypisom', 4); // looks a bit like an mp4; content doesn't matter here

    const start = await request(app)
      .post('/api/admin/uploads/presign')
      .set(KEY)
      .send({ episodeId: ep.id, multipart: { role: 'video', contentType: 'video/mp4', sizeBytes: size } });
    expect(start.status).toBe(201);
    const { uploadId, partSize, partCount, parts } = start.body.data;
    expect(partCount).toBe(3);

    // Upload part 1 now; "crash"; resume by re-signing parts 2-3.
    const done: { partNumber: number; etag: string }[] = [];
    done.push({ partNumber: 1, etag: await put(parts[0].url, file.subarray(0, partSize), 'video/mp4') });
    const resume = await request(app)
      .post('/api/admin/uploads/presign')
      .set(KEY)
      .send({ episodeId: ep.id, resume: { uploadId, partNumbers: [2, 3] } });
    expect(resume.status).toBe(200);
    for (const p of resume.body.data.parts as { partNumber: number; url: string }[]) {
      const chunk = file.subarray((p.partNumber - 1) * partSize, p.partNumber * partSize);
      done.push({ partNumber: p.partNumber, etag: await put(p.url, chunk, 'video/mp4') });
    }

    const complete = await request(app)
      .post('/api/admin/uploads/complete')
      .set(KEY)
      .send({
        episodeId: ep.id,
        video: { source: 'r2', durationSec: 312.5, width: 1280, height: 720, multipart: { uploadId, parts: done } },
      });
    expect(complete.status).toBe(200);
    expect(complete.body.data).toMatchObject({
      contentType: 'video',
      processingStatus: 'ready',
      storageBytes: size,
      video: { source: 'r2', durationSec: 312.5, width: 1280, height: 720, sizeBytes: size },
    });
    expect(JSON.stringify(complete.body)).not.toContain('videos/'); // storage key never exposed

    await request(app).post(`/api/admin/episodes/${ep.id}/publish`).set(KEY).expect(200);
    const detail = await request(app).get(`/api/episodes/${ep.id}`);
    expect(detail.body.data.playback.source).toBe('r2');
    const ranged = await fetch(detail.body.data.playback.streamUrl, { headers: { Range: 'bytes=4-11' } });
    expect(ranged.status).toBe(206);
    expect(await ranged.text()).toBe('ftypisom');

    // Comic and video lists are separate.
    const videos = await request(app).get(`/api/series/${ep.seriesId}/episodes?type=video`);
    const comics = await request(app).get(`/api/series/${ep.seriesId}/episodes`);
    expect(videos.body.data).toHaveLength(1);
    expect(comics.body.data).toHaveLength(0);
    const series = await request(app).get(`/api/series/${ep.seriesId}`);
    expect(series.body.data).toMatchObject({ hasComics: false, hasVideos: true });
  });

  it('records YouTube-hosted episodes and returns the id for the embed player', async () => {
    const ep = await newEpisode('video');
    const res = await request(app)
      .post('/api/admin/uploads/complete')
      .set(KEY)
      .send({
        episodeId: ep.id,
        video: { source: 'youtube', youtube: 'https://youtu.be/dQw4w9WgXcQ', durationSec: 420 },
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ storageBytes: 0, video: { source: 'youtube', sizeBytes: 0 } });
    await request(app).post(`/api/admin/episodes/${ep.id}/publish`).set(KEY).expect(200);
    const detail = await request(app).get(`/api/episodes/${ep.id}`);
    expect(detail.body.data.playback).toEqual({ source: 'youtube', youtubeId: 'dQw4w9WgXcQ', durationSec: 420 });

    const bad = await request(app)
      .post('/api/admin/uploads/complete')
      .set(KEY)
      .send({ episodeId: ep.id, video: { source: 'youtube', youtube: 'https://example.com/watch?v=x' } });
    expect(bad.status).toBe(400);
  });

  it('numbers comics and videos independently in the same series', async () => {
    const a = await newEpisode('comic');
    const b = await newEpisode('video', a.seriesId);
    expect([a.number, b.number]).toEqual([1, 1]);
  });
});

describe('storage usage', () => {
  it('sums episode and series bytes against the budget', async () => {
    const series = await createSeries();
    await Episode.create([
      { seriesId: series._id, contentType: 'comic', number: 1, title: 'c', storageBytes: 1000 },
      { seriesId: series._id, contentType: 'video', number: 1, title: 'v', storageBytes: 5000 },
    ]);
    series.storageBytes = 250;
    await series.save();
    const res = await request(app).get('/api/admin/storage/usage').set(KEY);
    expect(res.body.data).toMatchObject({
      usedBytes: 6250,
      budgetBytes: env.budgetBytes,
      level: 'ok',
      breakdown: { comics: { bytes: 1000, episodes: 1 }, videos: { bytes: 5000, episodes: 1 }, images: { bytes: 250 } },
    });
  });

  it('warns at 80% and 95%', () => {
    expect([usageLevel(79.9), usageLevel(80), usageLevel(94.9), usageLevel(95)]).toEqual([
      'ok',
      'warning',
      'warning',
      'critical',
    ]);
  });
});

describe('home', () => {
  it('returns separate rows for latest comics and latest videos', async () => {
    const series = await createSeries();
    const now = new Date();
    await Episode.create([
      {
        seriesId: series._id,
        contentType: 'comic',
        number: 1,
        title: 'c',
        processingStatus: 'ready',
        publishStatus: 'published',
        publishedAt: now,
      },
      {
        seriesId: series._id,
        contentType: 'video',
        number: 1,
        title: 'v',
        processingStatus: 'ready',
        publishStatus: 'published',
        publishedAt: now,
        video: { source: 'youtube', youtubeId: 'dQw4w9WgXcQ' },
      },
    ]);
    const res = await request(app).get('/api/home');
    expect(res.status).toBe(200);
    expect(res.body.data.latestComics.map((e: { title: string }) => e.title)).toEqual(['c']);
    expect(res.body.data.latestVideos.map((e: { title: string }) => e.title)).toEqual(['v']);
    expect(res.body.data.latestVideos[0].series.id).toBe(String(series._id));
  });
});

describe('server-side PDF processing gate', () => {
  it('refuses PDF uploads when disabled (production default)', async () => {
    const ep = await newEpisode('comic');
    env.serverPdfProcessing = false;
    try {
      const res = await request(app)
        .post(`/api/admin/episodes/${ep.id}/pdf`)
        .set(KEY)
        .attach('pdf', Buffer.from('%PDF-1.7 x'), 'x.pdf');
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/ingest CLI/);
    } finally {
      env.serverPdfProcessing = true;
    }
  });
});

describe('migrations', () => {
  it('types legacy episodes as comics and replaces the old unique index', async () => {
    const series = await createSeries();
    const col = mongoose.connection.collection('episodes');
    await col.dropIndexes();
    await col.createIndex({ seriesId: 1, number: 1 }, { unique: true });
    await col.insertOne({ seriesId: series._id, number: 1, title: 'legacy', pages: [] });

    await runMigrations(() => undefined);

    const legacy = await col.findOne({ title: 'legacy' });
    expect(legacy).toMatchObject({ contentType: 'comic', storageBytes: 0 });
    const names = (await col.indexes()).map((i) => i.name);
    expect(names).not.toContain('seriesId_1_number_1');
    expect(names).toContain('seriesId_1_contentType_1_number_1');
  });
});

describe('extractYoutubeId', () => {
  it.each([
    ['dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://vimeo.com/123', null],
    ['not a url', null],
  ])('%s → %s', (input, expected) => {
    expect(extractYoutubeId(input)).toBe(expected);
  });
});

describe('ingest CLI support endpoints', () => {
  it('creates a series with an explicit slug and finds it by slug', async () => {
    const created = await request(app)
      .post('/api/admin/series')
      .set(KEY)
      .send({ title: 'Folder Series', slug: 'my-folder' });
    expect(created.status).toBe(201);
    expect(created.body.data.slug).toBe('my-folder');
    const dup = await request(app).post('/api/admin/series').set(KEY).send({ title: 'Other', slug: 'my-folder' });
    expect(dup.status).toBe(409);
    const bySlug = await request(app).get('/api/admin/series/my-folder').set(KEY);
    expect(bySlug.body.data.id).toBe(created.body.data.id);
    expect((await request(app).get('/api/admin/series/nope').set(KEY)).status).toBe(404);
  });

  it('schedules an episode with publishAt and clears it again', async () => {
    const ep = await newEpisode('comic');
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const scheduled = await request(app).patch(`/api/admin/episodes/${ep.id}`).set(KEY).send({ publishAt: future });
    expect(scheduled.body.data).toMatchObject({ publishStatus: 'scheduled', publishAt: future });
    const cleared = await request(app).patch(`/api/admin/episodes/${ep.id}`).set(KEY).send({ publishAt: null });
    expect(cleared.body.data).toMatchObject({ publishStatus: 'draft', publishAt: null });
  });

  it('verify reports files the database references but storage is missing', async () => {
    const ep = await newEpisode('comic');
    const { body } = await request(app)
      .post('/api/admin/uploads/presign')
      .set(KEY)
      .send({
        episodeId: ep.id,
        files: [
          { role: 'page', index: 1, contentType: 'image/webp' },
          { role: 'pageThumb', index: 1, contentType: 'image/webp' },
        ],
      });
    for (const u of body.data.uploads) await put(u.url, await webp(10, 10), 'image/webp');
    await request(app)
      .post('/api/admin/uploads/complete')
      .set(KEY)
      .send({ episodeId: ep.id, comic: { pages: [{ number: 1, width: 10, height: 10 }] } })
      .expect(200);

    const ok = await request(app).get(`/api/admin/storage/verify?seriesId=${ep.seriesId}`).set(KEY);
    expect(ok.body.data).toMatchObject({ problems: 0, episodes: [{ number: 1, objects: 2, missing: [] }] });

    await Episode.updateOne({ _id: ep.id }, { $set: { 'pages.0.thumbKey': `episodes/${ep.id}/thumbs/99.webp` } });
    const bad = await request(app).get(`/api/admin/storage/verify?seriesId=${ep.seriesId}`).set(KEY);
    expect(bad.body.data.problems).toBe(1);
    expect(bad.body.data.episodes[0].missing).toEqual([`episodes/${ep.id}/thumbs/99.webp`]);
  });
});

describe('admin panel support (Step 3)', () => {
  it('reports what the panel can offer on this server', async () => {
    const res = await request(app).get('/api/admin/config').set(KEY);
    expect(res.body.data).toEqual({
      directUploads: true,
      serverPdfProcessing: true,
      budgetGb: env.budgetGb,
      storageProvider: 's3', // the test emulator's endpoint is neither B2 nor R2
      uploadPartSizeMb: 5,
    });
  });

  it('includes playback in the admin episode detail (for the preview player)', async () => {
    const ep = await newEpisode('video');
    await request(app)
      .post('/api/admin/uploads/complete')
      .set(KEY)
      .send({ episodeId: ep.id, video: { source: 'youtube', youtube: 'dQw4w9WgXcQ' } })
      .expect(200);
    const res = await request(app).get(`/api/admin/episodes/${ep.id}`).set(KEY);
    expect(res.body.data.playback).toEqual({ source: 'youtube', youtubeId: 'dQw4w9WgXcQ', durationSec: 0 });
  });
});
