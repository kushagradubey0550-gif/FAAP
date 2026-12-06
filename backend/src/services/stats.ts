/** Daily counters for the admin dashboard (one tiny document per UTC day). */
import { DailyStat, type DailyField } from '../models/DailyStat';
import { User } from '../models/User';

export function dayKey(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/** Adds `n` to today's counter. Never throws: stats must not break a request. */
export async function bumpDaily(field: DailyField, n = 1): Promise<void> {
  try {
    await DailyStat.updateOne({ date: dayKey() }, { $inc: { [field]: n } }, { upsert: true });
  } catch (err) {
    console.error('[stats] could not update daily counter:', err);
  }
}

/** Marks the user active today; counts them once per UTC day. */
export async function markActive(userId: string): Promise<void> {
  try {
    const startOfDay = new Date(`${dayKey()}T00:00:00.000Z`);
    const before = await User.findOneAndUpdate(
      { _id: userId, $or: [{ lastActiveAt: { $lt: startOfDay } }, { lastActiveAt: { $exists: false } }] },
      { $set: { lastActiveAt: new Date() } },
      { projection: { role: 1 } },
    ).lean();
    // Admins get lastActiveAt too (shown in the users list) but aren't counted as readers.
    if (before?.role === 'user') await bumpDaily('activeUsers');
  } catch (err) {
    console.error('[stats] could not mark user active:', err);
  }
}
