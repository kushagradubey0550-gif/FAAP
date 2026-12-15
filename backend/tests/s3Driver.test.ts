/**
 * S3 storage driver against a real S3-compatible API.
 *
 * By default this starts s3rver (an in-process S3 emulator). To run the same checks
 * against Backblaze B2, Cloudflare R2 or another provider, set S3_TEST_ENDPOINT, S3_TEST_BUCKET,
 * S3_TEST_ACCESS_KEY, S3_TEST_SECRET_KEY and S3_TEST_REGION (B2: the region in the endpoint, e.g.
 * us-west-004; R2: auto), optionally S3_TEST_FORCE_PATH_STYLE=false. Objects are written under a
 * unique prefix and removed afterwards.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DeleteObjectsCommand, S3Client } from '@aws-sdk/client-s3';
import { detectStorageProvider, withScheme } from '../src/config/env';
import { useContentMd5 } from '../src/services/storage/contentMd5';
import { S3StorageDriver } from '../src/services/storage/s3Driver';
import { classifyCommand, withStorageCallCount } from '../src/services/storage/storageCalls';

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
let endpointUsed = '';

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
    forcePathStyle: process.env.S3_TEST_FORCE_PATH_STYLE !== 'false',
    signedUrlTtlSeconds: 300,
  });
  endpointUsed = endpoint;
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

  it('counts storage calls by B2 class; presigning counts nothing', async () => {
    const key = `${prefix}count/1.webp`;
    const put = await withStorageCallCount(() => driver.putBuffer(key, Buffer.from('x'), 'image/webp'));
    expect(put.calls).toEqual({ A: 1, B: 0, C: 0 });
    const head = await withStorageCallCount(() => driver.size(key));
    expect(head).toEqual({ result: 1, calls: { A: 0, B: 1, C: 0 } });
    const sign = await withStorageCallCount(async () => {
      await driver.signedUrl(key);
      await driver.publicUrl(key);
      await driver.presignPut(`${prefix}count/2.webp`, 'image/webp', 60);
    });
    expect(sign.calls).toEqual({ A: 0, B: 0, C: 0 });
    const del = await withStorageCallCount(() => driver.deletePrefix(`${prefix}count/`));
    expect(del.calls.C).toBeGreaterThanOrEqual(1); // listing
    expect(classifyCommand('ListObjectsV2Command')).toBe('C');
    expect(classifyCommand('GetObjectCommand')).toBe('B');
    expect(classifyCommand('DeleteObjectsCommand')).toBe('A');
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

  it('accepts a browser-style PUT to a presigned URL (Content-Type is part of the signature)', async () => {
    const key = `${prefix}public/series/s2/cover.webp`;
    const url = await driver.presignPut(key, 'image/webp', 600);
    expect(url).not.toMatch(/x-amz-checksum|x-amz-sdk-checksum/i); // no checksum the client would have to send
    expect(new URL(url).searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
    const put = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/webp' },
      body: Buffer.from('img'),
    });
    expect(put.status).toBe(200);
    expect(await (await fetch(await driver.signedUrl(key))).text()).toBe('img');

    // Real providers enforce the signed Content-Type; the s3rver emulator doesn't check it.
    if (external) {
      const wrongType = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
      expect(wrongType.status).toBeGreaterThanOrEqual(400);
    }
  });

  it('does a multipart upload through presigned part URLs, and aborts one', async () => {
    const key = `${prefix}videos/v2/video.mp4`;
    const part1 = crypto.randomBytes(5 * 1024 * 1024); // every part but the last must be ≥ 5 MB
    const part2 = crypto.randomBytes(300 * 1024);
    const uploadId = await driver.createMultipartUpload(key, 'video/mp4');
    const parts = [];
    for (const [i, body] of [part1, part2].entries()) {
      const url = await driver.presignUploadPart(key, uploadId, i + 1, 600);
      expect(url).not.toMatch(/x-amz-checksum|x-amz-sdk-checksum/i);
      const res = await fetch(url, { method: 'PUT', body });
      expect(res.status).toBe(200);
      const etag = res.headers.get('etag');
      expect(etag).toBeTruthy();
      parts.push({ partNumber: i + 1, etag: etag! });
    }
    await driver.completeMultipartUpload(key, uploadId, parts.reverse()); // order doesn't matter
    expect(await driver.size(key)).toBe(part1.length + part2.length);
    const tail = await fetch(await driver.signedUrl(key), {
      headers: { Range: `bytes=${part1.length}-${part1.length + 9}` },
    });
    expect(tail.status).toBe(206);
    expect(Buffer.from(await tail.arrayBuffer()).equals(part2.subarray(0, 10))).toBe(true);

    // AbortMultipartUpload: real providers only (s3rver doesn't implement it).
    if (external) {
      const abandonedKey = `${prefix}videos/v3/video.mp4`;
      const abandoned = await driver.createMultipartUpload(abandonedKey, 'video/mp4');
      await expect(driver.abortMultipartUpload(abandonedKey, abandoned)).resolves.toBeUndefined();
    }
  });

  it('sends Content-MD5 instead of the SDK CRC32 header on calls that need a checksum (B2 rejects CRC32)', async () => {
    const client = new S3Client({
      endpoint: endpointUsed,
      region: process.env.S3_TEST_REGION ?? (external ? 'auto' : 'us-east-1'),
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.S3_TEST_ACCESS_KEY ?? 'S3RVER',
        secretAccessKey: process.env.S3_TEST_SECRET_KEY ?? 'S3RVER',
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    useContentMd5(client);
    const seen: Record<string, string>[] = [];
    client.middlewareStack.add(
      (next) => async (args) => {
        seen.push({ ...(args.request as { headers: Record<string, string> }).headers });
        return next(args);
      },
      { step: 'finalizeRequest', name: 'captureHeaders' },
    );
    await driver.putBuffer(`${prefix}md5/a.txt`, Buffer.from('a'), 'text/plain');
    await client.send(
      new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: [{ Key: `${prefix}md5/a.txt` }], Quiet: true } }),
    );
    const headers = Object.fromEntries(Object.entries(seen[0]!).map(([k, v]) => [k.toLowerCase(), v]));
    expect(headers['content-md5']).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(
      Object.keys(headers).filter((h) => h.startsWith('x-amz-checksum-') || h === 'x-amz-sdk-checksum-algorithm'),
    ).toEqual([]);
    expect((await fetch(await driver.signedUrl(`${prefix}md5/a.txt`))).status).toBe(404);
  });
});

describe('detectStorageProvider', () => {
  it('tells B2, R2 and other S3 endpoints apart, and lets STORAGE_PROVIDER override', () => {
    expect(detectStorageProvider('s3', undefined, 'https://s3.us-west-004.backblazeb2.com')).toBe('b2');
    expect(detectStorageProvider('s3', undefined, 'https://abc123.r2.cloudflarestorage.com')).toBe('r2');
    expect(detectStorageProvider('s3', undefined, 'http://127.0.0.1:4569')).toBe('s3');
    expect(detectStorageProvider('s3', undefined, undefined)).toBe('s3');
    expect(detectStorageProvider('s3', 'b2', 'http://127.0.0.1:4569')).toBe('b2');
    expect(detectStorageProvider('local', 'b2', 'https://s3.us-west-004.backblazeb2.com')).toBe('local');
    // B2's web UI shows the endpoint without a scheme.
    expect(withScheme('s3.us-east-005.backblazeb2.com')).toBe('https://s3.us-east-005.backblazeb2.com');
    expect(withScheme('http://127.0.0.1:4569')).toBe('http://127.0.0.1:4569');
  });
});
