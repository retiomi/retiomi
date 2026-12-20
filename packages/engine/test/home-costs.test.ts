// Issue 109: the projection reports each home's first-year property tax, which rule produced it and the pack rows it
// came from, so the app can show the plan's own figure without working it out. The figure is the one the year charges.
import { describe, expect, it } from 'vitest';
import type { Pack } from '@planner/packs';
import { shippedPacks } from './fixtures/shipped.js';
import { CONTRACT_HOUSEHOLDS, runProjection, type Plan, type RealEstate } from '../src/index.js';

const packs = shippedPacks('2026-11-12');
const startYear = 2026;

/** The app's example home: Fremont, worth $1,600,000, bought May 2012 for $900,000, no typed tax. */
const fremontHome = (extra: Partial<RealEstate> = {}, drop: (keyof RealEstate)[] = []): RealEstate => {
  const home: RealEstate = {
    id: 'home', label: 'Home', locationId: 'us/ca/fremont', value: 1_600_000, purchasePrice: 900_000, purchaseDate: { year: 2012, month: 5 }, isPrimaryHome: true,
    insuranceAnnual: 2_400, maintenancePctOfValue: 1,
    ...extra,
  };
  for (const k of drop) delete home[k];
  return home;
};
const plan = (home: RealEstate): Plan => {
  const p = CONTRACT_HOUSEHOLDS.find((h) => h.id === 'sell-the-home')!.plan();
  p.realEstate = [home];
  return p;
};
const run = (p: Plan, on: Record<string, Pack> = packs, lean = false) => runProjection(p, on, { band: 'expected', startYear, lean });
const housing2026 = (p: Plan, on: Record<string, Pack> = packs) => run(p, on).years.find((y) => y.year === startYear)!.expensesByCategory.housing;

describe('each home\'s first-year property tax (issue 109)', () => {
  it('a capped home reports the capped figure the year charges, its rule, rate and the pack rows', () => {
    const p = plan(fremontHome());
    const out = run(p);
    expect(out.homeCosts).toHaveLength(1);
    const c = out.homeCosts[0]!;
    expect(c).toMatchObject({ realEstateId: 'home', year: 2026, propertyTaxBasis: 'capped', ratePct: 1.22 });
    expect(c.propertyTax).toBeCloseTo(14_487.88, 2);
    // the same number sits inside the year's housing spending: removing it (a typed zero) takes exactly it away
    const without = housing2026(plan(fremontHome({ propertyTaxAnnual: 0 })));
    expect(housing2026(p) - without).toBeCloseTo(c.propertyTax, 6);
    expect(c.basis.map((b) => b.path)).toEqual(['housing.propertyTax.rate', 'housing.propertyTax.annualAssessmentCapPct']);
    expect(c.basis[0]).toMatchObject({ packId: 'us/ca/fremont', source: expect.stringMatching(/Alameda County/) });
    // the rows are the run's own provenance
    for (const b of c.basis) expect(out.basis).toContainEqual(b);
  });

  it('is there in a lean run too', () => {
    expect(run(plan(fremontHome()), packs, true).homeCosts[0]!.propertyTax).toBeCloseTo(14_487.88, 2);
  });

  it('no purchase price (missing or zero, as the form makes it) in a capped place: uncapped, on the year\'s market value', () => {
    for (const home of [fremontHome({}, ['purchasePrice']), fremontHome({ purchasePrice: 0 })]) {
      const c = run(plan(home)).homeCosts[0]!;
      expect(c.propertyTaxBasis).toBe('uncapped-no-price');
      expect(c.ratePct).toBe(1.22);
      expect(c.propertyTax).toBeCloseTo(1_600_000 * 0.0122, 6);
      expect(c.basis.map((b) => b.path)).toEqual(['housing.propertyTax.rate']);
    }
  });

  it('a price but no date: reported as such, and the charged figure is today\'s engine arithmetic on the price', () => {
    const c = run(plan(fremontHome({}, ['purchaseDate']))).homeCosts[0]!;
    expect(c.propertyTaxBasis).toBe('price-without-date');
    expect(c.propertyTax).toBeCloseTo(10_980, 6);
    // no date: treated as bought this year, so the price itself is the assessed value (unchanged arithmetic)
    expect(c.propertyTax).toBeCloseTo(900_000 * 0.0122, 6);
  });

  it('a typed tax is reported as typed, with no rate and no pack rows', () => {
    const c = run(plan(fremontHome({ propertyTaxAnnual: 12_000 }))).homeCosts[0]!;
    expect(c.propertyTaxBasis).toBe('typed');
    expect(c.ratePct).toBeUndefined();
    expect(c.basis).toEqual([]);
    expect(c.propertyTax).toBeCloseTo(12_000, 6);
  });

  it('a place that taxes market value is reported as such', () => {
    const mv = structuredClone(packs);
    mv['us/ca/fremont']!.housing!.propertyTax!.assessment = 'market-value';
    const c = run(plan(fremontHome()), mv).homeCosts[0]!;
    expect(c.propertyTaxBasis).toBe('market-value');
    expect(c.propertyTax).toBeCloseTo(1_600_000 * 0.0122, 6);
  });

  it('a planned purchase gets its entry in the year it is bought, assessed from its own price', () => {
    const p = plan(fremontHome({ purchasePrice: 0, plannedPurchase: { when: { year: 2028, month: 6 }, fromAccountId: 'brokerage' } }, ['purchaseDate']));
    const costs = run(p).homeCosts;
    expect(costs).toHaveLength(1);
    expect(costs[0]).toMatchObject({ realEstateId: 'home', year: 2028, propertyTaxBasis: 'capped' });
  });

  it('a contract household with a pack-priced home: every home held in the first year has one entry', () => {
    const p = CONTRACT_HOUSEHOLDS.find((h) => h.id === 'sell-the-home')!.plan();
    const costs = run(p).homeCosts;
    expect(costs.map((c) => [c.realEstateId, c.year, c.propertyTaxBasis])).toEqual([['home', 2026, 'capped']]);
  });

  // review round 1: the figure is what the ledger charges in that year, not the full-year rate
  const charged = (p: Plan, year = startYear) => {
    const zero = structuredClone(p);
    zero.realEstate[0]!.propertyTaxAnnual = 0;
    const h = (q: Plan) => run(q).years.find((y) => y.year === year)!.expensesByCategory.housing;
    return h(p) - h(zero);
  };

  it('a home sold in January of the first year reports the one month the ledger charges', () => {
    const p = plan(fremontHome({ plannedSale: { when: { year: 2026, month: 1 }, sellingCostPct: 0, proceedsToAccountId: 'brokerage' } }));
    const c = run(p).homeCosts[0]!;
    expect(c.propertyTax).toBeCloseTo(charged(p), 6);
    expect(c.propertyTax).toBeCloseTo(14_487.88 / 12, 1);
    expect(run(p, packs, true).homeCosts[0]!.propertyTax).toBeCloseTo(charged(p), 6);
  });

  it('a home bought in December reports the one month the ledger charges that year', () => {
    const p = plan(fremontHome({ purchasePrice: 0, plannedPurchase: { when: { year: 2026, month: 12 }, fromAccountId: 'brokerage' } }, ['purchaseDate']));
    const c = run(p).homeCosts[0]!;
    expect(c.year).toBe(2026);
    expect(c.propertyTax).toBeCloseTo(charged(p), 6);
    expect(c.propertyTax).toBeGreaterThan(0);
    expect(c.propertyTax).toBeLessThan(2_000);
  });
});
