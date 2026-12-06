/**
 * Reading streaks and badges (Phase 4).
 *
 * Streak: a day counts when a signed-in reader opens any episode, by the phone's local date
 * (the app sends it as YYYY-MM-DD). Badges are checked when the app asks for them, so earning one
 * never slows down reading; once earned, a badge is kept even if its count later drops.
 */
import { Types } from 'mongoose';
import { Comment } from '../models/Comment';
import { Episode, VISIBLE_EPISODE } from '../models/Episode';
import { Progress } from '../models/Progress';
import { Rating } from '../models/Rating';
import { User } from '../models/User';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Local dates are accepted from 2 days before to 1 day after the server's UTC date (time zones + a day offline). */
const MAX_DAYS_BACK = 2;
const MAX_DAYS_AHEAD = 1;

export type BadgeMetric = 'completed' | 'streak' | 'seriesCompleted' | 'comments' | 'ratings';

export interface BadgeDef {
  key: string;
  title: string;
  description: string;
  metric: BadgeMetric;
  target: number;
}

/** The standard set, in display order. */
export const BADGES: readonly BadgeDef[] = [
  {
    key: 'first_episode',
    title: 'First episode',
    description: 'Finish your first episode',
    metric: 'completed',
    target: 1,
  },
  { key: 'streak_3', title: '3-day streak', description: 'Read or watch 3 days in a row', metric: 'streak', target: 3 },
  { key: 'streak_7', title: '7-day streak', description: 'Read or watch 7 days in a row', metric: 'streak', target: 7 },
  {
    key: 'streak_30',
    title: '30-day streak',
    description: 'Read or watch 30 days in a row',
    metric: 'streak',
    target: 30,
  },
  { key: 'episodes_10', title: '10 episodes', description: 'Finish 10 episodes', metric: 'completed', target: 10 },
  { key: 'episodes_50', title: '50 episodes', description: 'Finish 50 episodes', metric: 'completed', target: 50 },
  { key: 'episodes_100', title: '100 episodes', description: 'Finish 100 episodes', metric: 'completed', target: 100 },
  {
    key: 'series_complete',
    title: 'Series finished',
    description: 'Finish every comic or every video of a series',
    metric: 'seriesCompleted',
    target: 1,
  },
  {
    key: 'first_comment',
    title: 'First comment',
    description: 'Post your first comment',
    metric: 'comments',
    target: 1,
  },
  { key: 'first_rating', title: 'First rating', description: 'Rate an episode', metric: 'ratings', target: 1 },
];

// ── Dates ────────────────────────────────────────────────────────────
/** 'YYYY-MM-DD' → UTC midnight of that calendar day, or null if it isn't a real date. */
export function parseDay(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day ? null : d;
}

const utcToday = (now: Date) => new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);

/** Whether a phone's local date is plausible right now. */
export function isAcceptableDay(day: Date, now = new Date()): boolean {
  const diff = Math.round((day.getTime() - utcToday(now).getTime()) / DAY_MS);
  return diff >= -MAX_DAYS_BACK && diff <= MAX_DAYS_AHEAD;
}

export interface StreakView {
  current: number;
  longest: number;
  lastReadDate: string | null;
}

type StoredStreak = { current?: number; longest?: number; lastReadDate?: Date | null };

/** The streak as seen on `today` (the phone's date): it shows 0 once a whole day was missed. */
export function viewStreak(s: StoredStreak | undefined, today?: Date | null): StreakView {
  const last = s?.lastReadDate ?? null;
  let current = s?.current ?? 0;
  if (last && today) {
    const gap = Math.round((today.getTime() - last.getTime()) / DAY_MS);
    if (gap > 1) current = 0;
  }
  return { current, longest: s?.longest ?? 0, lastReadDate: last ? last.toISOString().slice(0, 10) : null };
}

/**
 * Records that the user read on `day` (their local date). Same day: no change. The day after the
 * last one: +1. Later: starts again at 1. Earlier than the last one (clock or time-zone change): ignored.
 */
export async function recordReadDay(userId: string, day: Date): Promise<StreakView> {
  const user = await User.findById(userId).select('streak').lean();
  if (!user) return viewStreak(undefined);
  const s = user.streak ?? { current: 0, longest: 0 };
  const last = s.lastReadDate ?? null;
  if (last && day.getTime() <= last.getTime()) return viewStreak(s, day);

  const consecutive = !!last && Math.round((day.getTime() - last.getTime()) / DAY_MS) === 1;
  const current = consecutive ? (s.current ?? 0) + 1 : 1;
  const next = { current, longest: Math.max(s.longest ?? 0, current), lastReadDate: day };
  // Only if nobody moved it meanwhile (two quick calls from the same phone).
  const updated = await User.findOneAndUpdate(
    { _id: userId, 'streak.lastReadDate': last ?? { $exists: false } },
    { $set: { streak: next } },
    { returnDocument: 'after', projection: { streak: 1 } },
  ).lean();
  return viewStreak(updated?.streak ?? s, day);
}

// ── Badges ───────────────────────────────────────────────────────────
type Counts = Record<BadgeMetric, number>;

/** Finished episodes that are still published, and how many series (per type) are fully finished. */
async function completionCounts(userId: Types.ObjectId) {
  const done = await Progress.find({ userId, completed: true }).select('episodeId').lean();
  if (!done.length) return { completed: 0, seriesCompleted: 0 };
  const episodes = await Episode.find({ _id: { $in: done.map((d) => d.episodeId) }, ...VISIBLE_EPISODE })
    .select('seriesId contentType')
    .lean();
  const key = (seriesId: unknown, type?: string) => `${String(seriesId)}:${type ?? 'comic'}`;
  const finished = new Map<string, number>();
  for (const e of episodes)
    finished.set(key(e.seriesId, e.contentType), (finished.get(key(e.seriesId, e.contentType)) ?? 0) + 1);

  const totals = await Episode.aggregate<{ _id: { s: Types.ObjectId; t?: string }; n: number }>([
    {
      $match: {
        seriesId: { $in: [...new Set(episodes.map((e) => String(e.seriesId)))].map((id) => new Types.ObjectId(id)) },
        ...VISIBLE_EPISODE,
      },
    },
    { $group: { _id: { s: '$seriesId', t: '$contentType' }, n: { $sum: 1 } } },
  ]);
  const seriesDone = new Set<string>();
  for (const t of totals) {
    if (t.n > 0 && (finished.get(key(t._id.s, t._id.t)) ?? 0) >= t.n) seriesDone.add(String(t._id.s));
  }
  return { completed: episodes.length, seriesCompleted: seriesDone.size };
}

async function countsFor(userId: Types.ObjectId, longestStreak: number): Promise<Counts> {
  const [completion, comments, ratings] = await Promise.all([
    completionCounts(userId),
    Comment.countDocuments({ userId }),
    Rating.countDocuments({ userId }),
  ]);
  return { ...completion, streak: longestStreak, comments, ratings };
}

/**
 * GET /me/badges: the streak (as of the phone's `today`), stats, and every badge with its progress.
 * Badges whose target is reached now are saved as earned.
 */
export async function badgesFor(userId: string, today: Date | null) {
  const id = new Types.ObjectId(userId);
  const user = await User.findById(id).select('streak badges').lean();
  if (!user) return null;
  const streak = viewStreak(user.streak, today);
  const counts = await countsFor(id, streak.longest);

  const earned = new Map((user.badges ?? []).map((b) => [b.key, b.earnedAt]));
  const now = new Date();
  const newlyEarned = BADGES.filter((b) => !earned.has(b.key) && counts[b.metric] >= b.target);
  if (newlyEarned.length) {
    await User.updateOne(
      { _id: id },
      { $push: { badges: { $each: newlyEarned.map((b) => ({ key: b.key, earnedAt: now })) } } },
    );
    for (const b of newlyEarned) earned.set(b.key, now);
  }

  return {
    streak,
    stats: {
      episodesCompleted: counts.completed,
      seriesCompleted: counts.seriesCompleted,
      comments: counts.comments,
      ratings: counts.ratings,
    },
    badges: BADGES.map((b) => ({
      key: b.key,
      title: b.title,
      description: b.description,
      target: b.target,
      current: Math.min(counts[b.metric], b.target),
      earned: earned.has(b.key),
      earnedAt: earned.get(b.key) ?? null,
    })),
  };
}
