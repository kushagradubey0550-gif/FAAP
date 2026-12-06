/**
 * npm run dev:s3
 *
 * Local S3-compatible storage for development (s3rver), so presigned uploads, multipart uploads
 * and range requests use exactly the same code path as Cloudflare R2. Free and offline.
 *
 * Data lives in backend/.s3rver/. Point the API at it with (backend/.env):
 *   STORAGE_DRIVER=s3
 *   S3_ENDPOINT=http://127.0.0.1:4569
 *   S3_REGION=us-east-1
 *   S3_BUCKET=fap
 *   S3_ACCESS_KEY=S3RVER
 *   S3_SECRET_KEY=S3RVER
 *   S3_PUBLIC_ENDPOINT=http://<your LAN IP>:4569   # so phones can load presigned URLs
 *
 * Note: s3rver has no ListParts/AbortMultipartUpload; the ingest CLI doesn't rely on them.
 */
import path from 'node:path';
import { env } from '../config/env';

// s3rver is a dev dependency and ships without type definitions.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const S3rver = require('s3rver') as new (opts: Record<string, unknown>) => { run(): Promise<{ port: number }> };

const port = Number(process.env.DEV_S3_PORT ?? 4569);
const bucket = env.S3_BUCKET ?? 'fap';

/** Same CORS rule we apply to R2 (see storageCors.ts): browser PUTs + reading ETag for multipart. */
const corsXml = `<CORSConfiguration>
  <CORSRule>
${env.corsOrigins.map((o) => `    <AllowedOrigin>${o}</AllowedOrigin>`).join('\n')}
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedHeader>*</AllowedHeader>
    <ExposeHeader>ETag</ExposeHeader>
    <MaxAgeSeconds>3600</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>`;

new S3rver({
  port,
  address: '0.0.0.0', // reachable from phones on the LAN (and via adb reverse)
  silent: false,
  directory: path.resolve(__dirname, '../../.s3rver'),
  configureBuckets: [{ name: bucket, configs: [corsXml] }],
})
  .run()
  .then(() => console.log(`[dev-s3] S3-compatible storage on http://0.0.0.0:${port}, bucket "${bucket}"`))
  .catch((err: unknown) => {
    console.error('[dev-s3] failed to start:', err);
    process.exit(1);
  });
