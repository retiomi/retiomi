// Decision 90: the faults an independent review found in the kernel, each held by a test. A move is read by its date,
// not its place in the list; the withdrawal order knows each account's growth; the paydown report lists a loan taken
// with a home bought later; a spend-down forecast counts the savings a home purchase takes; an income line names a
// person in the household; a joint or inherited tax-deferred account follows whoever is alive; a mortgage with an end
// date is settled on it; and a snapshot can be restored more than once.
import { createResolver } from '@planner/packs';
import { describe, expect, it } from 'vitest';
import { buildReport, CONTRACT_HOUSEHOLDS, createBook, realiseTurnover, runMonteCarlo, runProjection, takeFrom, withSpendDown, type Debt, type Plan, type RealEstate, usPlan } from '../src/index.js';
import { homeAt, taxResidenceForYear } from '../src/calendar.js';
import { resolveInflation } from '../src/inflation.js';
import { COUNTRY_MODULES } from '../src/modules/index.js';
import { fixtureHousehold, simpleHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';
import { shippedPacks } from './fixtures/shipped.js';

const packs = fixturePacks();
const startYear = 2026;
const run = (plan: Plan) => runProjection(plan, packs, { band: 'expected', startYear });

describe('moves are read by date (Decision 90)', () => {
  it('a move added later with an earlier date does not hide the later move', () => {
    const household = fixtureHousehold().household;
    const nv = { id: 'nv', when: { year: 2035, month: 1 }, homeLocationId: 'us/nv', taxResidence: 'us-nv' };
    const tx = { id: 'tx', when: { year: 2029, month: 1 }, homeLocationId: 'us/tx', taxResidence: 'us-tx' };
    for (const relocations of [[nv, tx], [tx, nv]]) {
      const h = { ...household, relocations };
      expect(homeAt(h, { year: 2028, month: 12 }).taxResidence).toBe('us-ca');
      expect(homeAt(h, { year: 2030, month: 6 }).taxResidence).toBe('us-tx');
      expect(homeAt(h, { year: 2036, month: 1 }).taxResidence).toBe('us-nv');
    }
  });
});

describe('the withdrawal order knows each account\'s growth (Decision 90)', () => {
  // retired from the start with little cash, and two taxable accounts: one growing like equity, one like cash
  const retired = (order: 'fastFirst' | 'slowFirst'): Plan => {
    const p = fixtureHousehold();
    p.income = [];
    for (const person of p.household.people) person.retirement = { year: 2026, month: 1 };
    const cash = p.accounts.find((a) => a.id === 'cash')!;
    cash.balance = 5_000;
    const fast = p.accounts.find((a) => a.id === 'brokerage')!;
    const slow = { ...structuredClone(fast), id: 'slow', label: 'slow', balance: 400_000, returnKey: 'cash' as const };
    const rest = p.accounts.filter((a) => a.id !== 'brokerage');
    p.accounts = order === 'fastFirst' ? [fast, slow, ...rest] : [slow, fast, ...rest];
    return p;
  };

  it('the slower account in a tier is drawn first, whichever is listed first', () => {
    for (const order of ['fastFirst', 'slowFirst'] as const) {
      const y = run(retired(order)).years[0]!;
      expect(y.balancesEnd['slow'], order).toBeLessThan(350_000);
      expect(y.balancesEnd['brokerage'], order).toBeGreaterThan(2_400_000);
    }
  });

  it('the listing order of two accounts does not change the result', () => {
    const a = run(retired('fastFirst')).years.map((y) => y.netWorthEnd);
    const b = run(retired('slowFirst')).years.map((y) => y.netWorthEnd);
    expect(a).toEqual(b);
  });
});

describe('the paydown report lists a loan taken with a home bought later (Decision 90)', () => {
  const car: Debt = { id: 'car', label: 'Car loan', kind: 'auto', balance: 20_000, ratePct: 6, paymentMonthly: 1_000 };
  const cabin: RealEstate = {
    id: 'cabin', label: 'Cabin', locationId: 'us/ca/fremont', value: 400_000, purchasePrice: 0, isPrimaryHome: false,
    propertyTaxAnnual: 4_000, insuranceAnnual: 1_500, maintenancePctOfValue: 1,
    plannedPurchase: { when: { year: 2030, month: 6 }, fromAccountId: 'brokerage', loan: { sharePct: 50, ratePct: 6, termYears: 15 } },
  };

  it('the loan is in the list, owed nothing before the purchase, and the debt-free year waits for it', () => {
    const plan = fixtureHousehold();
    delete plan.realEstate[0]!.mortgage;
    plan.debts = [car];
    plan.realEstate.push(cabin);
    const proj = run(plan);
    const report = buildReport(plan, proj);
    const loan = report.debts.loans.find((l) => l.id === 'cabin')!;
    expect(loan).toBeDefined();
    expect(loan.kind).toBe('mortgage');
    expect(loan.owedNow).toBe(0);
    const at = (year: number) => loan.future[proj.years.findIndex((y) => y.year === year)]!;
    expect(at(2029)).toBe(0);
    expect(at(2030)).toBeGreaterThan(150_000);
    expect(loan.paidOffYear).toBe(2045);
    expect(report.debts.loans.find((l) => l.id === 'car')!.paidOffYear).toBe(2027);
    expect(report.debts.debtFreeYear).toBe(2045);
    const i = proj.years.findIndex((y) => y.year === 2031);
    expect(report.debts.total[i]).toBeGreaterThan(100_000);
  });
});

describe('a loan taken and cleared inside one year is still in the paydown report (Decision 90)', () => {
  it('it is listed, owed nothing at any year end, and paid off in the year it was taken', () => {
    const plan = fixtureHousehold();
    plan.realEstate = [{
      id: 'cabin', label: 'Cabin', locationId: 'us/ca/fremont', value: 400_000, purchasePrice: 0, isPrimaryHome: false,
      propertyTaxAnnual: 4_000, insuranceAnnual: 1_500, maintenancePctOfValue: 1,
      plannedPurchase: { when: { year: 2030, month: 1 }, fromAccountId: 'brokerage', loan: { sharePct: 50, ratePct: 6, termYears: 1 } },
    }];
    const proj = run(plan);
    const report = buildReport(plan, proj);
    expect(proj.years.find((y) => y.year === 2030)!.mortgageInterest).toBeGreaterThan(0);
    const loan = report.debts.loans.find((l) => l.id === 'cabin')!;
    expect(loan).toBeDefined();
    expect(loan.future.every((v) => v <= 0.005)).toBe(true);
    expect(loan.paidOffYear).toBe(2030);
    expect(report.debts.debtFreeYear).toBe(2030);
  });
});

describe('a spend-down counts the savings a home purchase takes (Decision 90)', () => {
  const shipped = shippedPacks('2026-11-12');
  it('with a home bought before the target year, savings still reach the floor', () => {
    const p = CONTRACT_HOUSEHOLDS.find((h) => h.id === 'early-retiree')!.plan();
    p.realEstate = [{
      id: 'condo', label: 'Condo', locationId: 'us/wa', value: 600_000, purchasePrice: 0, isPrimaryHome: true,
      propertyTaxAnnual: 5_000, insuranceAnnual: 1_500, maintenancePctOfValue: 1, appreciationCategory: 'housing',
      plannedPurchase: { when: { year: 2040, month: 6 }, fromAccountId: 'brokerage' },
    }];
    const sd = withSpendDown(p, { personId: p.household.people[0]!.id, age: 80, floorToday: 100_000 });
    const proj = runProjection(sd, shipped, { band: 'expected', startYear });
    const T = p.household.people[0]!.birth.year + 80;
    const row = proj.years.find((y) => y.year === T)!;
    expect(Math.abs(row.liquidEnd / row.deflator - 100_000)).toBeLessThan(5_000);
    // the extra is level across the purchase, not high before it and gone after
    const extras = proj.years.filter((y) => y.year < T - 6 && y.strategy?.spendDown).map((y) => y.strategy!.spendDown!.extraToday);
    expect(Math.min(...extras)).toBeGreaterThan(0);
    expect(Math.max(...extras) / Math.min(...extras)).toBeLessThan(1.1);
  });
});

describe('an income line names a person in the household (Decision 90)', () => {
  it('an owner who is not in the household stops the projection, naming the line', () => {
    const plan = fixtureHousehold();
    plan.income[0]!.ownerId = 'person-9';
    expect(() => run(plan)).toThrow(/income\.work-1\.ownerId "person-9" is not a person in the household/);
  });
  it('a joint income line is accepted', () => {
    const plan = fixtureHousehold();
    plan.income[0]!.ownerId = 'joint';
    expect(() => run(plan)).not.toThrow();
  });
});

describe('a tax-deferred account follows whoever is alive (Decision 90)', () => {
  // only one tax-deferred account, so any required distribution is its own; person-2 (born 1971) outlives person-1
  const oneDeferred = (change: (p: Plan) => void): Plan => {
    const p = fixtureHousehold();
    p.accounts = p.accounts.filter((a) => a.id !== 'ira-2');
    change(p);
    return p;
  };
  const rmdYears = (p: Plan) => run(p).years.filter((y) => y.rmd > 0).map((y) => y.year);

  it('a joint account keeps its required distributions after the first person dies', () => {
    const p = oneDeferred((plan) => {
      plan.accounts.find((a) => a.id === 'ira-1')!.ownerId = 'joint';
      plan.household.people[0]!.longevityAge = 70; // dies in 2039, before any distribution is required
    });
    const years = rmdYears(p);
    expect(years.length).toBeGreaterThan(10);
    expect(Math.min(...years)).toBeGreaterThan(2039);
  });

  it('the account of a person already past their longevity year when the plan starts passes to the survivor', () => {
    const p = oneDeferred((plan) => {
      plan.household.people[0]!.longevityAge = 56; // 1969 + 56 = 2025, before the 2026 start
      plan.income = plan.income.filter((s) => s.ownerId !== 'person-1');
      plan.accounts.find((a) => a.id === 'roth-1')!.ownerId = 'person-2';
    });
    const years = rmdYears(p);
    expect(years.length).toBeGreaterThan(10);
  });
});

describe('a mortgage with an end date is settled on it (Decision 90)', () => {
  it('a payment too low to clear the loan by its end date leaves nothing owed after it, and the projection says so', () => {
    const plan = fixtureHousehold();
    const home = plan.realEstate[0]!;
    home.mortgage!.endDate = { year: 2030, month: 12 };
    const proj = run(plan);
    const owed = (year: number) => proj.years.find((y) => y.year === year)!.loansOwedEnd[home.id];
    expect(owed(2029)).toBeGreaterThan(200_000);
    expect(owed(2030)).toBe(0);
    expect(owed(2031)).toBe(0);
    expect(proj.warnings.some((w) => /"home"/.test(w) && /end date/.test(w))).toBe(true);
    expect(buildReport(plan, proj).debts.loans.find((l) => l.id === home.id)!.paidOffYear).toBe(2030);
    // the last payment is spending in that year
    const housing = (year: number) => proj.years.find((y) => y.year === year)!.expensesByCategory.housing;
    expect(housing(2030) - housing(2029)).toBeGreaterThan(200_000);
  });

  it('a loan its payments clear before the end date is unchanged, with no warning', () => {
    const plan = fixtureHousehold();
    const withEnd = structuredClone(plan);
    withEnd.realEstate[0]!.mortgage!.endDate = { year: 2060, month: 12 };
    const a = run(plan);
    const b = run(withEnd);
    expect(b.years.map((y) => y.netWorthEnd)).toEqual(a.years.map((y) => y.netWorthEnd));
    expect(b.warnings.filter((w) => /end date/.test(w))).toEqual([]);
  });
});

describe('a snapshot can be restored more than once (Decision 90)', () => {
  it('the country module keeps its own copy: a year closed after a restore does not reach the snapshot', () => {
    const plan = fixtureHousehold();
    const resolver = createResolver(packs, plan.packOverrides);
    const inflation = resolveInflation(plan.assumptions.inflationProfile, resolver, plan.household.homeLocationId);
    const country = COUNTRY_MODULES['us']!.setup({ plan, resolver, inflation, startYear, deathYear: [2064, 2066], sink: { basis: () => {}, warn: () => {} } });
    const snap = country.snapshot();
    country.restore(snap);
    country.closeYear(2026, { magiMedicare: 123_456 } as never);
    expect((country.snapshot() as Map<number, number>).get(2026)).toBe(123_456);
    country.restore(snap);
    expect((country.snapshot() as Map<number, number>).has(2026)).toBe(false);
    expect((snap as Map<number, number>).has(2026)).toBe(false);
  });
});

describe('a plan edited in place gets a fresh spend-down forecast (Decision 90)', () => {
  it('the same plan object, changed, projects as a fresh copy of it does', () => {
    const shipped = shippedPacks('2026-11-12');
    const p = CONTRACT_HOUSEHOLDS.find((h) => h.id === 'early-retiree')!.plan();
    const sd = withSpendDown(p, { personId: p.household.people[0]!.id, age: 80, floorToday: 100_000 });
    runProjection(sd, shipped, { band: 'expected', startYear });
    sd.oneTime.push({ id: 'roof', label: 'Roof', amount: 250_000, when: { year: 2035, month: 1 }, category: 'housing' });
    const reused = runProjection(sd, shipped, { band: 'expected', startYear }).years.map((y) => y.liquidEnd);
    const fresh = runProjection(structuredClone(sd), shipped, { band: 'expected', startYear }).years.map((y) => y.liquidEnd);
    expect(reused).toEqual(fresh);
  });
});

describe('a pack changed in place gets a fresh spend-down forecast (Decision 90)', () => {
  it('the same plan on the same pack set, its standard deduction changed, projects as a fresh copy does', () => {
    const own = fixturePacks();
    const p = simpleHousehold(90);
    p.budget.push({ ...p.budget[0]!, id: 'travel', label: 'travel', essential: false });
    const sd = withSpendDown(p, { personId: 'person-1', age: 80, floorToday: 100_000 });
    runProjection(sd, own, { band: 'expected', startYear });
    // raise every standard deduction in the set, in place
    let changed = 0;
    const walk = (v: unknown, under: boolean): void => {
      if (v === null || typeof v !== 'object') return;
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (under && typeof x === 'number' && x > 0) {
          (v as Record<string, unknown>)[k] = x + 35_000;
          changed++;
        } else walk(x, under || k === 'standardDeduction');
      }
    };
    walk(own, false);
    expect(changed).toBeGreaterThan(0);
    const reused = runProjection(sd, own, { band: 'expected', startYear }).years.map((y) => y.liquidEnd);
    const fresh = runProjection(structuredClone(sd), own, { band: 'expected', startYear }).years.map((y) => y.liquidEnd);
    expect(reused).toEqual(fresh);
  });
});

describe('every cash account pays for spending (Decision 90)', () => {
  it('a second cash account is used before any savings are drawn', () => {
    const p = fixtureHousehold();
    p.income = [];
    for (const person of p.household.people) person.retirement = { year: 2026, month: 1 };
    p.accounts.find((a) => a.id === 'cash')!.balance = 1_000;
    p.accounts.push({ id: 'savings', label: 'savings', ownerId: 'joint', taxTreatment: 'cash', balance: 400_000, returnKey: 'cash', contributions: [] });
    const proj = run(p);
    const y = proj.years[0]!;
    expect(y.balancesEnd['savings']).toBeLessThan(350_000);
    expect(proj.months.filter((m) => m.year === 2026).reduce((s, m) => s + m.withdrawals.taxable + m.withdrawals.taxDeferred + m.withdrawals.taxFree, 0)).toBe(0);
    expect(y.balancesEnd['cash']).toBeGreaterThanOrEqual(0);
  });
});

describe('a month with nothing left to pay from counts as running out (Decision 90)', () => {
  it('eleven unfunded months and a December windfall is a depleted year, in the headline and in Monte Carlo', () => {
    const p = simpleHousehold(70);
    p.accounts = p.accounts.filter((a) => a.id === 'cash');
    p.income = [{ id: 'gift', label: 'gift', ownerId: 'person-1', kind: 'windfall', amountPerYear: 5_000_000, from: { year: 2026, month: 12 }, to: null, colaCategory: 'none', taxable: false }];
    const proj = run(p);
    expect(proj.years[0]!.liquidEnd).toBeGreaterThan(0);
    expect(proj.headline.depletionYear).toBe(2026);
    expect(proj.years[0]!.shortfallMonth).toBe(1);
    expect(proj.years[1]!.shortfallMonth).toBeUndefined();
    const mc = runMonteCarlo(p, packs, { band: 'expected', startYear, paths: 5, seed: 1 });
    expect(mc.successRatePct).toBe(0);
  });
  it('a December tax bill nothing is left to pay marks December', () => {
    const p = simpleHousehold(60);
    p.accounts = p.accounts.filter((a) => a.id === 'cash');
    p.budget[0]!.amount = 5_000;
    const y = run(p).years[0]!;
    expect(y.balancesEnd['cash']).toBeLessThan(0);
    expect(y.shortfallMonth).toBe(12);
  });
  it('a funded plan has no shortfall month', () => {
    expect(run(fixtureHousehold()).years.every((y) => y.shortfallMonth === undefined)).toBe(true);
  });
});

describe('the premium credit is priced on the income the year ends with (Decision 90)', () => {
  it('a household living on tax-deferred savings: the income the credit was priced on is close to the year\'s own', () => {
    const p = simpleHousehold(90);
    p.accounts = [
      { id: 'ira', label: 'ira', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 500_000, returnKey: 'equity', contributions: [] },
      { id: 'cash', label: 'cash', ownerId: 'person-1', taxTreatment: 'cash', balance: 0, returnKey: 'zero', contributions: [] },
    ];
    p.income = [];
    p.budget[0]!.amount = 2_500;
    usPlan(p).accountRules = [{ accountId: 'ira', penaltyExempt: true }];
    usPlan(p).coverage = { segments: [{ personId: 'person-1', fromAge: 0, toAge: 64, coverage: 'marketplace', tier: 'silver', oopOverrideAnnual: 1_440 }, { personId: 'person-1', fromAge: 65, toAge: 130, coverage: 'medicare', medigapLetter: 'G', oopOverrideAnnual: 1_440 }], assumeEnhancedCreditsExtended: false };
    const proj = run(p);
    const row = proj.healthcare.find((h) => h.year === 2026 && h.coverage === 'marketplace')!;
    expect(row.credit).toBeGreaterThan(0);
    expect(Math.abs(row.cliff!.projectedIncome - proj.years[0]!.magi)).toBeLessThan(1_000);
  });
});

describe('money moved out of a tax-deferred account counts toward its required distribution (Decision 90)', () => {
  const aged = (transfer: number): Plan => {
    const p = simpleHousehold(95);
    p.household.people[0]!.birth = { year: 1946, month: 1 }; // 80 in 2026
    p.accounts = [
      { id: 'ira', label: 'ira', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 400_000, returnKey: 'zero', contributions: [] },
      { id: 'cash', label: 'cash', ownerId: 'person-1', taxTreatment: 'cash', balance: 500_000, returnKey: 'zero', contributions: [] },
    ];
    if (transfer > 0) p.transfers = [{ id: 't', kind: 'transfer', fromAccountId: 'ira', toAccountId: 'cash', amount: transfer, when: { year: 2026, month: 1 } }];
    return p;
  };
  it('a January transfer larger than the requirement leaves nothing more to take in December', () => {
    const required = run(aged(0)).years[0]!.rmd;
    expect(required).toBeGreaterThan(10_000);
    const proj = run(aged(required + 5_000));
    expect(proj.years[0]!.balancesEnd['ira']).toBeCloseTo(400_000 - required - 5_000, 2);
  });
  it('a transfer smaller than the requirement leaves only the rest to take', () => {
    const required = run(aged(0)).years[0]!.rmd;
    const proj = run(aged(required - 4_000));
    expect(proj.years[0]!.balancesEnd['ira']).toBeCloseTo(400_000 - required, 2);
  });
});

describe('selling below cost removes the cost of what was sold (Decision 90)', () => {
  const book = () => {
    const p = simpleHousehold(90);
    const b = createBook(p, ['person-1'], () => false);
    const i = b.index.get('taxable')!;
    b.balance[i] = 10_000;
    b.basis[i] = 20_000;
    return { b, i };
  };
  it('half of an account worth half its cost: half the cost goes with it, and no gain is recognised', () => {
    const { b, i } = book();
    expect(takeFrom(b, i, 5_000)).toEqual({ taken: 5_000, gain: 0 });
    expect(b.basis[i]).toBeCloseTo(10_000, 9);
  });
  it('turnover below cost resets the cost of the part turned over', () => {
    const { b, i } = book();
    b.turnoverPct[i] = 10;
    expect(realiseTurnover(b, i)).toBe(0);
    expect(b.basis[i]).toBeCloseTo(19_000, 9);
  });
});

describe('contributions stop when the contributor dies (Decision 90)', () => {
  it('an account that passed to the survivor takes no more of the first owner\'s contributions or match', () => {
    const p = fixtureHousehold();
    p.household.people[0]!.longevityAge = 58; // 1969 + 58 = 2027
    p.accounts.find((a) => a.id === 'ira-1')!.contributions = [{ from: { year: 2026, month: 1 }, to: null, amountPerYear: 12_000, employerMatchPerYear: 6_000, inflates: false }];
    const proj = run(p);
    const y = (year: number) => proj.years.find((r) => r.year === year)!;
    expect(y(2027).contributions).toBeGreaterThan(0);
    expect(y(2028).contributions).toBe(0);
    expect(y(2030).contributions).toBe(0);
  });
});

describe('the first Medicare income estimate uses the income as paid (Decision 90)', () => {
  const pensioner = (from: number, amount: number, cola: number): Plan => {
    const p = simpleHousehold(95);
    p.household.people[0]!.birth = { year: 1956, month: 1 };
    p.income = [{ id: 'pension', label: 'pension', ownerId: 'person-1', kind: 'pension', amountPerYear: amount, from: { year: from, month: 1 }, to: null, colaCategory: 'none', colaFixedPct: cola, taxable: true }];
    usPlan(p).coverage = { segments: [{ personId: 'person-1', fromAge: 65, toAge: 130, coverage: 'medicare', medigapLetter: 'G', oopOverrideAnnual: 1_440 }], assumeEnhancedCreditsExtended: false };
    return p;
  };
  it('a pension that has grown since it started is priced like the same amount starting now', () => {
    const grown = run(pensioner(2016, 150_000, 5));
    const paid = grown.years[0]!.incomeBySource.pension;
    expect(paid).toBeGreaterThan(240_000);
    const flat = run(pensioner(2026, paid, 5));
    const hc = (proj: typeof grown) => proj.healthcare.find((h) => h.year === 2026)!;
    expect(hc(flat).surcharge).toBeGreaterThan(0);
    expect(hc(grown).surcharge).toBeCloseTo(hc(flat).surcharge, 2);
  });
});

describe('a rental bought in a month earns that month\'s rent (Decision 90)', () => {
  it('bought in January, it pays twelve months of rent in its first year', () => {
    const p = fixtureHousehold();
    p.realEstate.push({
      id: 'flat', label: 'Flat', locationId: 'us/ca/fremont', value: 300_000, purchasePrice: 0, isPrimaryHome: false, rentalIncomeAnnual: 12_000,
      propertyTaxAnnual: 3_000, insuranceAnnual: 1_000, maintenancePctOfValue: 1,
      plannedPurchase: { when: { year: 2026, month: 1 }, fromAccountId: 'brokerage' },
    });
    const proj = run(p);
    const rent = (year: number) => proj.years.find((y) => y.year === year)!.incomeBySource.rental;
    expect(rent(2026) * 1.03).toBeCloseTo(rent(2027), 2);
  });
});

describe('a month\'s withdrawals include money taken for a named expense (Decision 90)', () => {
  it('a January expense paid from the IRA shows as a January tax-deferred withdrawal', () => {
    const p = fixtureHousehold();
    p.oneTime = [{ id: 'boat', label: 'Boat', amount: 10_000, when: { year: 2026, month: 1 }, category: 'leisure', fromAccountId: 'ira-1' }];
    const jan = run(p).months.find((m) => m.year === 2026 && m.month === 1)!;
    expect(jan.withdrawals.taxDeferred).toBeCloseTo(10_000, 2);
  });
});

describe('a year split evenly between places is taxed where the household lived later (Decision 90)', () => {
  it('five months, five months, then two elsewhere: the later of the two five-month homes', () => {
    const household = { ...fixtureHousehold().household, relocations: [
      { id: 'nv', when: { year: 2026, month: 6 }, homeLocationId: 'us/nv', taxResidence: 'us-nv' },
      { id: 'tx', when: { year: 2026, month: 11 }, homeLocationId: 'us/tx', taxResidence: 'us-tx' },
    ] };
    expect(taxResidenceForYear(household, 2026)).toBe('us-nv');
    expect(taxResidenceForYear(household, 2027)).toBe('us-tx');
    expect(taxResidenceForYear({ ...household, relocations: [] }, 2026)).toBe('us-ca');
  });
  it('a half-year move still goes to the home at the end of the year', () => {
    const household = { ...fixtureHousehold().household, relocations: [{ id: 'nv', when: { year: 2026, month: 7 }, homeLocationId: 'us/nv', taxResidence: 'us-nv' }] };
    expect(taxResidenceForYear(household, 2026)).toBe('us-nv');
  });
});

describe('a loan with a home bought later needs a usable term and share (Decision 90)', () => {
  const withLoan = (loan: { sharePct: number; ratePct: number; termYears: number }): Plan => {
    const p = fixtureHousehold();
    p.realEstate.push({
      id: 'cabin', label: 'Cabin', locationId: 'us/ca/fremont', value: 400_000, purchasePrice: 0, isPrimaryHome: false,
      propertyTaxAnnual: 4_000, insuranceAnnual: 1_500, maintenancePctOfValue: 1,
      plannedPurchase: { when: { year: 2030, month: 6 }, fromAccountId: 'brokerage', loan },
    });
    return p;
  };
  it('a term of zero years, or a share over the whole price, stops the projection naming the field', () => {
    expect(() => run(withLoan({ sharePct: 50, ratePct: 6, termYears: 0 }))).toThrow(/realEstate\.cabin\.plannedPurchase\.loan/);
    expect(() => run(withLoan({ sharePct: 120, ratePct: 6, termYears: 30 }))).toThrow(/realEstate\.cabin\.plannedPurchase\.loan/);
    expect(() => run(withLoan({ sharePct: 50, ratePct: 6, termYears: 30 }))).not.toThrow();
  });
});
