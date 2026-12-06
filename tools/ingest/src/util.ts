import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import cliProgress from 'cli-progress';

const execFileAsync = promisify(execFile);

/** Runs `fn` over `items` with at most `limit` in flight; results keep input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>) {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T, i);
    }
  });
  await Promise.all(workers);
  return results;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries transient failures with exponential backoff (1s, 3s, 9s…). */
export async function retry<T>(label: string, fn: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= attempts || (err as { retryable?: boolean }).retryable === false) throw err;
      const wait = 1000 * 3 ** (attempt - 1);
      log.warn(`${label} failed (${(err as Error).message}); retrying in ${wait / 1000}s…`);
      await sleep(wait);
    }
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)} ${units[u]}`;
}

export function formatDuration(sec: number): string {
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return m ? `${m}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

/** Cheap change detector for a source file (size + modified time). */
export async function fingerprint(file: string): Promise<string> {
  const st = await fs.stat(file);
  return `${st.size}-${Math.round(st.mtimeMs)}`;
}

export const shortHash = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);

export async function run(cmd: string, args: string[], timeoutMs = 60 * 60 * 1000) {
  try {
    return await execFileAsync(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, windowsHide: true });
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    if (e.code === 'ENOENT') {
      throw new Error(`${cmd} not found. Install it or set its *_PATH in tools/ingest/.env`, { cause: err });
    }
    const stderr = (e.stderr ?? '').trim().split('\n').slice(-3).join(' | ');
    throw new Error(`${cmd} failed: ${stderr || e.message}`, { cause: err });
  }
}

export const log = {
  info: (msg: string) => console.log(msg),
  step: (msg: string) => console.log(`  • ${msg}`),
  ok: (msg: string) => console.log(`  ✔ ${msg}`),
  warn: (msg: string) => console.warn(`  ⚠ ${msg}`),
  error: (msg: string) => console.error(`  ✖ ${msg}`),
};

/**
 * Progress bar on a terminal; on non-interactive output (logs, CI) prints a line every 10%.
 */
export function progress(label: string, total: number, unit: 'bytes' | 'items' | 'percent' = 'items') {
  const fmt = (v: number) => (unit === 'bytes' ? formatBytes(v) : unit === 'percent' ? `${v}%` : String(v));
  if (process.stdout.isTTY) {
    const bar = new cliProgress.SingleBar(
      {
        format: `    ${label} [{bar}] {percentage}% | {done}/{all}`,
        hideCursor: true,
        clearOnComplete: false,
      },
      cliProgress.Presets.shades_classic,
    );
    bar.start(total, 0, { done: fmt(0), all: fmt(total) });
    let value = 0;
    return {
      add(n: number) {
        value += n;
        bar.update(value, { done: fmt(value), all: fmt(total) });
      },
      set(v: number) {
        value = v;
        bar.update(v, { done: fmt(v), all: fmt(total) });
      },
      stop: () => bar.stop(),
    };
  }
  let value = 0;
  let lastDecile = -1;
  const report = () => {
    const decile = total ? Math.floor((value / total) * 10) : 10;
    if (decile !== lastDecile) {
      lastDecile = decile;
      console.log(`    ${label}: ${Math.min(100, decile * 10)}% (${fmt(value)}/${fmt(total)})`);
    }
  };
  return {
    add(n: number) {
      value += n;
      report();
    },
    set(v: number) {
      value = v;
      report();
    },
    stop() {},
  };
}

/** Prints rows as an aligned text table. */
export function table(headers: string[], rows: (string | number)[][]): string {
  const cells = [headers, ...rows.map((r) => r.map(String))];
  const widths = headers.map((_, c) => Math.max(...cells.map((r) => (r[c] ?? '').length)));
  const line = (r: string[]) => r.map((v, c) => v.padEnd(widths[c]!)).join('  ');
  return [line(cells[0]!), widths.map((w) => '-'.repeat(w)).join('  '), ...cells.slice(1).map(line)].join('\n');
}
