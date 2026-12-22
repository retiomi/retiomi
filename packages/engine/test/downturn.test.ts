// Decision 80: market downturns. Ordinary years earn the band mean, so a scenario differs from the plan only from its
// bad years on; a crash at retirement costs more than the same crash ten years later; guardrails cut optional spending
// and keep more savings; a plan already on guardrails gets no second run.

import { describe, expect, it } from 'vitest';
import { CONTRACT_HOUSEHOLDS, exploreDownturns, lifetimeFigures, runProjection, withGuardrails, type Plan } from '../src/index.js';
import { shippedPacks } from './fixtures/shipped.js';
import { withTypedCare } from './fixtures/household.js';

const packs = shippedPacks('2026-11-07');
const startYear = 2026;
const plan = (id: string): Plan => withTypedCare(CONTRACT_HOUSEHOLDS.find((h) => h.id === id)!.plan());
const explore = (p: Plan) => exploreDownturns(p, packs, { band: 'expected', startYear })!;

describe('market downturns (Decision 80)', () => {
  it('the plan line is the plan as projected, and every scenario matches it before its first bad year', () => {
    const p = plan('conversion-window');
    const x = explore(p);
    const own = lifetimeFigures(runProjection(p, packs, { band: 'expected', startYear }));
    expect(x.plan.netWorthEndToday).toBeCloseTo(own.netWorth.today, 2);
    expect(x.scenarios.length).toBeGreaterThanOrEqual(3);
    for (const s of x.scenarios) {
      const first = x.years.indexOf(s.shockYears[0]!);
      for (let i = 0; i < first; i++) expect(s.plan.netWorthToday[i]).toBeCloseTo(x.plan.netWorthToday[i]!, 2);
      expect(s.plan.netWorthToday[first]!).toBeLessThan(x.plan.netWorthToday[first]!);
      expect(s.plan.netWorthEndVsPlanToday).toBeLessThan(0);
      for (const r of s.returns) expect(r.worstPct).toBeLessThan(r.meanPct);
    }
  });

  it('a crash at retirement costs more by the end than the same crash ten years in', () => {
    const x = explore(plan('conversion-window'));
    const early = x.scenarios.find((s) => s.id === 'crash-at-retirement')!;
    const later = x.scenarios.find((s) => s.id === 'crash-later')!;
    expect(early.shockYears[0]).toBe(x.retirementYear);
    expect(later.shockYears[0]).toBe(x.retirementYear + 10);
    expect(early.plan.netWorthEndToday).toBeLessThan(later.plan.netWorthEndToday);
  });

  it('guardrails answer a downturn by cutting optional spending', () => {
    const p = plan('spend-to-zero');
    p.accounts = p.accounts.map((a) => ({ ...a, balance: a.balance * 0.5 }));
    const x = explore(p);
    expect(x.usesGuardrails).toBe(false);
    const s = x.scenarios.find((q) => q.id === 'crash-at-retirement')!;
    expect(s.guardrails).not.toBeNull();
    expect(s.guardrails!.yearsCut).toBeGreaterThan(0);
    expect(s.guardrails!.lowestOptionalPct).toBeLessThan(100);
    expect(s.guardrails!.spendingToday).toBeLessThan(s.plan.spendingToday);
    expect(s.guardrails!.savingsToday.at(-1)!).toBeGreaterThanOrEqual(s.plan.savingsToday.at(-1)! - 1);
  });

  it('on a plan with room to spare, guardrails alone never cut to the floor, and a crash at retirement makes them cut more', () => {
    // Regression: guardrails read account withdrawals, so a first year paid from cash set a near-zero starting rate and
    // every later year was cut to the floor. They now read what savings had to cover (planDraw).
    // Since payroll tax (Decision 101) the household leaves work with less cash, pays 2035 by selling brokerage shares,
    // and the gains carry its income over the marketplace credit cliff (premiums $8k -> $54k): a real spike the
    // guardrails answer with a few 10% cuts. The regression was every year cut to the floor; that must not come back.
    const x = explore(plan('conversion-window'));
    expect(x.guardrailsPlan!.yearsCut).toBeLessThanOrEqual(5);
    expect(x.guardrailsPlan!.lowestOptionalPct).toBeGreaterThanOrEqual(90);
    const s = x.scenarios.find((q) => q.id === 'crash-at-retirement')!;
    expect(s.guardrails!.yearsCut).toBeGreaterThan(0);
    expect(s.guardrails!.yearsCut).toBeLessThan(20);
  });

  it('a plan already on guardrails gets no second run, and its downturn runs use them', () => {
    const p = withGuardrails(plan('spend-to-zero'));
    const x = explore(p);
    expect(x.usesGuardrails).toBe(true);
    expect(x.guardrailsPlan).toBeNull();
    for (const s of x.scenarios) expect(s.guardrails).toBeNull();
  });

  it('nothing in the plan changes', () => {
    const p = plan('conversion-window');
    const before = JSON.stringify(p);
    explore(p);
    expect(JSON.stringify(p)).toBe(before);
  });
});
