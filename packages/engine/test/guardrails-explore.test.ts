// Decision 106 (criterion 67): guardrails set beside the plan. The figures come from one pure function of per-path
// rows, checked here on a hand-made set of four paths; the engine entry runs the plan and its counterpart on one draw of
// each path, and the counterpart is the right one of its four kinds.

import { describe, expect, it } from 'vitest';
import {
  CONTRACT_HOUSEHOLDS,
  createDraws,
  exploreGuardrails,
  guardrailCounterpart,
  guardrailFigures,
  hasGuardrails,
  runMonteCarlo,
  withGuardrails,
  withoutGuardrails,
  type GuardrailExploration,
  type GuardrailPath,
  type Plan,
} from '../src/index.js';
import { shippedPacks } from './fixtures/shipped.js';

const packs = shippedPacks('2026-11-07');
const startYear = 2026;
const plan = (id: string): Plan => CONTRACT_HOUSEHOLDS.find((h) => h.id === id)!.plan();
const options = { band: 'expected' as const, startYear, paths: 12, seed: 7 };
const pause = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

// The worked set: the plan runs 2029 to 2032 and retirement starts in 2030, so 2029 is the one year before retirement.
const R = 2030;
const path = (depletionYear: number | null, levels: number[], spending: number[], before = { optionalPct: 100, spendingToday: 100 }): GuardrailPath => ({
  depletionYear,
  years: [{ year: 2029, ...before }, ...levels.map((optionalPct, i) => ({ year: 2030 + i, optionalPct, spendingToday: spending[i]! }))],
});
const guarded = (): GuardrailPath[] => [
  path(null, [100, 100, 100], [100, 100, 100]), // A: no cut
  path(null, [100, 90, 90], [100, 95, 95]), // B: cut in two years
  path(null, [90, 81, 70], [95, 90, 85]), // C: cut to the floor
  path(2029, [100, 100, 100], [100, 100, 100]), // D: savings run out before retirement
];
const unguarded = (): GuardrailPath[] => [null, null, null, 2029].map((d) => path(d, [100, 100, 100], [100, 100, 100]));

describe('the figures, on the worked set of four paths', () => {
  it('every figure of the guarded plan equals the worked answer', () => {
    const f = guardrailFigures(guarded(), R);
    expect(f.successRatePct).toBe(75);
    expect(f.spendingByYear.map((y) => y.year)).toEqual([2030, 2031, 2032]);
    const y2031 = f.spendingByYear[1]!;
    expect(y2031.p10).toBeCloseTo(91.5, 9);
    expect(y2031.p50).toBeCloseTo(97.5, 9);
    expect(y2031.p90).toBeCloseTo(100, 9);
    expect(f.cutSharePct).toBe(50);
    expect(f.medianYearsCut).toBe(2);
    expect(f.medianFirstCutYear).toBe(2030);
    expect(f.medianLowestPct).toBe(80);
    expect(f.lowestPct).toBe(70);
    // A 300, B 290, C 270, D 300: the path whose savings ran out is counted like any other
    expect(f.lifetimeSpendingToday).toBe(295);
  });

  it('the year before retirement is in none of the spending and cut figures, and a path that runs short in it fails', () => {
    const paths = guarded();
    paths[1] = path(null, [100, 90, 90], [100, 95, 95], { optionalPct: 90, spendingToday: 5_000 });
    const f = guardrailFigures(paths, R);
    expect(f.spendingByYear.some((y) => y.year === 2029)).toBe(false);
    expect(f.medianYearsCut).toBe(2);
    expect(f.medianFirstCutYear).toBe(2030);
    expect(f.lifetimeSpendingToday).toBe(295);
    expect(f.successRatePct).toBe(75);
  });

  it('the lifetime difference is the counterpart less the plan, with its sign', () => {
    const g = guardrailFigures(guarded(), R).lifetimeSpendingToday;
    const u = guardrailFigures(unguarded(), R).lifetimeSpendingToday;
    expect(u).toBe(300);
    expect(g - u).toBe(-5);
    expect(u - g).toBe(5);
  });

  it('with no cut anywhere the four conditional figures are null, not zero', () => {
    const f = guardrailFigures(unguarded(), R);
    expect(f.cutSharePct).toBe(0);
    expect(f.medianYearsCut).toBeNull();
    expect(f.medianFirstCutYear).toBeNull();
    expect(f.medianLowestPct).toBeNull();
    expect(f.lowestPct).toBeNull();
    expect(f.successRatePct).toBe(75);
  });
});

/** A plan whose spending slot is an unguarded spend-down. */
function spendDown(id: string): Plan {
  const p = plan(id);
  const person = p.household.people[0]!;
  p.strategy = { ...(p.strategy ?? {}), spending: [{ id: 'spend-down', start: { kind: 'start' }, policy: { kind: 'target', personId: person.id, age: 90, floorToday: 100_000 } }] };
  return p;
}

const lowestLevel = (x: GuardrailExploration, side: 'plan' | 'other'): number => x[side]!.lowestPct ?? 100;

describe('the counterpart is the right one of its four kinds', () => {
  it('names each kind, and removing guardrails undoes adding them', () => {
    const none = plan('conversion-window');
    expect(guardrailCounterpart(none).kind).toBe('guardrailsAdded');
    expect(guardrailCounterpart(withGuardrails(none)).kind).toBe('guardrailsRemoved');
    const sd = spendDown('spend-to-zero');
    expect(guardrailCounterpart(sd).kind).toBe('spendDownGuardrailAdded');
    expect(guardrailCounterpart(withGuardrails(sd)).kind).toBe('spendDownGuardrailRemoved');
    // the counterpart of a guarded plan no longer uses guardrails, and a spend-down keeps its spend-down
    expect(hasGuardrails(withoutGuardrails(withGuardrails(none)).strategy)).toBe(false);
    expect(withoutGuardrails(withGuardrails(none)).strategy!.spending!.map((p) => p.policy.kind)).toEqual(['budget']);
    expect(withoutGuardrails(withGuardrails(sd)).strategy!.spending).toEqual(sd.strategy!.spending);
    expect(guardrailCounterpart(withGuardrails(sd)).plan.strategy!.spending![0]!.policy.kind).toBe('target');
  });

  it('a plan with no guardrails: the plan never has a year below 100%, the guarded counterpart never one below its floor', async () => {
    const p = plan('spend-to-zero');
    p.accounts = p.accounts.map((a) => ({ ...a, balance: a.balance * 0.5 }));
    const x = exploreGuardrails(p, packs, options);
    await pause();
    expect(x.reason).toBeNull();
    expect(x.counterpart).toBe('guardrailsAdded');
    expect(x.plan!.cutSharePct).toBe(0);
    expect(x.plan!.lowestPct).toBeNull();
    expect(x.other!.cutSharePct).toBeGreaterThan(0);
    expect(lowestLevel(x, 'other')).toBeGreaterThanOrEqual(70);
    expect(x.lifetimeDifferenceToday).toBe(x.other!.lifetimeSpendingToday - x.plan!.lifetimeSpendingToday);
  });

  it('a plan with guardrails: its counterpart is the budget as written and never has a year below 100%', async () => {
    const p = plan('spend-to-zero');
    p.accounts = p.accounts.map((a) => ({ ...a, balance: a.balance * 0.5 }));
    const x = exploreGuardrails(withGuardrails(p), packs, options);
    await pause();
    expect(x.counterpart).toBe('guardrailsRemoved');
    expect(x.other!.cutSharePct).toBe(0);
    expect(x.plan!.cutSharePct).toBeGreaterThan(0);
    expect(lowestLevel(x, 'plan')).toBeGreaterThanOrEqual(70);
  });

  it('a spend-down, unguarded and guarded: each is the other\'s counterpart and the spend-down is kept', async () => {
    const sd = spendDown('spend-to-zero');
    const a = exploreGuardrails(sd, packs, options);
    await pause();
    const b = exploreGuardrails(withGuardrails(sd), packs, options);
    await pause();
    expect(a.counterpart).toBe('spendDownGuardrailAdded');
    expect(b.counterpart).toBe('spendDownGuardrailRemoved');
    // the same two plans on the same draws, set the other way round
    expect(b.plan).toEqual(a.other);
    expect(b.other).toEqual(a.plan);
    expect(b.lifetimeDifferenceToday).toBeCloseTo(-a.lifetimeDifferenceToday!, 6);
    // the guarded spend-down never goes below its floor (100 less the default 30)
    expect(lowestLevel(a, 'other')).toBeGreaterThanOrEqual(70);
  });
});

describe('on the contract households', () => {
  it('both plans run on one draw of each path, and the plan\'s chance is the plan\'s own Monte Carlo chance', async () => {
    const p = plan('conversion-window');
    let drawn = 0;
    const counting: typeof createDraws = (pl, o) => {
      const d = createDraws(pl, o);
      return { yearlyReturnPct: d.yearlyReturnPct, drawPath: (n) => (drawn++, d.drawPath(n)) };
    };
    const o = { ...options, paths: 40 };
    const x = exploreGuardrails(p, packs, o, { createDraws: counting });
    await pause();
    expect(drawn).toBe(40);
    expect(x.paths).toBe(40);
    expect(x.chances!.planPct).toBe(runMonteCarlo(p, packs, o).successRatePct);
    expect(x.plan!.successRatePct).toBe(x.chances!.planPct);
    expect(x.other!.successRatePct).toBe(x.chances!.counterpartPct);
  });

  for (const h of CONTRACT_HOUSEHOLDS) {
    it(`${h.id}: the 10th percentile is never above the median, nor the median above the 90th`, async () => {
      const x = exploreGuardrails(h.plan(), packs, options);
      await pause();
      expect(x.reason).toBeNull();
      for (const side of [x.plan!, x.other!]) {
        expect(side.spendingByYear.length).toBe(x.endYear - x.retirementYear + 1);
        expect(side.spendingByYear[0]!.year).toBe(x.retirementYear);
        for (const y of side.spendingByYear) {
          expect(y.p10).toBeLessThanOrEqual(y.p50);
          expect(y.p50).toBeLessThanOrEqual(y.p90);
        }
      }
    });
  }

  it('a plan with no optional budget line returns the reason and no figures', () => {
    const p = plan('conversion-window');
    p.budget = p.budget.map((b) => ({ ...b, essential: true }));
    const x = exploreGuardrails(p, packs, options);
    expect(x.reason).toBe('noOptionalSpending');
    expect(x.counterpart).toBeNull();
    expect(x.chances).toBeNull();
    expect(x.plan).toBeNull();
    expect(x.other).toBeNull();
    expect(x.lifetimeDifferenceToday).toBeNull();
  });

  it('a plan in which nobody retires before it ends returns the two chances and that reason, and no other figure', async () => {
    const p = plan('conversion-window');
    const x0 = exploreGuardrails(p, packs, { ...options, paths: 2 });
    await pause();
    for (const person of p.household.people) person.retirement = { year: x0.endYear + 1, month: 1 };
    const x = exploreGuardrails(p, packs, options);
    await pause();
    expect(x.reason).toBe('noRetirementYears');
    expect(x.retirementYear).toBeGreaterThan(x.endYear);
    expect(x.chances).not.toBeNull();
    expect(x.chances!.planPct).toBe(runMonteCarlo(p, packs, options).successRatePct);
    expect(x.plan).toBeNull();
    expect(x.other).toBeNull();
    expect(x.lifetimeDifferenceToday).toBeNull();
  });

  it('a plan whose wealth is not a number is refused, as the plan\'s own Monte Carlo refuses it', () => {
    const p = plan('conversion-window');
    p.accounts = p.accounts.map((a) => ({ ...a, balance: Number.MAX_VALUE }));
    const o = { ...options, paths: 2 };
    expect(() => runMonteCarlo(p, packs, o)).toThrow(/not numbers/);
    expect(() => exploreGuardrails(p, packs, o)).toThrow(/not numbers/);
  });

  it('the report changes nothing in the plan', async () => {
    const p = plan('conversion-window');
    const before = JSON.stringify(p);
    exploreGuardrails(p, packs, { ...options, paths: 3 });
    await pause();
    expect(JSON.stringify(p)).toBe(before);
  });
});
