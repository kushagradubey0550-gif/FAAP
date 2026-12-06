import request from 'supertest';
import { createApp } from '../src/app';
import { publishDueEpisodes } from '../src/jobs/scheduler';
import { Episode } from '../src/models/Episode';
import { Notification } from '../src/models/Notification';
import { Series } from '../src/models/Series';
import { User } from '../src/models/User';
import { announceEpisode, settleBackground } from '../src/services/notify';
import { testPushOutbox } from '../src/services/push';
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
const CRON = { 'X-Cron-Secret': 'test-cron-secret-0123456789' };

async function reader(deviceToken?: string) {
  const user = await createUser('user');
  const { accessToken } = await login(app, user.email);
  if (deviceToken) {
    const res = await request(app).post('/api/me/fcm-token').set(auth(accessToken)).send({ token: deviceToken });
    expect(res.body.data).toEqual({ registered: true, pushEnabled: false });
  }
  return { user, token: accessToken, id: String(user._id) };
}

async function admin() {
  const user = await createUser('admin');
  const { accessToken } = await login(app, user.email);
  return accessToken;
}

const tokensOf = async (id: string) => (await User.findById(id).select('+fcmTokens').lean())?.fcmTokens ?? [];

describe('device tokens', () => {
  it('registers, dedupes, moves between accounts, caps at 10 and removes', async () => {
    const a = await reader('device-token-aaaa');
    await request(app).post('/api/me/fcm-token').set(auth(a.token)).send({ token: 'device-token-aaaa' });
    expect(await tokensOf(a.id)).toEqual(['device-token-aaaa']);

    // The same phone signs in to another account: the token follows the new account.
    const b = await reader('device-token-aaaa');
    expect(await tokensOf(a.id)).toEqual([]);
    expect(await tokensOf(b.id)).toEqual(['device-token-aaaa']);

    for (let i = 0; i < 11; i++) {
      await request(app).post('/api/me/fcm-token').set(auth(b.token)).send({ token: `device-token-${i}-xxxx` });
    }
    const list = await tokensOf(b.id);
    expect(list).toHaveLength(10);
    expect(list[9]).toBe('device-token-10-xxxx');

    await request(app).delete('/api/me/fcm-token').set(auth(b.token)).send({ token: 'device-token-10-xxxx' });
    expect(await tokensOf(b.id)).not.toContain('device-token-10-xxxx');

    expect((await request(app).post('/api/me/fcm-token').send({ token: 'device-token-x' })).status).toBe(401);
    expect((await request(app).post('/api/me/fcm-token').set(auth(b.token)).send({ token: 'short' })).status).toBe(400);
    // Tokens never leak through the profile.
    const me = await request(app).get('/api/me').set(auth(b.token));
    expect(JSON.stringify(me.body)).not.toMatch(/fcmTokens|device-token/);
  });
});

describe('announcements', () => {
  it('first episode of a public series → "new series" to everyone (respecting the setting), once', async () => {
    const series = await createSeries({ title: 'Moon Tales' });
    const a = await reader('device-token-aaaa');
    const b = await reader('device-token-bbbb');
    await User.updateOne({ _id: b.user._id }, { $set: { 'settings.notifications.newSeries': false } });

    const ep = await createEpisodeWithPages(series._id);
    const n = await announceEpisode(ep._id);
    expect(n?.type).toBe('new_series');
    expect(testPushOutbox).toHaveLength(1);
    expect(testPushOutbox[0].tokens).toEqual(['device-token-aaaa']);
    expect(testPushOutbox[0].message).toMatchObject({
      title: 'New series: Moon Tales',
      data: { url: `fap://series/${series._id}`, seriesId: String(series._id) },
    });

    expect(await announceEpisode(ep._id)).toBeNull();
    expect(testPushOutbox).toHaveLength(1);
    expect((await Series.findById(series._id).lean())?.announcedAt).toBeInstanceOf(Date);
    expect((await Notification.findById(n!._id).lean())?.sentCount).toBe(1);
    expect(a.id).toBeDefined();
  });

  it('later episodes → favoriters only (respecting the setting); hidden series stay quiet', async () => {
    const series = await createSeries({ title: 'Moon Tales', announcedAt: new Date() });
    const fan = await reader('device-token-fan1');
    const mutedFan = await reader('device-token-fan2');
    await reader('device-token-other');
    await request(app).post(`/api/favorites/${series._id}`).set(auth(fan.token));
    await request(app).post(`/api/favorites/${series._id}`).set(auth(mutedFan.token));
    await User.updateOne({ _id: mutedFan.user._id }, { $set: { 'settings.notifications.newEpisodes': false } });

    const ep = await createEpisodeWithPages(series._id, { number: 2, title: 'The Return' });
    const n = await announceEpisode(ep._id);
    expect(n).toMatchObject({ type: 'new_episode', audience: 'favorites', body: 'New episode: Ep 2 · The Return' });
    expect(testPushOutbox).toHaveLength(1);
    expect(testPushOutbox[0].tokens).toEqual(['device-token-fan1']);
    expect(testPushOutbox[0].message.data).toMatchObject({ url: `fap://read/${ep._id}`, episodeId: String(ep._id) });

    const hidden = await createSeries({ isPublished: false });
    const hiddenEp = await createEpisodeWithPages(hidden._id);
    expect(await announceEpisode(hiddenEp._id)).toBeNull();
    expect(testPushOutbox).toHaveLength(1);
  });

  it('publishing from the admin announces in the background; making a series public announces it', async () => {
    const adm = await admin();
    await reader('device-token-aaaa');
    const series = await createSeries({ isPublished: false, title: 'Quiet' });
    const ep = await createEpisodeWithPages(series._id, { publishStatus: 'draft', publishedAt: undefined });

    await request(app).post(`/api/admin/episodes/${ep._id}/publish`).set(auth(adm)).expect(200);
    await settleBackground();
    expect(testPushOutbox).toHaveLength(0); // series still hidden

    await request(app).patch(`/api/admin/series/${series._id}`).set(auth(adm)).send({ isPublished: true }).expect(200);
    await settleBackground();
    expect(testPushOutbox).toHaveLength(1);
    expect(testPushOutbox[0].message.title).toBe('New series: Quiet');
  });
});

describe('scheduled publishing', () => {
  it('publishes due, processed episodes once and announces them', async () => {
    const series = await createSeries({ announcedAt: new Date() });
    const fan = await reader('device-token-fan1');
    await request(app).post(`/api/favorites/${series._id}`).set(auth(fan.token));
    const past = new Date(Date.now() - 60_000);
    const due = await createEpisodeWithPages(series._id, { number: 2, publishStatus: 'scheduled', publishAt: past, publishedAt: undefined });
    const later = await createEpisodeWithPages(series._id, {
      number: 3,
      publishStatus: 'scheduled',
      publishAt: new Date(Date.now() + 3600_000),
      publishedAt: undefined,
    });
    const processing = await createEpisodeWithPages(series._id, {
      number: 4,
      publishStatus: 'scheduled',
      publishAt: past,
      publishedAt: undefined,
      processingStatus: 'processing',
    });

    expect(await publishDueEpisodes()).toBe(1);
    const published = await Episode.findById(due._id).lean();
    expect(published).toMatchObject({ publishStatus: 'published' });
    expect(published?.publishedAt?.getTime()).toBe(past.getTime());
    expect(published?.publishAt).toBeUndefined();
    expect((await Episode.findById(later._id).lean())?.publishStatus).toBe('scheduled');
    expect((await Episode.findById(processing._id).lean())?.publishStatus).toBe('scheduled');
    expect((await Series.findById(series._id).lean())?.episodeCount).toBe(1);
    expect(testPushOutbox).toHaveLength(1);

    expect(await publishDueEpisodes()).toBe(0);
    // Two overlapping runs share one pass.
    const [x, y] = await Promise.all([publishDueEpisodes(), publishDueEpisodes()]);
    expect(x + y).toBe(0);
  });

  it('the cron endpoint needs the secret and runs the same job', async () => {
    const series = await createSeries();
    await createEpisodeWithPages(series._id, {
      publishStatus: 'scheduled',
      publishAt: new Date(Date.now() - 1000),
      publishedAt: undefined,
    });
    expect((await request(app).post('/api/internal/cron')).status).toBe(401);
    expect((await request(app).post('/api/internal/cron').set('X-Cron-Secret', 'wrong')).status).toBe(401);
    const res = await request(app).post('/api/internal/cron').set(CRON);
    expect(res.body.data).toEqual({ published: 1 });
  });
});

describe('inbox', () => {
  it('guests see public announcements; readers also see their favorites and an unread count', async () => {
    const loved = await createSeries({ title: 'Loved', announcedAt: new Date() });
    const other = await createSeries({ title: 'Other', announcedAt: new Date() });
    const a = await reader();
    await request(app).post(`/api/favorites/${loved._id}`).set(auth(a.token));
    await announceEpisode((await createEpisodeWithPages(loved._id, { number: 2 }))._id);
    await announceEpisode((await createEpisodeWithPages(other._id, { number: 2 }))._id);
    const adm = await admin();
    const sent = await request(app).post('/api/admin/notifications').set(auth(adm)).send({ title: 'Big news', body: 'Hello all' });
    expect(sent.status).toBe(201);
    expect(sent.body.data).toMatchObject({ type: 'broadcast', title: 'Big news', url: 'fap://home', pushEnabled: false });

    const guest = await request(app).get('/api/notifications');
    expect(guest.body.data.items.map((i: { title: string }) => i.title)).toEqual(['Big news']);
    expect(guest.body.data.unread).toBe(0);

    const mine = await request(app).get('/api/notifications').set(auth(a.token));
    expect(mine.body.data.items.map((i: { title: string }) => i.title)).toEqual(['Big news', 'Loved']);
    expect(mine.body.data.unread).toBe(2);
    expect(mine.body.data.items[1]).toMatchObject({ type: 'new_episode', seriesId: String(loved._id), read: false });
    expect(mine.body.data.items[1].url).toMatch(/^fap:\/\/read\//);

    await request(app).post('/api/notifications/read').set(auth(a.token)).expect(200);
    const after = await request(app).get('/api/notifications').set(auth(a.token));
    expect(after.body.data.unread).toBe(0);
    expect(after.body.data.items.every((i: { read: boolean }) => i.read)).toBe(true);
  });

  it('admin broadcast reaches every device; history and push status', async () => {
    await reader('device-token-aaaa');
    await reader('device-token-bbbb');
    const adm = await admin();
    const series = await createSeries();
    const ep = await createEpisodeWithPages(series._id, { contentType: 'video' } as never);
    await request(app)
      .post('/api/admin/notifications')
      .set(auth(adm))
      .send({ title: 'Watch this', episodeId: String(ep._id) })
      .expect(201);
    await settleBackground();
    expect(testPushOutbox).toHaveLength(1);
    expect(testPushOutbox[0].tokens.sort()).toEqual(['device-token-aaaa', 'device-token-bbbb']);
    expect(testPushOutbox[0].message.data.url).toBe(`fap://watch/${ep._id}`);

    const history = await request(app).get('/api/admin/notifications').set(auth(adm));
    expect(history.body.data[0]).toMatchObject({ title: 'Watch this', sentCount: 2, failedCount: 0, seriesId: String(series._id) });
    const status = await request(app).get('/api/admin/notifications/status').set(auth(adm));
    expect(status.body.data).toEqual({ pushEnabled: false, devices: 2 });

    expect((await request(app).post('/api/admin/notifications').set(auth(adm)).send({ title: '' })).status).toBe(400);
  });
});

describe('share pages', () => {
  it('serves an OG page with app links for public content and 404 otherwise', async () => {
    const series = await createSeries({ title: 'Moon <Tales>', description: 'A story' });
    const ep = await createEpisodeWithPages(series._id, { number: 3, title: 'Ep title' });

    const s = await request(app).get(`/s/series/${series._id}`);
    expect(s.status).toBe(200);
    expect(s.headers['content-type']).toMatch(/html/);
    expect(s.headers['content-security-policy']).toContain("default-src 'none'");
    expect(s.text).toContain('Moon &lt;Tales&gt;');
    expect(s.text).toContain('og:title');
    expect(s.text).toContain(`fap://series/${series._id}`);
    expect(s.text).toContain(`intent://series/${series._id}#Intent;scheme=fap;package=com.fap.reader`);
    expect(s.text).not.toContain('<script');

    const r = await request(app).get(`/s/read/${ep._id}`);
    expect(r.text).toContain('Moon &lt;Tales&gt; · Ep 3');
    expect(r.text).toContain(`fap://read/${ep._id}`);

    const hidden = await createSeries({ isPublished: false });
    expect((await request(app).get(`/s/series/${hidden._id}`)).status).toBe(404);
    expect((await request(app).get('/s/read/not-an-id')).status).toBe(404);
    const draft = await createEpisodeWithPages(series._id, { number: 4, publishStatus: 'draft' });
    expect((await request(app).get(`/s/watch/${draft._id}`)).status).toBe(404);
  });
});
