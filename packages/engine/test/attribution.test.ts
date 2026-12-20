// Criterion 25 (attribution identity to the cent over 44 years), 26 (sanity line), 27 (per-scenario rates).

import { describe, expect, it } from 'vitest';
import { identityClosing, runProjection, sanityLine, type Plan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();

describe('attribution identity (criterion 25)', () => {
  it('per-year and lifetime lines sum to closing net worth to the cent over 44 years; today = nominal - deflation', () => {
    const plan = fixtureHousehold();
    plan.household.people = plan.household.people.map((p) => ({ ...p, longevityAge: 98 }));
    plan.realEstate[0]!.plannedSale = { when: { year: 2045, month: 6 }, proceedsToAccountId: 'brokerage', sellingCostPct: 6 };
    plan.calendar.patterns = [{ id: 'later', fromYear: 2046, toYear: null, segments: [{ startMonth: 1, endMonth: 12, locationId: 'us/ca/cheaptown', housing: 'rent', rentPerMonth: 3_000 }] }];
    plan.transfers = [{ id: 'c1', kind: 'conversion', fromAccountId: 'ira-1', toAccountId: 'roth-1', amount: 200_000, when: { year: 2031, month: 1 } }];
    plan.oneTime = [{ id: 'car', label: 'car', amount: 60_000, when: { year: 2033, month: 4 }, category: 'transport' }];
    const p = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
    expect(p.endYear - p.startYear + 1).toBe(44);
    expect(p.attribution.byYear.length).toBe(44);
    for (const a of p.attribution.byYear) {
      expect(Math.abs(identityClosing(a) - a.closing), `year ${a.year}`).toBeLessThan(0.005);
      expect(Math.abs(a.closingToday - (a.closing - a.deflationToToday))).toBeLessThan(0.005);
      const row = p.years.find((y) => y.year === a.year)!;
      expect(a.closing).toBeCloseTo(row.netWorthEnd, 6);
      expect(a.opening).toBeCloseTo(row.netWorthStart, 6);
    }
    const h = p.attribution.horizon;
    expect(Math.abs(identityClosing(h) - h.closing)).toBeLessThan(0.005);
    expect(h.opening).toBeCloseTo(p.attribution.byYear[0]!.opening, 6);
    expect(h.closing).toBeCloseTo(p.headline.netWorthAtLongevityFuture, 6);
    expect(h.closingToday).toBeCloseTo(p.headline.netWorthAtLongevityToday, 6);
    expect(Math.abs(h.closingToday - (h.closing - h.deflationToToday))).toBeLessThan(0.005);
    // consecutive years chain: this year's opening is last year's closing
    for (let i = 1; i < p.attribution.byYear.length; i++) {
      expect(p.attribution.byYear[i]!.opening).toBeCloseTo(p.attribution.byYear[i - 1]!.closing, 6);
    }
    // the sale, the rent, the conversion and the one-time expense all landed
    // On the sale the equity becomes liquid: the equity line keeps only the half-year's appreciation, the selling
    // cost shows under housing spending, and the year's closing equity is zero.
    const sale = p.attribution.byYear.find((a) => a.year === 2045)!;
    const saleRow = p.years.find((y) => y.year === 2045)!;
    expect(saleRow.homeEquityEnd).toBe(0);
    expect(saleRow.liquidEnd - saleRow.liquidStart).toBeGreaterThan(3_000_000);
    expect(sale.homeEquityChange).toBeGreaterThan(0);
    expect(sale.homeEquityChange).toBeLessThan(200_000);
    expect(sale.spendingByGroup.housing).toBeGreaterThan(190_000);
    expect(saleRow.taxes.recognised.realisedGains).toBeGreaterThan(1_500_000);
    expect(p.years.find((y) => y.year === 2031)!.conversions).toBe(200_000);
    expect(p.attribution.byYear.find((a) => a.year === 2033)!.oneTime).toBeCloseTo(60_000 * Math.pow(1.03, 7), 6);
    expect(p.milestones.some((m) => m.kind === 'sale' && m.year === 2045)).toBe(true);
    expect(p.milestones.some((m) => m.kind === 'death' && m.year === 2067)).toBe(true);
  });
});

describe('sanity line (criterion 26)', () => {
  it('6.5% nominal and 4.8% inflation give a 1.7% real return and about 42 years to double', () => {
    const s = sanityLine(6.5, 4.8, 40, 100_000, 2_000_000);
    expect(s.realReturnPct).toBeCloseTo(1.7, 9);
    expect(s.realDoublingYears).toBeCloseTo(72 / 1.7, 6);
    expect(Math.round(s.realDoublingYears!)).toBe(42);
    expect(s.horizonMultipleBeforeSpending).toBeCloseTo(Math.pow(1.065, 40), 9);
    expect(s.firstYearSpendingShareOfLiquidPct).toBeCloseTo(5, 9);
    expect(sanityLine(4, 5, 10, 0, 0).realDoublingYears).toBeNull();
  });

  it('the projection headline carries the same four numbers and they move with the inputs', () => {
    const plan = fixtureHousehold();
    for (const key of Object.keys(plan.assumptions.returnProfile.perAccount)) {
      plan.assumptions.returnProfile.perAccount[key] = { pessimistic: { nominalMeanPct: 6.5, deviationPct: 12 }, expected: { nominalMeanPct: 6.5, deviationPct: 12 }, optimistic: { nominalMeanPct: 6.5, deviationPct: 12 } };
    }
    plan.assumptions.inflationProfile.ratesPct.general = 4.8;
    const p = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
    expect(p.sanity.nominalReturnPct).toBeCloseTo(6.5, 9);
    expect(p.sanity.generalInflationPct).toBe(4.8);
    expect(p.sanity.realReturnPct).toBeCloseTo(1.7, 9);
    expect(Math.round(p.sanity.realDoublingYears!)).toBe(42);
    expect(p.sanity.horizonYears).toBe(41);
    expect(p.headline.nominalReturnPct).toBeCloseTo(6.5, 9);
    expect(p.headline.generalInflationPct).toBe(4.8);
    const retireRow = p.years.find((y) => y.year === 2030)!;
    expect(p.sanity.firstYearSpendingShareOfLiquidPct).toBeCloseTo(((retireRow.expenses + retireRow.healthcare + retireRow.oneTime + retireRow.taxes.total) / retireRow.liquidStart) * 100, 9);
    plan.assumptions.inflationProfile.ratesPct.general = 3;
    const q = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
    expect(q.sanity.realReturnPct).toBeCloseTo(3.5, 9);
  });
});

describe('per-scenario rates (criterion 27)', () => {
  it('changing the band or the inflation preset in scenario B leaves scenario A unchanged and does not mutate the plan', () => {
    const a = fixtureHousehold();
    const before = JSON.stringify(a);
    const first = runProjection(a, packs, { band: 'expected', startYear: 2026 });
    const b: Plan = { ...fixtureHousehold(), id: 'plan-b', parentId: 'plan-a', assumptions: { ...fixtureHousehold().assumptions, forecastMode: 'pessimistic', inflationProfile: { ...fixtureHousehold().assumptions.inflationProfile, preset: 'lived' } } };
    const resultB = runProjection(b, packs, { band: b.assumptions.forecastMode, startYear: 2026 });
    const again = runProjection(a, packs, { band: 'expected', startYear: 2026 });
    expect(again.headline.netWorthAtLongevityFuture).toBe(first.headline.netWorthAtLongevityFuture);
    expect(again.years.map((y) => y.netWorthEnd)).toEqual(first.years.map((y) => y.netWorthEnd));
    expect(resultB.headline.netWorthAtLongevityFuture).not.toBe(first.headline.netWorthAtLongevityFuture);
    expect(resultB.band).toBe('pessimistic');
    expect(resultB.headline.band).toBe('pessimistic');
    expect(JSON.stringify(a)).toBe(before);
    // the same plan rendered under another band is a different projection, A's own stays as it was
    const aPess = runProjection(a, packs, { band: 'pessimistic', startYear: 2026 });
    expect(aPess.headline.netWorthAtLongevityFuture).toBeLessThan(first.headline.netWorthAtLongevityFuture);
    expect(runProjection(a, packs, { band: 'expected', startYear: 2026 }).headline.netWorthAtLongevityFuture).toBe(first.headline.netWorthAtLongevityFuture);
  });
});
