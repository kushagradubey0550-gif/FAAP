import type { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { Episode } from '../src/models/Episode';
import { Progress } from '../src/models/Progress';
import { Series } from '../src/models/Series';
import { testOutbox } from '../src/services/mailer';
import { clearDb, startDb, stopDb } from './helpers/db';
import { createEpisodeWithPages, createSeries, createUser, login, PASSWORD } from './helpers/factory';

const app = createApp();

beforeAll(startDb);
afterEach(async () => {
  testOutbox.length = 0;
  await clearDb();
});
afterAll(stopDb);

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function signedInUser() {
  const user = await createUser('user');
  const { accessToken } = await login(app, user.email);
  return { user, token: accessToken };
}

async function createVideoEpisode(seriesId: Types.ObjectId, number = 1, overrides: Record<string, unknown> = {}) {
  return Episode.create({
    seriesId,
    number,
    title: `Video ${number}`,
    contentType: 'video',
    processingStatus: 'ready',
    publishStatus: 'published',
    publishedAt: new Date(),
    video: { source: 'youtube', youtubeId: 'dQw4w9WgXcQ', durationSec: 100, sizeBytes: 0, width: 1280, height: 720 },
    ...overrides,
  });
}

describe('registration and profile', () => {
  it('registers, signs in immediately and rejects a duplicate email', async () => {
    const body = { name: 'Reader', email: 'New@Test.dev', password: 'long-enough-pw', dateOfBirth: '1995-04-20' };
    const res = await request(app).post('/api/auth/register').send(body);
    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({
      name: 'Reader',
      email: 'new@test.dev',
      role: 'user',
      dateOfBirth: '1995-04-20',
      isAdult: true,
      canSeeMature: false,
    });
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|refreshTokens|passwordReset/);

    const me = await request(app).get('/api/me').set(auth(res.body.data.accessToken));
    expect(me.body.data.email).toBe('new@test.dev');

    const dup = await request(app)
      .post('/api/auth/register')
      .send({ ...body, email: 'new@test.dev' });
    expect(dup.status).toBe(409);
  });

  it('validates registration (short password, bad email) and never lets users pick a role', async () => {
    const short = await request(app)
      .post('/api/auth/register')
      .send({ name: 'A', email: 'a@test.dev', password: 'short' });
    expect(short.status).toBe(400);
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'A', email: 'a@test.dev', password: 'long-enough-pw', dateOfBirth: '2000-01-01', role: 'admin' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('user');
  });

  it('updates name and settings; null reading mode means "follow the series"', async () => {
    const { token } = await signedInUser();
    const res = await request(app)
      .patch('/api/me')
      .set(auth(token))
      .send({ name: 'Renamed', settings: { theme: 'light', readingMode: 'horizontal', autoplayNext: false } });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Renamed');
    expect(res.body.data.settings).toMatchObject({
      theme: 'light',
      readingMode: 'horizontal',
      readingDirection: null,
      autoplayNext: false,
      dataSaver: false,
    });

    const cleared = await request(app)
      .patch('/api/me')
      .set(auth(token))
      .send({ settings: { readingMode: null } });
    expect(cleared.body.data.settings.readingMode).toBeNull();
    expect(cleared.body.data.settings.theme).toBe('light');

    const bad = await request(app)
      .patch('/api/me')
      .set(auth(token))
      .send({ settings: { theme: 'neon' } });
    expect(bad.status).toBe(400);
  });
});

describe('password reset', () => {
  function codeFromOutbox() {
    const mail = testOutbox.at(-1);
    return mail?.text.match(/\b(\d{6})\b/)?.[1];
  }

  it('emails a code, resets the password, signs out other sessions and signs this one in', async () => {
    const user = await createUser('user');
    const old = await login(app, user.email);

    const forgot = await request(app).post('/api/auth/forgot-password').send({ email: user.email });
    expect(forgot.status).toBe(200);
    expect(testOutbox).toHaveLength(1);
    expect(testOutbox[0]!.to).toBe(user.email);
    const code = codeFromOutbox()!;

    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: user.email, code, password: 'brand-new-password' });
    expect(reset.status).toBe(200);
    expect(reset.body.data.accessToken).toEqual(expect.any(String));

    // Old refresh token no longer works; new password does; old password doesn't; code is single-use.
    expect((await request(app).post('/api/auth/refresh').send({ refreshToken: old.refreshToken })).status).toBe(401);
    expect(
      (await request(app).post('/api/auth/login').send({ email: user.email, password: 'brand-new-password' })).status,
    ).toBe(200);
    expect((await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(
      401,
    );
    const again = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: user.email, code, password: 'another-password' });
    expect(again.status).toBe(400);
  });

  it('answers the same for unknown emails and sends nothing', async () => {
    const known = await createUser('user');
    const a = await request(app).post('/api/auth/forgot-password').send({ email: known.email });
    const b = await request(app).post('/api/auth/forgot-password').send({ email: 'ghost@test.dev' });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.message).toBe(b.body.message);
    expect(testOutbox).toHaveLength(1);
  });

  it('locks the code after 5 wrong tries', async () => {
    const user = await createUser('user');
    await request(app).post('/api/auth/forgot-password').send({ email: user.email });
    const code = codeFromOutbox()!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await request(app)
        .post('/api/auth/reset-password')
        .send({ email: user.email, code: wrong, password: 'whatever-123' });
      expect(r.status).toBe(400);
    }
    const right = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: user.email, code, password: 'whatever-123' });
    expect(right.status).toBe(400);
  });
});

describe('progress', () => {
  it('saves comic progress, counts one read per user, and returns it with the episode', async () => {
    const { token } = await signedInUser();
    const series = await createSeries();
    const ep = await createEpisodeWithPages(series._id, {}, 4);

    const first = await request(app).put(`/api/progress/${ep._id}`).set(auth(token)).send({ lastPage: 1 });
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ lastPage: 1, totalPages: 4, completed: false });
    await request(app).put(`/api/progress/${ep._id}`).set(auth(token)).send({ lastPage: 3 });

    expect((await Episode.findById(ep._id))!.reads).toBe(1);
    expect((await Series.findById(series._id))!.totalReads).toBe(1);

    const detail = await request(app).get(`/api/episodes/${ep._id}`).set(auth(token));
    expect(detail.body.data.progress).toMatchObject({ lastPage: 3, completed: true });
    const guest = await request(app).get(`/api/episodes/${ep._id}`);
    expect(guest.body.data.progress).toBeNull();
  });

  it('saves video position (lastPosition alias accepted) and marks ≥95% as watched', async () => {
    const { token } = await signedInUser();
    const series = await createSeries();
    const ep = await createVideoEpisode(series._id);

    const half = await request(app).put(`/api/progress/${ep._id}`).set(auth(token)).send({ lastPosition: 50 });
    expect(half.body.data).toMatchObject({ lastPositionSec: 50, durationSec: 100, completed: false });
    const done = await request(app).put(`/api/progress/${ep._id}`).set(auth(token)).send({ lastPositionSec: 96 });
    expect(done.body.data.completed).toBe(true);

    const wrongShape = await request(app).put(`/api/progress/${ep._id}`).set(auth(token)).send({ lastPage: 2 });
    expect(wrongShape.status).toBe(400);
  });

  it('requires sign-in and refuses unpublished episodes', async () => {
    const series = await createSeries();
    const ep = await createEpisodeWithPages(series._id, {});
    expect((await request(app).put(`/api/progress/${ep._id}`).send({ lastPage: 0 })).status).toBe(401);

    const { token } = await signedInUser();
    const draft = await createEpisodeWithPages(series._id, { number: 2, publishStatus: 'draft' });
    expect((await request(app).put(`/api/progress/${draft._id}`).set(auth(token)).send({ lastPage: 0 })).status).toBe(
      404,
    );
  });

  it('syncs a device: newer writes win, older ones are ignored, and the server list comes back', async () => {
    const { user, token } = await signedInUser();
    const series = await createSeries({ title: 'Synced' });
    const comic = await createEpisodeWithPages(series._id, {}, 10);
    const video = await createVideoEpisode(series._id);

    // Server already has page 5 (recent). The device sends an older page 2 and a new video position.
    await request(app).put(`/api/progress/${comic._id}`).set(auth(token)).send({ lastPage: 5 });
    const old = Date.now() - 60 * 60 * 1000;
    const res = await request(app)
      .post('/api/progress/sync')
      .set(auth(token))
      .send({
        items: [
          { episodeId: String(comic._id), lastPage: 2, totalPages: 10, updatedAt: old },
          { episodeId: String(video._id), lastPositionSec: 30, durationSec: 100, updatedAt: new Date().toISOString() },
          { episodeId: 'not-an-id', lastPage: 1, updatedAt: old },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.data.applied).toBe(1);
    expect(res.body.data.serverTime).toEqual(expect.any(String));
    const items = res.body.data.items as {
      episodeId: string;
      lastPage: number;
      lastPositionSec: number;
      seriesTitle: string;
    }[];
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.episodeId === String(comic._id))!.lastPage).toBe(5);
    expect(items.find((i) => i.episodeId === String(video._id))).toMatchObject({
      lastPositionSec: 30,
      seriesTitle: 'Synced',
    });
    expect(await Progress.countDocuments({ userId: user._id })).toBe(2);

    // `since` returns only later changes.
    const later = await request(app)
      .post('/api/progress/sync')
      .set(auth(token))
      .send({ since: res.body.data.serverTime });
    expect(later.body.data.items).toHaveLength(0);
  });

  it('lists continue (one unfinished per series) and history (filterable by type)', async () => {
    const { token } = await signedInUser();
    const a = await createSeries({ title: 'A' });
    const b = await createSeries({ title: 'B' });
    const a1 = await createEpisodeWithPages(a._id, { number: 1 }, 4);
    const a2 = await createEpisodeWithPages(a._id, { number: 2 }, 4);
    const bVideo = await createVideoEpisode(b._id);
    await request(app).put(`/api/progress/${a1._id}`).set(auth(token)).send({ lastPage: 3 }); // finished
    await request(app).put(`/api/progress/${a2._id}`).set(auth(token)).send({ lastPage: 1 });
    await request(app).put(`/api/progress/${bVideo._id}`).set(auth(token)).send({ lastPositionSec: 10 });

    const cont = await request(app).get('/api/progress/continue').set(auth(token));
    expect(cont.body.data.map((i: { episodeId: string }) => i.episodeId)).toEqual([String(bVideo._id), String(a2._id)]);

    const all = await request(app).get('/api/history').set(auth(token));
    expect(all.body.pagination.total).toBe(3);
    const videos = await request(app).get('/api/history?type=video').set(auth(token));
    expect(videos.body.data).toHaveLength(1);
    expect(videos.body.data[0]).toMatchObject({ contentType: 'video', lastPositionSec: 10, durationSec: 100 });
  });
});

describe('favorites', () => {
  it('adds, lists, removes, and reflects the state on the series', async () => {
    const { token } = await signedInUser();
    const series = await createSeries({ title: 'Loved' });

    expect((await request(app).post(`/api/favorites/${series._id}`).set(auth(token))).status).toBe(200);
    await request(app).post(`/api/favorites/${series._id}`).set(auth(token)); // idempotent
    const detail = await request(app).get(`/api/series/${series._id}`).set(auth(token));
    expect(detail.body.data.isFavorite).toBe(true);
    expect((await request(app).get(`/api/series/${series._id}`)).body.data.isFavorite).toBe(false);

    const list = await request(app).get('/api/favorites').set(auth(token));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ title: 'Loved', isFavorite: true });

    await request(app).delete(`/api/favorites/${series._id}`).set(auth(token));
    expect((await request(app).get('/api/favorites').set(auth(token))).body.data).toHaveLength(0);
  });

  it('merges a guest device list on sign-in and skips unpublished series', async () => {
    const { token } = await signedInUser();
    const a = await createSeries();
    const b = await createSeries();
    const hidden = await createSeries({ isPublished: false });
    await request(app).post(`/api/favorites/${a._id}`).set(auth(token));

    const res = await request(app)
      .post('/api/favorites/sync')
      .set(auth(token))
      .send({ seriesIds: [String(b._id), String(hidden._id), 'junk'] });
    expect(res.status).toBe(200);
    expect(new Set(res.body.data.seriesIds)).toEqual(new Set([String(a._id), String(b._id)]));
    expect((await request(app).post(`/api/favorites/${hidden._id}`).set(auth(token))).status).toBe(404);
  });
});

describe('search filters', () => {
  it('filters by type and ids, and lists genres', async () => {
    const comics = await createSeries({ title: 'Inked', hasComics: true, genres: ['Action'] });
    const videos = await createSeries({ title: 'Moving', hasVideos: true, genres: ['Action', 'Drama'] });
    await createSeries({ title: 'Hidden', isPublished: false, hasVideos: true, genres: ['Secret'] });

    const v = await request(app).get('/api/series?type=video');
    expect(v.body.data.map((s: { title: string }) => s.title)).toEqual(['Moving']);
    const c = await request(app).get('/api/series?type=comic');
    expect(c.body.data.map((s: { title: string }) => s.title)).toEqual(['Inked']);

    const byIds = await request(app).get(`/api/series?ids=${comics._id},${videos._id},bogus`);
    expect(byIds.body.data).toHaveLength(2);

    const genres = await request(app).get('/api/genres');
    expect(genres.body.data).toEqual([
      { genre: 'Action', count: 2 },
      { genre: 'Drama', count: 1 },
    ]);
  });
});
