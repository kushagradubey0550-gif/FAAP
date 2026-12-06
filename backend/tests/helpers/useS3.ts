/**
 * Import this FIRST in a test file to run the app on the S3 driver against an in-process
 * s3rver (started by startS3/stopS3). Must run before any app module reads the env.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const S3_TEST_PORT = 4591;
export const S3_TEST_BUCKET = 'fap-test';

process.env.STORAGE_DRIVER = 's3';
process.env.S3_ENDPOINT = `http://127.0.0.1:${S3_TEST_PORT}`;
process.env.S3_REGION = 'us-east-1';
process.env.S3_BUCKET = S3_TEST_BUCKET;
process.env.S3_ACCESS_KEY = 'S3RVER';
process.env.S3_SECRET_KEY = 'S3RVER';
process.env.UPLOAD_PART_SIZE_MB = '5';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const S3rver = require('s3rver') as new (opts: Record<string, unknown>) => {
  run(): Promise<unknown>;
  close(): Promise<void>;
};

let server: InstanceType<typeof S3rver> | undefined;
let dir = '';

export async function startS3(): Promise<void> {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fap-s3-it-'));
  server = new S3rver({
    port: S3_TEST_PORT,
    address: '127.0.0.1',
    silent: true,
    directory: dir,
    configureBuckets: [{ name: S3_TEST_BUCKET }],
  });
  await server.run();
}

export async function stopS3(): Promise<void> {
  await server?.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
