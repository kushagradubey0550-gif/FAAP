import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import { env } from '../config/env';
import { verifyAccessToken } from '../services/authTokens';
import { AppError } from '../utils/AppError';

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

/** Requires a valid access token; sets req.user. */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = bearerToken(req);
  if (!token) throw AppError.unauthorized();
  const payload = verifyAccessToken(token);
  req.user = { id: payload.sub, role: payload.role };
  next();
}

/** Sets req.user if a valid token is present; continues as a guest otherwise. */
export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const token = bearerToken(req);
  if (token) {
    try {
      const payload = verifyAccessToken(token);
      req.user = { id: payload.sub, role: payload.role };
    } catch {
      // An expired token on a public route just means "guest".
    }
  }
  next();
}

/** Must run after requireAuth. */
export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role !== 'admin') throw AppError.forbidden('Admin access required');
  next();
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * Admin routes: accept either an admin access token, or the ingest CLI's long-lived key in the
 * `X-Ingest-Key` header (admin scope only; disabled when INGEST_API_KEY is not set).
 */
export function requireAdminOrIngestKey(req: Request, res: Response, next: NextFunction) {
  const key = req.get('x-ingest-key');
  if (key !== undefined) {
    if (!env.INGEST_API_KEY || !safeEqual(key, env.INGEST_API_KEY)) throw AppError.unauthorized('Invalid ingest key');
    req.user = { id: 'ingest-cli', role: 'admin', via: 'ingest-key' };
    return next();
  }
  requireAuth(req, res, () => requireAdmin(req, res, next));
}
