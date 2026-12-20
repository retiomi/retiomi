// Decision 89: a home with no insurance or upkeep figure never stops the projection. The household's own figure is
// used first; then the nearest pack in the location's chain that carries one, read figure by figure, so a country
// figure serves a city whose own housing file has none; then zero, with a warning naming the home.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { CONTRACT_HOUSEHOLDS, runProjection, type Plan, type RealEstate } from '../src/index.js';

const packs = shippedPacks('2026-11-12');
const base = (): Plan => CONTRACT_HOUSEHOLDS.find((h) => h.id === 'sell-the-home')!.plan();
const run = (p: Plan) => runProjection(p, packs, { band: 'expected', startYear: 2026 });
const withHome = (change: (home: RealEstate) => void): Plan => {
  const p = base();
  change(p.realEstate[0]!);
  return p;
};
const figures = (p: Plan) => run(p).years.map((y) => ({ year: y.year, netWorthEnd: y.netWorthEnd, expenses: y.expenses, byCategory: y.expensesByCategory, taxes: y.taxes }));

describe('a home without its running costs (Decision 89)', () => {
  it('the contract home sits in a city whose own housing file carries neither figure', () => {
    const home = base().realEstate[0]!;
    expect(home.locationId).toBe('us/fl/miami');
    expect(packs['us/fl/miami']!.housing).toBeDefined();
    expect(packs['us/fl/miami']!.housing!.maintenancePctOfValue).toBeUndefined();
    expect(packs['us/fl/miami']!.housing!.insuranceAnnual).toBeUndefined();
  });

  it('no upkeep figure: the country pack\'s share of value is used, as if the household had typed it, with its source in the basis', () => {
    const share = packs['us']!.housing!.maintenancePctOfValue!;
    const missing = withHome((h) => { delete h.maintenancePctOfValue; });
    const typed = withHome((h) => { h.maintenancePctOfValue = share.value; });
    expect(figures(missing)).toEqual(figures(typed));
    const out = run(missing);
    expect(out.warnings.filter((w) => /upkeep/.test(w))).toEqual([]);
    expect(out.basis.some((b) => b.packId === 'us' && b.path === 'housing.maintenancePctOfValue')).toBe(true);
  });

  it('no insurance figure anywhere: counted as zero, and the projection says so once, naming the home', () => {
    // the shipped packs carry a figure since issue 110; this case removes them
    const bare = structuredClone(packs);
    for (const p of Object.values(bare)) if (p.housing) delete p.housing.insuranceAnnual;
    const runBare = (p: Plan) => runProjection(p, bare, { band: 'expected', startYear: 2026 });
    const figuresBare = (p: Plan) => runBare(p).years.map((y) => ({ year: y.year, netWorthEnd: y.netWorthEnd, expenses: y.expenses, byCategory: y.expensesByCategory, taxes: y.taxes }));
    const missing = withHome((h) => { delete h.insuranceAnnual; });
    const zero = withHome((h) => { h.insuranceAnnual = 0; });
    expect(figuresBare(missing)).toEqual(figuresBare(zero));
    const said = runBare(missing).warnings.filter((w) => /insurance/.test(w));
    expect(said).toEqual(['"Home" has no home insurance figure and no location pack carries one; its insurance is counted as zero']);
    expect(runBare(zero).warnings.filter((w) => /insurance/.test(w))).toEqual([]);
  });

  it('no typed premium in California: the California figure, as if typed, with its row in the basis (issue 110)', () => {
    const missing = withHome((h) => { h.locationId = 'us/ca/fremont'; delete h.insuranceAnnual; });
    const typed = withHome((h) => { h.locationId = 'us/ca/fremont'; h.insuranceAnnual = 1620; });
    expect(figures(missing)).toEqual(figures(typed));
    const out = run(missing);
    expect(out.warnings.filter((w) => /insurance/.test(w))).toEqual([]);
    expect(out.basis.some((b) => b.packId === 'us/ca' && b.path === 'housing.insuranceAnnual')).toBe(true);
  });

  it('no typed premium elsewhere: the country figure (issue 110)', () => {
    const missing = withHome((h) => { delete h.insuranceAnnual; });
    const typed = withHome((h) => { h.insuranceAnnual = 1451; });
    expect(figures(missing)).toEqual(figures(typed));
    expect(run(missing).warnings.filter((w) => /insurance/.test(w))).toEqual([]);
    expect(run(missing).basis.some((b) => b.packId === 'us' && b.path === 'housing.insuranceAnnual')).toBe(true);
  });

  it('a typed premium still wins, and no pack figure is read (issue 110)', () => {
    const p = withHome((h) => { h.insuranceAnnual = 9000; });
    expect(base().realEstate[0]!.insuranceAnnual).toBe(9000);
    expect(figures(p)).toEqual(figures(base()));
    expect(run(p).basis.some((b) => b.path === 'housing.insuranceAnnual')).toBe(false);
  });

  it('the first-year entry reports the premium charged and its pack row (issue 110)', () => {
    const missing = withHome((h) => { h.locationId = 'us/ca/fremont'; delete h.insuranceAnnual; });
    const c = run(missing).homeCosts[0]!;
    expect(c.insurance).toBeCloseTo(1620, 6);
    expect(c.basis.find((b) => b.path === 'housing.insuranceAnnual')).toMatchObject({ packId: 'us/ca', source: expect.stringMatching(/American Community Survey 2025/) });
    const typed = run(base()).homeCosts[0]!;
    expect(typed.insurance).toBeCloseTo(9000, 6);
    expect(typed.basis.some((b) => b.path === 'housing.insuranceAnnual')).toBe(false);
  });

  it('a new home as the form creates it, with neither figure, projects', () => {
    const p = withHome((h) => { delete h.insuranceAnnual; delete h.maintenancePctOfValue; });
    expect(() => run(p)).not.toThrow();
  });
});

describe('first-year insurance is what the ledger charges (issue 110, review round 1 of 109)', () => {
  const charged = (p: Plan) => {
    const zero = structuredClone(p);
    zero.realEstate[0]!.insuranceAnnual = 0;
    const h = (q: Plan) => run(q).years.find((y) => y.year === 2026)!.expensesByCategory.housing;
    return h(p) - h(zero);
  };
  it('a home sold in January reports one month of its premium', () => {
    const p = withHome((h) => { h.plannedSale = { when: { year: 2026, month: 1 }, sellingCostPct: 0, proceedsToAccountId: 'brokerage' }; });
    const c = run(p).homeCosts[0]!;
    expect(c.insurance).toBeCloseTo(charged(p), 6);
    expect(c.insurance).toBeCloseTo(9000 / 12, 6);
  });
  it('a home bought in December reports one month of its premium', () => {
    const p = withHome((h) => { h.purchasePrice = 0; delete h.purchaseDate; delete h.plannedSale; h.plannedPurchase = { when: { year: 2026, month: 12 }, fromAccountId: 'brokerage' }; });
    const c = run(p).homeCosts[0]!;
    expect(c.year).toBe(2026);
    expect(c.insurance).toBeCloseTo(charged(p), 6);
    expect(c.insurance).toBeGreaterThan(0);
  });
});
