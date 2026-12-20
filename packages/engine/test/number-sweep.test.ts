// Issue 140: every number in every contract household, broken one at a time, is either refused with a PlanError or
// projects cleanly. The hand-written list in missing-numbers.test.ts missed fields in three review rounds (PR #137);
// this walks the plan's shape instead, so a number added later is covered without a new line here.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { CONTRACT_HOUSEHOLDS, PlanError, ReturnProfileError, runProjection, type Plan } from '../src/index.js';

const packs = shippedPacks('2026-11-12');
const ABSENT = Symbol('absent');
const BROKEN: readonly unknown[] = [null, ABSENT, Number.NaN, '5'];

/** Every path (keys and array indexes) to a number in `v`. */
function numberPaths(v: unknown, at: (string | number)[] = []): (string | number)[][] {
  if (typeof v === 'number') return [at];
  if (Array.isArray(v)) return v.flatMap((x, i) => numberPaths(x, [...at, i]));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => numberPaths(x, [...at, k]));
  return [];
}

function withValue(plan: Plan, path: (string | number)[], value: unknown): Plan {
  const p = structuredClone(plan) as unknown as Record<string | number, unknown>;
  let cur = p;
  for (const k of path.slice(0, -1)) cur = cur[k] as Record<string | number, unknown>;
  const last = path[path.length - 1]!;
  if (value === ABSENT) delete cur[last];
  else cur[last] = value;
  return p as unknown as Plan;
}

/** Every number in `v`, with where it sits. */
function headlineNumbers(v: unknown, at = 'headline'): [string, number][] {
  if (typeof v === 'number') return [[at, v]];
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => headlineNumbers(x, `${at}.${k}`));
  return [];
}

/** Why the case failed, or null when it passed. */
function fault(plan: Plan): string | null {
  let proj;
  try {
    proj = runProjection(plan, packs, { band: 'expected', startYear: 2026, lean: true });
  } catch (e) {
    // the engine's two named refusals: each names the field it refused
    return e instanceof PlanError || e instanceof ReturnProfileError ? null : `threw ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
  }
  // the headline and every year's row: the rows are the year table the household reads (#135 was NaN tax in every year)
  const bad = [...headlineNumbers(proj.headline), ...proj.years.flatMap((y) => headlineNumbers(y, `years.${y.year}`))].filter(([, n]) => !Number.isFinite(n));
  if (bad.length > 0) return `${bad[0]![0]} is ${bad[0]![1]}`;
  const nan = [...proj.warnings].find((w) => w.includes('NaN'));
  return nan ? `warning: ${nan}` : null;
}

/** Faults already filed, each with its issue: the path and the exact error the issue names, so any other fault on
 *  the same path (a NaN figure, a NaN warning, another error) still fails. Remove a line when its issue is fixed; the
 *  test fails once a listed fault no longer happens, so the list cannot go stale. */
const KNOWN: readonly { path: RegExp; fault: RegExp; issue: string }[] = [];
const unlisted = (faults: string[]) => faults.filter((f) => !KNOWN.some((k) => k.fault.test(f)));

const label = (v: unknown) => (v === ABSENT ? 'absent' : typeof v === 'string' ? `'${v}'` : String(v));

describe('every number in a contract household, broken, is refused or projects cleanly (issue 140)', () => {
  for (const h of CONTRACT_HOUSEHOLDS) {
    it(h.id, () => {
      const plan = h.plan();
      const paths = numberPaths(plan);
      expect(paths.length, 'numbers found').toBeGreaterThan(20);
      const faults: string[] = [];
      for (const path of paths) {
        for (const value of BROKEN) {
          const f = fault(withValue(plan, path, value));
          if (f) faults.push(`${path.join('.')} = ${label(value)}: ${f}`);
        }
      }
      expect(unlisted(faults)).toEqual([]);
      for (const k of KNOWN) {
        if (paths.some((p) => k.path.test(p.join('.')))) expect(faults.some((f) => k.fault.test(f)), `${k.issue} is fixed for ${h.id}: remove its line from KNOWN`).toBe(true);
      }
    }, 60_000);
  }
});
