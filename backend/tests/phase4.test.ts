import request from 'supertest';
import { createApp } from '../src/app';
import { Comment } from '../src/models/Comment';
import { Episode } from '../src/models/Episode';
import { Like } from '../src/models/Like';
import { Progress } from '../src/models/Progress';
import { Rating } from '../src/models/Rating';
import { User } from '../src/models/User';
import { parseBlocks, parseInline, toHtml } from '../src/utils/simpleText';
import { clearDb, startDb, stopDb } from './helpers/db';
import { createEpisodeWithPages, createSeries, createUser, login, PASSWORD } from './helpers/factory';

const app = createApp();

beforeAll(startDb);
afterEach(clearDb);
afterAll(stopDb);

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function reader(name = 'Reader') {
  const user = await createUser('user');
  await User.updateOne({ _id: user._id }, { $set: { name } });
  const { accessToken } = await login(app, user.email);
  return { user, token: accessToken, id: String(user._id) };
}

/** Today's UTC date shifted by `offset` days, as YYYY-MM-DD. */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('reading streak', () => {
  it('counts consecutive local days, restarts after a gap and keeps the longest', async () => {
    const series = await createSeries();
    const ep = await createEpisodeWithPages(series._id);
    const a = await reader();
    const read = (localDate: string) =>
      request(app).post(`/api/episodes/${ep._id}/read`).set(auth(a.token)).send({ localDate });

    expect(
      (
        await request(app)
          .post(`/api/episodes/${ep._id}/read`)
          .send({ localDate: day(0) })
      ).status,
    ).toBe(401);
    expect((await read(day(-2))).body.data.streak).toMatchObject({ current: 1, longest: 1, lastReadDate: day(-2) });
    expect((await read(day(-2))).body.data.streak).toMatchObject({ current: 1 }); // same day: no change
    expect((await read(day(-1))).body.data.streak).toMatchObject({ current: 2, longest: 2 });
    // An earlier day (time-zone change) is ignored.
    expect((await read(day(-2))).body.data.streak).toMatchObject({ current: 2, lastReadDate: day(-1) });
    // Skipped a day: starts again, longest stays.
    expect((await read(day(1))).body.data.streak).toMatchObject({ current: 1, longest: 2, lastReadDate: day(1) });

    // Dates too far from the server's date are refused.
    expect((await read(day(-5))).status).toBe(400);
    expect((await read(day(4))).status).toBe(400);
    expect((await read('2026-02-30')).status).toBe(400);

    // Shown as 0 once a whole day was missed (as of the phone's date).
    const later = await request(app)
      .get('/api/me/badges')
      .query({ localDate: day(5) })
      .set(auth(a.token));
    expect(later.body.data.streak).toMatchObject({ current: 0, longest: 2 });
    const me = await request(app).get('/api/me').set(auth(a.token));
    expect(me.body.data.streak).toEqual({ current: 1, longest: 2, lastReadDate: day(1) });
  });

  it('refuses unpublished episodes', async () => {
    const series = await createSeries();
    const draft = await createEpisodeWithPages(series._id, { publishStatus: 'draft' });
    const a = await reader();
    const res = await request(app)
      .post(`/api/episodes/${draft._id}/read`)
      .set(auth(a.token))
      .send({ localDate: day(0) });
    expect(res.status).toBe(404);
  });
});

describe('badges', () => {
  it('earns badges from finished episodes, series, comments and ratings, and keeps them', async () => {
    const series = await createSeries();
    const ep1 = await createEpisodeWithPages(series._id, { number: 1 });
    const ep2 = await createEpisodeWithPages(series._id, { number: 2 });
    const a = await reader();
    const badges = async () => {
      const res = await request(app)
        .get('/api/me/badges')
        .query({ localDate: day(0) })
        .set(auth(a.token));
      expect(res.status).toBe(200);
      return res.body.data as {
        stats: Record<string, number>;
        badges: { key: string; earned: boolean; current: number; target: number; earnedAt: string | null }[];
      };
    };
    const earned = async () => (await badges()).badges.filter((b) => b.earned).map((b) => b.key);

    expect(await earned()).toEqual([]);
    const fresh = await badges();
    expect(fresh.badges).toHaveLength(10);
    expect(fresh.badges.find((b) => b.key === 'episodes_10')).toMatchObject({ current: 0, target: 10 });

    // Reading without finishing doesn't count.
    await request(app).put(`/api/progress/${ep1._id}`).set(auth(a.token)).send({ lastPage: 0 });
    expect(await earned()).toEqual([]);
    await request(app).put(`/api/progress/${ep1._id}`).set(auth(a.token)).send({ lastPage: 1 });
    expect(await earned()).toEqual(['first_episode']);

    await request(app).put(`/api/progress/${ep2._id}`).set(auth(a.token)).send({ lastPage: 1 });
    await request(app).put(`/api/episodes/${ep1._id}/rating`).set(auth(a.token)).send({ value: 5 });
    await request(app).post(`/api/episodes/${ep1._id}/comments`).set(auth(a.token)).send({ text: 'Loved it' });
    const all = await badges();
    expect(all.badges.filter((b) => b.earned).map((b) => b.key)).toEqual([
      'first_episode',
      'series_complete',
      'first_comment',
      'first_rating',
    ]);
    expect(all.stats).toEqual({ episodesCompleted: 2, seriesCompleted: 1, comments: 1, ratings: 1 });
    expect(all.badges.find((b) => b.key === 'episodes_10')).toMatchObject({ current: 2, earned: false });

    // A new episode means the series isn't finished anymore, but the badge stays.
    await createEpisodeWithPages(series._id, { number: 3 });
    const after = await badges();
    expect(after.stats.seriesCompleted).toBe(0);
    expect(after.badges.find((b) => b.key === 'series_complete')?.earned).toBe(true);
  });

  it('gives streak badges from the longest streak', async () => {
    const a = await reader();
    await User.updateOne({ _id: a.id }, { $set: { streak: { current: 1, longest: 8, lastReadDate: new Date() } } });
    const res = await request(app).get('/api/me/badges').set(auth(a.token));
    const keys = res.body.data.badges.filter((b: { earned: boolean }) => b.earned).map((b: { key: string }) => b.key);
    expect(keys).toEqual(['streak_3', 'streak_7']);
    expect(res.body.data.streak).toMatchObject({ current: 1, longest: 8 });
  });
});

describe('recommendations', () => {
  it('ranks series by shared genres, then popularity, and tops up with popular series', async () => {
    const base = { hasComics: true };
    const main = await createSeries({ ...base, title: 'Main', genres: ['Action', 'Comedy'] });
    const both = await createSeries({ ...base, title: 'Both', genres: ['comedy', 'Action'], totalReads: 1 });
    await createSeries({ ...base, title: 'One low', genres: ['Action'], totalReads: 5 });
    const oneHigh = await createSeries({ ...base, title: 'One high', genres: ['Comedy', 'Drama'], totalReads: 50 });
    await createSeries({ ...base, title: 'Hidden', genres: ['Action'], isPublished: false });
    await createSeries({ title: 'Empty', genres: ['Action'] }); // nothing published in it
    await createSeries({ ...base, title: 'Other', genres: ['Romance'], totalReads: 9 });

    const res = await request(app).get(`/api/series/${main._id}/recommendations`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((s: { title: string }) => s.title)).toEqual(['Both', 'One high', 'One low', 'Other']);

    const two = await request(app).get(`/api/series/${main._id}/recommendations`).query({ limit: 2 });
    expect(two.body.data.map((s: { id: string }) => s.id)).toEqual([String(both._id), String(oneHigh._id)]);

    const hidden = await createSeries({ ...base, isPublished: false });
    expect((await request(app).get(`/api/series/${hidden._id}/recommendations`)).status).toBe(404);
  });
});

describe('static pages', () => {
  it('serves default texts, lets admins edit them, and publishes a web version', async () => {
    const privacy = await request(app).get('/api/pages/privacy');
    expect(privacy.status).toBe(200);
    expect(privacy.body.data).toMatchObject({
      key: 'privacy',
      title: 'Privacy Policy',
      updatedAt: null,
      contactEmail: null,
    });
    expect(privacy.body.data.body).toContain('Delete account');
    expect((await request(app).get('/api/pages/nope')).status).toBe(404);

    const a = await reader();
    const put = (token: string, body: object) =>
      request(app).put('/api/admin/pages/contact').set(auth(token)).send(body);
    expect((await put(a.token, { title: 'x', body: 'y' })).status).toBe(403);

    const adminUser = await createUser('admin');
    const { accessToken } = await login(app, adminUser.email);
    expect((await put(accessToken, { title: 'Contact', body: 'Hi', contactEmail: 'not-an-email' })).status).toBe(400);
    const saved = await put(accessToken, {
      title: 'Talk to us',
      body: '# Hello\nWrite to **support** <b>now</b>\n\n- one\n- two',
      contactEmail: 'Help@Example.com',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ title: 'Talk to us', contactEmail: 'help@example.com' });
    expect(saved.body.data.updatedAt).not.toBeNull();
    expect((await request(app).get('/api/pages/contact')).body.data.title).toBe('Talk to us');

    const html = await request(app).get('/p/contact');
    expect(html.status).toBe(200);
    expect(html.type).toBe('text/html');
    expect(html.text).toContain('<h1>Hello</h1>');
    expect(html.text).toContain('<strong>support</strong> &lt;b&gt;now&lt;/b&gt;');
    expect(html.text).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html.text).toContain('mailto:help@example.com');
    expect((await request(app).get('/p/secrets')).status).toBe(404);

    // Reset keeps the feedback address.
    const reset = await request(app).post('/api/admin/pages/contact/reset').set(auth(accessToken));
    expect(reset.body.data).toMatchObject({ title: 'Contact & feedback', contactEmail: 'help@example.com' });

    // The Play Store account-deletion page uses the same feedback address.
    const del = await request(app).get('/p/delete-account');
    expect(del.status).toBe(200);
    expect(del.text).toContain('Profile → Delete account');
    expect(del.text).toContain('mailto:help@example.com?subject=');
  });

  it('shows the in-app steps on the deletion page before a contact email is set', async () => {
    const del = await request(app).get('/p/delete-account');
    expect(del.status).toBe(200);
    expect(del.text).toContain('Profile → Delete account');
    expect(del.text).not.toContain('mailto:');
  });

  it('parses the simple text format', () => {
    expect(parseBlocks('# T\nline 1\nline 2\n\n* a\n- b\n## H')).toEqual([
      { type: 'h1', text: 'T' },
      { type: 'p', text: 'line 1\nline 2' },
      { type: 'list', items: ['a', 'b'] },
      { type: 'h2', text: 'H' },
    ]);
    expect(parseInline('See https://x.dev/a. or mail me@x.dev **now**')).toEqual([
      { text: 'See ', bold: false },
      { text: 'https://x.dev/a', bold: false, href: 'https://x.dev/a' },
      { text: '. or mail ', bold: false },
      { text: 'me@x.dev', bold: false, href: 'mailto:me@x.dev' },
      { text: ' ', bold: false },
      { text: 'now', bold: true },
    ]);
    expect(toHtml('<script>x</script>')).toBe('<p>&lt;script&gt;x&lt;/script&gt;</p>');
    expect(toHtml('[a](javascript:alert(1))')).not.toContain('href');
  });
});

describe('account deletion', () => {
  it('needs the password, removes everything linked to the account and keeps others’ replies', async () => {
    const series = await createSeries();
    const ep = await createEpisodeWithPages(series._id);
    const epPath = `/api/episodes/${ep._id}`;
    const quitter = await reader('Quitter');
    const other = await reader('Other');

    // The quitter likes, rates, reads, favorites and comments; the other reader rates and replies.
    await request(app).post(`${epPath}/like`).set(auth(quitter.token));
    await request(app).post(`${epPath}/like`).set(auth(other.token));
    await request(app).put(`${epPath}/rating`).set(auth(quitter.token)).send({ value: 1 });
    await request(app).put(`${epPath}/rating`).set(auth(other.token)).send({ value: 5 });
    await request(app).put(`/api/progress/${ep._id}`).set(auth(quitter.token)).send({ lastPage: 0 });
    await request(app).post(`/api/favorites/${series._id}`).set(auth(quitter.token));
    const withReply = (
      await request(app).post(`${epPath}/comments`).set(auth(quitter.token)).send({ text: 'Thread start' })
    ).body.data;
    await request(app).post(`${epPath}/comments`).set(auth(quitter.token)).send({ text: 'Nobody replied' });
    const otherTop = (await request(app).post(`${epPath}/comments`).set(auth(other.token)).send({ text: 'Mine' })).body
      .data;
    const reply = (
      await request(app)
        .post(`${epPath}/comments`)
        .set(auth(other.token))
        .send({ text: 'A reply', parentId: withReply.id })
    ).body.data;
    await request(app)
      .post(`${epPath}/comments`)
      .set(auth(quitter.token))
      .send({ text: 'Reply to other', parentId: otherTop.id });
    await request(app).post(`/api/comments/${otherTop.id}/report`).set(auth(quitter.token)).send({ reason: 'spam' });
    await request(app).post(`/api/users/${quitter.id}/block`).set(auth(other.token));

    expect(
      (await request(app).delete('/api/me').set(auth(quitter.token)).send({ password: 'wrong-password' })).status,
    ).toBe(403);
    expect((await request(app).delete('/api/me').send({ password: PASSWORD })).status).toBe(401);
    const del = await request(app).delete('/api/me').set(auth(quitter.token)).send({ password: PASSWORD });
    expect(del.status).toBe(200);

    expect(await User.exists({ _id: quitter.id })).toBeNull();
    expect((await login(app, quitter.user.email)) ?? null).toBeNull();
    expect(await Like.countDocuments({ userId: quitter.id })).toBe(0);
    expect(await Rating.countDocuments({ userId: quitter.id })).toBe(0);
    expect(await Progress.countDocuments({ userId: quitter.id })).toBe(0);
    expect(await Comment.countDocuments({ userId: quitter.id })).toBe(0);
    expect((await User.findById(other.id).lean())?.blockedUserIds).toEqual([]);

    const fresh = await Episode.findById(ep._id).lean();
    expect(fresh).toMatchObject({ likes: 1, ratingAvg: 5, ratingCount: 1 });
    // Visible comments left: the other reader's top-level one and their reply.
    expect(fresh?.commentCount).toBe(2);

    const top = await request(app).get(`${epPath}/comments`).set(auth(other.token));
    expect(top.body.data.map((c: { text: string; deleted: boolean }) => [c.text, c.deleted])).toEqual([
      ['Mine', false],
      ['', true],
    ]);
    const placeholder = top.body.data[1];
    expect(placeholder).toMatchObject({ user: null, replyCount: 1, canDelete: false });
    expect(top.body.data[0]).toMatchObject({ replyCount: 0 });
    const replies = await request(app).get(`${epPath}/comments`).query({ parentId: placeholder.id });
    expect(replies.body.data.map((c: { text: string }) => c.text)).toEqual(['A reply']);
    expect((await Comment.findById(otherTop.id).lean())?.reportCount).toBe(0);

    // The placeholder disappears with its last reply.
    await request(app).delete(`/api/comments/${reply.id}`).set(auth(other.token));
    expect(await Comment.exists({ _id: placeholder.id })).toBeNull();
  });

  it("doesn't delete admin accounts from the app", async () => {
    const adminUser = await createUser('admin');
    const { accessToken } = await login(app, adminUser.email);
    const res = await request(app).delete('/api/me').set(auth(accessToken)).send({ password: PASSWORD });
    expect(res.status).toBe(403);
    expect(await User.exists({ _id: adminUser._id })).not.toBeNull();
  });

  it('lets a signed-in admin delete a reader (not other admins, not with the ingest key)', async () => {
    const r = await reader('Asked by email');
    await Progress.create({
      userId: r.user._id,
      seriesId: (await createSeries())._id,
      episodeId: r.user._id,
      contentType: 'comic',
      lastPage: 1,
      totalPages: 3,
    });
    const adminUser = await createUser('admin');
    const otherAdmin = await createUser('admin');
    const { accessToken } = await login(app, adminUser.email);
    const del = (id: string, headers: Record<string, string>) =>
      request(app).delete(`/api/admin/users/${id}`).set(headers);

    expect((await del(r.id, { 'X-Ingest-Key': process.env.INGEST_API_KEY! })).status).toBe(403);
    expect((await del(r.id, auth(r.token))).status).toBe(403);
    expect((await del(String(otherAdmin._id), auth(accessToken))).status).toBe(403);
    expect((await del('000000000000000000000000', auth(accessToken))).status).toBe(404);

    const ok = await del(r.id, auth(accessToken));
    expect(ok.status).toBe(200);
    expect(await User.exists({ _id: r.user._id })).toBeNull();
    expect(await Progress.countDocuments({ userId: r.user._id })).toBe(0);
    expect(await User.exists({ _id: otherAdmin._id })).not.toBeNull();
  });
});
