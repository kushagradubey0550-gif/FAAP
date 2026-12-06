import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { env } from '../config/env';
import { publishDueEpisodes } from '../jobs/scheduler';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';

/**
 * POST /api/internal/cron (header X-Cron-Secret: $CRON_SECRET). For free hosts that sleep: point
 * a free pinger (cron-job.org, every 5–15 min) here so scheduled episodes publish on time.
 */
export async function run(req: Request, res: Response) {
  const given = req.get('x-cron-secret') ?? '';
  const ok_ =
    !!env.CRON_SECRET &&
    crypto.timingSafeEqual(
      crypto.createHash('sha256').update(given).digest(),
      crypto.createHash('sha256').update(env.CRON_SECRET).digest(),
    );
  if (!ok_) throw AppError.unauthorized('Invalid cron secret');
  const published = await publishDueEpisodes();
  return ok(res, { published });
}
