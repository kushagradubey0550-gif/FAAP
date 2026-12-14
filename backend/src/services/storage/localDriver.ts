import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assertSafeKey, type StorageDriver } from './types';

/**
 * Stores files on local disk (development). Files are served by the `/media` route
 * (see routes/media.ts), which checks HMAC signatures for protected keys.
 */
export class LocalStorageDriver implements StorageDriver {
  constructor(
    private readonly rootDir: string,
    private readonly signingSecret: string,
    private readonly ttlSeconds: number,
  ) {}

  /** Absolute path on disk for a key. */
  resolve(key: string): string {
    assertSafeKey(key);
    const abs = path.resolve(this.rootDir, ...key.split('/'));
    if (!abs.startsWith(path.resolve(this.rootDir) + path.sep)) throw new Error('Key escapes storage root');
    return abs;
  }

  async putFile(key: string, filePath: string): Promise<void> {
    const dest = this.resolve(key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(filePath, dest);
  }

  async putBuffer(key: string, data: Buffer): Promise<void> {
    const dest = this.resolve(key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, data);
  }

  async downloadToFile(key: string, destPath: string): Promise<void> {
    await fs.copyFile(this.resolve(key), destPath);
  }

  async delete(key: string): Promise<void> {
    await fs.rm(this.resolve(key), { force: true });
  }

  async deletePrefix(prefix: string): Promise<void> {
    const trimmed = prefix.replace(/\/+$/, '');
    await fs.rm(this.resolve(trimmed), { recursive: true, force: true });
  }

  async publicUrl(key: string, baseUrl: string): Promise<string> {
    return `${baseUrl}/media/${key}`;
  }

  async signedUrl(key: string, baseUrl: string): Promise<string> {
    // Expiry is aligned to half-TTL windows so repeated requests get the same (cacheable) URL;
    // every URL stays valid for at least TTL/2.
    const half = Math.max(1, Math.floor(this.ttlSeconds / 2));
    const exp = Math.floor(Date.now() / 1000 / half) * half + this.ttlSeconds;
    return `${baseUrl}/media/${key}?exp=${exp}&sig=${this.sign(key, exp)}`;
  }

  async size(key: string): Promise<number | null> {
    const stat = await fs.stat(this.resolve(key)).catch(() => null);
    return stat?.isFile() ? stat.size : null;
  }

  sign(key: string, exp: number): string {
    return crypto.createHmac('sha256', this.signingSecret).update(`${key}:${exp}`).digest('base64url');
  }

  /** Constant-time signature check for the /media route. */
  verify(key: string, exp: number, sig: string): boolean {
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
    const expected = Buffer.from(this.sign(key, exp));
    const given = Buffer.from(sig);
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
  }
}
