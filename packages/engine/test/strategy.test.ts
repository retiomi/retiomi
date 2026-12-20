// Decisions 67 to 69: strategy slots and phases. A plan with no strategy, or a strategy naming today's policies,
// projects exactly as before; phases switch at a January; proportional withdrawals draw every savings account by
// its balance; guardrails cut optional spending from the next January when the withdrawal rate climbs, never below
// the floor, and each policy's checks are read from the finished projection.

import { describe, expect, it } from 'vitest';
import {
  compareStrategies,
  DEFAULT_GUARDRAILS,
  nextSpendingState,
  initialSpendingState,
  phaseForYear,
  phaseStartYear,
  runProjection,
  strategyChecks,
  type Plan,
  type Strategy,
} from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();
const run = (plan: Plan) => runProjection(plan, packs, { band: 'expected', startYear: 2026 });
const withStrategy = (strategy: Strategy): Plan => ({ ...fixtureHousehold(), strategy });

describe('phases (Decision 67)', () => {
  const people = fixtureHousehold().household.people;
  const p = people[0]!;

  it('a start in January begins that year; later in the year begins the next January', () => {
    expect(phaseStartYear({ kind: 'date', at: { year: 2030, month: 1 } }, people, 2026)).toBe(2030);
    expect(phaseStartYear({ kind: 'date', at: { year: 2030, month: 2 } }, people, 2026)).toBe(2031);
    expect(phaseStartYear({ kind: 'start' }, people, 2026)).toBe(2026);
    expect(phaseStartYear({ kind: 'retirement', personId: p.id }, people, 2026)).toBe(p.retirement.month <= 1 ? p.retirement.year : p.retirement.year + 1);
    expect(phaseStartYear({ kind: 'age', personId: 'nobody', age: 60 }, people, 2026)).toBeNull();
  });

  it('the latest start at or before the year runs; the later-listed wins a tie; none before the first start', () => {
    const phases = [
      { id: 'a', start: { kind: 'date' as const, at: { year: 2030, month: 1 } }, policy: 'A' },
      { id: 'b', start: { kind: 'date' as const, at: { year: 2035, month: 1 } }, policy: 'B' },
      { id: 'c', start: { kind: 'date' as const, at: { year: 2035, month: 1 } }, policy: 'C' },
    ];
    expect(phaseForYear(phases, 2029, people, 2026)).toBeNull();
    expect(phaseForYear(phases, 2034, people, 2026)?.id).toBe('a');
    expect(phaseForYear(phases, 2040, people, 2026)?.id).toBe('c');
  });
});

describe('projection under a strategy', () => {
  it('no strategy, an empty strategy and today\'s policies named explicitly all project to the cent alike', () => {
    const base = run(fixtureHousehold()).years.map((y) => y.netWorthEnd);
    expect(run(withStrategy({})).years.map((y) => y.netWorthEnd)).toEqual(base);
    const today = run(withStrategy({ withdrawal: [{ id: 'w', start: { kind: 'start' }, policy: { kind: 'order' } }], spending: [{ id: 's', start: { kind: 'start' }, policy: { kind: 'budget' } }] }));
    expect(today.years.map((y) => y.netWorthEnd)).toEqual(base);
    expect(run(fixtureHousehold()).years[0]!.strategy).toBeUndefined();
    expect(today.years[0]!.strategy).toMatchObject({ withdrawal: 'Tax order', spending: 'Budget as written', optionalSpendingPct: 100 });
  });

  it('proportional draws down the tax-free account in a year when the tax order leaves it alone', () => {
    const plan = fixtureHousehold();
    const order = run(plan);
    const prop = run(withStrategy({ withdrawal: [{ id: 'w', start: { kind: 'start' }, policy: { kind: 'proportional' } }] }));
    const free = plan.accounts.find((a) => a.taxTreatment === 'taxFree')!.id;
    const first = order.years.find((y) => y.withdrawals > 1000)!;
    const i = order.years.indexOf(first);
    // under the tax order the tax-free account only grows in the first drawing year; proportional takes from it
    const grewOrder = first.balancesEnd[free]! - order.years[i - 1]!.balancesEnd[free]!;
    const grewProp = prop.years[i]!.balancesEnd[free]! - prop.years[i - 1]!.balancesEnd[free]!;
    expect(grewProp).toBeLessThan(grewOrder);
    expect(prop.years[i]!.strategy?.withdrawal).toBe('Proportional');
  });

  it('a withdrawal phase starting at a date leaves every earlier year exactly as before', () => {
    const base = run(fixtureHousehold());
    const later = run(withStrategy({ withdrawal: [{ id: 'w', start: { kind: 'date', at: { year: 2045, month: 6 } }, policy: { kind: 'proportional' } }] }));
    const upTo = (p: typeof base) => p.years.filter((y) => y.year <= 2045).map((y) => y.netWorthEnd);
    expect(upTo(later)).toEqual(upTo(base));
    expect(later.years.find((y) => y.year === 2045)!.strategy?.withdrawal).toBe('Tax order');
    expect(later.years.find((y) => y.year === 2046)!.strategy?.withdrawal).toBe('Proportional');
  });
});

describe('guardrails (Decisions 67 and 69)', () => {
  const g = DEFAULT_GUARDRAILS;

  it('the first year that draws on savings sets the rate; a rate 20% above it cuts 10% from the next year, never past the floor', () => {
    let s = initialSpendingState();
    s = nextSpendingState(s, g, 0, 1_000_000);
    expect(s.initialRatePct).toBeNull();
    s = nextSpendingState(s, g, 40_000, 1_000_000);
    expect(s.initialRatePct).toBeCloseTo(4);
    s = nextSpendingState(s, g, 45_000, 1_000_000);
    expect(s.factorPct).toBe(100);
    s = nextSpendingState(s, g, 50_000, 1_000_000);
    expect(s.factorPct).toBeCloseTo(90);
    for (let k = 0; k < 6; k++) s = nextSpendingState(s, g, 80_000, 1_000_000);
    expect(s.factorPct).toBe(70);
    expect(s.hitFloor).toBe(true);
  });

  it('a rate 20% below the first raises 10%, never past the ceiling', () => {
    let s = nextSpendingState(initialSpendingState(), g, 40_000, 1_000_000);
    for (let k = 0; k < 5; k++) s = nextSpendingState(s, g, 20_000, 1_000_000);
    expect(s.factorPct).toBe(120);
  });

  it('a household drawing hard on savings gets its optional spending cut, spends less than the budget as written, and the checks say what happened', () => {
    const lean = fixtureHousehold();
    for (const b of lean.budget) if (!b.essential) b.amount *= 3;
    for (const a of lean.accounts) a.balance *= 0.25;
    const strategy: Strategy = { spending: [{ id: 'g', start: { kind: 'start' }, policy: g }] };
    const budget = run(lean);
    const guarded = run({ ...lean, strategy });
    const cut = guarded.years.filter((y) => (y.strategy?.optionalSpendingPct ?? 100) < 100);
    expect(cut.length).toBeGreaterThan(0);
    expect(guarded.headline.lifetimeSpending).toBeLessThan(budget.headline.lifetimeSpending);
    const checks = strategyChecks({ ...lean, strategy }, guarded);
    expect(checks.map((c) => c.check)).toEqual(['Optional spending is never cut below 70% of the budget', 'Savings last the whole plan']);
    for (const c of checks) if (!c.passed) expect(c.detail).not.toBe('');
  });
});

describe('compareStrategies (Decisions 67 and 69)', () => {
  it('runs every preset on the same draws, names its checks, and marks the plan\'s own strategy', () => {
    const plan = fixtureHousehold();
    const c = compareStrategies(plan, packs, { band: 'expected', startYear: 2026, paths: 40, seed: 7 });
    expect(c.results.map((r) => r.id)).toEqual(['tax-order', 'proportional', 'bracket-12', 'bracket-22', 'income-ceiling', 'guardrails', 'proportional-guardrails']);
    expect(c.currentId).toBe('tax-order');
    const today = c.results[0]!;
    expect(today.netWorth.future).toBe(run(plan).headline.netWorthAtLongevityFuture);
    for (const r of c.results) {
      expect(r.checks.some((k) => k.check.includes('market paths'))).toBe(true);
      expect(r.passes).toBe(r.checks.every((k) => k.passed));
    }
    // the same seed gives the same figures
    expect(compareStrategies(plan, packs, { band: 'expected', startYear: 2026, paths: 40, seed: 7 })).toEqual(c);
  });

  it('a strategy that is not a preset is listed first as the household\'s own', () => {
    const plan = withStrategy({ withdrawal: [{ id: 'w', start: { kind: 'date', at: { year: 2040, month: 1 } }, policy: { kind: 'proportional' } }] });
    const c = compareStrategies(plan, packs, { band: 'expected', startYear: 2026, paths: 20, seed: 7 });
    expect(c.currentId).toBe('yours');
    expect(c.results[0]!.label).toBe('Your strategy');
  });
});

describe('bracket fill (Decision 78)', () => {
  const bracket = (pct: number): Strategy => ({ withdrawal: [{ id: 'b', start: { kind: 'start' }, policy: { kind: 'bracket', bracketTopPct: pct } }] });

  it('draws tax-deferred money before the tax order would, and every settled year stays at or under the top', () => {
    const plan = fixtureHousehold();
    const order = run(plan);
    const fill = run(withStrategy(bracket(22)));
    const deferredIds = plan.accounts.filter((a) => a.taxTreatment === 'taxDeferred').map((a) => a.id);
    const deferredAt = (p: typeof order, year: number) => deferredIds.reduce((s, id) => s + (p.years.find((y) => y.year === year)!.balancesEnd[id] ?? 0), 0);
    const first = fill.years.find((y) => y.strategy?.bracket && y.withdrawals > 0 && Math.abs(y.taxes.taxableIncome - y.strategy.bracket.top) <= 50)!;
    expect(first).toBeDefined();
    expect(deferredAt(fill, first.year)).toBeLessThan(deferredAt(order, first.year));
    for (const y of fill.years) {
      const b = y.strategy?.bracket;
      if (!b || !b.settled || b.allowance === 0) continue;
      expect(y.taxes.taxableIncome).toBeLessThanOrEqual(b.top + 50);
    }
    expect(fill.years.filter((y) => y.strategy?.bracket?.settled === false)).toHaveLength(0);
    expect(fill.years[0]!.strategy?.withdrawal).toBe('Fill the 22% bracket');
  });

  it('a bracket the table does not have warns and falls back to the tax order', () => {
    const p = run(withStrategy(bracket(13)));
    expect(p.warnings.some((w) => w.includes('no 13% bracket'))).toBe(true);
    expect(p.years.map((y) => y.netWorthEnd)).toEqual(run(fixtureHousehold()).years.map((y) => y.netWorthEnd));
  });

  it('the checks name an unsettled year and a missing tax-deferred account', () => {
    const plan = withStrategy(bracket(12));
    const checks = strategyChecks(plan, run(plan));
    expect(checks.map((c) => c.check)).toEqual(['Needs a tax-deferred account to draw from', "Each year's tax-deferred draw is settled at or under the top of the 12% bracket"]);
  });
});
