// Per-install usage meter. The only state the proxy holds: install id -> counts for the
// current UTC day and month, plus one process-wide counter, plus the statement files being read
// (a fingerprint and a call count each). No household data lives here.

export interface MeterOptions {
  daily: number;
  monthly: number;
  deployment: number;
  clock: () => Date;
}

export type MeterVerdict =
  | { ok: true; remaining: { daily: number; monthly: number } }
  | { ok: false; reason: 'budget'; resetsAt: string }
  | { ok: false; reason: 'deployment-ceiling' };

export type StatementVerdict = MeterVerdict | { ok: false; reason: 'statement-calls' } | { ok: false; reason: 'statement-files' };

interface Window {
  key: string;
  count: number;
}

interface Entry {
  day: Window;
  month: Window;
  /** The household message (turn) being served: its follow-up tool rounds are not counted again. */
  turn?: { id: string; startedAt: number; calls: number };
}

/** A turn may make this many provider calls on one metered unit; the page caps tool rounds at 8. */
export const MAX_CALLS_PER_TURN = 9;
/** A turn id older than this is a new turn even if the id repeats. */
export const TURN_WINDOW_MS = 5 * 60 * 1000;

/** A statement file's session ends this long after its last request, not its first (Decision 93). */
export const STATEMENT_SESSION_MS = 30 * 60 * 1000;
/** Provider calls one file's session allows: five ranges, each retried once, and two to spare. */
export const MAX_STATEMENT_CALLS = 12;
/** Files one install may have open at once: one upload sheet's worth. */
export const MAX_OPEN_STATEMENTS = 5;

interface StatementSession {
  lastAt: number;
  calls: number;
}

export interface Meter {
  // Checks the allowances and, when they allow it, records one call. Atomic: a request that
  // is refused is not counted. With a turnId, the follow-up calls of the same household message
  // (same id, within TURN_WINDOW_MS, up to MAX_CALLS_PER_TURN) count once against the allowances;
  // every provider call still counts against the deployment ceiling.
  take(installId: string, turnId?: string): MeterVerdict;
  // One provider call for one range of a statement file. The first call for a fingerprint takes one unit of the
  // allowances and opens a session; later calls for it take none while the session lives. Every call counts against
  // the deployment ceiling. A refused call is not counted and does not keep a session alive. An assistant turn in
  // flight is left as it is.
  takeStatement(installId: string, fingerprint: string): StatementVerdict;
  peek(installId: string): { daily: number; monthly: number };
  deploymentCount(): number;
  size(): number;
}

export function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function monthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

export function nextMidnightUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
}

export function nextMonthUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}

export function createMeter(opts: MeterOptions): Meter {
  const entries = new Map<string, Entry>();
  let deploymentCalls = 0;
  let lastPruneDay = '';
  // install id -> file fingerprint -> session. Fingerprints and counts only; nothing of a file is kept.
  const statements = new Map<string, Map<string, StatementSession>>();

  function endStatements(nowMs: number): void {
    for (const [id, files] of statements) {
      for (const [fingerprint, session] of files) if (nowMs - session.lastAt >= STATEMENT_SESSION_MS) files.delete(fingerprint);
      if (files.size === 0) statements.delete(id);
    }
  }

  function prune(now: Date): void {
    const today = dayKey(now);
    if (today === lastPruneDay) return;
    lastPruneDay = today;
    const month = monthKey(now);
    for (const [id, entry] of entries) {
      if (entry.month.key !== month) entries.delete(id);
    }
  }

  function current(installId: string, now: Date): Entry {
    const today = dayKey(now);
    const month = monthKey(now);
    let entry = entries.get(installId);
    if (!entry || entry.month.key !== month) {
      entry = { day: { key: today, count: 0 }, month: { key: month, count: 0 } };
      entries.set(installId, entry);
    } else if (entry.day.key !== today) {
      entry.day = { key: today, count: 0 };
    }
    return entry;
  }

  return {
    take(installId, turnId) {
      const now = opts.clock();
      prune(now);
      if (deploymentCalls >= opts.deployment) return { ok: false, reason: 'deployment-ceiling' };
      const entry = current(installId, now);
      if (turnId !== undefined && entry.turn && entry.turn.id === turnId && now.getTime() - entry.turn.startedAt < TURN_WINDOW_MS && entry.turn.calls < MAX_CALLS_PER_TURN) {
        entry.turn.calls += 1;
        deploymentCalls += 1;
        return { ok: true, remaining: { daily: opts.daily - entry.day.count, monthly: opts.monthly - entry.month.count } };
      }
      if (entry.day.count >= opts.daily) return { ok: false, reason: 'budget', resetsAt: nextMidnightUtc(now).toISOString() };
      if (entry.month.count >= opts.monthly) return { ok: false, reason: 'budget', resetsAt: nextMonthUtc(now).toISOString() };
      entry.day.count += 1;
      entry.month.count += 1;
      deploymentCalls += 1;
      if (turnId !== undefined) entry.turn = { id: turnId, startedAt: now.getTime(), calls: 1 };
      else delete entry.turn;
      return { ok: true, remaining: { daily: opts.daily - entry.day.count, monthly: opts.monthly - entry.month.count } };
    },
    takeStatement(installId, fingerprint) {
      const now = opts.clock();
      const nowMs = now.getTime();
      prune(now);
      endStatements(nowMs);
      if (deploymentCalls >= opts.deployment) return { ok: false, reason: 'deployment-ceiling' };
      const entry = current(installId, now);
      const files = statements.get(installId) ?? new Map<string, StatementSession>();
      const session = files.get(fingerprint);
      if (session) {
        if (session.calls >= MAX_STATEMENT_CALLS) return { ok: false, reason: 'statement-calls' };
        session.calls += 1;
        session.lastAt = nowMs;
      } else {
        if (files.size >= MAX_OPEN_STATEMENTS) return { ok: false, reason: 'statement-files' };
        if (entry.day.count >= opts.daily) return { ok: false, reason: 'budget', resetsAt: nextMidnightUtc(now).toISOString() };
        if (entry.month.count >= opts.monthly) return { ok: false, reason: 'budget', resetsAt: nextMonthUtc(now).toISOString() };
        entry.day.count += 1;
        entry.month.count += 1;
        files.set(fingerprint, { lastAt: nowMs, calls: 1 });
        statements.set(installId, files);
      }
      deploymentCalls += 1;
      return { ok: true, remaining: { daily: opts.daily - entry.day.count, monthly: opts.monthly - entry.month.count } };
    },
    peek(installId) {
      const now = opts.clock();
      const entry = entries.get(installId);
      if (!entry || entry.month.key !== monthKey(now)) return { daily: 0, monthly: 0 };
      return { daily: entry.day.key === dayKey(now) ? entry.day.count : 0, monthly: entry.month.count };
    },
    deploymentCount: () => deploymentCalls,
    size: () => entries.size,
  };
}
