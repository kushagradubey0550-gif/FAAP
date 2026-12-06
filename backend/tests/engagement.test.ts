import request from 'supertest';
import { createApp } from '../src/app';
import { Comment } from '../src/models/Comment';
import { DailyStat } from '../src/models/DailyStat';
import { Episode } from '../src/models/Episode';
import { Report } from '../src/models/Report';
import { Series } from '../src/models/Series';
import { User } from '../src/models/User';
import { recomputeEpisodeBytes } from '../src/services/usage';
import { maskProfanity, cleanText } from '../src/utils/profanity';
import { clearDb, startDb, stopDb } from './helpers/db';
import { createEpisodeWithPages, createSeries, createUser, login } from './helpers/factory';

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

async function admin() {
  const user = await createUser('admin');
  const { accessToken } = await login(app, user.email);
  return { user, token: accessToken };
}

async function episode() {
  const series = await createSeries();
  const ep = await createEpisodeWithPages(series._id);
  return { series, ep, id: String(ep._id) };
}

describe('likes and ratings', () => {
  it('likes once per user, unlikes, and shows the state on the episode', async () => {
    const { id } = await episode();
    const a = await reader();
    const b = await reader();

    expect((await request(app).post(`/api/episodes/${id}/like`)).status).toBe(401);

    const r1 = await request(app).post(`/api/episodes/${id}/like`).set(auth(a.token));
    expect(r1.body.data).toEqual({ liked: true, likes: 1 });
    const again = await request(app).post(`/api/episodes/${id}/like`).set(auth(a.token));
    expect(again.body.data).toEqual({ liked: true, likes: 1 });
    await request(app).post(`/api/episodes/${id}/like`).set(auth(b.token));

    const asA = await request(app).get(`/api/episodes/${id}`).set(auth(a.token));
    expect(asA.body.data.engagement).toMatchObject({ likes: 2, liked: true, myRating: null, commentCount: 0 });
    const guest = await request(app).get(`/api/episodes/${id}`);
    expect(guest.body.data.engagement).toMatchObject({ likes: 2, liked: false });

    const un = await request(app).delete(`/api/episodes/${id}/like`).set(auth(a.token));
    expect(un.body.data).toEqual({ liked: false, likes: 1 });
    const unAgain = await request(app).delete(`/api/episodes/${id}/like`).set(auth(a.token));
    expect(unAgain.body.data).toEqual({ liked: false, likes: 1 });

    const stat = await DailyStat.findOne().lean();
    // Only new likes count (the repeat like and the unlike don't).
    expect(stat?.likes).toBe(2);
  });

  it('rates 1–5, updates in place, averages episode and series, and removes', async () => {
    const { id, series } = await episode();
    const a = await reader();
    const b = await reader();

    expect((await request(app).put(`/api/episodes/${id}/rating`).set(auth(a.token)).send({ value: 6 })).status).toBe(400);
    await request(app).put(`/api/episodes/${id}/rating`).set(auth(a.token)).send({ value: 5 });
    const r = await request(app).put(`/api/episodes/${id}/rating`).set(auth(b.token)).send({ value: 2 });
    expect(r.body.data).toEqual({ myRating: 2, ratingAvg: 3.5, ratingCount: 2 });

    const changed = await request(app).put(`/api/episodes/${id}/rating`).set(auth(b.token)).send({ value: 4 });
    expect(changed.body.data).toEqual({ myRating: 4, ratingAvg: 4.5, ratingCount: 2 });
    expect(await Series.findById(series._id).lean()).toMatchObject({ ratingAvg: 4.5, ratingCount: 2 });

    const removed = await request(app).delete(`/api/episodes/${id}/rating`).set(auth(a.token));
    expect(removed.body.data).toEqual({ myRating: null, ratingAvg: 4, ratingCount: 1 });

    const view = await request(app).get(`/api/episodes/${id}`).set(auth(b.token));
    expect(view.body.data.engagement).toMatchObject({ ratingAvg: 4, ratingCount: 1, myRating: 4 });
  });

  it('refuses unpublished episodes, banned users and the ingest key (admin-only)', async () => {
    const series = await createSeries();
    const draft = await createEpisodeWithPages(series._id, { publishStatus: 'draft' });
    const a = await reader();
    expect((await request(app).post(`/api/episodes/${draft._id}/like`).set(auth(a.token))).status).toBe(404);

    const { id } = await episode();
    await User.updateOne({ _id: a.user._id }, { $set: { isBanned: true } });
    expect((await request(app).post(`/api/episodes/${id}/like`).set(auth(a.token))).status).toBe(403);

    const key = { 'X-Ingest-Key': process.env.INGEST_API_KEY! };
    expect((await request(app).post(`/api/episodes/${id}/like`).set(key)).status).toBe(401);
  });
});

describe('comments', () => {
  it('posts, lists newest first, threads replies one level deep and counts them', async () => {
    const { id } = await episode();
    const a = await reader('Asha');
    const b = await reader('Ben');

    expect((await request(app).post(`/api/episodes/${id}/comments`).send({ text: 'hi' })).status).toBe(401);
    expect((await request(app).post(`/api/episodes/${id}/comments`).set(auth(a.token)).send({ text: '   ' })).status).toBe(400);
    expect(
      (await request(app).post(`/api/episodes/${id}/comments`).set(auth(a.token)).send({ text: 'x'.repeat(1001) })).status,
    ).toBe(400);

    const first = await request(app).post(`/api/episodes/${id}/comments`).set(auth(a.token)).send({ text: 'First!' });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ text: 'First!', user: { name: 'Asha' }, isMine: true, canDelete: true, parentId: null });
    expect(first.body.data).not.toHaveProperty('isHidden');
    const second = await request(app).post(`/api/episodes/${id}/comments`).set(auth(b.token)).send({ text: 'Second' });

    const reply = await request(app)
      .post(`/api/episodes/${id}/comments`)
      .set(auth(b.token))
      .send({ text: 'Reply', parentId: first.body.data.id });
    expect(reply.body.data.parentId).toBe(first.body.data.id);
    // Replying to a reply stays in the same thread.
    const nested = await request(app)
      .post(`/api/episodes/${id}/comments`)
      .set(auth(a.token))
      .send({ text: 'Nested', parentId: reply.body.data.id });
    expect(nested.body.data.parentId).toBe(first.body.data.id);

    const top = await request(app).get(`/api/episodes/${id}/comments`).set(auth(b.token));
    expect(top.body.data.map((c: { text: string }) => c.text)).toEqual(['Second', 'First!']);
    expect(top.body.data[1]).toMatchObject({ replyCount: 2, isMine: false, canDelete: false });
    expect(top.body.pagination.total).toBe(2);

    const thread = await request(app).get(`/api/episodes/${id}/comments?parentId=${first.body.data.id}`);
    expect(thread.body.data.map((c: { text: string }) => c.text)).toEqual(['Reply', 'Nested']);

    expect((await Episode.findById(id).lean())?.commentCount).toBe(4);
    const view = await request(app).get(`/api/episodes/${id}`);
    expect(view.body.data.engagement.commentCount).toBe(4);
    expect(second.status).toBe(201);
  });

  it('cleans text and masks profanity', async () => {
    expect(cleanText('a\r\n\r\n\r\n\r\nb​\u0007 ')).toBe('a\n\nb');
    expect(maskProfanity('What the fuck, Shit happens. Scunthorpe')).toBe('What the f***, S*** happens. Scunthorpe');

    const { id } = await episode();
    const a = await reader();
    const res = await request(app).post(`/api/episodes/${id}/comments`).set(auth(a.token)).send({ text: 'this is shit' });
    expect(res.body.data.text).toBe('this is s***');
  });

  it('lets the author or an admin delete; deleting a thread removes its replies', async () => {
    const { id } = await episode();
    const a = await reader();
    const b = await reader();
    const adm = await admin();
    const top = await request(app).post(`/api/episodes/${id}/comments`).set(auth(a.token)).send({ text: 'top' });
    const r1 = await request(app)
      .post(`/api/episodes/${id}/comments`)
      .set(auth(b.token))
      .send({ text: 'r1', parentId: top.body.data.id });
    await request(app).post(`/api/episodes/${id}/comments`).set(auth(b.token)).send({ text: 'r2', parentId: top.body.data.id });

    expect((await request(app).delete(`/api/comments/${top.body.data.id}`).set(auth(b.token))).status).toBe(403);
    expect((await request(app).delete(`/api/comments/${r1.body.data.id}`).set(auth(b.token))).status).toBe(200);
    expect((await Comment.findById(top.body.data.id).lean())?.replyCount).toBe(1);
    expect((await Episode.findById(id).lean())?.commentCount).toBe(2);

    expect((await request(app).delete(`/api/comments/${top.body.data.id}`).set(auth(adm.token))).status).toBe(200);
    expect(await Comment.countDocuments()).toBe(0);
    expect((await Episode.findById(id).lean())?.commentCount).toBe(0);
  });

  it('hides comments from blocked users and lists/unblocks them', async () => {
    const { id } = await episode();
    const a = await reader('Asha');
    const troll = await reader('Troll');
    await request(app).post(`/api/episodes/${id}/comments`).set(auth(troll.token)).send({ text: 'bait' });
    const nice = await request(app).post(`/api/episodes/${id}/comments`).set(auth(a.token)).send({ text: 'nice' });
    await request(app).post(`/api/episodes/${id}/comments`).set(auth(troll.token)).send({ text: 'reply bait', parentId: nice.body.data.id });

    expect((await request(app).post(`/api/users/${a.id}/block`).set(auth(a.token))).status).toBe(400);
    const blocked = await request(app).post(`/api/users/${troll.id}/block`).set(auth(a.token));
    expect(blocked.body.data).toEqual({ userId: troll.id, blocked: true });

    const list = await request(app).get(`/api/episodes/${id}/comments`).set(auth(a.token));
    expect(list.body.data.map((c: { text: string }) => c.text)).toEqual(['nice']);
    // The blocked user's reply is neither listed nor counted for Asha.
    expect(list.body.data[0].replyCount).toBe(0);
    const replies = await request(app).get(`/api/episodes/${id}/comments?parentId=${nice.body.data.id}`).set(auth(a.token));
    expect(replies.body.data).toHaveLength(0);
    const others = await request(app).get(`/api/episodes/${id}/comments`);
    expect(others.body.data).toHaveLength(2);
    expect(others.body.data.find((c: { text: string }) => c.text === 'nice').replyCount).toBe(1);

    const mine = await request(app).get('/api/me/blocked').set(auth(a.token));
    expect(mine.body.data).toEqual([expect.objectContaining({ id: troll.id, name: 'Troll' })]);

    await request(app).delete(`/api/users/${troll.id}/block`).set(auth(a.token));
    const after = await request(app).get(`/api/episodes/${id}/comments`).set(auth(a.token));
    expect(after.body.data).toHaveLength(2);
  });

  it('rate-limits nothing in tests but rejects comments on unknown episodes', async () => {
    const a = await reader();
    const res = await request(app).post('/api/episodes/64b000000000000000000000/comments').set(auth(a.token)).send({ text: 'x' });
    expect(res.status).toBe(404);
  });
});

describe('reports and moderation', () => {
  async function reportedComment(reporters: number) {
    const { id } = await episode();
    const author = await reader('Author');
    const c = await request(app).post(`/api/episodes/${id}/comments`).set(auth(author.token)).send({ text: 'spoiler!' });
    const commentId = c.body.data.id as string;
    for (let i = 0; i < reporters; i++) {
      const r = await reader(`Reporter ${i}`);
      const res = await request(app).post(`/api/comments/${commentId}/report`).set(auth(r.token)).send({ reason: 'spoiler' });
      expect(res.status).toBe(200);
    }
    return { episodeId: id, author, commentId };
  }

  it('validates reports, ignores duplicates and blocks self-reports', async () => {
    const { commentId, author } = await reportedComment(1);
    const r = await reader();
    expect((await request(app).post(`/api/comments/${commentId}/report`).set(auth(r.token)).send({ reason: 'meh' })).status).toBe(400);
    expect((await request(app).post(`/api/comments/${commentId}/report`).set(auth(author.token)).send({ reason: 'spam' })).status).toBe(
      400,
    );
    await request(app).post(`/api/comments/${commentId}/report`).set(auth(r.token)).send({ reason: 'spam', note: 'ads' });
    await request(app).post(`/api/comments/${commentId}/report`).set(auth(r.token)).send({ reason: 'abuse' });
    expect(await Report.countDocuments({ commentId })).toBe(2);
    expect((await Comment.findById(commentId).lean())?.isHidden).toBe(false);
  });

  it('auto-hides a comment at 3 reports and lists it in the admin queue', async () => {
    const { commentId, episodeId } = await reportedComment(3);
    const c = await Comment.findById(commentId).lean();
    expect(c).toMatchObject({ isHidden: true, hiddenReason: 'reports', reportCount: 3 });
    expect((await request(app).get(`/api/episodes/${episodeId}/comments`)).body.data).toHaveLength(0);
    expect((await Episode.findById(episodeId).lean())?.commentCount).toBe(0);

    const adm = await admin();
    const reader_ = await reader();
    expect((await request(app).get('/api/admin/reports').set(auth(reader_.token))).status).toBe(403);
    const queue = await request(app).get('/api/admin/reports').set(auth(adm.token));
    expect(queue.body.pagination.total).toBe(1);
    expect(queue.body.data[0].comment).toMatchObject({ id: commentId, isHidden: true, reportCount: 3, authorBanned: false });
    expect(queue.body.data[0].reports).toHaveLength(3);
    expect(queue.body.data[0].reports[0]).toMatchObject({ reason: 'spoiler', reporter: expect.stringMatching(/^Reporter/) });
  });

  it('dismiss unhides and closes the reports', async () => {
    const { commentId, episodeId } = await reportedComment(3);
    const adm = await admin();
    const res = await request(app).post(`/api/admin/reports/${commentId}/resolve`).set(auth(adm.token)).send({ action: 'dismiss' });
    expect(res.status).toBe(200);
    expect((await Comment.findById(commentId).lean())?.isHidden).toBe(false);
    expect(await Report.countDocuments({ status: 'dismissed' })).toBe(3);
    expect((await Episode.findById(episodeId).lean())?.commentCount).toBe(1);
    expect((await request(app).get('/api/admin/reports').set(auth(adm.token))).body.data).toHaveLength(0);
  });

  it('delete + ban removes the comment, bans the author and revokes their sessions', async () => {
    const { commentId, author } = await reportedComment(1);
    await request(app).post('/api/me/fcm-token').set(auth(author.token)).send({ token: 'device-token-author-1' });
    const adm = await admin();
    const res = await request(app)
      .post(`/api/admin/reports/${commentId}/resolve`)
      .set(auth(adm.token))
      .send({ action: 'delete', banAuthor: true });
    expect(res.status).toBe(200);
    expect(await Comment.exists({ _id: commentId })).toBeNull();
    const u = await User.findById(author.user._id).select('+fcmTokens +refreshTokens').lean();
    expect(u?.isBanned).toBe(true);
    expect(u?.fcmTokens).toEqual([]);
    expect(u?.refreshTokens).toEqual([]);
    expect(await Report.countDocuments({ status: 'resolved', action: 'deleted' })).toBe(1);
  });

  it('admin comment list, hide/unhide, users list and ban/unban', async () => {
    const { episodeId } = await episode().then((e) => ({ episodeId: e.id }));
    const a = await reader('Asha');
    const c = await request(app).post(`/api/episodes/${episodeId}/comments`).set(auth(a.token)).send({ text: 'Hello there' });
    const adm = await admin();

    const list = await request(app).get('/api/admin/comments?search=hello').set(auth(adm.token));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ text: 'Hello there', isHidden: false });

    await request(app).patch(`/api/admin/comments/${c.body.data.id}`).set(auth(adm.token)).send({ isHidden: true });
    expect((await Comment.findById(c.body.data.id).lean())?.hiddenReason).toBe('admin');
    const hidden = await request(app).get('/api/admin/comments?hidden=true').set(auth(adm.token));
    expect(hidden.body.data).toHaveLength(1);

    const users = await request(app).get('/api/admin/users?search=asha').set(auth(adm.token));
    expect(users.body.data[0]).toMatchObject({ id: a.id, name: 'Asha', isBanned: false, comments: 1 });

    expect((await request(app).patch(`/api/admin/users/${String(adm.user._id)}/ban`).set(auth(adm.token)).send({ banned: true })).status).toBe(
      400,
    );
    await request(app).patch(`/api/admin/users/${a.id}/ban`).set(auth(adm.token)).send({ banned: true });
    expect((await request(app).post(`/api/episodes/${episodeId}/comments`).set(auth(a.token)).send({ text: 'x' })).status).toBe(403);
    const banned = await request(app).get('/api/admin/users?banned=true').set(auth(adm.token));
    expect(banned.body.data.map((u: { id: string }) => u.id)).toEqual([a.id]);
    await request(app).patch(`/api/admin/users/${a.id}/ban`).set(auth(adm.token)).send({ banned: false });
    expect((await User.findById(a.id).lean())?.isBanned).toBe(false);

    expect((await request(app).delete(`/api/admin/comments/${c.body.data.id}`).set(auth(adm.token))).status).toBe(200);
    expect(await Comment.countDocuments()).toBe(0);
  });
});

describe('admin stats', () => {
  it('returns totals, a zero-filled daily series and top content', async () => {
    const { id, series } = await episode();
    const a = await reader();
    await request(app).post(`/api/episodes/${id}/like`).set(auth(a.token));
    await request(app).put(`/api/episodes/${id}/rating`).set(auth(a.token)).send({ value: 4 });
    await request(app).post(`/api/episodes/${id}/comments`).set(auth(a.token)).send({ text: 'hi' });
    await request(app).put(`/api/progress/${id}`).set(auth(a.token)).send({ page: 2, completed: true, updatedAt: Date.now() });

    const adm = await admin();
    const res = await request(app).get('/api/admin/stats?days=7').set(auth(adm.token));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.totals).toMatchObject({ users: 1, series: 1, comicEpisodes: 1, videoEpisodes: 0, likes: 1, comments: 1, openReports: 0 });
    expect(d.daily).toHaveLength(7);
    const today = d.daily[d.daily.length - 1];
    expect(today).toMatchObject({ likes: 1, comments: 1, newUsers: 0 });
    expect(today.activeUsers).toBeGreaterThanOrEqual(1);
    expect(d.daily[0]).toMatchObject({ likes: 0, comments: 0 });
    expect(d.topEpisodes[0]).toMatchObject({ id, likes: 1, comments: 1, seriesTitle: series.title });
    expect(d.topRated[0]).toMatchObject({ id, ratingAvg: 4, ratingCount: 1 });

    expect((await request(app).get('/api/admin/stats?days=2').set(auth(adm.token))).status).toBe(400);
  });
});

describe('download sizes', () => {
  it('lists the offline size: page bytes for comics, the file for stored videos, null for YouTube', async () => {
    const series = await createSeries();
    const comic = await createEpisodeWithPages(series._id, {}, 3);
    await recomputeEpisodeBytes(comic._id);
    const saved = await Episode.findById(comic._id).lean();
    expect(saved?.pagesBytes).toBeGreaterThan(0);
    // Thumbnails count toward storage but aren't downloaded.
    expect(saved!.storageBytes).toBeGreaterThan(saved!.pagesBytes!);

    await Episode.create({
      seriesId: series._id,
      number: 1,
      title: 'YT',
      contentType: 'video',
      processingStatus: 'ready',
      publishStatus: 'published',
      publishedAt: new Date(),
      video: { source: 'youtube', youtubeId: 'dQw4w9WgXcQ', durationSec: 10, sizeBytes: 0, width: 1280, height: 720 },
    });
    await Episode.create({
      seriesId: series._id,
      number: 2,
      title: 'Stored',
      contentType: 'video',
      processingStatus: 'ready',
      publishStatus: 'published',
      publishedAt: new Date(),
      video: { source: 'r2', key: 'videos/x.mp4', durationSec: 10, sizeBytes: 12345, width: 1280, height: 720 },
    });

    const comics = await request(app).get(`/api/series/${series._id}/episodes?type=comic`);
    expect(comics.body.data[0].downloadBytes).toBe(saved!.pagesBytes);
    const videos = await request(app).get(`/api/series/${series._id}/episodes?type=video&order=asc`);
    expect(videos.body.data.map((e: { downloadBytes: number | null }) => e.downloadBytes)).toEqual([null, 12345]);
  });

  it('admins are not counted as active readers', async () => {
    const adm = await admin();
    const res = await request(app).get('/api/admin/stats?days=7').set(auth(adm.token));
    expect(res.body.data.totals.activeUsers7d).toBe(0);
    expect(res.body.data.daily.at(-1).activeUsers).toBe(0);
  });
});
