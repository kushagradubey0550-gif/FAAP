/**
 * S3 storage driver against a real S3-compatible API.
 *
 * By default this starts s3rver (an in-process S3 emulator). To run the same checks
 * against Cloudflare R2 or another provider, set S3_TEST_ENDPOINT, S3_TEST_BUCKET,
 * S3_TEST_ACCESS_KEY, S3_TEST_SECRET_KEY (and optionally S3_TEST_REGION). Objects are
 * written under a unique prefix and removed afterwards.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { S3StorageDriver } from '../src/services/storage/s3Driver';

// s3rver ships without type definitions.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const S3rver = require('s3rver') as new (opts: Record<string, unknown>) => {
  run(): Promise<{ port: number }>;
  close(): Promise<void>;
};

const external = process.env.S3_TEST_ENDPOINT;
const BUCKET = process.env.S3_TEST_BUCKET ?? 'fap-test';
const prefix = `test-${crypto.randomUUID()}/`;

let server: InstanceType<typeof S3rver> | undefined;
let tmpDir = '';
let driver: S3StorageDriver;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fap-s3-'));
  let endpoint = external;
  if (!endpoint) {
    server = new S3rver({
      port: 0,
      address: '127.0.0.1',
      silent: true,
      directory: path.join(tmpDir, 'data'),
      configureBuckets: [{ name: BUCKET }],
    });
    const { port } = await server.run();
    endpoint = `http://127.0.0.1:${port}`;
  }
  driver = new S3StorageDriver({
    endpoint,
    region: process.env.S3_TEST_REGION ?? (external ? 'auto' : 'us-east-1'),
    bucket: BUCKET,
    accessKeyId: process.env.S3_TEST_ACCESS_KEY ?? 'S3RVER',
    secretAccessKey: process.env.S3_TEST_SECRET_KEY ?? 'S3RVER',
    forcePathStyle: true,
    signedUrlTtlSeconds: 300,
  });
});

afterAll(async () => {
  await driver?.deletePrefix(prefix).catch(() => undefined);
  await server?.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe(`S3 storage driver (${external ? 'external endpoint' : 's3rver'})`, () => {
  it('uploads a buffer and serves it through a presigned URL', async () => {
    const key = `${prefix}episodes/e1/pages/1.webp`;
    const body = Buffer.from('fake-webp-bytes-0123456789');
    await driver.putBuffer(key, body, 'image/webp');

    const res = await fetch(await driver.signedUrl(key));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(Buffer.from(await res.arrayBuffer()).equals(body)).toBe(true);
  });

  it('supports HTTP range requests on presigned URLs (needed for video seeking)', async () => {
    const key = `${prefix}videos/v1/video.mp4`;
    await driver.putBuffer(key, Buffer.from('0123456789abcdefghij'), 'video/mp4');
    const res = await fetch(await driver.signedUrl(key), { headers: { Range: 'bytes=5-9' } });
    expect(res.status).toBe(206);
    expect(await res.text()).toBe('56789');
  });

  it('streams a file up and downloads it back', async () => {
    const key = `${prefix}private/episodes/e1/source.pdf`;
    const src = path.join(tmpDir, 'src.bin');
    const dest = path.join(tmpDir, 'dest.bin');
    const data = crypto.randomBytes(256 * 1024);
    fs.writeFileSync(src, data);
    await driver.putFile(key, src, 'application/pdf');
    await driver.downloadToFile(key, dest);
    expect(fs.readFileSync(dest).equals(data)).toBe(true);
  });

  it('gives identical URLs for repeated requests (cacheable) and presigns public keys without a CDN', async () => {
    const key = `${prefix}public/series/s1/cover-1.webp`;
    await driver.putBuffer(key, Buffer.from('cover'), 'image/webp');
    expect(await driver.signedUrl(key)).toBe(await driver.signedUrl(key));

    const pub = await driver.publicUrl(key);
    expect(pub).toBe(await driver.publicUrl(key));
    expect(pub).toContain('X-Amz-Signature'); // the bucket stays private
    expect((await fetch(pub)).status).toBe(200);
  });

  it('rejects a tampered presigned URL', async () => {
    const key = `${prefix}episodes/e1/pages/1.webp`;
    const url = new URL(await driver.signedUrl(key));
    url.searchParams.set('X-Amz-Expires', '999999');
    const res = await fetch(url);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('deletes single keys and whole prefixes', async () => {
    const base = `${prefix}episodes/e2/`;
    await Promise.all([1, 2, 3].map((n) => driver.putBuffer(`${base}pages/${n}.webp`, Buffer.from('x'), 'image/webp')));
    await driver.delete(`${base}pages/1.webp`);
    expect((await fetch(await driver.signedUrl(`${base}pages/1.webp`))).status).toBe(404);
    expect((await fetch(await driver.signedUrl(`${base}pages/2.webp`))).status).toBe(200);

    await driver.deletePrefix(base);
    for (const n of [2, 3]) {
      expect((await fetch(await driver.signedUrl(`${base}pages/${n}.webp`))).status).toBe(404);
    }
  });
});
