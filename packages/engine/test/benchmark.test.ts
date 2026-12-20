// Decision 77, issue 4: the 4% rule as a benchmark beside the plan. It reads the plan's projection and Monte Carlo
// draws and changes neither; the FIRE number is 25 times the first retirement year's spending in today's dollars;
// the rule's paths use the plan's own draws; a retirement past 30 years also shows 3.5% and the caveat.

import { describe, expect, it } from 'vitest';
import { CONTRACT_HOUSEHOLDS, fourPercentBenchmark, LONG_RULE_RATE_PCT, retirementYear, runMonteCarlo, runProjection, yearSpending, type Plan } from '../src/index.js';
import { shippedPacks } from './fixtures/shipped.js';

const packs = shippedPacks('2026-11-07');
const startYear = 2026;
const mc = (plan: Plan) => runMonteCarlo(plan, packs, { band: 'expected', paths: 60, seed: 7, startYear });
function bench(plan: Plan) {
  const proj = runProjection(plan, packs, { band: 'expected', startYear });
  return { proj, b: fourPercentBenchmark(plan, proj, { band: 'expected', seed: 7, paths: 60, planSuccessRatePct: mc(plan).successRatePct }) };
}

describe('4% benchmark (Decision 77)', () => {
  for (const h of CONTRACT_HOUSEHOLDS) {
    it(`${h.id}: the FIRE number is 25 times first-retirement-year spending, today's dollars, and the plan is untouched`, () => {
      const plan = h.plan();
      const before = JSON.stringify(plan);
      const planMc = mc(plan);
      const { proj, b } = bench(plan);
      expect(JSON.stringify(plan)).toBe(before);
      expect(mc(plan)).toEqual(planMc);
      expect(b).not.toBeNull();
      const row = proj.years.find((y) => y.year === retirementYear(plan, startYear))!;
      expect(b!.firstYearSpendingToday).toBeCloseTo(yearSpending(row) / row.deflator, 6);
      expect(b!.fireNumberToday).toBeCloseTo(25 * b!.firstYearSpendingToday, 6);
      expect(b!.savingsAtRetirementToday).toBeCloseTo(row.liquidStart / row.deflator, 6);
      expect(b!.rates[0]!.withdrawalToday).toBeCloseTo(b!.savingsAtRetirementToday * 0.04, 6);
      expect(b!.planSuccessRatePct).toBe(planMc.successRatePct);
      expect(b!.byYear[0]!.year).toBe(b!.retirementYear);
      expect(b!.byYear.at(-1)!.year).toBe(proj.endYear);
      for (const r of b!.rates) expect(r.successRatePct).toBeGreaterThanOrEqual(0);
      expect(b!.byYear.every((x) => x.planToday >= 0)).toBe(true);
      if (b!.horizonYears > 30) {
        expect(b!.rates.map((r) => r.ratePct)).toEqual([4, LONG_RULE_RATE_PCT]);
        expect(b!.caveat).toContain(`${b!.horizonYears} years`);
        // a lower rate never lasts on fewer paths than 4% on the same draws
        expect(b!.rates[1]!.successRatePct).toBeGreaterThanOrEqual(b!.rates[0]!.successRatePct);
      } else {
        expect(b!.rates).toHaveLength(1);
        expect(b!.caveat).toBeNull();
      }
    });
  }

  it('the same seed gives the same benchmark; another seed gives other draws', () => {
    const plan = CONTRACT_HOUSEHOLDS.find((h) => h.id === 'early-retiree')!.plan();
    const proj = runProjection(plan, packs, { band: 'expected', startYear });
    const a = fourPercentBenchmark(plan, proj, { band: 'expected', seed: 7, paths: 200, planSuccessRatePct: 0 })!;
    expect(fourPercentBenchmark(plan, proj, { band: 'expected', seed: 7, paths: 200, planSuccessRatePct: 0 })).toEqual(a);
    expect(a.horizonYears).toBeGreaterThan(30);
    const b = fourPercentBenchmark(plan, proj, { band: 'expected', seed: 8, paths: 200, planSuccessRatePct: 0 })!;
    expect(b.rates.map((r) => r.successRatePct)).not.toEqual(a.rates.map((r) => r.successRatePct));
  });
});

describe('4% reference line (Decision 81)', () => {
  it('starts at retirement, draws 4% of savings then, and swaps only savings in net worth and money in', async () => {
    const { CONTRACT_HOUSEHOLDS, buildReport, fourPercentReference, runProjection } = await import('../src/index.js');
    const { shippedPacks } = await import('./fixtures/shipped.js');
    const plan = CONTRACT_HOUSEHOLDS.find((h) => h.id === 'conversion-window')!.plan();
    const proj = runProjection(plan, shippedPacks('2026-11-07'), { band: 'expected', startYear: 2026 });
    const report = buildReport(plan, proj, 'general');
    const ref = fourPercentReference(plan, proj, report, 'expected')!;
    expect(ref.byYear.map((y) => y.year)).toEqual(report.years);
    const k = report.years.indexOf(ref.retirementYear);
    const row = proj.years[k]!;
    expect(ref.byYear[k - 1]!.netWorthToday).toBeNull();
    expect(ref.byYear[k]!.drawToday!).toBeCloseTo((0.04 * row.liquidStart) / row.deflator, 2);
    expect(ref.firstDrawToday).toBeCloseTo(ref.byYear[k]!.drawToday!, 6);
    // the draw holds in today's dollars while savings last
    expect(ref.byYear[k + 5]!.drawToday!).toBeCloseTo(ref.firstDrawToday, 2);
    const y = proj.years[k + 3]!;
    const r = ref.byYear[k + 3]!;
    expect(r.netWorthToday! - r.savingsToday!).toBeCloseTo((y.netWorthEnd - y.liquidEnd) / y.deflator, 2);
    const flow = report.flows.byYear[k + 3]!;
    const fromSavings = flow.sources.find((p) => p.key === 'fromSavings')!.value;
    expect(r.cashInToday! - r.drawToday!).toBeCloseTo(flow.total - fromSavings, 2);
  });
});
