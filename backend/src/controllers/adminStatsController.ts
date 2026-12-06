/** Admin dashboard: totals, a daily series for charts, and top content. */
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Comment } from '../models/Comment';
import { DailyStat } from '../models/DailyStat';
import { Episode } from '../models/Episode';
import { Like } from '../models/Like';
import { Report } from '../models/Report';
import { Series } from '../models/Series';
import { User } from '../models/User';
import { dayKey } from '../services/stats';
import { ok } from '../utils/response';
import { parse } from '../utils/validate';

export async function stats(req: Request, res: Response) {
  const { days } = parse(z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }), req.query);
  const from = new Date(Date.now() - (days - 1) * 86400_000);
  const fromKey = dayKey(from);
  const weekAgo = new Date(Date.now() - 7 * 86400_000);

  const [users, newUsers7d, active7d, series, episodes, reads, likes, comments, openReports, scheduled, rows, topSeries, topEpisodes, topRated] =
    await Promise.all([
      User.countDocuments({ role: 'user' }),
      User.countDocuments({ role: 'user', createdAt: { $gte: weekAgo } }),
      User.countDocuments({ role: 'user', lastActiveAt: { $gte: weekAgo } }),
      Series.countDocuments({ isPublished: true }),
      Episode.aggregate<{ _id: string; n: number }>([
        { $match: { publishStatus: 'published' } },
        { $group: { _id: '$contentType', n: { $sum: 1 } } },
      ]),
      Series.aggregate<{ n: number }>([{ $group: { _id: null, n: { $sum: '$totalReads' } } }]),
      Like.estimatedDocumentCount(),
      Comment.countDocuments({ isHidden: false }),
      Report.distinct('commentId', { status: 'open' }).then((ids) => ids.length),
      Episode.countDocuments({ publishStatus: 'scheduled' }),
      DailyStat.find({ date: { $gte: fromKey } }).sort({ date: 1 }).lean(),
      Series.find({ isPublished: true }).sort({ totalReads: -1 }).limit(5).select('title totalReads ratingAvg ratingCount').lean(),
      Episode.find({ publishStatus: 'published' })
        .sort({ reads: -1 })
        .limit(5)
        .select('seriesId number title contentType reads likes commentCount')
        .populate<{ seriesId: { title: string } }>('seriesId', 'title')
        .lean(),
      Episode.find({ publishStatus: 'published', ratingCount: { $gte: 1 } })
        .sort({ ratingAvg: -1, ratingCount: -1 })
        .limit(5)
        .select('seriesId number title contentType ratingAvg ratingCount')
        .populate<{ seriesId: { title: string } }>('seriesId', 'title')
        .lean(),
    ]);

  // One row per day, zeros where nothing happened.
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const daily = Array.from({ length: days }, (_, i) => {
    const date = dayKey(new Date(from.getTime() + i * 86400_000));
    const r = byDate.get(date);
    return {
      date,
      reads: r?.reads ?? 0,
      newUsers: r?.newUsers ?? 0,
      activeUsers: r?.activeUsers ?? 0,
      comments: r?.comments ?? 0,
      likes: r?.likes ?? 0,
    };
  });

  const epCount = Object.fromEntries(episodes.map((e) => [e._id, e.n]));
  const episodeRow = (e: (typeof topEpisodes)[number] | (typeof topRated)[number]) => ({
    id: String(e._id),
    seriesTitle: (e.seriesId as unknown as { title?: string } | null)?.title ?? '(deleted series)',
    number: e.number,
    title: e.title,
    contentType: e.contentType,
  });

  return ok(res, {
    totals: {
      users,
      newUsers7d,
      activeUsers7d: active7d,
      series,
      comicEpisodes: epCount.comic ?? 0,
      videoEpisodes: epCount.video ?? 0,
      reads: reads[0]?.n ?? 0,
      likes,
      comments,
      openReports,
      scheduled,
    },
    daily,
    topSeries: topSeries.map((s) => ({
      id: String(s._id),
      title: s.title,
      reads: s.totalReads,
      ratingAvg: Math.round(s.ratingAvg * 10) / 10,
      ratingCount: s.ratingCount,
    })),
    topEpisodes: topEpisodes.map((e) => ({ ...episodeRow(e), reads: e.reads, likes: e.likes, comments: e.commentCount ?? 0 })),
    topRated: topRated.map((e) => ({ ...episodeRow(e), ratingAvg: Math.round(e.ratingAvg * 10) / 10, ratingCount: e.ratingCount })),
  });
}
