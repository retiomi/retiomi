// Decision 107 (criterion 68): climbing over the line where the premium credit starts. In a marketplace year the
// income ceiling holds, a year whose cover has no credit because its income is under the line (or did not settle at
// that line) moves tax-deferred money in December: converted into the same owner's tax-free account, or withdrawn to
// cash where that owner has none. No year is committed with money moved and no credit.

import { describe, expect, it } from 'vitest';
import type { Pack } from '@planner/packs';
import {
  CATALOGUE,
  CLIMB_TRIALS,
  CONTRACT_HOUSEHOLDS,
  DEFAULT_INCOME_CEILING,
  climbAim,
  climbHolds,
  climbKept,
  climbReason,
  createLeverContext,
  runProjection,
  strategyChecks,
  strategyPresets,
  usPlan,
  type ClimbTrial,
  type Plan,
  type Projection,
  type WithdrawalPolicy,
  type YearRow,
} from '../src/index.js';
import { fixtureHousehold, flatAccount, floorHousehold, lowIncomeCouple, withCeilingPolicy } from './fixtures/household.js';
import { notExpandedPacks } from './fixtures/packs.js';
import { shippedPacks } from './fixtures/shipped.js';

type Ceiling = Extract<WithdrawalPolicy, { kind: 'incomeCeiling' }>;
const opts = { band: 'expected' as const, startYear: 2026 };
const FOURTH = 'Income stays over the line where the premium credit starts or Medicaid ends';
const packs = notExpandedPacks();
const H = floorHousehold;
const account = flatAccount;
const withPolicy = withCeilingPolicy;
const packsWith = (expanded: boolean): Record<string, Pack> => notExpandedPacks(expanded);

interface Run {
  p: Projection;
  trials: Map<number, ClimbTrial[]>;
}
function run(plan: Plan, withPacks: Record<string, Pack> = packs): Run {
  const trials = new Map<number, ClimbTrial[]>();
  const p = runProjection(plan, withPacks, { ...opts, onClimbTrial: (year, t) => trials.set(year, [...(trials.get(year) ?? []), t]) });
  return { p, trials };
}
const rowOf = (p: Projection, year: number): YearRow => p.years.find((y) => y.year === year) as YearRow;
const climbOf = (p: Projection, year: number) => rowOf(p, year).strategy?.incomeCeiling?.climb;
const ceilingOf = (p: Projection, year: number) => rowOf(p, year).strategy!.incomeCeiling!;
const marketplaceYears = (p: Projection): number[] => [...new Set(p.healthcare.filter((h) => h.cliff).map((h) => h.year))].sort((a, b) => a - b);
const credit = (p: Projection, year: number): number => p.healthcare.filter((h) => h.year === year && h.cliff).reduce((s, h) => s + h.credit, 0);
const underLineWarnings = (p: Projection, year: number): string[] => p.warnings.filter((w) => w.includes(String(year)) && /under the line where the premium credit starts/.test(w));
const fourth = (plan: Plan, p: Projection) => strategyChecks(plan, p).find((c) => c.check === FOURTH)!;

/** Decision 107's promise for one projection: no year with the climb's money moved and no credit, or with income
 *  under the line or over the ceiling. */
function expectNoWastedClimb(p: Projection): void {
  for (const y of p.years) {
    const c = y.strategy?.incomeCeiling?.climb;
    if (!c || c.converted + c.withdrawn <= 0) continue;
    expect(c.reached, `${y.year} moved money`).toBe(true);
    expect(credit(p, y.year), `${y.year} credit`).toBeGreaterThan(0);
    expect(y.magi, `${y.year} over the line`).toBeGreaterThanOrEqual(c.line - 0.005);
    expect(y.magi, `${y.year} under the ceiling`).toBeLessThanOrEqual(y.strategy!.incomeCeiling!.ceiling);
  }
}

describe('the climb on H (Decision 107)', () => {
  const plan = H();
  const before = structuredClone(plan);
  const { p, trials } = run(plan);
  const off = run(H({ policy: { ...DEFAULT_INCOME_CEILING, climb: false } })).p;
  const years = marketplaceYears(p);

  it('lifts every marketplace year over the line, to the target, with a credit and no warning', () => {
    expect(years).toEqual([2026, 2027, 2028, 2029, 2030]);
    for (const year of years) {
      const y = rowOf(p, year);
      const c = climbOf(p, year)!;
      const lastStep = Math.abs((trials.get(year)!.at(-1)!.amount) - (trials.get(year)!.at(-2)?.amount ?? 0));
      expect(c.reached).toBe(true);
      expect(c.target).toBeCloseTo(c.line * 1.02, 6);
      expect(y.magi).toBeGreaterThanOrEqual(c.line);
      expect(y.magi).toBeLessThanOrEqual(ceilingOf(p, year).ceiling);
      expect(Math.abs(y.magi - c.target) <= 50 || (y.magi > c.target && y.magi - c.target <= lastStep)).toBe(true);
      expect(credit(p, year)).toBeGreaterThan(0);
      expect(underLineWarnings(p, year)).toEqual([]);
    }
    expectNoWastedClimb(p);
  });

  it('leaves the plan passed in unchanged', () => {
    expect(plan).toEqual(before);
  });

  it('moves the converted amount from the tax-deferred account into the same owner tax-free account, to the cent, with a report marked byPolicy', () => {
    const year = years[0]!;
    const c = climbOf(p, year)!;
    expect(c.converted).toBeGreaterThan(0);
    expect(c.withdrawn).toBe(0);
    expect(rowOf(off, year).balancesEnd['ira']! - rowOf(p, year).balancesEnd['ira']!).toBeCloseTo(c.converted, 2);
    expect(rowOf(p, year).balancesEnd['roth']! - rowOf(off, year).balancesEnd['roth']!).toBeCloseTo(c.converted, 2);
    // the policy's part of the row's conversions: the plan lists none
    expect(rowOf(p, year).conversions).toBeCloseTo(c.converted, 2);
    const reports = p.conversions.years.filter((r) => r.year === year);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.byPolicy).toBe(true);
    expect(reports[0]!.amount).toBeCloseTo(c.converted, 2);
    // the conversion's tax is paid beside it (from cash here), never out of the amount converted: cash differs from
    // the same year without the climb by the tax paid and the premium the credit saves, and by nothing else
    expect(rowOf(p, year).taxes.total).toBeGreaterThan(0);
    const premiumSaved = rowOf(off, year).healthcarePremiums - rowOf(p, year).healthcarePremiums;
    expect(premiumSaved).toBeCloseTo(credit(p, year), 2);
    expect(rowOf(p, year).balancesEnd['cash']! - rowOf(off, year).balancesEnd['cash']!).toBeCloseTo(premiumSaved - rowOf(p, year).taxes.total, 2);
  });

  it('dates the movement in December', () => {
    const year = years[0]!;
    const months = p.months.filter((m) => m.year === year);
    expect(months[10]!.balancesEnd['ira']).toBe(500_000);
    expect(months[10]!.balancesEnd['roth']).toBe(100_000);
    expect(500_000 - months[11]!.balancesEnd['ira']!).toBeCloseTo(climbOf(p, year)!.converted, 2);
  });

  it('the first trial moves the target less the income the year ended with as the ceiling left it', () => {
    const year = years[0]!;
    const c = climbOf(p, year)!;
    expect(trials.get(year)![0]!.amount).toBeCloseTo(c.target - rowOf(off, year).magi, 6);
  });

  it('runs at most CLIMB_TRIALS in an eligible year', () => {
    expect(CLIMB_TRIALS).toBe(4);
    for (const year of years) {
      expect(trials.get(year)!.length).toBeGreaterThanOrEqual(1);
      expect(trials.get(year)!.length).toBeLessThanOrEqual(CLIMB_TRIALS);
    }
    // no trial outside the marketplace years
    expect([...trials.keys()].sort()).toEqual(years);
  });

  it('passes the fourth check, whose detail counts the lifted years and holds no dollar figure', () => {
    const check = fourth(plan, p);
    expect(check.passed).toBe(true);
    expect(check.detail).toBe('Lifted over the line in 5 years, first 2026');
    expect(check.detail).not.toMatch(/\$/);
  });

  it('climb: false moves nothing: the years end under the line, the warning names them and the fourth check fails', () => {
    const offPlan = H({ policy: { ...DEFAULT_INCOME_CEILING, climb: false } });
    for (const year of years) {
      expect(climbOf(off, year)).toBeUndefined();
      expect(rowOf(off, year).conversions).toBe(0);
      expect(credit(off, year)).toBe(0);
      expect(underLineWarnings(off, year)).toHaveLength(1);
    }
    const check = fourth(offPlan, off);
    expect(check.passed).toBe(false);
    expect(check.detail).toBe('Under in 5 years, first 2026; there is no credit in those years');
  });

  it('a plan with neither field projects to the cent as one with both written at the defaults', () => {
    const written = run(H({ policy: { ...DEFAULT_INCOME_CEILING, climb: true, climbMarginPct: 2 } })).p;
    expect(written.years).toEqual(p.years);
    expect(written.headline).toEqual(p.headline);
  });

  it('a margin of 0 ends each year at or over the line; 25 at or over the line plus a quarter', () => {
    const zero = run(H({ policy: { ...DEFAULT_INCOME_CEILING, climbMarginPct: 0 } })).p;
    const quarter = run(H({ policy: { ...DEFAULT_INCOME_CEILING, climbMarginPct: 25 } })).p;
    for (const year of years) {
      const z = climbOf(zero, year)!;
      expect(z.target).toBe(z.line);
      expect(rowOf(zero, year).magi).toBeGreaterThanOrEqual(z.line);
      expect(rowOf(zero, year).magi).toBeLessThanOrEqual(z.line + 50);
      const q = climbOf(quarter, year)!;
      expect(q.target).toBeCloseTo(q.line * 1.25, 6);
      expect(rowOf(quarter, year).magi).toBeGreaterThanOrEqual(q.line * 1.25 - 0.005);
    }
    expectNoWastedClimb(zero);
    expectNoWastedClimb(quarter);
  });

  it('a margin of 25 is not climbed where the line plus a quarter is over the ceiling', () => {
    const low = run(H({ policy: { kind: 'incomeCeiling', fplPct: 120, marginToday: 0, climbMarginPct: 25 } })).p;
    for (const year of years) {
      expect(climbOf(low, year)).toMatchObject({ converted: 0, withdrawn: 0, reached: false, reason: 'targetOverCeiling' });
    }
  });

  it('with the ceiling between the line and the target nothing is moved, no trial runs, and the detail says so', () => {
    const policy: Ceiling = { kind: 'incomeCeiling', fplPct: 101, marginToday: 0, climbMarginPct: 2 };
    const tight = run(H({ policy }));
    expect(tight.trials.size).toBe(0);
    for (const year of years) {
      const c = climbOf(tight.p, year)!;
      expect(ceilingOf(tight.p, year).ceiling).toBeLessThan(c.target);
      expect(ceilingOf(tight.p, year).ceiling).toBeGreaterThan(c.line);
      expect(c).toMatchObject({ converted: 0, withdrawn: 0, reached: false, reason: 'targetOverCeiling' });
      expect(rowOf(tight.p, year).conversions).toBe(0);
    }
    const check = fourth(H({ policy }), tight.p);
    expect(check.passed).toBe(false);
    expect(check.detail).toBe('Under in 5 years, first 2026; there is no credit in those years. Not lifted in 5 years, first 2026. The ceiling is set under the line plus its margin');
  });

  it('in a state that has expanded Medicaid the years are priced as Medicaid and nothing is moved', () => {
    const expanded = run(H(), packsWith(true));
    expect(expanded.trials.size).toBe(0);
    for (const year of years) {
      expect(expanded.p.healthcare.filter((h) => h.year === year && h.cliff).every((h) => h.medicaid === true)).toBe(true);
      expect(climbOf(expanded.p, year)).toBeUndefined();
      expect(rowOf(expanded.p, year).conversions).toBe(0);
    }
  });

  it('a year that settles with a credit runs no climb trial', () => {
    // a pension over the line: every marketplace year has its credit without help
    const pensioned: Plan = { ...H(), income: [{ id: 'pension', label: 'pension', ownerId: 'person-1', kind: 'pension', amountPerYear: 40_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'general', taxable: true }] };
    const r = run(pensioned);
    expect(r.trials.size).toBe(0);
    for (const year of marketplaceYears(r.p)) {
      expect(credit(r.p, year)).toBeGreaterThan(0);
      expect(climbOf(r.p, year)).toBeUndefined();
    }
  });
});

describe('where the money goes (Decision 107)', () => {
  it('with no tax-free account the amount is withdrawn to cash, and before the penalty age it carries the early-withdrawal penalty', () => {
    // aged 58 in the first year
    const accounts = [account('ira', 'taxDeferred', 500_000), account('cash', 'cash', 300_000)];
    const { p } = run(H({ accounts, birthYear: 1968 }));
    const off = run(H({ accounts, birthYear: 1968, policy: { ...DEFAULT_INCOME_CEILING, climb: false } })).p;
    const year = 2026;
    const c = climbOf(p, year)!;
    expect(c.reached).toBe(true);
    expect(c.converted).toBe(0);
    expect(c.withdrawn).toBeGreaterThan(0);
    expect(rowOf(p, year).conversions).toBe(0);
    expect(p.conversions.years.filter((r) => r.year === year)).toEqual([]);
    expect(rowOf(off, year).balancesEnd['ira']! - rowOf(p, year).balancesEnd['ira']!).toBeCloseTo(c.withdrawn, 2);
    expect(rowOf(p, year).taxes.recognised.taxDeferredWithdrawals).toBeCloseTo(c.withdrawn, 2);
    expect(rowOf(p, year).withdrawals).toBeCloseTo(c.withdrawn, 2);
    // kept as cash: what cash gains over the same year without the climb is the amount less the tax and the penalty
    // it brings, plus the premium the credit saves
    expect(rowOf(p, year).taxes.penalties).toBeGreaterThan(0);
    expect(rowOf(off, year).taxes.penalties).toBe(0);
    const cashGain = rowOf(p, year).balancesEnd['cash']! - rowOf(off, year).balancesEnd['cash']!;
    const premiumSaved = rowOf(off, year).healthcarePremiums - rowOf(p, year).healthcarePremiums;
    expect(cashGain).toBeCloseTo(c.withdrawn - rowOf(p, year).taxes.total + premiumSaved, 2);
    expect(credit(p, year)).toBeGreaterThan(0);
    expectNoWastedClimb(p);
  });

  it('past the penalty age a withdrawal carries no penalty', () => {
    const { p } = run(H({ accounts: [account('ira', 'taxDeferred', 500_000), account('cash', 'cash', 300_000)] }));
    expect(climbOf(p, 2026)!.withdrawn).toBeGreaterThan(0);
    expect(rowOf(p, 2026).taxes.penalties).toBe(0);
  });

  it('with two owners of whom one has a tax-free account, that owner part is converted and the other withdrawn', () => {
    const b = H();
    const second = { ...fixtureHousehold().household.people[1]!, birth: { year: 1966, month: 1 }, retirement: { year: 2025, month: 12 } };
    const us = usPlan(fixtureHousehold());
    const couple: Plan = {
      ...b,
      household: { ...b.household, people: [...b.household.people, second] },
      // owner A holds too little to reach the target alone, so the rest comes from owner B, who has no tax-free account
      accounts: [account('ira-a', 'taxDeferred', 6_000), account('ira-b', 'taxDeferred', 500_000, 'person-2'), account('roth-a', 'taxFree', 100_000), account('cash', 'cash', 300_000, 'joint')],
      modules: { us: { ...usPlan(b), filingStatus: 'marriedJoint', coverage: { segments: us.coverage.segments, assumeEnhancedCreditsExtended: false } } },
    };
    const { p } = run(couple);
    const c = climbOf(p, 2026)!;
    expect(c.reached).toBe(true);
    expect(c.converted).toBeCloseTo(6_000, 2);
    expect(c.withdrawn).toBeGreaterThan(0);
    expect(rowOf(p, 2026).balancesEnd['ira-a']).toBeCloseTo(0, 2);
    expect(rowOf(p, 2026).balancesEnd['roth-a']).toBeCloseTo(106_000, 2);
    expect(500_000 - rowOf(p, 2026).balancesEnd['ira-b']!).toBeCloseTo(c.withdrawn, 2);
    expect(rowOf(p, 2026).conversions).toBeCloseTo(c.converted, 2);
    expectNoWastedClimb(p);
  });

  it('draws two tax-deferred accounts in the withdrawal order, not in proportion', () => {
    const accounts = [account('ira-x', 'taxDeferred', 10_000), account('ira-y', 'taxDeferred', 400_000), account('roth', 'taxFree', 100_000), account('cash', 'cash', 300_000)];
    // within the tax-deferred tier the withdrawal order takes x, the first listed, before y
    const { p } = run(H({ accounts }));
    const c = climbOf(p, 2026)!;
    const fromX = 10_000 - rowOf(p, 2026).balancesEnd['ira-x']!;
    const fromY = 400_000 - rowOf(p, 2026).balancesEnd['ira-y']!;
    expect(fromX + fromY).toBeCloseTo(c.converted, 2);
    // x is emptied before y is touched
    expect(fromX).toBeCloseTo(10_000, 2);
    expect(fromY).toBeCloseTo(c.converted - 10_000, 2);
    const months = p.months.filter((m) => m.year === 2026);
    expect(months[10]!.balancesEnd['ira-x']).toBe(10_000);
    expect(months[10]!.balancesEnd['ira-y']).toBe(400_000);
    expect(p.conversions.years.filter((r) => r.year === 2026 && r.byPolicy)).toHaveLength(2);
  });
});

describe('when the savings do not reach (Decision 107)', () => {
  const line = climbOf(run(H()).p, 2026)!.line;
  const target = climbOf(run(H()).p, 2026)!.target;

  it('savings that reach the line and not the target are all moved, and the year has its credit', () => {
    const balance = (line + target) / 2;
    const { p } = run(H({ accounts: [account('ira', 'taxDeferred', balance), account('roth', 'taxFree', 100_000), account('cash', 'cash', 300_000)] }));
    const c = climbOf(p, 2026)!;
    expect(c.reached).toBe(true);
    expect(c.converted).toBeCloseTo(balance, 2);
    expect(rowOf(p, 2026).balancesEnd['ira']).toBeCloseTo(0, 2);
    expect(rowOf(p, 2026).magi).toBeGreaterThanOrEqual(line);
    expect(rowOf(p, 2026).magi).toBeLessThan(target);
    expect(credit(p, 2026)).toBeGreaterThan(0);
    expectNoWastedClimb(p);
  });

  it('savings too small to reach the line move nothing, with notEnoughSavings, and the detail says the savings were not enough', () => {
    const plan = H({ accounts: [account('ira', 'taxDeferred', 5_000), account('roth', 'taxFree', 100_000), account('cash', 'cash', 300_000)] });
    const { p } = run(plan);
    for (const year of marketplaceYears(p)) {
      expect(climbOf(p, year)).toMatchObject({ converted: 0, withdrawn: 0, reached: false, reason: 'notEnoughSavings' });
      expect(rowOf(p, year).conversions).toBe(0);
      expect(rowOf(p, year).balancesEnd['ira']).toBe(5_000);
      expect(credit(p, year)).toBe(0);
      expect(underLineWarnings(p, year)).toHaveLength(1);
    }
    const check = fourth(plan, p);
    expect(check.passed).toBe(false);
    expect(check.detail).toBe('Under in 5 years, first 2026; there is no credit in those years. Not lifted in 5 years, first 2026. The tax-deferred savings left were not enough to win the credit');
  });
});

describe('a year that straddles the line (Decision 107)', () => {
  /** A couple who pay the premium out of savings that add income: priced with no credit the year's income is over the
   *  line, priced with the credit it is under, so the year does not settle on its own. */
  function straddler(deferred: number): Plan {
    const b = lowIncomeCouple();
    const plan: Plan = {
      ...b,
      income: [],
      accounts: [
        { id: 'ira-1', label: 'ira-1', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: deferred, returnKey: 'equity', contributions: [] },
        ...(deferred < 1_000_000
          ? [{ id: 'brokerage', label: 'brokerage', ownerId: 'joint' as const, taxTreatment: 'taxable' as const, balance: 3_000_000, returnKey: 'equity', taxable: { costBasis: 0, turnoverPct: 0, dividendYieldPct: 0, qualifiedSharePct: 100 }, contributions: [] }]
          : []),
        { id: 'cash', label: 'cash', ownerId: 'joint', taxTreatment: 'cash', balance: 1_000, returnKey: 'cash', contributions: [] },
      ],
      budget: b.budget.map((l) => ({ ...l, amount: 1_000 })),
    };
    usPlan(plan).accountRules = [{ accountId: 'ira-1', penaltyExempt: true }, { accountId: 'cash', penaltyExempt: true }];
    usPlan(plan).coverage.assumeEnhancedCreditsExtended = false;
    return withPolicy(plan, { kind: 'incomeCeiling', fplPct: 400, marginToday: 0 });
  }

  it('with too little tax-deferred money left nothing is moved, the year is committed as the ceiling left it, and it is counted as not lifted although it is not under the line', () => {
    const plan = straddler(300);
    const { p, trials } = run(plan);
    const off = run({ ...plan, strategy: { withdrawal: [{ id: 'ceiling', start: { kind: 'start' }, policy: { kind: 'incomeCeiling', fplPct: 400, marginToday: 0, climb: false } }] } }).p;
    const year = 2026;
    const c = climbOf(p, year)!;
    expect(off.healthcare.filter((h) => h.year === year && h.cliff).every((h) => h.unsettled === true)).toBe(true);
    expect(c).toMatchObject({ converted: 0, withdrawn: 0, reached: false, reason: 'notEnoughSavings' });
    // committed as the ceiling left it: the same year to the cent as with the climb off, apart from the trace
    const { strategy: _a, ...withClimb } = rowOf(p, year);
    const { strategy: _b, ...without } = rowOf(off, year);
    expect(withClimb).toEqual(without);
    expect(rowOf(p, year).magi).toBeGreaterThanOrEqual(c.line);
    expect(credit(p, year)).toBe(0);
    // the first trial starts from the income of the run priced with the credit, which is under the line
    expect(trials.get(year)![0]!.amount).toBeGreaterThan(c.target - c.line);
    const check = fourth(plan, p);
    expect(check.detail).toContain('Not lifted in');
    expect(check.detail).toContain(`first ${year}`);
    expect(check.detail).toContain('The tax-deferred savings left were not enough to win the credit');
    expectNoWastedClimb(p);
  });

  it('with enough left each year settles with a credit at or over the line, or is not lifted with a reason', () => {
    const plan = straddler(3_000_000);
    const { p, trials } = run(plan);
    const off = run({ ...plan, strategy: { withdrawal: [{ id: 'ceiling', start: { kind: 'start' }, policy: { kind: 'incomeCeiling', fplPct: 400, marginToday: 0, climb: false } }] } }).p;
    const years = marketplaceYears(p);
    expect(years.length).toBeGreaterThan(5);
    expect(off.healthcare.filter((h) => h.year === years[0] && h.cliff).every((h) => h.unsettled === true)).toBe(true);
    let lifted = 0;
    for (const year of years) {
      const c = climbOf(p, year);
      if (!c) continue;
      if (c.reached) {
        lifted++;
        expect(credit(p, year)).toBeGreaterThan(0);
        expect(rowOf(p, year).magi).toBeGreaterThanOrEqual(c.line);
        expect(p.healthcare.filter((h) => h.year === year && h.cliff).every((h) => h.unsettled === undefined)).toBe(true);
      } else {
        expect(['notEnoughSavings', 'overCeiling', 'notSettled', 'targetOverCeiling']).toContain(c.reason);
      }
      expect(trials.get(year)!.length).toBeLessThanOrEqual(CLIMB_TRIALS);
    }
    expect(lifted).toBeGreaterThan(0);
    // an unsettled year's first amount is the target less its credit-priced income, which is under the line: never
    // the target less the income it was committed with, which is already over the line
    const first = years[0]!;
    const c = climbOf(p, first)!;
    expect(rowOf(off, first).magi).toBeGreaterThanOrEqual(c.line);
    expect(trials.get(first)![0]!.amount).toBeGreaterThan(c.target - c.line);
    expectNoWastedClimb(p);
  });
});

describe('the reason and the amount kept, as functions of the trials (Decision 107)', () => {
  const line = 21_640;
  const target = 22_072.8;
  const ceiling = 84_560;
  const t = (over: Partial<ClimbTrial>): ClimbTrial => ({ amount: 1_000, converted: 1_000, withdrawn: 0, exhausted: false, credited: false, income: 0, stepIncome: 0, ...over });

  it('a trial over the line with no credit never holds', () => {
    expect(climbHolds(t({ credited: false, income: 23_000 }), line, ceiling)).toBe(false);
    expect(climbHolds(t({ credited: true, income: 23_000 }), line, ceiling)).toBe(true);
    expect(climbHolds(t({ credited: true, income: 21_000 }), line, ceiling)).toBe(false);
    expect(climbHolds(t({ credited: true, income: 90_000 }), line, ceiling)).toBe(false);
    expect(climbKept([t({ credited: false, income: 23_000 })], line, target, ceiling)).toBeNull();
  });

  it('gives notEnoughSavings first, then overCeiling, otherwise notSettled', () => {
    const spent = t({ exhausted: true, credited: false, income: 23_000 });
    const over = t({ credited: true, income: 90_000 });
    const short = t({ credited: false, income: 20_000 });
    expect(climbReason([spent], ceiling)).toBe('notEnoughSavings');
    expect(climbReason([over, spent], ceiling)).toBe('notEnoughSavings');
    expect(climbReason([short, over], ceiling)).toBe('overCeiling');
    expect(climbReason([short, short], ceiling)).toBe('notSettled');
    // every dollar moved and the credit won is not a year short of savings
    expect(climbReason([t({ exhausted: true, credited: true, income: 90_000 })], ceiling)).toBe('overCeiling');
  });

  it('keeps the smallest amount that holds at or over the target, else the largest that holds', () => {
    const a = t({ converted: 5_000, credited: true, income: 22_500 });
    const b = t({ converted: 4_600, credited: true, income: 22_073 });
    const c = t({ converted: 4_000, credited: true, income: 21_700 });
    const d = t({ converted: 3_000, credited: true, income: 21_650 });
    expect(climbKept([a, b, c], line, target, ceiling)).toBe(b);
    expect(climbKept([d, c], line, target, ceiling)).toBe(c);
    expect(climbKept([t({ converted: 0, credited: true, income: 23_000 })], line, target, ceiling)).toBeNull();
  });
});

describe('every household, with the ceiling applied (Decision 107)', () => {
  const shipped = shippedPacks('2026-11-12');
  const ceilingOn = (plan: Plan, climb: boolean): Plan => ({ ...plan, strategy: { ...plan.strategy, withdrawal: [{ id: 'ceiling', start: { kind: 'start' }, policy: { ...DEFAULT_INCOME_CEILING, ...(climb ? {} : { climb: false }) } }] } });

  it.each(CONTRACT_HOUSEHOLDS.map((h) => h.id))('%s: no climb is wasted, and climb on and off agree until the first year that climbs', (id) => {
    const plan = CONTRACT_HOUSEHOLDS.find((h) => h.id === id)!.plan();
    const on = runProjection(ceilingOn(plan, true), shipped, opts);
    const off = runProjection(ceilingOn(plan, false), shipped, opts);
    expectNoWastedClimb(on);
    const first = on.years.find((y) => y.strategy?.incomeCeiling?.climb)?.year ?? Infinity;
    for (const y of on.years) {
      if (y.year >= first) break;
      expect(y, `${id} ${y.year}`).toEqual(rowOf(off, y.year));
    }
    if (first === Infinity) {
      expect(on.years).toEqual(off.years);
      expect(on.headline).toEqual(off.headline);
      expect(on.healthcare).toEqual(off.healthcare);
      expect(on.warnings).toEqual(off.warnings);
    }
  });

  it('the hand-made households agree before their first climbing year too', () => {
    const plan = { ...H(), income: [{ id: 'job', label: 'job', ownerId: 'person-1', kind: 'pension' as const, amountPerYear: 40_000, from: { year: 2026, month: 1 }, to: { year: 2027, month: 12 }, colaCategory: 'general' as const, taxable: true }] };
    const on = runProjection(plan, packs, opts);
    const off = runProjection(withPolicy(plan, { ...DEFAULT_INCOME_CEILING, climb: false }), packs, opts);
    const first = on.years.find((y) => y.strategy?.incomeCeiling?.climb)!.year;
    expect(first).toBe(2028);
    for (const y of on.years.filter((r) => r.year < first)) expect(y).toEqual(rowOf(off, y.year));
    expect(rowOf(on, first)).not.toEqual(rowOf(off, first));
    expectNoWastedClimb(on);
  });
});

describe('the words and the lever (Decision 107)', () => {
  it('the preset summary and the lever description name the lift', () => {
    const preset = strategyPresets(H()).find((s) => s.id === 'income-ceiling')!;
    expect(preset.summary).toContain('lifted over the line where the credit starts');
    expect(preset.strategy.withdrawal![0]!.policy).toEqual(DEFAULT_INCOME_CEILING);
    const plan = H();
    const { strategy: _s, ...bare } = plan;
    const ctx = createLeverContext(bare, packs, opts);
    const entry = CATALOGUE['healthcare-and-care/income-under-credit']!.entries(bare, ctx)[0]!;
    expect(entry.description).toContain('lifted over the line where the credit starts');
  });

  it('applying the lever gives a phase with no climb field, which climbs', () => {
    const { strategy: _s, ...bare } = H();
    const ctx = createLeverContext(bare, packs, opts);
    const entry = CATALOGUE['healthcare-and-care/income-under-credit']!.entries(bare, ctx)[0]!;
    expect(entry.applies(bare, ctx)).not.toBeNull();
    const applied = entry.apply(bare, ctx);
    const policy = applied.strategy!.withdrawal![0]!.policy;
    expect(policy).toEqual(DEFAULT_INCOME_CEILING);
    expect('climb' in policy).toBe(false);
    const after = runProjection(applied, packs, opts);
    expect(climbOf(after, 2026)!.reached).toBe(true);
    // the paired runs count the credit won and the tax paid
    const extras = entry.extras!(ctx.baseline, after, bare, applied);
    expect(extras.lifetimeCreditChange).toBeGreaterThan(0);
    expect(extras.lifetimeTaxesChange).toBeCloseTo(after.headline.lifetimeTaxes - ctx.baseline.headline.lifetimeTaxes, 6);
    // the conversion is taxed in the year it is made
    expect(rowOf(after, 2026).taxes.total).toBeGreaterThan(rowOf(ctx.baseline, 2026).taxes.total);
  });
});

describe('the year\'s own withdrawals come first (Decision 107)', () => {
  /** H with an older spouse who owes a required distribution and does not buy marketplace cover. */
  const withOlderSpouse = (accounts: Parameters<typeof account>[], spouseBirthYear: number): Plan => {
    const p = H({ accounts: accounts.map((a) => account(...a)) });
    p.household.people.push({ ...fixtureHousehold().household.people[1]!, birth: { year: spouseBirthYear, month: 1 }, retirement: { year: 2025, month: 12 } });
    usPlan(p).filingStatus = 'marriedJoint';
    return p;
  };
  const paysItsDistribution = (plan: Plan): void => {
    const off = rowOf(run(withPolicy(plan, { ...DEFAULT_INCOME_CEILING, climb: false })).p, 2026);
    expect(off.rmd).toBeGreaterThan(0);
    expect(off.taxes.recognised.taxDeferredWithdrawals).toBeGreaterThanOrEqual(off.rmd - 0.005);
    const on = rowOf(run(plan).p, 2026);
    expect(on.rmd).toBeCloseTo(off.rmd, 6);
    expect(on.taxes.recognised.taxDeferredWithdrawals).toBeGreaterThanOrEqual(on.rmd - 0.005);
  };

  it('a required distribution is paid although the climb would take the whole account', () => {
    // the older spouse's small account is first in the order, so the climb reaches it before the larger one
    paysItsDistribution(
      withOlderSpouse(
        [
          ['old-ira', 'taxDeferred', 10_000, 'person-2'],
          ['ira', 'taxDeferred', 500_000],
          ['old-roth', 'taxFree', 1_000, 'person-2'],
          ['roth', 'taxFree', 100_000],
          ['cash', 'cash', 300_000],
        ],
        1952,
      ),
    );
  });

  it('a required distribution is paid when the only tax-deferred account is smaller than the climb', () => {
    const p = H({ accounts: [account('ira', 'taxDeferred', 21_300), account('roth', 'taxFree', 100_000), account('cash', 'cash', 300_000)] });
    p.household.people[0]!.birth.year = 1951;
    p.household.people.push({ ...fixtureHousehold().household.people[1]!, birth: { year: 1966, month: 1 }, retirement: { year: 2025, month: 12 } });
    usPlan(p).filingStatus = 'marriedJoint';
    usPlan(p).coverage.segments = usPlan(fixtureHousehold()).coverage.segments;
    paysItsDistribution(p);
  });

  it('an eligible year a fraction of a cent under the target still runs its first trial', () => {
    const line = rowOf(run(H()).p, 2026).strategy!.incomeCeiling!.climb!.line;
    const p = H({ policy: { ...DEFAULT_INCOME_CEILING, climbMarginPct: 0 } });
    p.income = [{ id: 'pen', label: 'pen', ownerId: 'person-1', kind: 'pension', amountPerYear: line - 0.004, from: { year: 2026, month: 1 }, to: null, colaCategory: 'general', taxable: true }];
    const r = run(p);
    expect(r.trials.get(2026)?.length ?? 0).toBeGreaterThan(0);
    const climb = rowOf(r.p, 2026).strategy!.incomeCeiling!.climb!;
    expect(climb.reached).toBe(true);
    expect(r.p.healthcare.filter((h) => h.year === 2026).reduce((s, h) => s + h.credit, 0)).toBeGreaterThan(0);
  });

  it('an account a plan conversion names to pay its tax is drawn last, so it still pays that tax', () => {
    const p = H({ accounts: [account('payer', 'taxDeferred', 500), ...H().accounts] });
    p.transfers = [{ id: 'named-payer', kind: 'conversion', fromAccountId: 'ira', toAccountId: 'roth', amount: 15_000, when: { year: 2026, month: 1 }, label: 'Planned conversion', taxFromAccountId: 'payer' }];
    const off = rowOf(run(withPolicy(p, { ...DEFAULT_INCOME_CEILING, climb: false })).p, 2026);
    const on = rowOf(run(p).p, 2026);
    expect(off.taxes.recognised.taxDeferredWithdrawals).toBeGreaterThan(100);
    expect(on.strategy!.incomeCeiling!.climb!.reached).toBe(true);
    expect(on.taxes.recognised.taxDeferredWithdrawals).toBeGreaterThanOrEqual(off.taxes.recognised.taxDeferredWithdrawals);
  });

  it('a target equal to the ceiling is not refused as over it', () => {
    const r = run(H({ policy: { ...DEFAULT_INCOME_CEILING, fplPct: 114, marginToday: 0, climbMarginPct: 14 } }));
    expect(rowOf(r.p, 2026).strategy!.incomeCeiling!.climb!.reason).not.toBe('targetOverCeiling');
    expect(r.trials.get(2026)?.length ?? 0).toBeGreaterThan(0);
  });

  it('the line and the target are compared exactly', () => {
    const t = (over: Partial<ClimbTrial>): ClimbTrial => ({ amount: 0, converted: 22_000, withdrawn: 0, exhausted: false, credited: true, income: 0, stepIncome: 0, ...over });
    expect(climbHolds(t({ income: 21_639.996 }), 21_640, 84_560)).toBe(false);
    const short = t({ income: 22_072.796 });
    const exact = t({ income: 22_072.8, converted: 22_001 });
    expect(climbKept([short, exact], 21_640, 22_072.8, 84_560)).toBe(exact);
  });
});

describe('a ceiling within dollars of the target (issue 182)', () => {
  /** H with a taxable account of no basis, which pays the conversion's tax, and the ceiling a fraction of a
   *  percent over the target: the household the review of the climb showed missing a workable amount. */
  const N = (policy: Ceiling): Plan =>
    H({
      accounts: [account('ira', 'taxDeferred', 500_000), account('roth', 'taxFree', 100_000), { ...account('brokerage', 'taxable', 200_000), taxable: { costBasis: 0, turnoverPct: 0, dividendYieldPct: 0, qualifiedSharePct: 100 } }, account('cash', 'cash', 300_000)],
      policy,
    });
  const narrow = (fplPct: number): Ceiling => ({ ...DEFAULT_INCOME_CEILING, fplPct, marginToday: 0 });

  it('lifts the year when a workable amount lies between the target and the ceiling', () => {
    const r = run(N(narrow(102.001)));
    const year = marketplaceYears(r.p)[0]!;
    const c = climbOf(r.p, year)!;
    const ceiling = ceilingOf(r.p, year).ceiling;
    expect(ceiling - c.target).toBeGreaterThan(0);
    expect(ceiling - c.target).toBeLessThan(1);
    expect(c.reached).toBe(true);
    expect(c.converted + c.withdrawn).toBeGreaterThan(0);
    expect(credit(r.p, year)).toBeGreaterThan(0);
    expect(rowOf(r.p, year).magi).toBeGreaterThanOrEqual(c.line);
    expect(rowOf(r.p, year).magi).toBeLessThanOrEqual(ceiling);
    expect(r.trials.get(year)!.length).toBeGreaterThanOrEqual(1);
    expect(r.trials.get(year)!.length).toBeLessThanOrEqual(CLIMB_TRIALS);
    expectNoWastedClimb(r.p);
  });

  it('with the ceiling equal to the target a year is lifted under the ceiling with a credit, or not lifted with a reason', () => {
    const r = run(N(narrow(102)));
    for (const year of marketplaceYears(r.p)) {
      const c = climbOf(r.p, year);
      if (!c) continue;
      expect(r.trials.get(year)?.length ?? 0).toBeLessThanOrEqual(CLIMB_TRIALS);
      if (c.reached) continue;
      expect(c.converted + c.withdrawn).toBe(0);
      expect(['notEnoughSavings', 'overCeiling', 'notSettled']).toContain(c.reason);
    }
    expectNoWastedClimb(r.p);
  });

  it('with the ceiling $50 or more over the target a corrective trial aims $25 over the target, as before', () => {
    expect(climbAim(22_072.8, 84_560)).toBe(22_097.8);
    expect(climbAim(22_072.8, 22_122.8)).toBe(22_097.8);
    expect(climbAim(15_963, 15_963.16)).toBeCloseTo(15_963.08, 6);
    expect(climbAim(15_963, 15_963)).toBe(15_963);
    // the taxable account pays the conversion's tax and its gain is income, so the first trial misses and a
    // corrective one runs; two wide ceilings ask for the same amounts, because neither is near the target
    const amounts = (fplPct: number): number[][] => {
      const r = run(N({ ...DEFAULT_INCOME_CEILING, fplPct }));
      return marketplaceYears(r.p).map((year) => r.trials.get(year)!.map((t) => t.amount));
    };
    const wide = amounts(400);
    expect(wide.some((ts) => ts.length > 1)).toBe(true);
    expect(amounts(300)[0]).toEqual(wide[0]);
  });
});
