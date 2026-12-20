// Criterion 2: official -> lived changes each category by its own rate from the shipped preset; a custom
// per-category override is honoured; every preset rate has a source and date. Checked on year-20 amounts.

import { describe, expect, it } from 'vitest';
import { createResolver, type Sourced } from '@planner/packs';
import { INFLATION_CATEGORIES, resolveInflation, runProjection, type Plan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

function withPreset(plan: Plan, preset: Plan['assumptions']['inflationProfile']['preset'], rates?: Partial<Plan['assumptions']['inflationProfile']['ratesPct']>): Plan {
  return {
    ...plan,
    assumptions: {
      ...plan.assumptions,
      inflationProfile: { ...plan.assumptions.inflationProfile, preset, ratesPct: { ...plan.assumptions.inflationProfile.ratesPct, ...rates } },
    },
  };
}

function januaryOf(plan: Plan, year: number) {
  const p = runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 });
  const row = p.months.find((m) => m.year === year && m.month === 1);
  if (!row) throw new Error('month missing');
  return row;
}

describe('inflation profile (criterion 2)', () => {
  it('official applies the headline rate to every category; lived applies each category its own preset rate', () => {
    const official = januaryOf(withPreset(fixtureHousehold(), 'official'), 2046);
    const lived = januaryOf(withPreset(fixtureHousehold(), 'lived'), 2046);
    const f = (r: number) => Math.pow(1 + r / 100, 20);
    expect(official.expenses.groceries).toBeCloseTo(1_400 * f(3), 6);
    expect(official.expenses.utilities).toBeCloseTo(450 * f(3), 6);
    expect(official.expenses.subscriptions).toBeCloseTo(120 * f(3), 6);
    // lived preset: food 4.5, utilities 5.0, leisure 3.5, transport 3.5, general 4.0 (fixtures/packs.ts)
    expect(lived.expenses.groceries).toBeCloseTo(1_400 * f(4.5), 6);
    expect(lived.expenses.dining).toBeCloseTo(900 * f(4.5), 6);
    expect(lived.expenses.utilities).toBeCloseTo(450 * f(5.0), 6);
    expect(lived.expenses.leisure).toBeCloseTo(800 * f(3.5), 6);
    expect(lived.expenses.transport).toBeCloseTo(700 * f(3.5), 6);
    expect(lived.expenses.gifts).toBeCloseTo(400 * f(4.0), 6);
    expect(lived.expenses.groceries / official.expenses.groceries).toBeCloseTo(Math.pow(1.045 / 1.03, 20), 9);
  });

  it('honours a custom per-category override', () => {
    const custom = januaryOf(withPreset(fixtureHousehold(), 'custom', { food: 2.0, utilities: 6.0 }), 2046);
    expect(custom.expenses.groceries).toBeCloseTo(1_400 * Math.pow(1.02, 20), 6);
    expect(custom.expenses.utilities).toBeCloseTo(450 * Math.pow(1.06, 20), 6);
    expect(custom.expenses.gifts).toBeCloseTo(400 * Math.pow(1.03, 20), 6);
  });

  it('every lived preset rate carries a source and date, and the resolved table records its basis', () => {
    const packs = fixturePacks();
    const preset = packs['us']!.inflation!.livedPreset!;
    for (const c of INFLATION_CATEGORIES) {
      const row = preset[c] as Sourced;
      expect(row.source.length).toBeGreaterThan(0);
      expect(row.sourceUrl.startsWith('https://')).toBe(true);
      expect(row.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const table = resolveInflation({ preset: 'lived', ratesPct: fixtureHousehold().assumptions.inflationProfile.ratesPct, benefitColaPct: 3, housingAppreciationPct: 4 }, createResolver(packs), 'us/ca/fremont');
    expect(table.ratesPct.food).toBe(4.5);
    expect(table.basis[0]).toMatchObject({ packId: 'us', level: 'country', path: 'inflation.livedPreset' });
  });

  it('fails loudly when the lived preset lacks a category', () => {
    const packs = fixturePacks();
    delete packs['us']!.inflation!.livedPreset!.leisure;
    expect(() => runProjection(withPreset(fixtureHousehold(), 'lived'), packs, { band: 'expected', startYear: 2026 })).toThrow(/inflation\.livedPreset\.leisure/);
  });

  it('deflators: today = future / deflator, and the lived deflator compounds at the pack lived general rate', () => {
    const p = runProjection(fixtureHousehold(), fixturePacks(), { band: 'expected', startYear: 2026 });
    const y = p.years.find((r) => r.year === 2046)!;
    expect(y.deflator).toBeCloseTo(Math.pow(1.03, 20), 9);
    expect(y.livedDeflator).toBeCloseTo(Math.pow(1.04, 20), 9);
    expect(p.headline.netWorthAtLongevityToday).toBeCloseTo(p.headline.netWorthAtLongevityFuture / p.headline.deflatorAtLongevity, 6);
  });
});
