/**
 * Mature (18+) content gate. A series with `isMature` is visible only to admins and to signed-in
 * readers who are 18 or older (by their date of birth) AND turned on "Show mature content".
 * Guests, under-18s, readers without a date of birth and readers with the setting off never
 * receive mature series, their episodes, comments or notifications from the API.
 */
import type { Request } from 'express';
import { Types, type QueryFilter } from 'mongoose';
import { Series, type ISeries } from '../models/Series';
import { canSeeMatureUser, User } from '../models/User';
import { AppError } from '../utils/AppError';
import { ADULT_AGE, birthCutoff } from '../utils/age';

const cache = new WeakMap<Request, Promise<boolean>>();

async function resolve(req: Request): Promise<boolean> {
  const u = req.user;
  if (!u) return false;
  if (u.role === 'admin') return true; // admins and the ingest CLI
  if (!Types.ObjectId.isValid(u.id)) return false;
  const user = await User.findById(u.id).select('role dateOfBirth settings.showMature').lean();
  return !!user && canSeeMatureUser(user);
}

/** Whether this request may see mature series (looked up once per request). */
export function canSeeMature(req: Request): Promise<boolean> {
  let p = cache.get(req);
  if (!p) {
    p = resolve(req);
    cache.set(req, p);
  }
  return p;
}

/** Published series this request may see. */
export async function visibleSeriesFilter(req: Request): Promise<QueryFilter<ISeries>> {
  return (await canSeeMature(req)) ? { isPublished: true } : { isPublished: true, isMature: { $ne: true } };
}

/** Ids of all mature series (there are few, so a list is cheaper than a join). */
export async function matureSeriesIds(): Promise<Types.ObjectId[]> {
  return Series.find({ isMature: true }).distinct('_id');
}

/** Extra episode / notification filter that drops items of mature series when this request may not see them. */
export async function matureSeriesExclusion(req: Request): Promise<{ seriesId?: { $nin: Types.ObjectId[] } }> {
  if (await canSeeMature(req)) return {};
  const ids = await matureSeriesIds();
  return ids.length ? { seriesId: { $nin: ids } } : {};
}

export const MATURE_ERROR_CODE = 'MATURE_CONTENT';

/** 403 with code MATURE_CONTENT when the series is mature and this request may not see it. */
export async function assertMatureAllowed(req: Request, series: Pick<ISeries, 'isMature'> | null | undefined) {
  if (!series?.isMature || (await canSeeMature(req))) return;
  const how = req.user
    ? `Readers who are ${ADULT_AGE} or older can turn on "Show mature content" in Settings.`
    : `Sign in, then turn on "Show mature content" in Settings (${ADULT_AGE}+ only).`;
  throw new AppError(403, `This series is for adults (${ADULT_AGE}+). ${how}`, { code: MATURE_ERROR_CODE });
}

/** Same check for an episode's series, by id. */
export async function assertSeriesAllowedById(req: Request, seriesId: Types.ObjectId | string) {
  if (await canSeeMature(req)) return;
  await assertMatureAllowed(req, await Series.findById(seriesId).select('isMature').lean());
}

/** Readers who may receive pushes about mature series. */
export function matureAudienceFilter(now = new Date()) {
  return { 'settings.showMature': true, dateOfBirth: { $lte: birthCutoff(ADULT_AGE, now) } };
}
