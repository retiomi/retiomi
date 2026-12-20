// Issue 90: a property with no purchase price projects to real numbers. Where assessment is capped its property tax
// is assessed on market value, a sale's gain is measured from the property's value today, and one warning names it.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { CONTRACT_HOUSEHOLDS, runProjection, sellProperty, type Plan } from '../src/index.js';

const packs = shippedPacks('2026-11-23');
const START = 2026;
const run = (p: Plan) => runProjection(p, packs, { band: 'expected', startYear: START });
const capped = (change: (p: Plan) => void = () => {}): Plan => {
  const p = CONTRACT_HOUSEHOLDS.find((h) => h.id === 'sell-the-home')!.plan();
  const home = p.realEstate[0]!;
  home.locationId = 'us/ca/fremont';
  delete home.plannedSale;
  change(p);
  return p;
};
const noPrice = (p: Plan) => { delete p.realEstate[0]!.purchasePrice; };
const priceWarnings = (p: Plan) => run(p).warnings.filter((w) => /purchase price/.test(w));

describe('a property with no purchase price (issue 90)', () => {
  it('projects with no NaN, where assessment is capped', () => {
    const out = run(capped(noPrice));
    expect(out.warnings.filter((w) => /NaN/.test(w))).toEqual([]);
    for (const y of out.years) {
      expect(Number.isFinite(y.taxes.total)).toBe(true);
      expect(Number.isFinite(y.netWorthEnd)).toBe(true);
    }
  });

  it('is taxed as if bought today at its market value', () => {
    // a price equal to today's value, bought this year, caps the assessment at the market value: the same tax
    const asMarket = capped((p) => {
      const home = p.realEstate[0]!;
      home.purchasePrice = home.value;
      home.purchaseDate = { year: START, month: 1 };
    });
    const missing = run(capped(noPrice)).years[0]!;
    const market = run(asMarket).years[0]!;
    expect(missing.expensesByCategory.housing).toBeCloseTo(market.expensesByCategory.housing, 6);
    // and more than the capped assessment of the price the contract home was bought for
    expect(missing.expensesByCategory.housing).toBeGreaterThan(run(capped()).years[0]!.expensesByCategory.housing);
  });

  it('a planned sale measures its gain from today\'s value', () => {
    const sale = (p: Plan) => { p.realEstate[0]!.plannedSale = { when: { year: 2030, month: 6 }, proceedsToAccountId: p.accounts[0]!.id, sellingCostPct: 6 }; };
    const out = run(capped((p) => { noPrice(p); sale(p); }));
    expect(out.warnings.filter((w) => /NaN/.test(w))).toEqual([]);
    const withValue = run(capped((p) => { p.realEstate[0]!.purchasePrice = p.realEstate[0]!.value; sale(p); }));
    expect(out.years.map((y) => y.netWorthEnd)).toEqual(withValue.years.map((y) => y.netWorthEnd));
  });

  it('sellProperty with no price measures the gain from today\'s value', () => {
    const home = capped(noPrice).realEstate[0]!;
    const price = home.value * 2;
    const r = sellProperty(home, price, 0, 6, 0);
    expect(r.gain).toBeCloseTo(price * 0.94 - home.value, 6);
    expect(r.gain).toBeGreaterThan(0);
  });

  it('a price of 0 counts as not given: taxed on market value, like a missing price (issue 91)', () => {
    const zero = capped((p) => { p.realEstate[0]!.purchasePrice = 0; });
    const a = run(zero).years[0]!;
    const b = run(capped(noPrice)).years[0]!;
    expect(a.expensesByCategory.housing).toBeCloseTo(b.expensesByCategory.housing, 6);
    expect(a.expensesByCategory.housing).toBeGreaterThan(run(capped()).years[0]!.expensesByCategory.housing);
    expect(priceWarnings(zero)).toEqual([`"Home" has no purchase price; its property tax is assessed on market value and a sale's gain is measured from today's value`]);
  });

  it('a planned purchase at price 0 is not warned: its price is not read (issue 91)', () => {
    const p = capped((q) => {
      q.realEstate.push({ id: 'cabin', label: 'Cabin', locationId: 'us/ca/fremont', value: 400_000, purchasePrice: 0, isPrimaryHome: false,
        plannedPurchase: { when: { year: 2030, month: 6 }, fromAccountId: q.accounts[0]!.id } });
    });
    expect(priceWarnings(p)).toEqual([]);
  });

  it('one warning names the home; none when the price is given', () => {
    expect(priceWarnings(capped(noPrice))).toEqual([`"Home" has no purchase price; its property tax is assessed on market value and a sale's gain is measured from today's value`]);
    expect(priceWarnings(capped())).toEqual([]);
  });
});
