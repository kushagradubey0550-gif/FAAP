import request from 'supertest';
import { createApp } from '../src/app';
import { Favorite } from '../src/models/Favorite';
import { Notification } from '../src/models/Notification';
import { Progress } from '../src/models/Progress';
import { User } from '../src/models/User';
import { announceEpisode, settleBackground } from '../src/services/notify';
import { testPushOutbox } from '../src/services/push';
import { ageOf, birthCutoff, isAdult } from '../src/utils/age';
import { clearDb, startDb, stopDb } from './helpers/db';
import { createEpisodeWithPages, createSeries, createUser, login } from './helpers/factory';

const app = createApp();

beforeAll(startDb);
afterEach(async () => {
  await settleBackground();
  testPushOutbox.length = 0;
  await clearDb();
});
afterAll(stopDb);

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** YYYY-MM-DD for someone who is `years` old today (plus `days` days). */
const bornYearsAgo = (years: number, days = 0) =>
  new Date(birthCutoff(years).getTime() - days * 86_400_000).toISOString().slice(0, 10);

async function reader(opts: { dob?: string; showMature?: boolean; device?: string } = {}) {
  const user = await createUser('user');
  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        ...(opts.dob ? { dateOfBirth: new Date(`${opts.dob}T00:00:00Z`) } : {}),
        'settings.showMature': !!opts.showMature,
      },
    },
  );
  const { accessToken } = await login(app, user.email);
  if (opts.device) await request(app).post('/api/me/fcm-token').set(auth(accessToken)).send({ token: opts.device });
  return { user, token: accessToken, id: String(user._id) };
}

/** One normal and one mature series, each with a published comic. */
async function catalog() {
  const normal = await createSeries({ title: 'Sunny Days', genres: ['Drama'], totalReads: 1, hasComics: true });
  const mature = await createSeries({
    title: 'After Dark',
    genres: ['Drama'],
    isMature: true,
    totalReads: 99,
    hasComics: true,
  });
  const normalEp = await createEpisodeWithPages(normal._id);
  const matureEp = await createEpisodeWithPages(mature._id);
  return { normal, mature, normalEp, matureEp };
}

const titles = (list: { title: string }[]) => list.map((s) => s.title).sort();

describe('age helpers', () => {
  it('counts birthdays exactly, including Feb 29', () => {
    const now = new Date('2026-12-06T10:00:00Z');
    expect(isAdult(new Date('2008-12-06T00:00:00Z'), now)).toBe(true);
    expect(isAdult(new Date('2008-12-07T00:00:00Z'), now)).toBe(false);
    expect(isAdult(undefined, now)).toBe(false);
    expect(ageOf(new Date('2008-12-07T00:00:00Z'), now)).toBe(17);
    expect(ageOf(new Date('2008-12-06T00:00:00Z'), now)).toBe(18);
    // Born on Feb 29: adult on Mar 1 in a non-leap year.
    expect(isAdult(new Date('2008-02-29T00:00:00Z'), new Date('2026-02-28T12:00:00Z'))).toBe(false);
    expect(isAdult(new Date('2008-02-29T00:00:00Z'), new Date('2026-03-01T12:00:00Z'))).toBe(true);
  });
});

describe('signup date of birth', () => {
  const base = { name: 'New', password: 'long-enough-pw' };

  it('requires a valid date and an age of at least 13', async () => {
    const missing = await request(app)
      .post('/api/auth/register')
      .send({ ...base, email: 'a@test.dev' });
    expect(missing.status).toBe(400);
    for (const bad of ['2001-02-30', '20-01-2001', bornYearsAgo(-1)]) {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...base, email: 'b@test.dev', dateOfBirth: bad });
      expect(res.status).toBe(400);
    }
    const young = await request(app)
      .post('/api/auth/register')
      .send({ ...base, email: 'c@test.dev', dateOfBirth: bornYearsAgo(13, -1) });
    expect(young.status).toBe(400);
    expect(young.body.message).toMatch(/at least 13/);

    const thirteen = await request(app)
      .post('/api/auth/register')
      .send({ ...base, email: 'd@test.dev', dateOfBirth: bornYearsAgo(13) });
    expect(thirteen.status).toBe(201);
    expect(thirteen.body.data.user).toMatchObject({ isAdult: false, canSeeMature: false });
    expect(thirteen.body.data.user.settings.showMature).toBe(false);
  });
});

describe('PATCH /me: date of birth and "Show mature content"', () => {
  it('adds a missing date of birth once, then refuses changes', async () => {
    const r = await reader();
    const noDob = await request(app)
      .patch('/api/me')
      .set(auth(r.token))
      .send({ settings: { showMature: true } });
    expect(noDob.status).toBe(400);
    expect(noDob.body.message).toMatch(/date of birth first/);

    const both = await request(app)
      .patch('/api/me')
      .set(auth(r.token))
      .send({ dateOfBirth: '1990-05-01', settings: { showMature: true } });
    expect(both.status).toBe(200);
    expect(both.body.data).toMatchObject({ dateOfBirth: '1990-05-01', isAdult: true, canSeeMature: true });

    const same = await request(app).patch('/api/me').set(auth(r.token)).send({ dateOfBirth: '1990-05-01' });
    expect(same.status).toBe(200);
    const change = await request(app).patch('/api/me').set(auth(r.token)).send({ dateOfBirth: '2012-05-01' });
    expect(change.status).toBe(409);

    const off = await request(app)
      .patch('/api/me')
      .set(auth(r.token))
      .send({ settings: { showMature: false } });
    expect(off.body.data).toMatchObject({ canSeeMature: false, settings: { showMature: false } });
  });

  it('refuses the setting for under-18s and saves nothing', async () => {
    const r = await reader({ dob: bornYearsAgo(17) });
    const res = await request(app)
      .patch('/api/me')
      .set(auth(r.token))
      .send({ name: 'X', settings: { showMature: true } });
    expect(res.status).toBe(403);
    const me = await request(app).get('/api/me').set(auth(r.token));
    expect(me.body.data).toMatchObject({ name: 'user user', isAdult: false, settings: { showMature: false } });
  });
});

describe('catalog visibility', () => {
  it('hides mature series and episodes from guests, under-18s and adults with the setting off', async () => {
    const { mature, matureEp } = await catalog();
    const minor = await reader({ dob: bornYearsAgo(16), showMature: true }); // setting can't take effect
    const adultOff = await reader({ dob: bornYearsAgo(30) });
    const noDob = await reader({ showMature: true });

    for (const headers of [{}, auth(minor.token), auth(adultOff.token), auth(noDob.token)]) {
      const list = await request(app).get('/api/series').set(headers);
      expect(titles(list.body.data)).toEqual(['Sunny Days']);
      expect(list.body.pagination.total).toBe(1);

      const search = await request(app).get('/api/series?search=dark').set(headers);
      expect(search.body.data).toEqual([]);

      const home = await request(app).get('/api/home').set(headers);
      expect(titles(home.body.data.popular)).toEqual(['Sunny Days']);
      expect(home.body.data.latestComics.map((e: { series: { title: string } }) => e.series.title)).toEqual([
        'Sunny Days',
      ]);
      expect(home.body.data.genres[0].series.map((s: { title: string }) => s.title)).toEqual(['Sunny Days']);

      const genres = await request(app).get('/api/genres').set(headers);
      expect(genres.body.data).toEqual([{ genre: 'Drama', count: 1 }]);

      for (const path of [
        `/api/series/${mature._id}`,
        `/api/series/${mature.slug}`,
        `/api/series/${mature._id}/episodes`,
        `/api/series/${mature._id}/recommendations`,
        `/api/episodes/${matureEp._id}`,
        `/api/episodes/${matureEp._id}/comments`,
      ]) {
        const res = await request(app).get(path).set(headers);
        expect({ path, status: res.status, code: res.body.details?.code }).toEqual({
          path,
          status: 403,
          code: 'MATURE_CONTENT',
        });
        expect(JSON.stringify(res.body)).not.toContain('After Dark');
      }
    }
  });

  it('shows everything to adults with the setting on (flagged isMature), and to admins', async () => {
    const { normal, mature, matureEp } = await catalog();
    const adult = await reader({ dob: bornYearsAgo(18), showMature: true });
    const admin = await createUser('admin');
    const { accessToken: adminToken } = await login(app, admin.email);

    for (const token of [adult.token, adminToken]) {
      const list = await request(app).get('/api/series').set(auth(token));
      expect(titles(list.body.data)).toEqual(['After Dark', 'Sunny Days']);
      expect(list.body.data.find((s: { title: string }) => s.title === 'After Dark').isMature).toBe(true);

      const home = await request(app).get('/api/home').set(auth(token));
      expect(
        home.body.data.latestComics.map((e: { series: { isMature: boolean } }) => e.series.isMature).sort(),
      ).toEqual([false, true]);

      const ep = await request(app).get(`/api/episodes/${matureEp._id}`).set(auth(token));
      expect(ep.status).toBe(200);
      expect(ep.body.data.series.isMature).toBe(true);
      expect(ep.body.data.pages).toHaveLength(2);
    }
    const recs = await request(app).get(`/api/series/${normal._id}/recommendations`).set(auth(adult.token));
    expect(titles(recs.body.data)).toEqual(['After Dark']);
    const guestRecs = await request(app).get(`/api/series/${normal._id}/recommendations`);
    expect(guestRecs.body.data).toEqual([]);
    expect(String(mature._id)).toBeDefined();
  });

  it('blocks likes, ratings and comments on mature episodes for readers who may not see them', async () => {
    const { matureEp } = await catalog();
    const adultOff = await reader({ dob: bornYearsAgo(40) });
    const like = await request(app).post(`/api/episodes/${matureEp._id}/like`).set(auth(adultOff.token));
    expect(like.status).toBe(403);
    const rate = await request(app)
      .put(`/api/episodes/${matureEp._id}/rating`)
      .set(auth(adultOff.token))
      .send({ value: 5 });
    expect(rate.status).toBe(403);
    const comment = await request(app)
      .post(`/api/episodes/${matureEp._id}/comments`)
      .set(auth(adultOff.token))
      .send({ text: 'hello' });
    expect(comment.status).toBe(403);

    await request(app)
      .patch('/api/me')
      .set(auth(adultOff.token))
      .send({ settings: { showMature: true } });
    const ok = await request(app).post(`/api/episodes/${matureEp._id}/like`).set(auth(adultOff.token));
    expect(ok.status).toBe(200);
  });

  it('drops mature series from favorites and continue reading while the setting is off, keeping the data', async () => {
    const { normal, mature, normalEp, matureEp } = await catalog();
    const r = await reader({ dob: bornYearsAgo(25), showMature: true });
    await Favorite.create([
      { userId: r.id, seriesId: normal._id },
      { userId: r.id, seriesId: mature._id },
    ]);
    for (const ep of [normalEp, matureEp]) {
      await Progress.create({ userId: r.id, episodeId: ep._id, seriesId: ep.seriesId, lastPage: 0, totalPages: 2 });
    }
    const on = await request(app).get('/api/favorites').set(auth(r.token));
    expect(titles(on.body.data)).toEqual(['After Dark', 'Sunny Days']);
    const cont = await request(app).get('/api/progress/continue').set(auth(r.token));
    expect(cont.body.data.map((p: { seriesIsMature: boolean }) => p.seriesIsMature).sort()).toEqual([false, true]);

    await request(app)
      .patch('/api/me')
      .set(auth(r.token))
      .send({ settings: { showMature: false } });
    const off = await request(app).get('/api/favorites').set(auth(r.token));
    expect(titles(off.body.data)).toEqual(['Sunny Days']);
    const contOff = await request(app).get('/api/progress/continue').set(auth(r.token));
    expect(contOff.body.data.map((p: { seriesTitle: string }) => p.seriesTitle)).toEqual(['Sunny Days']);
    const hist = await request(app).get('/api/history').set(auth(r.token));
    expect(hist.body.data.map((p: { seriesTitle: string }) => p.seriesTitle)).toEqual(['Sunny Days']);
    expect(await Favorite.countDocuments({ userId: r.id })).toBe(2);
  });
});

describe('notifications and share pages', () => {
  it('announces a mature series only to adults who opted in, and hides it from other inboxes', async () => {
    const adult = await reader({ dob: bornYearsAgo(30), showMature: true, device: 'device-token-adult' });
    const adultOff = await reader({ dob: bornYearsAgo(30), device: 'device-token-off' });
    const minor = await reader({ dob: bornYearsAgo(15), showMature: true, device: 'device-token-minor' });
    const mature = await createSeries({ title: 'After Dark', isMature: true });
    const ep = await createEpisodeWithPages(mature._id);
    const n = await announceEpisode(ep._id);
    expect(n?.type).toBe('new_series');
    await settleBackground();
    expect(testPushOutbox.flatMap((p) => p.tokens)).toEqual(['device-token-adult']);
    expect(await Notification.countDocuments()).toBe(1);

    const inbox = async (token?: string) =>
      (
        await request(app)
          .get('/api/notifications')
          .set(token ? auth(token) : {})
      ).body.data.items as {
        title: string;
        isMature: boolean;
      }[];
    expect((await inbox(adult.token)).map((i) => [i.title, i.isMature])).toEqual([['New series: After Dark', true]]);
    expect(await inbox(adultOff.token)).toEqual([]);
    expect(await inbox(minor.token)).toEqual([]);
    expect(await inbox()).toEqual([]);
  });

  it('share pages of mature series reveal nothing', async () => {
    const { mature, matureEp } = await catalog();
    for (const path of [`/s/series/${mature._id}`, `/s/read/${matureEp._id}`]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(200);
      expect(res.text).toContain('Mature content (18+)');
      expect(res.text).not.toContain('After Dark');
      expect(res.text).toContain('fap://');
    }
  });
});

describe('admin', () => {
  it('flags series as mature and corrects a reader date of birth', async () => {
    const admin = await createUser('admin');
    const { accessToken } = await login(app, admin.email);
    const created = await request(app)
      .post('/api/admin/series')
      .set(auth(accessToken))
      .send({ title: 'Night Shift', isMature: true });
    expect(created.status).toBe(201);
    expect(created.body.data.isMature).toBe(true);
    const patched = await request(app)
      .patch(`/api/admin/series/${created.body.data.id}`)
      .set(auth(accessToken))
      .send({ isMature: false });
    expect(patched.body.data.isMature).toBe(false);

    const r = await reader({ dob: '2015-01-01' });
    const fix = await request(app)
      .patch(`/api/admin/users/${r.id}/date-of-birth`)
      .set(auth(accessToken))
      .send({ dateOfBirth: '1985-01-01' });
    expect(fix.status).toBe(200);
    expect(fix.body.data).toMatchObject({ dateOfBirth: '1985-01-01', age: expect.any(Number) });
    const users = await request(app).get('/api/admin/users').set(auth(accessToken));
    expect(users.body.data.find((u: { id: string }) => u.id === r.id)).toMatchObject({ dateOfBirth: '1985-01-01' });

    const clear = await request(app)
      .patch(`/api/admin/users/${r.id}/date-of-birth`)
      .set(auth(accessToken))
      .send({ dateOfBirth: null });
    expect(clear.body.data.dateOfBirth).toBeNull();

    const readerToken = r.token;
    const denied = await request(app)
      .patch(`/api/admin/users/${r.id}/date-of-birth`)
      .set(auth(readerToken))
      .send({ dateOfBirth: '1985-01-01' });
    expect(denied.status).toBe(403);
  });
});
