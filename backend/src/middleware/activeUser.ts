import type { NextFunction, Request, Response } from 'express';
import { User } from '../models/User';
import { AppError } from '../utils/AppError';
import { requireAuth } from './auth';

/**
 * For posting (likes, ratings, comments, reports): a signed-in reader whose account is not banned.
 * Banned users can't sign in, but an access token issued before the ban stays valid for minutes.
 */
export function requireActiveUser(req: Request, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    if (req.user!.via === 'ingest-key') throw AppError.forbidden('Not available for the ingest key');
    User.findById(req.user!.id)
      .select('isBanned')
      .lean()
      .then((u) => {
        if (!u) return next(AppError.unauthorized('User no longer exists'));
        if (u.isBanned) return next(AppError.forbidden('This account is banned'));
        next();
      })
      .catch(next);
  });
}
