/**
 * S3 calls that *require* a body checksum (DeleteObjects, PutBucketCors) get a CRC32 header from
 * the AWS SDK even with `requestChecksumCalculation: 'WHEN_REQUIRED'`. Not every S3-compatible
 * store accepts the new checksum headers (Backblaze B2 has rejected `x-amz-checksum-crc32` with
 * "Unsupported header"), but all of them accept the classic `Content-MD5`. This middleware
 * replaces the CRC32 headers with Content-MD5 for small in-memory bodies, before the request is signed.
 * Streamed bodies (file uploads) are left alone: they don't get a checksum with WHEN_REQUIRED.
 */
import type { S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';

type Headers = Record<string, string>;
interface RequestLike {
  headers: Headers;
  body?: unknown;
}

function isRequestLike(r: unknown): r is RequestLike {
  return typeof r === 'object' && r !== null && typeof (r as RequestLike).headers === 'object';
}

export function useContentMd5(client: S3Client): void {
  client.middlewareStack.add(
    (next) => async (args) => {
      const req = (args as { request?: unknown }).request;
      if (isRequestLike(req)) {
        const names = Object.keys(req.headers);
        const checksum = names.filter((h) => /^x-amz-checksum-/i.test(h) || /^x-amz-sdk-checksum-algorithm$/i.test(h));
        const body = req.body;
        const bytes = typeof body === 'string' ? Buffer.from(body) : body instanceof Uint8Array ? body : null;
        if (checksum.length && bytes && !names.some((h) => h.toLowerCase() === 'content-md5')) {
          for (const h of checksum) delete req.headers[h];
          req.headers['content-md5'] = createHash('md5').update(bytes).digest('base64');
        }
      }
      return next(args);
    },
    // After the SDK's flexibleChecksumsMiddleware (same step, normal priority), before signing.
    { step: 'build', priority: 'low', name: 'fapContentMd5Middleware', override: true },
  );
}
