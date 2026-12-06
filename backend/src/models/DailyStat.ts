import { Schema, model } from 'mongoose';

export const DAILY_FIELDS = ['reads', 'newUsers', 'activeUsers', 'comments', 'likes'] as const;
export type DailyField = (typeof DAILY_FIELDS)[number];

/** Per-day counters (UTC) for the admin dashboard. Tiny: one document per day. */
export interface IDailyStat {
  date: string; // YYYY-MM-DD
  reads: number;
  newUsers: number;
  activeUsers: number;
  comments: number;
  likes: number;
}

const dailyStatSchema = new Schema<IDailyStat>({
  date: { type: String, required: true, unique: true },
  reads: { type: Number, default: 0 },
  newUsers: { type: Number, default: 0 },
  activeUsers: { type: Number, default: 0 },
  comments: { type: Number, default: 0 },
  likes: { type: Number, default: 0 },
});

export const DailyStat = model<IDailyStat>('DailyStat', dailyStatSchema);
