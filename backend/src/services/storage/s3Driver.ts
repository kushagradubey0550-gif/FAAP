import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { useContentMd5 } from './contentMd5';
import { countStorageCalls } from './storageCalls';
import { assertSafeKey, type DirectUploads, type StorageDriver, type UploadedPart } from './types';

/** SigV4 presigned URLs can live at most 7 days. */
const PUBLIC_URL_TTL_SECONDS = 7 * 24 * 3600;

export interface S3DriverOptions {
  endpoint?: string;
  /** Endpoint written into presigned URLs for clients; defaults to `endpoint`. */
  publicEndpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  /** If set, public objects (and pages in `cdn` mode) are served from here. */
  cdnBaseUrl?: string;
  signedUrlTtlSeconds: number;
}

/**
 * S3-compatible storage: Backblaze B2, Cloudflare R2, AWS S3, MinIO… Everything provider-specific is
 * in env (endpoint, region, bucket, key, path- vs virtual-hosted-style). Clients only ever get presigned
 * GET and PUT URLs (plus presigned UploadPart for multipart); browser POST uploads are never used.
 */
export class S3StorageDriver implements StorageDriver, DirectUploads {
  /** Used for server-side calls. */
  private readonly client: S3Client;
  /** Used only to presign URLs that clients (app, browser, CLI) will call. */
  private readonly presignClient: S3Client;

  constructor(private readonly opts: S3DriverOptions) {
    const base: S3ClientConfig = {
      region: opts.region,
      forcePathStyle: opts.forcePathStyle,
      credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
      // Newer SDK versions add CRC checksums (and aws-chunked streaming) to every upload by
      // default; S3-compatible stores (Cloudflare R2, Backblaze B2) don't fully support that.
      // Calls that must carry a checksum get Content-MD5 instead (see contentMd5.ts).
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    };
    this.client = new S3Client({ ...base, endpoint: opts.endpoint });
    useContentMd5(this.client);
    countStorageCalls(this.client);
    this.presignClient =
      opts.publicEndpoint && opts.publicEndpoint !== opts.endpoint
        ? new S3Client({ ...base, endpoint: opts.publicEndpoint })
        : this.client;
  }

  async putFile(key: string, filePath: string, contentType: string): Promise<void> {
    assertSafeKey(key);
    const { size } = await fs.stat(filePath);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.opts.bucket,
        Key: key,
        Body: createReadStream(filePath),
        ContentLength: size,
        ContentType: contentType,
      }),
    );
  }

  async putBuffer(key: string, data: Buffer, contentType: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.opts.bucket,
        Key: key,
        Body: data,
        ContentType: contentType,
        CacheControl: key.startsWith('public/') ? 'public, max-age=31536000, immutable' : 'private, max-age=86400',
      }),
    );
  }

  async downloadToFile(key: string, destPath: string): Promise<void> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.opts.bucket, Key: key }));
    if (!res.Body) throw new Error(`Empty object body for ${key}`);
    await pipeline(res.Body as Readable, createWriteStream(destPath));
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.opts.bucket, Key: key }));
  }

  async deletePrefix(prefix: string): Promise<void> {
    let token: string | undefined;
    do {
      const list = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.opts.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      const objects = (list.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
      if (objects.length) {
        await this.client.send(
          new DeleteObjectsCommand({ Bucket: this.opts.bucket, Delete: { Objects: objects, Quiet: true } }),
        );
      }
      token = list.IsTruncated ? list.NextContinuationToken : undefined;
    } while (token);
  }

  /**
   * Public objects (covers, banners, thumbnails) use the CDN domain when one is configured.
   * Otherwise the bucket stays private and they are presigned with the longest TTL SigV4 allows
   * (7 days) instead.
   */
  async publicUrl(key: string): Promise<string> {
    if (this.opts.cdnBaseUrl) return `${this.opts.cdnBaseUrl.replace(/\/+$/, '')}/${key}`;
    return this.presign(key, PUBLIC_URL_TTL_SECONDS);
  }

  async signedUrl(key: string): Promise<string> {
    return this.presign(key, this.opts.signedUrlTtlSeconds);
  }

  /**
   * Signs as of the start of a half-TTL window, so every request inside that window gets the
   * identical URL (clients and CDNs can cache it) and each URL stays valid for at least TTL/2.
   */
  private presign(key: string, ttlSeconds: number): Promise<string> {
    const windowMs = Math.max(1, Math.floor(ttlSeconds / 2)) * 1000;
    const signingDate = new Date(Math.floor(Date.now() / windowMs) * windowMs);
    return getSignedUrl(this.presignClient, new GetObjectCommand({ Bucket: this.opts.bucket, Key: key }), {
      expiresIn: ttlSeconds,
      signingDate,
    });
  }

  /** Signed GET with a caller-chosen TTL (e.g. video streams), window-aligned like signedUrl. */
  signedUrlWithTtl(key: string, ttlSeconds: number): Promise<string> {
    return this.presign(key, ttlSeconds);
  }

  async size(key: string): Promise<number | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.opts.bucket, Key: key }));
      return head.ContentLength ?? 0;
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (err as Error).name === 'NotFound') return null;
      throw err;
    }
  }

  // ── Direct uploads ─────────────────────────────────────────────────────────

  presignPut(key: string, contentType: string, ttlSeconds: number): Promise<string> {
    assertSafeKey(key);
    // Sign Content-Type too (the SDK leaves it unsigned by default), so the upload must use exactly
    // this type: a leaked upload URL can't store e.g. text/html. B2, R2 and S3 all enforce it.
    return getSignedUrl(
      this.presignClient,
      new PutObjectCommand({ Bucket: this.opts.bucket, Key: key, ContentType: contentType }),
      { expiresIn: ttlSeconds, signableHeaders: new Set(['content-type']) },
    );
  }

  async createMultipartUpload(key: string, contentType: string): Promise<string> {
    assertSafeKey(key);
    const res = await this.client.send(
      new CreateMultipartUploadCommand({ Bucket: this.opts.bucket, Key: key, ContentType: contentType }),
    );
    if (!res.UploadId) throw new Error('Storage did not return an UploadId');
    return res.UploadId;
  }

  presignUploadPart(key: string, uploadId: string, partNumber: number, ttlSeconds: number): Promise<string> {
    return getSignedUrl(
      this.presignClient,
      new UploadPartCommand({ Bucket: this.opts.bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }),
      { expiresIn: ttlSeconds },
    );
  }

  async completeMultipartUpload(key: string, uploadId: string, parts: UploadedPart[]): Promise<void> {
    await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.opts.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: [...parts]
            .sort((a, b) => a.partNumber - b.partNumber)
            .map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
        },
      }),
    );
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.opts.bucket, Key: key, UploadId: uploadId }));
  }
}
