import { env } from '../../config/env';
import { LocalStorageDriver } from './localDriver';
import { S3StorageDriver } from './s3Driver';
import type { StorageDriver } from './types';

export type { StorageDriver } from './types';
export { LocalStorageDriver } from './localDriver';
export { S3StorageDriver } from './s3Driver';
export { supportsDirectUploads, type DirectUploads, type UploadedPart } from './types';

function createStorage(): StorageDriver {
  if (env.STORAGE_DRIVER === 's3') {
    return new S3StorageDriver({
      endpoint: env.S3_ENDPOINT,
      publicEndpoint: env.S3_PUBLIC_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET!,
      accessKeyId: env.S3_ACCESS_KEY!,
      secretAccessKey: env.S3_SECRET_KEY!,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      cdnBaseUrl: env.CDN_BASE_URL,
      signedUrlTtlSeconds: env.SIGNED_URL_TTL_SECONDS,
    });
  }
  return new LocalStorageDriver(env.LOCAL_STORAGE_DIR, env.MEDIA_SIGNING_SECRET, env.SIGNED_URL_TTL_SECONDS);
}

/** The single storage instance used across the app. */
export const storage: StorageDriver = createStorage();

/** URL for a protected page image, honouring PAGE_URL_MODE (signed vs CDN + hotlink protection). */
export function pageUrl(key: string, baseUrl: string): Promise<string> {
  if (env.PAGE_URL_MODE === 'cdn' && env.CDN_BASE_URL) {
    return Promise.resolve(`${env.CDN_BASE_URL.replace(/\/+$/, '')}/${key}`);
  }
  return storage.signedUrl(key, baseUrl);
}

export async function publicUrl(key: string | undefined | null, baseUrl: string): Promise<string | null> {
  return key ? storage.publicUrl(key, baseUrl) : null;
}

/**
 * Signed URL for a video stream (long TTL so a viewing session doesn't expire mid-episode).
 * The local driver has a single TTL setting, so it falls back to its normal signed URL.
 */
export function videoUrl(key: string, baseUrl: string): Promise<string> {
  if (storage instanceof S3StorageDriver) return storage.signedUrlWithTtl(key, env.VIDEO_SIGNED_URL_TTL_SECONDS);
  return storage.signedUrl(key, baseUrl);
}
