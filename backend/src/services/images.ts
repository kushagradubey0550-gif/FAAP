import sharp from 'sharp';
import { AppError } from '../utils/AppError';
import { storage } from './storage';

export const IMAGE_PRESETS = {
  cover: { width: 600, height: 900 }, // 2:3 portrait
  banner: { width: 1600, height: 900 }, // 16:9
  thumbnail: { width: 480, height: 270 }, // 16:9
} as const;

/**
 * Normalizes an uploaded image to WebP, stores it under `public/…` with a unique
 * key (so caches never show the old one) and deletes the previous file.
 */
export async function storePublicImage(opts: {
  buffer: Buffer;
  keyPrefix: string; // e.g. public/series/<id>/cover
  preset: keyof typeof IMAGE_PRESETS;
  previousKey?: string;
}): Promise<string> {
  const { width, height } = IMAGE_PRESETS[opts.preset];
  let webp: Buffer;
  try {
    webp = await sharp(opts.buffer)
      .rotate() // respect EXIF orientation
      .resize({ width, height, fit: 'cover', withoutEnlargement: false })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw AppError.badRequest('Unsupported or corrupt image file');
  }
  const key = `${opts.keyPrefix}-${Date.now()}.webp`;
  await storage.putBuffer(key, webp, 'image/webp');
  if (opts.previousKey) await storage.delete(opts.previousKey).catch(() => undefined);
  return key;
}
