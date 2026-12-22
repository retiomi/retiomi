// Criterion 61 (engine half), Decision 102: the estate after tax is net worth at the end less the heirs' rate times
// the tax-deferred balances at the end, in future dollars, deflated as net worth is; the rate is 24 when absent,
// 0 to 50, and refused outside that naming the field. Monte Carlo reports it per path.

import { describe, expect, it } from 'vitest';
import { compareConversionSchedules, contractHousehold, createDraws, lifetimeFigures, longevityYear, PlanError, runMonteCarloDetailed, runProjection, toToday, type Plan, type Projection } from '../src/index.js';
import { shippedPacks } from './fixtures/shipped.js';
import { withTypedCare } from './fixtures/household.js';

const packs = shippedPacks('2026-11-12');
const startYear = 2026;
const household = (): Plan => withTypedCare(contractHousehold('conversion-window')!);
const withRate = (plan: Plan, rate: unknown): Plan => ({ ...plan, assumptions: { ...plan.assumptions, heirsTaxRatePct: rate as number } });
const run = (plan: Plan) => runProjection(plan, packs, { band: 'expected', startYear });

function endingTaxDeferred(plan: Plan, p: Projection): number {
  const last = p.years[p.years.length - 1]!;
  return plan.accounts.filter((a) => a.taxTreatment === 'taxDeferred').reduce((s, a) => s + (last.balancesEnd[a.id] ?? 0), 0);
}

describe('estate after tax (criterion 61, Decision 102)', () => {
  it('at the default rate: net worth less 24% of the ending tax-deferred balances, to the cent, in both dollars', () => {
    const plan = household();
    expect(plan.assumptions.heirsTaxRatePct).toBeUndefined();
    const p = run(plan);
    const deferred = endingTaxDeferred(plan, p);
    expect(deferred).toBeGreaterThan(0);
    const last = p.years[p.years.length - 1]!;
    expect(p.headline.heirsTaxRatePct).toBe(24);
    expect(p.headline.estateAfterTaxFuture).toBeCloseTo(p.headline.netWorthAtLongevityFuture - 0.24 * deferred, 2);
    expect(p.headline.estateAfterTaxToday).toBeCloseTo(toToday(p.headline.netWorthAtLongevityFuture - 0.24 * deferred, last.deflator), 2);
    expect(p.headline.estateAfterTaxToday).toBeLessThan(p.headline.netWorthAtLongevityToday);
  });

  it('at 0% it equals net worth; with no tax-deferred balance at the end it equals net worth at any rate', () => {
    const zero = run(withRate(household(), 0));
    expect(zero.headline.estateAfterTaxFuture).toBe(zero.headline.netWorthAtLongevityFuture);
    expect(zero.headline.estateAfterTaxToday).toBe(zero.headline.netWorthAtLongevityToday);

    const base = household();
    const noDeferred: Plan = withRate({ ...base, accounts: base.accounts.map((a) => (a.taxTreatment === 'taxDeferred' ? { ...a, taxTreatment: 'taxFree' as const } : a)), transfers: [] }, 40);
    const p = run(noDeferred);
    expect(endingTaxDeferred(noDeferred, p)).toBe(0);
    expect(p.headline.estateAfterTaxFuture).toBe(p.headline.netWorthAtLongevityFuture);
    expect(p.headline.estateAfterTaxToday).toBe(p.headline.netWorthAtLongevityToday);
  });

  it('50 is accepted; 51, -1 and a non-number are refused naming the field', () => {
    const fifty = run(withRate(household(), 50));
    expect(fifty.headline.heirsTaxRatePct).toBe(50);
    for (const bad of [51, -1, Number.NaN, '24', Infinity]) {
      expect(() => run(withRate(household(), bad))).toThrow(PlanError);
      expect(() => run(withRate(household(), bad))).toThrow(/assumptions\.heirsTaxRatePct/);
    }
  });

  it('a stored plan without the field reads 24 and its other figures are those of a plan set to 24', () => {
    const absent = run(household());
    const set = run(withRate(household(), 24));
    expect(absent.headline).toEqual(set.headline);
  });

  it('Monte Carlo: each path’s estate after tax is that path’s net worth less the rate times its ending tax-deferred balances', () => {
    const plan = withRate(household(), 30);
    const paths = 40;
    const seed = 11;
    const detail = runMonteCarloDetailed(plan, packs, { band: 'expected', paths, seed, startYear });
    expect(detail.estateAfterTaxToday).toHaveLength(paths);
    const draws = createDraws(plan, { band: 'expected', seed, startYear, endYear: longevityYear(plan) });
    for (let i = 0; i < paths; i++) {
      draws.drawPath(i);
      const p = runProjection(plan, packs, { band: 'expected', startYear, lean: true, yearlyReturnPct: draws.yearlyReturnPct });
      const last = p.years[p.years.length - 1]!;
      expect(detail.endingWealthToday[i]).toBeCloseTo(p.headline.netWorthAtLongevityToday, 2);
      expect(detail.estateAfterTaxToday[i]).toBeCloseTo(toToday(last.netWorthEnd - 0.3 * endingTaxDeferred(plan, p), last.deflator), 2);
    }
  });

  it('with the lived deflator differing, today’s estate after tax and net worth differ by the deflated heirs’ tax under each deflator', () => {
    const plan = household();
    const p = run(plan);
    const last = p.years[p.years.length - 1]!;
    expect(Math.abs(last.livedDeflator - last.deflator)).toBeGreaterThan(0.01);
    const f = lifetimeFigures(p);
    const tax = 0.24 * endingTaxDeferred(plan, p);
    expect(f.netWorth.future - f.estateAfterTax.future).toBeCloseTo(tax, 2);
    expect(f.netWorth.today - f.estateAfterTax.today).toBeCloseTo(toToday(tax, last.deflator), 2);
    expect(f.netWorth.todayLived - f.estateAfterTax.todayLived).toBeCloseTo(toToday(tax, last.livedDeflator), 2);
  });
});

it('the conversion comparison carries the estate after tax and ranks by it, which reorders the rows here', () => {
  const plan: Plan = { ...household(), transfers: [] };
  const c = compareConversionSchedules(plan, packs, { band: 'expected', startYear, fromYear: 2032, toYear: 2037 });
  expect(c.heirsTaxRatePct).toBe(24);
  const priced = c.rows.flatMap((r, i) => (r.priced ? [{ i, r }] : []));
  for (const { r } of priced) expect(r.delta.estateAfterTaxToday).toBeCloseTo(r.outcome.estateAfterTaxToday - c.baseline.estateAfterTaxToday, 6);
  const byAfter = [...priced].sort((a, b) => b.r.outcome.estateAfterTaxToday - a.r.outcome.estateAfterTaxToday || a.i - b.i).map((x) => x.i);
  const byBefore = [...priced].sort((a, b) => b.r.outcome.netWorthAtLongevityToday - a.r.outcome.netWorthAtLongevityToday || a.i - b.i).map((x) => x.i);
  expect(c.rankedByEstate).toEqual(byAfter);
  // converting more (the 12% bracket) leaves less before the heirs' tax but more after it
  expect(byAfter).not.toEqual(byBefore);
  expect(c.rows[c.rankedByEstate[0]!]!.bracketTopPct).toBe(12);
}, 60_000);

it('the rate check runs before any year, so a bad rate never yields a projection', () => {
  expect(() => run(withRate(household(), 60))).toThrow(PlanError);
});
