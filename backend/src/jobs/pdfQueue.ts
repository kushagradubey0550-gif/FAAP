/**
 * Minimal in-process job queue for PDF processing (MVP — no Redis needed).
 *
 * - Deduplicates: an episode is queued at most once at a time.
 * - Limited concurrency (QUEUE_CONCURRENCY), so big PDFs don't run in parallel.
 * - On boot, `recoverPdfJobs()` re-queues episodes left in `uploaded`/`processing`
 *   by a crash or restart.
 *
 * The exported functions are the whole public interface, so this can be swapped
 * for BullMQ + Redis later without touching controllers.
 */
import { env } from '../config/env';
import { Episode } from '../models/Episode';
import { processEpisodePdf } from '../services/pdfProcessor';

type Handler = (id: string) => Promise<void>;

export class InProcessQueue {
  private readonly pending: string[] = [];
  private readonly running = new Set<string>();
  private idleWaiters: (() => void)[] = [];

  constructor(
    private readonly concurrency: number,
    private readonly handler: Handler,
  ) {}

  add(id: string): void {
    if (!this.pending.includes(id)) this.pending.push(id);
    this.tick();
  }

  get size() {
    return { pending: this.pending.length, running: this.running.size };
  }

  /** Resolves once nothing is pending or running (used by tests and the seed script). */
  onIdle(): Promise<void> {
    if (!this.pending.length && !this.running.size) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private tick(): void {
    while (this.running.size < this.concurrency) {
      // Skip ids that are already running; they'll be picked up when they finish.
      const index = this.pending.findIndex((id) => !this.running.has(id));
      if (index < 0) break;
      const [id] = this.pending.splice(index, 1) as [string];
      this.running.add(id);
      this.handler(id)
        .catch((err) => console.error(`[queue] job ${id} crashed:`, err))
        .finally(() => {
          this.running.delete(id);
          this.tick();
          if (!this.pending.length && !this.running.size) {
            const waiters = this.idleWaiters;
            this.idleWaiters = [];
            waiters.forEach((resolve) => resolve());
          }
        });
    }
  }
}

const queue = new InProcessQueue(env.QUEUE_CONCURRENCY, processEpisodePdf);

export function enqueuePdfJob(episodeId: string): void {
  queue.add(episodeId);
}

export function waitForPdfQueue(): Promise<void> {
  return queue.onIdle();
}

export async function recoverPdfJobs(): Promise<number> {
  const stuck = await Episode.find({ processingStatus: { $in: ['uploaded', 'processing'] } }).select('_id');
  stuck.forEach((e) => queue.add(String(e._id)));
  return stuck.length;
}
