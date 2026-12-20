// Decision 75: debts other than a mortgage. Each one is paid from cash every month (payment, then any extra, then a
// lump sum in its month) until it is gone; interest is the cost and the "debt" spending group, paying down principal
// moves cash to the lender and leaves net worth as it was. Mortgages stay on their property and can take an extra
// payment too. The paydown report lists every loan with the year it ends.

import { describe, expect, it } from 'vitest';
import { buildReport, identityClosing, runProjection, sumRecord, type Debt, type Plan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();
const run = (plan: Plan) => runProjection(plan, packs, { band: 'expected', startYear: 2026 });
const card: Debt = { id: 'card', label: 'Credit card', kind: 'creditCard', balance: 10_000, ratePct: 24, paymentMonthly: 400 };
const car: Debt = { id: 'car', label: 'Car loan', kind: 'auto', balance: 30_000, ratePct: 6, paymentMonthly: 600 };

function withDebts(...debts: Debt[]): Plan {
  const plan = fixtureHousehold();
  plan.debts = debts;
  return plan;
}

/** Months to clear a balance at a monthly rate with a fixed payment, and the interest paid, month by month. */
function amortise(balance: number, ratePct: number, payment: number): { months: number; interest: number } {
  let b = balance;
  let months = 0;
  let interest = 0;
  while (b > 0 && months < 1000) {
    const i = (b * ratePct) / 1200;
    interest += i;
    b -= Math.min(b, payment - i);
    months++;
  }
  return { months, interest };
}

describe('debts (Decision 75)', () => {
  it('a plan without a debts list runs exactly as one with an empty list', () => {
    const a = fixtureHousehold();
    const b = withDebts();
    expect(run(b).years.map((y) => y.netWorthEnd)).toEqual(run(a).years.map((y) => y.netWorthEnd));
  });

  it('pays a debt down month by month to zero, with the interest a schedule gives', () => {
    const p = run(withDebts(card));
    const expected = amortise(10_000, 24, 400);
    const paidOff = p.years.find((y) => y.loansOwedEnd['card']! <= 0)!;
    expect(paidOff.year).toBe(2026 + Math.floor((expected.months - 1) / 12));
    const interest = p.years.reduce((s, y) => s + y.debtInterest, 0);
    expect(interest).toBeCloseTo(expected.interest, 6);
    const paid = p.years.reduce((s, y) => s + y.debtPayments, 0);
    expect(paid).toBeCloseTo(10_000 + expected.interest, 6);
    for (let i = 1; i < p.years.length; i++) expect(p.years[i]!.debtOwedEnd).toBeLessThanOrEqual(p.years[i - 1]!.debtOwedEnd);
  });

  it('keeps the attribution identity to the cent: net worth is less what is owed, and interest is the debt spending', () => {
    const plan = withDebts(card, car);
    const p = run(plan);
    const first = p.years[0]!;
    const liquidNow = plan.accounts.reduce((s, a) => s + a.balance, 0);
    const equityNow = plan.realEstate.reduce((s, r) => s + r.value - (r.mortgage?.balance ?? 0), 0);
    expect(first.netWorthStart).toBeCloseTo(liquidNow + equityNow - 40_000, 6);
    for (const a of p.attribution.byYear) {
      expect(Math.abs(identityClosing(a) - a.closing), `year ${a.year}`).toBeLessThan(0.005);
      const row = p.years.find((y) => y.year === a.year)!;
      expect(a.spendingByGroup.debt).toBeCloseTo(row.debtInterest, 6);
      expect(row.netWorthEnd).toBeCloseTo(row.liquidEnd + row.homeEquityEnd - row.debtOwedEnd, 6);
    }
    expect(Math.abs(identityClosing(p.attribution.horizon) - p.attribution.horizon.closing)).toBeLessThan(0.005);
  });

  it('extra payments and a lump sum end the debt sooner and cost less interest', () => {
    const base = run(withDebts(car));
    const extra = run(withDebts({ ...car, extraMonthly: 400 }));
    const lump = run(withDebts({ ...car, lumpSum: { amount: 10_000, when: { year: 2027, month: 1 } } }));
    const paidOff = (p: typeof base) => p.years.find((y) => y.loansOwedEnd['car']! <= 0)!.year;
    const interest = (p: typeof base) => p.years.reduce((s, y) => s + y.debtInterest, 0);
    expect(paidOff(extra)).toBeLessThan(paidOff(base));
    expect(interest(extra)).toBeLessThan(interest(base));
    expect(interest(lump)).toBeLessThan(interest(base));
    const y2027 = (p: typeof base) => p.years.find((y) => y.year === 2027)!;
    expect(y2027(lump).debtPayments - y2027(base).debtPayments).toBeGreaterThan(9_000);
  });

  it('a lump sum larger than the balance pays only what is owed', () => {
    const p = run(withDebts({ ...card, lumpSum: { amount: 1_000_000, when: { year: 2026, month: 3 } } }));
    const y = p.years[0]!;
    expect(y.debtOwedEnd).toBe(0);
    expect(y.debtPayments).toBeCloseTo(10_000 + y.debtInterest, 6);
  });

  it('a payment below the interest pays the interest only, keeps the balance, and says so', () => {
    const p = run(withDebts({ ...card, paymentMonthly: 100 }));
    expect(p.years[3]!.debtOwedEnd).toBeCloseTo(10_000, 6);
    expect(p.warnings.some((w) => w.includes('"Credit card"') && w.includes('does not cover its interest'))).toBe(true);
  });

  it('an extra mortgage payment pays the mortgage off sooner', () => {
    const plan = fixtureHousehold();
    const home = plan.realEstate.find((r) => r.mortgage)!;
    const base = run(plan);
    home.mortgage!.extraMonthly = 1_000;
    delete home.mortgage!.endDate;
    const faster = run(plan);
    const off = (p: typeof base) => p.years.find((y) => (y.loansOwedEnd[home.id] ?? 0) <= 0)?.year ?? Infinity;
    expect(off(faster)).toBeLessThan(off(base));
    expect(faster.years.reduce((s, y) => s + y.mortgageInterest, 0)).toBeLessThan(base.years.reduce((s, y) => s + y.mortgageInterest, 0));
  });

  it('the report puts debt payments in the money flow, debts under net worth, and every loan in the paydown', () => {
    const plan = withDebts(card, car);
    const p = run(plan);
    const r = buildReport(plan, p);
    r.flows.byYear.forEach((f, i) => {
      const sum = (xs: readonly { future: number }[]) => xs.reduce((s, x) => s + x.future, 0);
      expect(Math.abs(sum(f.sources) - sum(f.uses))).toBeLessThan(0.01);
      expect(f.uses.find((u) => u.key === 'debtPayments')!.future).toBeCloseTo(p.years[i]!.debtPayments, 6);
      // the net still equals the liquid change beyond growth, the match and own contributions
      const y = p.years[i]!;
      const a = p.attribution.byYear[i]!;
      expect(Math.abs(y.liquidEnd - y.liquidStart - (r.table[i]!.future.savedOrDrawn + y.contributionsOwn + sumRecord(a.growthByAccount) + a.contributions))).toBeLessThan(1);
    });
    r.years.forEach((_, i) => expect(Math.abs(r.netWorth.series.reduce((s, x) => s + x.values[i]!, 0) - r.netWorth.total[i]!)).toBeLessThan(1));
    const ids = r.debts.loans.map((l) => l.id);
    expect(ids).toContain('card');
    expect(ids).toContain('car');
    const mortgaged = plan.realEstate.filter((x) => x.mortgage && x.mortgage.balance > 0).map((x) => x.id);
    for (const id of mortgaged) expect(ids).toContain(id);
    const cardLoan = r.debts.loans.find((l) => l.id === 'card')!;
    expect(cardLoan.paidOffYear).toBe(p.years.find((y) => y.loansOwedEnd['card']! <= 0)!.year);
    const open = r.debts.loans.some((l) => l.paidOffYear === null);
    expect(r.debts.debtFreeYear).toBe(open ? null : Math.max(...r.debts.loans.map((l) => l.paidOffYear!)));
    const interest = p.years.reduce((s, y) => s + y.debtInterest + y.mortgageInterest, 0);
    expect(r.debts.interestTotal.future).toBeCloseTo(interest, 6);
  });
});
