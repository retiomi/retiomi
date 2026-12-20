// Decision 87: a home bought on a date. Before its month it is not the household's (no equity, no costs); in its
// month the price is its value then, the price less the loan leaves the named account, closing costs are housing
// spending, a loan starts and amortises over its term; the attribution identity holds to the cent, and a later sale
// counts the gain from the price paid.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { CONTRACT_HOUSEHOLDS, identityClosing, loanPayment, runProjection, type Plan, type RealEstate } from '../src/index.js';

const packs = shippedPacks('2026-11-07');
const startYear = 2026;
const base = (): Plan => CONTRACT_HOUSEHOLDS.find((h) => h.id === 'early-retiree')!.plan();
const run = (p: Plan) => runProjection(p, packs, { band: 'expected', startYear });

const condo = (extra: Partial<RealEstate> = {}): RealEstate => ({
  id: 'condo',
  label: 'Condo',
  locationId: 'us/wa',
  value: 500_000,
  purchasePrice: 0,
  isPrimaryHome: true,
  propertyTaxAnnual: 5_000,
  insuranceAnnual: 1_500,
  maintenancePctOfValue: 1,
  appreciationCategory: 'housing',
  plannedPurchase: { when: { year: 2030, month: 6 }, fromAccountId: 'brokerage', closingCostPct: 2, loan: { sharePct: 50, ratePct: 6, termYears: 30 } },
  ...extra,
});
const withCondo = (extra: Partial<RealEstate> = {}): Plan => {
  const p = base();
  p.realEstate = [condo(extra)];
  return p;
};

describe('a planned home purchase (Decision 87)', () => {
  it('before its month the home is not the household\'s: no equity, no costs, the years as without it', () => {
    const a = run(base());
    const b = run(withCondo());
    for (const y of [2026, 2027, 2028, 2029]) {
      const ya = a.years.find((r) => r.year === y)!;
      const yb = b.years.find((r) => r.year === y)!;
      expect(yb.homeEquityEnd).toBe(0);
      expect(yb.netWorthEnd).toBeCloseTo(ya.netWorthEnd, 6);
      expect(yb.expensesByCategory.housing).toBeCloseTo(ya.expensesByCategory.housing, 6);
    }
    expect(b.years[0]!.netWorthStart).toBeCloseTo(a.years[0]!.netWorthStart, 6);
  });

  it('in its month: the price is its value then, the price less the loan leaves savings, and the loan starts', () => {
    const p = run(withCondo());
    const y = p.years.find((r) => r.year === 2030)!;
    const before = p.years.find((r) => r.year === 2029)!;
    expect(y.homePurchase).toBeGreaterThan(250_000);
    const price = y.homePurchase! * 2; // a 50% loan: the savings part is half the price
    // the price is today's value grown by housing inflation to June 2030, so above today's 500,000
    expect(price).toBeGreaterThan(500_000);
    expect(price).toBeLessThan(500_000 * 1.25);
    expect(y.mortgageOwedEnd).toBeGreaterThan(price / 2 - 5_000);
    expect(y.mortgageOwedEnd).toBeLessThan(price / 2);
    expect(y.loansOwedEnd['condo']).toBeCloseTo(y.mortgageOwedEnd, 6);
    expect(y.homeEquityEnd).toBeGreaterThan(price / 2);
    expect(before.homePurchase).toBeUndefined();
    // the closing cost (2%) and seven months of costs and payments are housing spending that year
    const withoutHome = run(base()).years.find((r) => r.year === 2030)!;
    const extraHousing = y.expensesByCategory.housing - withoutHome.expensesByCategory.housing;
    const payment = loanPayment(price / 2, 6, 30);
    expect(extraHousing).toBeGreaterThan(price * 0.02 + 7 * payment);
    expect(p.milestones.some((m) => m.kind === 'purchase' && m.year === 2030 && m.label === 'buy Condo')).toBe(true);
  });

  it('keeps the attribution identity to the cent in every year', () => {
    const p = run(withCondo({ plannedSale: { when: { year: 2040, month: 3 }, proceedsToAccountId: 'brokerage', sellingCostPct: 6 } }));
    for (const a of p.attribution.byYear) expect(Math.abs(identityClosing(a) - a.closing), `year ${a.year}`).toBeLessThan(0.005);
    expect(Math.abs(identityClosing(p.attribution.horizon) - p.attribution.horizon.closing)).toBeLessThan(0.005);
  });

  it('the loan is paid off by the end of its term, and a home bought outright has none', () => {
    const p = run(withCondo({ plannedPurchase: { when: { year: 2030, month: 6 }, fromAccountId: 'brokerage', loan: { sharePct: 50, ratePct: 6, termYears: 10 } } }));
    expect(p.years.find((r) => r.year === 2039)!.mortgageOwedEnd).toBeGreaterThan(0);
    expect(p.years.find((r) => r.year === 2040)!.mortgageOwedEnd).toBeCloseTo(0, 2);
    const cash = run(withCondo({ plannedPurchase: { when: { year: 2030, month: 6 }, fromAccountId: 'brokerage' } }));
    const y = cash.years.find((r) => r.year === 2030)!;
    expect(y.mortgageOwedEnd).toBe(0);
    expect(y.loansOwedEnd['condo']).toBeUndefined();
  });

  it('a later sale counts the gain from the price paid, not from what the plan said it cost', () => {
    const sale = { when: { year: 2031, month: 6 }, proceedsToAccountId: 'brokerage', sellingCostPct: 0 };
    const p = run(withCondo({ isPrimaryHome: false, purchasePrice: 1, plannedSale: sale, plannedPurchase: { when: { year: 2030, month: 6 }, fromAccountId: 'brokerage' } }));
    const y = p.years.find((r) => r.year === 2031)!;
    // one year of housing appreciation on about $560k is well under $100k; a basis of $1 would make the whole price a gain
    expect(y.taxes.recognised.realisedGains).toBeLessThan(y.homeSaleProceeds * 0.2 + 100_000);
    expect(p.years.find((r) => r.year === 2032)!.homeEquityEnd).toBe(0);
  });

  it('refuses a purchase with a mortgage of its own, one before the plan starts, and a sale before the purchase', () => {
    expect(() => run(withCondo({ mortgage: { balance: 1, ratePct: 1, paymentMonthly: 1 } }))).toThrow(/takes its loan from plannedPurchase.loan/);
    expect(() => run(withCondo({ plannedPurchase: { when: { year: 2025, month: 6 }, fromAccountId: 'brokerage' } }))).toThrow(/before the plan starts/);
    expect(() => run(withCondo({ plannedSale: { when: { year: 2030, month: 6 }, proceedsToAccountId: 'brokerage', sellingCostPct: 6 } }))).toThrow(/must come after plannedPurchase.when/);
    expect(() => run(withCondo({ plannedPurchase: { when: { year: 2030, month: 6 }, fromAccountId: 'nowhere' } }))).toThrow(/is not an account/);
  });
});
