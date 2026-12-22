// Decisions 70 and 83: spend down to a floor by an age. Savings reach the floor at the end of the target year; the
// extra is level in today's dollars; the policy never cuts below the budget; after the target year the budget runs as
// written; the checks say when the plan cannot fund it, the person is missing or the age falls outside the plan.

import { describe, expect, it } from 'vitest';
import { CONTRACT_HOUSEHOLDS, DEFAULT_SPEND_DOWN_GUARDRAIL, exploreDownturns, withGuardrails, exploreSpendDown, runMonteCarlo, runProjection, spendDownExtra, strategyChecks, withSpendDown, type Plan } from '../src/index.js';
import { shippedPacks } from './fixtures/shipped.js';
import { withTypedCare } from './fixtures/household.js';

const packs = shippedPacks('2026-11-07');
const startYear = 2026;
const plan = (id: string): Plan => withTypedCare(CONTRACT_HOUSEHOLDS.find((h) => h.id === id)!.plan());
const run = (p: Plan) => runProjection(p, packs, { band: 'expected', startYear });
const target = (p: Plan, age: number, floorToday: number) => ({ personId: p.household.people[0]!.id, age, floorToday });

describe('spendDownExtra', () => {
  it('spreads what is above the floor and the draws evenly, rising with inflation', () => {
    expect(spendDownExtra(100, 0, [0, 0], 0, 0)).toBeCloseTo(50, 9);
    expect(spendDownExtra(100, 20, [10, 10], 0, 0)).toBeCloseTo(30, 9);
    // savings that only fund the floor and the draws leave nothing extra
    expect(spendDownExtra(10 / 1.05 ** 0.5 + 50 / 1.05, 50, [10], 5, 2)).toBeCloseTo(0, 9);
    expect(spendDownExtra(0, 0, [10], 5, 2)).toBeLessThan(0);
  });
});

describe('spend down to a floor by an age (Decision 83)', () => {
  it('savings reach the floor at the end of the target year, and the extra is level in today\'s dollars', () => {
    const p = plan('early-retiree');
    const sd = withSpendDown(p, target(p, 80, 100_000));
    const proj = run(sd);
    const T = p.household.people[0]!.birth.year + 80;
    const row = proj.years.find((y) => y.year === T)!;
    expect(Math.abs(row.liquidEnd / row.deflator - 100_000)).toBeLessThan(2_000);
    const extras = proj.years.filter((y) => y.year < T - 6 && y.strategy?.spendDown).map((y) => y.strategy!.spendDown!.extraToday);
    expect(extras.length).toBeGreaterThan(20);
    expect(Math.max(...extras) / Math.min(...extras)).toBeLessThan(1.05);
    expect(strategyChecks(sd, proj).every((c) => c.passed)).toBe(true);
    // the budget as written leaves far more at that age
    const base = run(p).years.find((y) => y.year === T)!;
    expect(base.liquidEnd / base.deflator).toBeGreaterThan(1_000_000);
  });

  it('a floor of zero reached in the target year passes', () => {
    const p = plan('spend-to-zero');
    const sd = withSpendDown(p, target(p, 85, 0));
    expect(strategyChecks(sd, run(sd)).every((c) => c.passed)).toBe(true);
  });

  it('never spends below the budget: a plan that cannot fund it runs as written and fails its check', () => {
    const p = plan('claiming-ages');
    const sd = withSpendDown(p, target(p, 85, 0));
    const a = run(p);
    const b = run(sd);
    expect(b.years.every((y) => (y.strategy?.optionalSpendingPct ?? 100) === 100)).toBe(true);
    expect(b.years.at(-1)!.netWorthEnd).toBeCloseTo(a.years.at(-1)!.netWorthEnd, 2);
    const floor = strategyChecks(sd, b).find((c) => c.check.startsWith('Savings are at the floor'))!;
    expect(floor.passed).toBe(false);
    expect(floor.detail).toMatch(/already draws savings below the floor/);
  });

  it('after the target year the budget runs as written', () => {
    const p = plan('early-retiree');
    const proj = run(withSpendDown(p, target(p, 70, 500_000)));
    const T = p.household.people[0]!.birth.year + 70;
    expect(proj.years.find((y) => y.year === T)!.strategy!.optionalSpendingPct).toBeGreaterThan(100);
    for (const y of proj.years.filter((r) => r.year > T)) expect(y.strategy!.optionalSpendingPct).toBe(100);
  });

  it('checks name a missing person and an age past the end of the plan', () => {
    const p = plan('early-retiree');
    const gone = withSpendDown(p, { personId: 'nobody', age: 80, floorToday: 0 });
    expect(strategyChecks(gone, run(gone)).find((c) => c.check.startsWith('The target'))!.detail).toBe('The person is not in the plan');
    const late = withSpendDown(p, target(p, 120, 0));
    expect(strategyChecks(late, run(late)).find((c) => c.check.startsWith('The target'))!.detail).toMatch(/after the plan ends/);
  });

  it('runs on Monte Carlo paths, the same seed giving the same share', () => {
    const p = plan('early-retiree');
    const sd = withSpendDown(p, target(p, 80, 100_000));
    const a = runMonteCarlo(sd, packs, { band: 'expected', paths: 40, seed: 7, startYear });
    const b = runMonteCarlo(sd, packs, { band: 'expected', paths: 40, seed: 7, startYear });
    expect(a.successRatePct).toBe(b.successRatePct);
    expect(a.successRatePct).toBeLessThanOrEqual(runMonteCarlo(p, packs, { band: 'expected', paths: 40, seed: 7, startYear }).successRatePct);
  });

  it('the exploration sets the plan beside the spend-down and hands back the strategy for a card', () => {
    const p = plan('sell-the-home');
    const x = exploreSpendDown(p, packs, target(p, 90, 500_000), { band: 'expected', startYear, paths: 40, seed: 1 })!;
    expect(x.targetYear).toBe(p.household.people[0]!.birth.year + 90);
    expect(x.firstExtraToday).toBeGreaterThan(0);
    expect(x.lifetimeSpendingVsPlanToday).toBeGreaterThan(0);
    expect(x.netWorthEndVsPlanToday).toBeLessThan(0);
    expect(Math.abs(x.spendDown.savingsAtTargetToday - 500_000)).toBeLessThan(5_000);
    expect(x.passes).toBe(true);
    expect(x.strategy.spending![0]!.policy).toEqual({ kind: 'target', personId: p.household.people[0]!.id, age: 90, floorToday: 500_000 });
    expect(exploreSpendDown(p, packs, { personId: 'nobody', age: 90, floorToday: 0 }, { band: 'expected', startYear, paths: 10, seed: 1 })).toBeNull();
  });
});

describe('spend down with a guardrail (Decision 85)', () => {
  const guard = { ...DEFAULT_SPEND_DOWN_GUARDRAIL };

  it('a plan with money to spare never cuts: the guardrail changes nothing to the cent', () => {
    const p = plan('spend-to-zero');
    const a = run(withSpendDown(p, target(p, 85, 0)));
    const b = run(withSpendDown(p, { ...target(p, 85, 0), guardrail: guard }));
    expect(b.years.some((y) => y.strategy?.spendDown?.short)).toBe(false);
    expect(b.years.map((y) => y.netWorthEnd)).toEqual(a.years.map((y) => y.netWorthEnd));
    expect(b.years[1]!.strategy!.spending).toBe('Spend down by age 85, with guardrails');
  });

  it('a plan short of the budget and the floor by more than 5% cuts 10% a year, never below 70%, and steps back up', () => {
    const p = plan('claiming-ages');
    // 150,000: the household's coverage-gap year (Decision 92) costs it a full premium, and a 200,000 floor never recovers
    const sd = withSpendDown(p, { ...target(p, 85, 150_000), guardrail: guard });
    const proj = run(sd);
    const rows = proj.years.filter((y) => y.strategy?.spendDown);
    const short = rows.filter((y) => y.strategy!.spendDown!.short);
    expect(short.length).toBeGreaterThan(3);
    expect(short[0]!.strategy!.optionalSpendingPct).toBeCloseTo(90, 9);
    let prev = 100;
    let recovered = false;
    for (const y of rows) {
      const pct = y.strategy!.optionalSpendingPct;
      expect(pct).toBeGreaterThanOrEqual(70 - 1e-9);
      if (y.strategy!.spendDown!.short) expect(pct).toBeCloseTo(Math.max(70, Math.min(100, prev) * 0.9), 9);
      else if (prev < 100 - 1e-9) {
        // after a cut: one step up, or hold inside the trigger; never straight to an extra
        expect([Math.min(100, prev * 1.1), prev].some((v) => Math.abs(v - pct) < 1e-9)).toBe(true);
        expect(y.strategy!.spendDown!.extraToday).toBe(0);
        if (pct > prev) recovered = true;
      }
      prev = pct;
    }
    expect(recovered).toBe(true);
    // the cuts leave more in savings at the target than the same spend-down without them
    const plain = run(withSpendDown(p, target(p, 85, 150_000)));
    const T = p.household.people[0]!.birth.year + 85;
    expect(proj.years.find((y) => y.year === T)!.liquidEnd).toBeGreaterThan(plain.years.find((y) => y.year === T)!.liquidEnd);
    const check = strategyChecks(sd, proj).find((c) => c.check.startsWith('Optional spending is never cut below 70%'))!;
    expect(check.passed).toBe(false);
    expect(check.detail).toMatch(/lowest level was reached in \d{4}/);
  });

  it('on market paths the guardrail keeps savings lasting at least as often as the spend-down alone', () => {
    const p = plan('spend-to-zero');
    const t = target(p, 90, 400_000);
    const mc = (q: Plan) => runMonteCarlo(q, packs, { band: 'expected', paths: 120, seed: 3, startYear }).successRatePct;
    const plain = mc(withSpendDown(p, t));
    const guarded = mc(withSpendDown(p, { ...t, guardrail: guard }));
    expect(guarded).toBeGreaterThan(plain);
  });

  it('the downturn explorer adds the guardrail to a spend-down rather than replacing it', () => {
    const p = withSpendDown(plan('spend-to-zero'), target(plan('spend-to-zero'), 85, 0));
    const g = withGuardrails(p);
    expect(g.strategy!.spending).toHaveLength(1);
    expect(g.strategy!.spending![0]!.policy).toEqual({ ...p.strategy!.spending![0]!.policy, guardrail: guard });
    const x = exploreDownturns(g, packs, { band: "expected", startYear })!;
    expect(x.guardrailsPlan).toBeNull();
  });

  it('the exploration carries the guardrail into the strategy it hands back', () => {
    const p = plan('spend-to-zero');
    const x = exploreSpendDown(p, packs, { ...target(p, 85, 0), guardrail: guard }, { band: 'expected', startYear, paths: 20, seed: 1 })!;
    expect(x.strategy.spending![0]!.policy).toMatchObject({ kind: 'target', guardrail: guard });
  });
});
