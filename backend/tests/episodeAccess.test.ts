import request from 'supertest';
import { createApp } from '../src/app';
import { clearDb, startDb, stopDb } from './helpers/db';
import { createEpisodeWithPages, createSeries, createUser, login, pathOf } from './helpers/factory';

const app = createApp();

beforeAll(startDb);
afterEach(clearDb);
afterAll(stopDb);

describe('episode access', () => {
  it('lists only published series', async () => {
    await createSeries({ title: 'Visible', isPublished: true });
    await createSeries({ title: 'Hidden', isPublished: false });
    const res = await request(app).get('/api/series');
    expect(res.status).toBe(200);
    expect(res.body.data.map((s: { title: string }) => s.title)).toEqual(['Visible']);
    expect(res.body.pagination).toMatchObject({ page: 1, total: 1 });
  });

  it('serves published episodes to guests with signed page URLs that work', async () => {
    const series = await createSeries({ readingMode: 'horizontal', readingDirection: 'rtl' });
    const ep = await createEpisodeWithPages(series._id);

    const res = await request(app).get(`/api/episodes/${ep._id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.series).toMatchObject({ readingMode: 'horizontal', readingDirection: 'rtl' });
    expect(res.body.data.pages).toHaveLength(2);

    const page = res.body.data.pages[0];
    expect(page.url).toMatch(/\/media\/episodes\/.+\/pages\/1\.webp\?exp=\d+&sig=/);
    expect(page.cacheKey).toBe(`episodes/${ep._id}/pages/1.webp@v1`);
    expect(JSON.stringify(res.body)).not.toMatch(/pdfKey|private\//);

    const img = await request(app).get(pathOf(page.url));
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/webp');
  });

  it('returns the same signed page URLs on repeated requests, so clients can cache them', async () => {
    const series = await createSeries();
    const ep = await createEpisodeWithPages(series._id);
    const first = await request(app).get(`/api/episodes/${ep._id}`);
    const second = await request(app).get(`/api/episodes/${ep._id}`);
    // supertest uses a new port per request, so compare everything but the host.
    expect(pathOf(second.body.data.pages[0].url)).toBe(pathOf(first.body.data.pages[0].url));
  });

  it('rejects unsigned, tampered and expired page URLs', async () => {
    const series = await createSeries();
    const ep = await createEpisodeWithPages(series._id);
    const res = await request(app).get(`/api/episodes/${ep._id}`);
    const url = new URL(res.body.data.pages[0].url);

    expect((await request(app).get(url.pathname)).status).toBe(403);

    const tampered = new URL(url);
    tampered.pathname = tampered.pathname.replace('/1.webp', '/2.webp');
    expect((await request(app).get(pathOf(tampered.toString()))).status).toBe(403);

    const expired = new URL(url);
    expired.searchParams.set('exp', String(Math.floor(Date.now() / 1000) - 10));
    expect((await request(app).get(pathOf(expired.toString()))).status).toBe(403);
  });

  it('never serves private files (original PDFs)', async () => {
    const res = await request(app).get('/media/private/episodes/abc/source.pdf');
    expect(res.status).toBe(404);
    expect((await request(app).get('/media/..%2F..%2Fpackage.json')).status).toBeGreaterThanOrEqual(400);
  });

  it('hides drafts, unprocessed episodes and unpublished series from guests', async () => {
    const series = await createSeries();
    const draft = await createEpisodeWithPages(series._id, { number: 1, publishStatus: 'draft' });
    const processing = await createEpisodeWithPages(series._id, { number: 2, processingStatus: 'processing' });
    const hiddenSeries = await createSeries({ isPublished: false });
    const inHidden = await createEpisodeWithPages(hiddenSeries._id);

    for (const ep of [draft, processing, inHidden]) {
      expect((await request(app).get(`/api/episodes/${ep._id}`)).status).toBe(404);
    }
    const list = await request(app).get(`/api/series/${series._id}/episodes`);
    expect(list.body.data).toHaveLength(0);
    expect((await request(app).get(`/api/episodes/not-an-id`)).status).toBe(404);
  });

  it('lets admins preview drafts', async () => {
    const admin = await createUser('admin');
    const { accessToken } = await login(app, admin.email);
    const series = await createSeries({ isPublished: false });
    const draft = await createEpisodeWithPages(series._id, { publishStatus: 'draft' });
    const res = await request(app).get(`/api/episodes/${draft._id}`).set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(200);
  });

  it('returns prev/next episode ids, skipping invisible ones', async () => {
    const series = await createSeries();
    const e1 = await createEpisodeWithPages(series._id, { number: 1 });
    await createEpisodeWithPages(series._id, { number: 2, publishStatus: 'draft' });
    const e3 = await createEpisodeWithPages(series._id, { number: 3 });

    const res = await request(app).get(`/api/episodes/${e3._id}`);
    expect(res.body.data.prevEpisodeId).toBe(String(e1._id));
    expect(res.body.data.nextEpisodeId).toBeNull();

    const list = await request(app).get(`/api/series/${series.slug}/episodes?order=desc`);
    expect(list.body.data.map((e: { number: number }) => e.number)).toEqual([3, 1]);
  });
});
