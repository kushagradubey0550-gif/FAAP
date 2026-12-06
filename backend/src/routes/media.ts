/**
 * Serves files for the *local* storage driver (development).
 *   /media/public/…            → no signature needed (covers, banners, thumbnails)
 *   /media/private/…           → always 404 (original PDFs)
 *   /media/<other>?exp=&sig=   → HMAC-signed, expiring (episode pages)
 */
import { Router } from 'express';
import fs from 'node:fs/promises';
import { LocalStorageDriver, storage } from '../services/storage';

export const mediaRouter = Router();

mediaRouter.get('/*key', async (req, res) => {
  if (!(storage instanceof LocalStorageDriver)) return res.sendStatus(404);
  const raw = (req.params as Record<string, unknown>).key;
  const key = Array.isArray(raw) ? raw.join('/') : String(raw);

  if (key.startsWith('private/')) return res.sendStatus(404);

  let absPath: string;
  try {
    absPath = storage.resolve(key);
  } catch {
    return res.sendStatus(400);
  }

  const isPublic = key.startsWith('public/');
  if (!isPublic) {
    const exp = Number(req.query.exp);
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    if (!storage.verify(key, exp, sig))
      return res.status(403).json({ success: false, message: 'Invalid or expired link' });
  }

  const stat = await fs.stat(absPath).catch(() => null);
  if (!stat?.isFile()) return res.sendStatus(404);

  res.setHeader(
    'Cache-Control',
    // Public keys are unique per upload, so they never change.
    isPublic ? 'public, max-age=31536000, immutable' : 'private, max-age=86400',
  );
  return res.sendFile(absPath);
});
