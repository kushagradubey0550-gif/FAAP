/** Reading streak and badges (Phase 4). */
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Episode, VISIBLE_EPISODE } from '../models/Episode';
import { badgesFor, isAcceptableDay, parseDay, recordReadDay } from '../services/badges';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';
import { assertObjectId, parse } from '../utils/validate';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

/** POST /episodes/:id/read {localDate} — the reader opened this episode today (their local date). */
export async function markRead(req: Request, res: Response) {
  const episodeId = assertObjectId(String(req.params.id), 'Episode');
  const { localDate } = parse(z.object({ localDate: day }), req.body);
  const date = parseDay(localDate);
  if (!date || !isAcceptableDay(date)) throw AppError.badRequest('localDate is too far from today');
  if (!(await Episode.exists({ _id: episodeId, ...VISIBLE_EPISODE }))) throw AppError.notFound('Episode not found');
  return ok(res, { streak: await recordReadDay(req.user!.id, date) });
}

/** GET /me/badges?localDate= — streak (as of the phone's date), stats and badges. */
export async function badges(req: Request, res: Response) {
  const { localDate } = parse(z.object({ localDate: day.optional() }), req.query);
  const data = await badgesFor(req.user!.id, localDate ? parseDay(localDate) : null);
  if (!data) throw AppError.unauthorized('User no longer exists');
  return ok(res, data);
}
