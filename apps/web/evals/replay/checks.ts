// The replay suite's scoring (issue 37): expectations on the plan a replayed conversation leaves, and the guards that
// fail a run on the symptoms of issues 34 to 36, and the check that keeps its output out of the repository. The suite
// and the unit tests share them.

import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Plan } from '@planner/engine';
import { planSections } from '../../src/plan/sections.js';

export type ExpectationKind = 'value' | 'count' | 'sum' | 'bound' | 'present' | 'figure';

/** One thing the household said, as a check on the plan. A path segment ending `[]` takes every entry of a list and
 *  `*` every value of a map (an entry without the field adds nothing, so `present` holds when any entry has it: pair
 *  it with a `count` on the list to require one per entry); `where` keeps only the entries of the first list whose fields match (a case-insensitive
 *  pattern). `value` needs every value found to equal `expected` (numbers within `tolerance`), or one of them with
 *  `any`; `count` and `sum` compare the number of values and their total; `bound` needs each within `min`..`max`, widened by `tolerance`. */
export interface Expectation {
  id: string;
  path?: string;
  kind?: ExpectationKind;
  where?: Record<string, string>;
  expected?: unknown;
  any?: boolean;
  tolerance?: number;
  min?: number;
  max?: number;
  /** For `figure` (issue 207): the plan panel's row whose figure must show money, never "$0" or "None yet". */
  row?: 'income' | 'expenses';
  /** Passes when any one of these passes: a fact the plan can hold in more than one place. */
  anyOf?: Expectation[];
}

export interface CheckResult {
  id: string;
  pass: boolean;
  reason: string;
}

export function collect(root: unknown, path: string, where?: Record<string, string>): unknown[] {
  let values: unknown[] = [root];
  let filtered = false;
  for (const segment of path.split('.')) {
    const all = segment.endsWith('[]');
    const key = all ? segment.slice(0, -2) : segment;
    const next: unknown[] = [];
    for (const v of values) {
      if (v === null || typeof v !== 'object') continue;
      if (key === '*') {
        next.push(...Object.values(v as Record<string, unknown>));
        continue;
      }
      const child = (v as Record<string, unknown>)[key];
      if (!all) {
        if (child !== undefined) next.push(child);
        continue;
      }
      if (!Array.isArray(child)) continue;
      next.push(...(where && !filtered ? child.filter((e) => matches(e, where)) : child));
    }
    if (all) filtered = true;
    values = next;
  }
  return values;
}

function matches(entry: unknown, where: Record<string, string>): boolean {
  if (entry === null || typeof entry !== 'object') return false;
  return Object.entries(where).every(([k, pattern]) => new RegExp(pattern, 'i').test(String((entry as Record<string, unknown>)[k] ?? '')));
}

function near(a: unknown, b: unknown, tolerance: number): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tolerance;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** What the plan panel's row shows for `plan` on `today`, read through the panel's own figure functions (issue 202). */
function rowFigure(plan: unknown, row: 'income' | 'expenses', today: { year: number; month: number }): string | null {
  return planSections(plan as Plan, today).find((s) => s.id === row)?.figure ?? null;
}

export function checkExpectation(plan: unknown, e: Expectation, ctx: { today?: { year: number; month: number } } = {}): CheckResult {
  if (e.kind === 'figure') {
    const row = e.row ?? 'expenses';
    const today = ctx.today ?? { year: new Date().getFullYear(), month: new Date().getMonth() + 1 };
    const figure = rowFigure(plan, row, today);
    // the reason names the row and whether it was empty, never the household's amounts
    if (figure === null) return { id: e.id, pass: false, reason: `${row} row: not on the panel` };
    if (/^\$0(?![\d.,])/.test(figure) || figure === 'None yet') return { id: e.id, pass: false, reason: `${row} row reads ${figure.startsWith('$0') ? '$0' : 'None yet'}` };
    return { id: e.id, pass: true, reason: `${row} row: shows money` };
  }
  if (e.anyOf) {
    const results = e.anyOf.map((x) => checkExpectation(plan, x, ctx));
    const hit = results.find((r) => r.pass);
    return hit ? { id: e.id, pass: true, reason: hit.reason } : { id: e.id, pass: false, reason: results.map((r) => r.reason).join(' or ') };
  }
  const path = e.path ?? '';
  const values = collect(plan, path, e.where);
  const t = e.tolerance ?? 0;
  const numbers = values.filter((v): v is number => typeof v === 'number');
  const fail = (why: string): CheckResult => ({ id: e.id, pass: false, reason: `${path}: ${why}` });
  const ok: CheckResult = { id: e.id, pass: true, reason: `${path}: met` };
  switch (e.kind ?? 'present') {
    case 'present':
      return values.length > 0 && values.every((v) => v !== null) ? ok : fail('nothing there');
    case 'count':
      return near(values.length, e.expected, t) ? ok : fail(`${values.length} found, expected ${String(e.expected)}`);
    case 'sum': {
      const total = numbers.reduce((s, n) => s + n, 0);
      return numbers.length > 0 && near(total, e.expected, t) ? ok : fail(`sum ${total}, expected ${String(e.expected)}`);
    }
    case 'bound': {
      const out = numbers.filter((n) => (e.min !== undefined && n < e.min - t) || (e.max !== undefined && n > e.max + t));
      return numbers.length > 0 && out.length === 0 ? ok : fail(numbers.length === 0 ? 'no numbers found' : `${out.join(', ')} outside ${e.min ?? ''}..${e.max ?? ''}`);
    }
    case 'value': {
      const hits = values.filter((v) => near(v, e.expected, t)).length;
      const pass = values.length > 0 && (e.any ? hits > 0 : hits === values.length);
      return pass ? ok : fail(`${values.length === 0 ? 'nothing there' : `${hits} of ${values.length} equal`}, expected ${JSON.stringify(e.expected)}`);
    }
  }
}

/** What a run saw, for the guards: each card line as the household reads it, any engine error after an acceptance,
 *  and any failed turn. */
export interface RunEvents {
  cardLines: { path: string; text: string }[];
  engineErrors: string[];
  turnFailures: string[];
}

/** The symptoms of issues 34 (a card line in JSON), 36 (the plan stops running) and 35 (a failed turn). The reasons
 *  name paths and error kinds, never the household's values. */
export function guardFailures(events: RunEvents): string[] {
  const out: string[] = [];
  for (const line of events.cardLines) if (/^\s*[[{]/.test(line.text)) out.push(`a card line reads as JSON at ${line.path}`);
  for (const e of events.engineErrors) out.push(`the projection failed after an acceptance: ${e}`);
  for (const f of events.turnFailures) out.push(`a turn failed: ${f}`);
  return out;
}

/** The record and the dump hold a run of a real household: the output path, symlinks resolved, must sit outside the
 *  repository `repo` (a real path). Returns the resolved path, or throws naming it. */
export function outsideRepository(path: string, repo: string): string {
  // one boundary check for every file the suite writes (issue 207): the path is resolved through its existing
  // ancestors and any symlink, and a dangling symlink is refused, so no link outside can land a file inside the tree
  const target = realTarget(path);
  if (insideRepo(target, repo)) throw new Error(`PLANNER_REPLAY_OUT is inside the repository (${target}): name a path outside it`);
  return target;
}

/** Writes a replay record to `<dir>/records/<commit>.json`, outside the repository, with the commit it ran on, and
 *  returns the path (issue 207). The release reads it by the tag's commit. */
export function writeReplayRecord(dir: string, commit: string, body: Record<string, unknown>, repo: string): string {
  // resolve the path through its existing ancestors, symlinks included, and refuse a dangling one, all before anything is
  // created: an outside symlink must never land the record, or a folder, inside the repository
  const target = outsideRepository(join(dir, 'records', `${commit}.json`), repo);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify({ commit, ...body }, null, 2) + '\n');
  return target;
}

function lexists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function insideRepo(target: string, repo: string): boolean {
  const rel = relative(repo, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** `path` with its deepest existing ancestor resolved (symlinks followed) and the missing rest appended; a dangling
 *  symlink anywhere on it is refused. */
function realTarget(path: string): string {
  let cur = resolve(path);
  const rest: string[] = [];
  while (!lexists(cur)) {
    rest.unshift(basename(cur));
    cur = dirname(cur);
  }
  let real: string;
  try {
    real = realpathSync(cur);
  } catch {
    throw new Error(`the replay record path runs through a dangling symlink (${cur}): remove it`);
  }
  return rest.length ? join(real, ...rest) : real;
}

/** The commit a replay ran on, for its per-commit record (issue 207). A tree with uncommitted changes to tracked files
 *  ran code no commit names, so it is refused rather than filed under HEAD; untracked files do not count. */
export function recordCommit(repo: string): string {
  const dirty = execFileSync('git', ['-C', repo, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim();
  if (dirty !== '') throw new Error('the tree has uncommitted changes to tracked files: commit them, or run on a clean checkout, before the replay record is filed');
  return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

/** A run's guard lines reduced to a fixed kind for each shape guardFailures writes (a card line in JSON, a projection
 *  failure, at the end or after an acceptance, with its error name, a failed turn with its failure kind), so the record
 *  holds no message text that could quote the household; a line of any other shape is recorded as "other" (issue 207). */
export function guardKinds(guards: readonly string[]): string[] {
  return guards.map((g) => {
    if (g.startsWith('a card line reads as JSON')) return 'card-line-json';
    const m = /^(the projection failed after an acceptance|a turn failed): (at the end, )?([A-Za-z][\w-]*)/.exec(g);
    if (m) return `${m[1] === 'a turn failed' ? 'turn-failed' : m[2] ? 'projection-failed-at-end' : 'projection-failed'}: ${m[3]}`;
    // a guard of a shape this does not know is recorded by its existence only, never its text
    return 'other';
  });
}
