// Decision 88 (criterion 52): an income ceiling while on the marketplace. A couple whose tax-order withdrawals cross
// the 400% cliff stays under it with the policy, keeps the credit, and the checks name the years it cannot hold.

import { describe, expect, it } from 'vitest';
import { CATALOGUE, createLeverContext, DEFAULT_INCOME_CEILING, fillToBracket, runProjection, strategyChecks, strategyProblems, type Plan, usPlan } from '../src/index.js';
import { fixtureHousehold, lowIncomeCouple, noHealthcare } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();
const opts = { band: 'expected' as const, startYear: 2026 };

/** Retired at 55 and 57 with little cash or taxable money, under current law (the cliff at 400%). */
function cliffCouple(): Plan {
  const b = lowIncomeCouple();
  return {
    ...b,
    accounts: b.accounts.map((a) =>
      a.id === 'cash' ? { ...a, balance: 20_000 } : a.id === 'brokerage' ? { ...a, balance: 150_000, taxable: { ...a.taxable!, costBasis: 120_000 } } : a,
    ),
    budget: b.budget.map((l) => ({ ...l, amount: 8_000 })),
    modules: { us: { ...usPlan(b), coverage: { ...usPlan(b).coverage, assumeEnhancedCreditsExtended: false } } },
  };
}

const without = (plan: Plan): Plan => {
  const { strategy, ...rest } = plan;
  void strategy;
  return rest;
};
const withCeiling = (plan: Plan, policy: typeof DEFAULT_INCOME_CEILING = DEFAULT_INCOME_CEILING): Plan => ({ ...plan, strategy: { withdrawal: [{ id: 'ceiling', start: { kind: 'start' }, policy: { ...policy } }] } });
const credit = (p: ReturnType<typeof runProjection>, year: number) => p.healthcare.filter((h) => h.year === year).reduce((s, h) => s + h.credit, 0);

describe('income ceiling (Decision 88)', () => {
  const base = runProjection(cliffCouple(), packs, opts);
  const plan = withCeiling(cliffCouple());
  const after = runProjection(plan, packs, opts);
  const ceilingYears = after.years.filter((y) => y.strategy?.incomeCeiling);

  it('holds every marketplace year at or under the ceiling, and only those years', () => {
    expect(ceilingYears.length).toBeGreaterThan(5);
    const marketplaceYears = new Set(after.healthcare.filter((h) => h.coverage === 'marketplace').map((h) => h.year));
    expect(ceilingYears.map((y) => y.year)).toEqual([...marketplaceYears].sort());
    for (const y of ceilingYears) {
      const c = y.strategy!.incomeCeiling!;
      expect(c.held).toBe(true);
      expect(y.magi).toBeLessThanOrEqual(c.ceiling);
      expect(c.ceiling).toBeLessThan(c.threshold);
    }
  });

  it('wins back the credit in the years the tax order lost it', () => {
    const lost = base.years.filter((y) => base.healthcare.some((h) => h.year === y.year && h.cliff && h.cliff.distance < 0));
    expect(lost.length).toBeGreaterThan(3);
    for (const y of lost) {
      expect(credit(base, y.year)).toBe(0);
      expect(credit(after, y.year)).toBeGreaterThan(0);
    }
    expect(after.headline.netWorthAtLongevityToday).toBeGreaterThan(base.headline.netWorthAtLongevityToday);
  });

  it('fills to the ceiling with tax-deferred money, not short of it', () => {
    const y = ceilingYears.find((r) => r.year === 2030)!;
    expect(y.strategy!.incomeCeiling!.ceiling - y.magi).toBeLessThan(200);
    expect(y.taxes.recognised.taxDeferredWithdrawals).toBeGreaterThan(0);
  });

  it('passes its checks', () => {
    expect(strategyChecks(plan, after).every((c) => c.passed)).toBe(true);
  });

  it('reads as the tax order in a plan with no marketplace years', () => {
    const none = withCeiling(noHealthcare(cliffCouple()));
    const a = runProjection(none, packs, opts);
    const b = runProjection(without(none), packs, opts);
    expect(a.headline.netWorthAtLongevityFuture).toBeCloseTo(b.headline.netWorthAtLongevityFuture, 2);
    const checks = strategyChecks(none, a);
    expect(checks).toHaveLength(1);
    expect(checks[0]!.passed).toBe(false);
  });

  it('names the years it cannot hold, and runs the tax order in them', () => {
    // a high earner: wages and dividends are over the ceiling whatever savings pay
    const rich = withCeiling(fixtureHousehold());
    const p = runProjection(rich, packs, opts);
    const unheld = p.years.filter((y) => y.strategy?.incomeCeiling && !y.strategy.incomeCeiling.held);
    expect(unheld.length).toBeGreaterThan(0);
    const checks = strategyChecks(rich, p);
    const held = checks.find((c) => c.check.startsWith('Income stays at or under the ceiling'))!;
    expect(held.passed).toBe(false);
    expect(held.detail).toContain(`first ${unheld[0]!.year}`);
    const plain = runProjection(without(rich), packs, opts);
    const y = unheld[0]!.year;
    expect(p.years.find((r) => r.year === y)!.withdrawals).toEqual(plain.years.find((r) => r.year === y)!.withdrawals);
  });

  it('under the extended law still holds the ceiling, and the cliff check passes', () => {
    const ext = withCeiling(cliffCouple());
    usPlan(ext).coverage.assumeEnhancedCreditsExtended = true;
    const p = runProjection(ext, packs, opts);
    const rows = p.years.filter((y) => y.strategy?.incomeCeiling);
    expect(rows.every((y) => y.magi <= y.strategy!.incomeCeiling!.ceiling)).toBe(true);
    expect(strategyChecks(ext, p).every((c) => c.passed)).toBe(true);
  });

  it('a lower ceiling holds lower', () => {
    const low = runProjection(withCeiling(cliffCouple(), { kind: 'incomeCeiling', fplPct: 250, marginToday: 0 }), packs, opts);
    const y = low.years.find((r) => r.year === 2030)!;
    expect(y.strategy!.incomeCeiling!.ceiling).toBeCloseTo((y.strategy!.incomeCeiling!.threshold / 400) * 250, 0);
    expect(y.magi).toBeLessThanOrEqual(y.strategy!.incomeCeiling!.ceiling);
  });

  it('conversions in a held year go only into the room left under the ceiling', () => {
    const card = fillToBracket(plan, packs, { fromYear: 2026, toYear: 2030, bracketTopPct: 24, ...opts });
    const p = runProjection({ ...plan, transfers: [...plan.transfers, ...card.generatedTransfers] }, packs, opts);
    for (let year = 2026; year <= 2030; year++) {
      const y = p.years.find((r) => r.year === year)!;
      expect(y.magi).toBeLessThanOrEqual(y.strategy!.incomeCeiling!.ceiling + 1);
    }
  });
});

describe('the shape check (Decision 88)', () => {
  const plan = cliffCouple();
  it('accepts the defaults and refuses numbers out of range or unknown fields', () => {
    expect(strategyProblems({ withdrawal: [{ id: 'a', start: { kind: 'start' }, policy: DEFAULT_INCOME_CEILING }] }, plan)).toEqual([]);
    const bad = strategyProblems({ withdrawal: [{ id: 'a', start: { kind: 'start' }, policy: { kind: 'incomeCeiling', fplPct: 50, marginToday: -1, extra: 1 } }] }, plan);
    expect(bad.map((p) => p.field).sort()).toEqual(['policy.extra', 'policy.fplPct', 'policy.marginToday']);
  });
});

describe('the fourth check: no marketplace year under the line where the credit starts (Decision 92)', () => {
  const name = 'Income stays over the line where the premium credit starts or Medicaid ends';

  it('passes for the couple the ceiling was built for', () => {
    const plan = withCeiling(cliffCouple());
    const check = strategyChecks(plan, runProjection(plan, packs, opts)).find((c) => c.check === name)!;
    expect(check.passed).toBe(true);
    expect(check.detail).toBe('');
  });

  it('fails with the count and the first year for a couple living on tax-free savings', () => {
    const b = lowIncomeCouple();
    const plan = withCeiling({
      ...b,
      accounts: [
        { id: 'roth-1', label: 'roth-1', ownerId: 'person-1', taxTreatment: 'taxFree', balance: 3_000_000, returnKey: 'equity', contributions: [] },
        { id: 'cash', label: 'cash', ownerId: 'joint', taxTreatment: 'cash', balance: 1_000, returnKey: 'cash', contributions: [] },
      ],
      income: [],
    });
    const p = runProjection(plan, packs, opts);
    const check = strategyChecks(plan, p).find((c) => c.check === name)!;
    expect(check.passed).toBe(false);
    const years = [...new Set(p.healthcare.filter((h) => h.cliff).map((h) => h.year))].sort();
    // Decision 107: there is no tax-deferred money to lift these years with, and the detail says so
    expect(check.detail).toBe(`Under in ${years.length} years, first ${years[0]}; there is no credit in those years. Not lifted in ${years.length} years, first ${years[0]}. The tax-deferred savings left were not enough to win the credit`);
  });
});

describe('the lever (Decision 88)', () => {
  it('prices the ceiling as a paired run and reports the credit kept', () => {
    const plan = cliffCouple();
    const ctx = createLeverContext(plan, packs, opts);
    const entry = CATALOGUE['healthcare-and-care/income-under-credit']!.entries(plan, ctx)[0]!;
    expect(entry.applies(plan, ctx)).not.toBeNull();
    const applied = entry.apply(plan, ctx);
    expect(applied.strategy?.withdrawal?.[0]?.policy).toEqual(DEFAULT_INCOME_CEILING);
    expect(plan.strategy).toBeUndefined();
    const after = runProjection(applied, packs, { ...opts, lean: true });
    expect(after.headline.netWorthAtLongevityToday).toBeGreaterThan(ctx.baseline.headline.netWorthAtLongevityToday);
    expect(entry.extras!(ctx.baseline, after, plan, applied).lifetimeCreditChange).toBeGreaterThan(0);
  });

  it('leaves a household withdrawal strategy alone', () => {
    const plan: Plan = { ...cliffCouple(), strategy: { withdrawal: [{ id: 'b', start: { kind: 'start' }, policy: { kind: 'bracket', bracketTopPct: 12 } }] } };
    const ctx = createLeverContext(plan, packs, opts);
    expect(CATALOGUE['healthcare-and-care/income-under-credit']!.entries(plan, ctx)[0]!.applies(plan, ctx)).toBeNull();
  });

  it('the floor check reads the income each committed year ended with, not the income its cover was priced on', () => {
    // every year is unsettled: at the full premium the ceiling draws income over the floor, on the credit it would not
    const p = lowIncomeCouple();
    p.income = [];
    p.accounts = p.accounts.filter((a) => ['ira-1', 'cash'].includes(a.id)).map((a) => ({ ...a, balance: a.id === 'cash' ? 1_000 : 3_000_000 }));
    usPlan(p).accountRules = [{ accountId: 'ira-1', penaltyExempt: true }, { accountId: 'cash', penaltyExempt: true }];
    p.budget[0]!.amount = 1000;
    usPlan(p).coverage.assumeEnhancedCreditsExtended = false;
    p.strategy = { withdrawal: [{ id: 'ceiling', start: { kind: 'start' }, policy: { kind: 'incomeCeiling', fplPct: 400, marginToday: 0 } }] };
    const o = runProjection(p, fixturePacks(), { band: 'expected', startYear: 2026 });
    const rows = o.healthcare.filter((h) => h.cliff);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((h) => o.years.find((y) => y.year === h.year)!.magi >= h.cliff!.floorIncome!)).toBe(true);
    expect(strategyChecks(p, o).find((c) => c.check.startsWith('Income stays over'))!.passed).toBe(true);
    // Decision 107: with the climb each of those years settles with a credit at or over the line, or says why not
    const years = [...new Set(rows.map((h) => h.year))];
    for (const year of years) {
      const y = o.years.find((r) => r.year === year)!;
      const climb = y.strategy!.incomeCeiling!.climb;
      const yearRows = rows.filter((h) => h.year === year);
      if (climb?.reached) {
        expect(yearRows.every((h) => h.unsettled === undefined)).toBe(true);
        expect(yearRows.reduce((s, h) => s + h.credit, 0)).toBeGreaterThan(0);
        expect(y.magi).toBeGreaterThanOrEqual(climb.line);
      } else if (climb) {
        expect(['notEnoughSavings', 'overCeiling', 'notSettled', 'targetOverCeiling']).toContain(climb.reason);
      } else {
        // not eligible: the year settled with its credit on its own
        expect(yearRows.every((h) => h.unsettled === undefined)).toBe(true);
      }
    }
    expect(years.some((year) => o.years.find((r) => r.year === year)!.strategy!.incomeCeiling!.climb?.reached)).toBe(true);
  });
});

