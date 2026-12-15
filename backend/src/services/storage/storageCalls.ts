/**
 * Counts the storage API calls each HTTP request makes, by Backblaze B2 transaction class, and reports
 * them in the `X-Storage-Calls: A=…;B=…;C=…` response header. The ingest CLI adds these to its daily
 * budget so it can stop before the B2 free caps (2,500 Class B and 2,500 Class C calls a day).
 *
 * B2 classes (S3 API): A = uploads and deletes (free, unlimited); B = GetObject / HeadObject;
 * C = listing, bucket settings and anything else. Presigned URLs are signed locally and cost
 * nothing here; the GET or PUT a client makes with one is counted by B2 against that client's use.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { S3Client } from '@aws-sdk/client-s3';
import type { NextFunction, Request, Response } from 'express';

export type CallClass = 'A' | 'B' | 'C';
export type CallCounts = Record<CallClass, number>;

const CLASS_A = new Set([
  'PutObjectCommand',
  'UploadPartCommand',
  'CreateMultipartUploadCommand',
  'CompleteMultipartUploadCommand',
  'AbortMultipartUploadCommand',
  'DeleteObjectCommand',
  'DeleteObjectsCommand',
]);
const CLASS_B = new Set(['GetObjectCommand', 'HeadObjectCommand']);

/** Unknown commands count as Class C, the conservative choice. */
export function classifyCommand(commandName: string): CallClass {
  if (CLASS_A.has(commandName)) return 'A';
  if (CLASS_B.has(commandName)) return 'B';
  return 'C';
}

const current = new AsyncLocalStorage<CallCounts>();

/**
 * Counts every attempt the client sends (SDK retries included: B2 bills each one). Registered in the
 * deserialize step, which presigning never reaches, so signing a URL is not counted.
 */
export function countStorageCalls(client: S3Client): void {
  client.middlewareStack.add(
    (next, context) => async (args) => {
      const counts = current.getStore();
      if (counts) counts[classifyCommand(context.commandName ?? '')] += 1;
      return next(args);
    },
    { step: 'deserialize', name: 'fapCountStorageCalls', override: true },
  );
}

/** Runs `fn` with a fresh counter and returns what it used (tests, scripts). */
export async function withStorageCallCount<T>(fn: () => Promise<T>): Promise<{ result: T; calls: CallCounts }> {
  const calls: CallCounts = { A: 0, B: 0, C: 0 };
  const result = await current.run(calls, fn);
  return { result, calls };
}

export function formatCalls(c: CallCounts): string {
  return `A=${c.A};B=${c.B};C=${c.C}`;
}

/** Express middleware: counts this request's storage calls and sends them as X-Storage-Calls. */
export function storageCallsHeader(_req: Request, res: Response, next: NextFunction): void {
  const counts: CallCounts = { A: 0, B: 0, C: 0 };
  const writeHead = res.writeHead;
  res.writeHead = function (this: Response, ...args: unknown[]) {
    if (!this.headersSent) this.setHeader('X-Storage-Calls', formatCalls(counts));
    return (writeHead as (...a: unknown[]) => Response).apply(this, args);
  } as typeof res.writeHead;
  current.run(counts, () => next());
}
