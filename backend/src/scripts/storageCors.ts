/**
 * npm run storage:cors
 *
 * Applies the CORS rule the admin panel needs to the configured bucket (Backblaze B2, Cloudflare R2
 * or any S3-compatible store): browser PUTs to presigned URLs, and access to the `ETag` response
 * header (multipart uploads need each part's ETag). Allowed origins come from CORS_ORIGINS.
 *
 * Uses the same S3 credentials as the API (STORAGE_DRIVER=s3), unless STORAGE_ADMIN_KEY_ID /
 * STORAGE_ADMIN_SECRET are set for this one command: the API's key usually can't change bucket
 * settings (B2: a key with the writeBuckets capability; R2: "Admin Read & Write").
 */
import { GetBucketCorsCommand, PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../config/env';
import { useContentMd5 } from '../services/storage/contentMd5';

async function main() {
  if (env.STORAGE_DRIVER !== 's3' || !env.S3_BUCKET) {
    throw new Error('Set STORAGE_DRIVER=s3 and the S3_* variables in backend/.env first');
  }
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: process.env.STORAGE_ADMIN_KEY_ID || env.S3_ACCESS_KEY!,
      secretAccessKey: process.env.STORAGE_ADMIN_SECRET || env.S3_SECRET_KEY!,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  useContentMd5(client);

  await client.send(
    new PutBucketCorsCommand({
      Bucket: env.S3_BUCKET,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: env.corsOrigins,
            AllowedMethods: ['GET', 'PUT', 'HEAD'],
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
  const current = await client.send(new GetBucketCorsCommand({ Bucket: env.S3_BUCKET }));
  console.log(`CORS applied to bucket "${env.S3_BUCKET}":`);
  console.log(JSON.stringify(current.CORSRules, null, 2));
}

main().catch((err: unknown) => {
  console.error('Failed to apply CORS:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
