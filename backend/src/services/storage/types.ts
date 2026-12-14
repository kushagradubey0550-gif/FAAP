/**
 * Storage abstraction. Keys are POSIX-style paths, e.g. `episodes/<id>/pages/1.webp`.
 *
 * Key prefixes have meaning:
 *   public/…   → may be served without a signature (covers, banners, thumbnails)
 *   private/…  → never served (original PDFs)
 *   anything else (episodes/…) → protected, served only through signed URLs
 */
export interface StorageDriver {
  putFile(key: string, filePath: string, contentType: string): Promise<void>;
  putBuffer(key: string, data: Buffer, contentType: string): Promise<void>;
  downloadToFile(key: string, destPath: string): Promise<void>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
  /**
   * URL for an object under `public/`. `baseUrl` is the API origin (used by the local driver).
   * Async because private buckets (e.g. R2 without a CDN domain) have to presign these too.
   */
  publicUrl(key: string, baseUrl: string): Promise<string>;
  /** Short-lived URL for a protected object. */
  signedUrl(key: string, baseUrl: string): Promise<string>;
  /** Size in bytes of a stored object, or null if it doesn't exist. */
  size(key: string): Promise<number | null>;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

/**
 * Direct client → bucket uploads (presigned PUT and multipart), used by the admin panel and the
 * ingest CLI so large files never pass through the API. Only the S3/R2 driver supports this.
 */
export interface DirectUploads {
  presignPut(key: string, contentType: string, ttlSeconds: number): Promise<string>;
  createMultipartUpload(key: string, contentType: string): Promise<string>;
  presignUploadPart(key: string, uploadId: string, partNumber: number, ttlSeconds: number): Promise<string>;
  completeMultipartUpload(key: string, uploadId: string, parts: UploadedPart[]): Promise<void>;
  abortMultipartUpload(key: string, uploadId: string): Promise<void>;
}

export function supportsDirectUploads(s: StorageDriver): s is StorageDriver & DirectUploads {
  return typeof (s as Partial<DirectUploads>).presignPut === 'function';
}

export function assertSafeKey(key: string): void {
  if (!key || key.startsWith('/') || key.includes('\\') || key.split('/').some((p) => p === '..' || p === '')) {
    throw new Error(`Unsafe storage key: ${key}`);
  }
}
