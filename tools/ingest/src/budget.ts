/**
 * Daily Backblaze B2 call budget, kept in the state file.
 *
 * B2's free tier allows 2,500 Class B (downloads, HeadObject) and 2,500 Class C (listing) calls a
 * day; Class A (uploads, deletes) is free and unlimited. Caps reset at 00:00 GMT (5:30 AM IST).
 * This counts what each run uses: Class A for every presigned PUT this CLI sends, plus whatever the
 * API reports it used on our behalf (X-Storage-Calls response header). A run stops cleanly before
 * B2_DAILY_LIMIT_B / B2_DAILY_LIMIT_C (default 2,000 each), so the phone app keeps some headroom.
 */
import { config } from './config';
import { StateStore, type B2CallsState } from './state';

const KEY = '__b2calls';

export type CallClass = 'A' | 'B' | 'C';
export type CallCounts = Record<CallClass, number>;

export class BudgetStop extends Error {
  readonly retryable = false;
  constructor(counts: CallCounts, limits: { B: number; C: number }) {
    super(
      `B2 daily budget reached (Class B ${counts.B}/${limits.B}, Class C ${counts.C}/${limits.C}). ` +
        'Stopped cleanly; nothing is half-done. Run the same command again after 5:30 AM IST (00:00 GMT), ' +
        'when B2 resets its daily caps.',
    );
    this.name = 'BudgetStop';
  }
}

/** The GMT day B2 counts in. */
export function gmtDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function store(): StateStore {
  return StateStore.open(config().stateFile);
}

/** Today's counts (a new GMT day starts at zero). */
export function today(now = new Date()): B2CallsState {
  const day = gmtDay(now);
  const saved = store().get<B2CallsState>(KEY);
  return saved?.day === day ? saved : { kind: 'b2calls', day, A: 0, B: 0, C: 0 };
}

export function limits(): { B: number; C: number } {
  const c = config();
  return { B: c.B2_DAILY_LIMIT_B, C: c.B2_DAILY_LIMIT_C };
}

export function addCalls(calls: Partial<CallCounts>): B2CallsState {
  const t = today();
  const next: B2CallsState = { ...t, A: t.A + (calls.A ?? 0), B: t.B + (calls.B ?? 0), C: t.C + (calls.C ?? 0) };
  store().set(KEY, next);
  return next;
}

/** Overwrite today's counts, e.g. with the numbers the B2 dashboard shows (Caps & Alerts). */
export function setCalls(calls: Partial<CallCounts>): B2CallsState {
  const t = today();
  const next: B2CallsState = { ...t, ...calls, kind: 'b2calls', day: t.day };
  store().set(KEY, next);
  return next;
}

/** Throws BudgetStop when today's Class B or Class C count has reached its limit. */
export function checkBudget(extra: Partial<CallCounts> = {}): void {
  const t = today();
  const l = limits();
  const counts = { A: t.A, B: t.B + (extra.B ?? 0), C: t.C + (extra.C ?? 0) };
  if (counts.B >= l.B || counts.C >= l.C) throw new BudgetStop(counts, l);
}

/** Parses `X-Storage-Calls: A=1;B=0;C=0` (missing or malformed: nothing). */
export function parseCallsHeader(value: string | null): Partial<CallCounts> {
  const out: Partial<CallCounts> = {};
  for (const part of (value ?? '').split(';')) {
    const m = /^\s*([ABC])=(\d+)\s*$/.exec(part);
    if (m) out[m[1] as CallClass] = Number(m[2]);
  }
  return out;
}
