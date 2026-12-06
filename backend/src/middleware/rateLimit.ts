import rateLimit from 'express-rate-limit';
import { env } from '../config/env';

const common = {
  standardHeaders: 'draft-8' as const,
  legacyHeaders: false,
  skip: () => env.isTest,
  message: { success: false, message: 'Too many requests, please slow down' },
};

/** General API limit. */
export const apiLimiter = rateLimit({ ...common, windowMs: 60_000, limit: 600 });

/** Stricter limit for login / refresh / password endpoints. */
export const authLimiter = rateLimit({ ...common, windowMs: 15 * 60_000, limit: 30 });

/** Posting comments: generous for people, tight for scripts. */
export const commentLimiter = rateLimit({ ...common, windowMs: 60_000, limit: 10 });
