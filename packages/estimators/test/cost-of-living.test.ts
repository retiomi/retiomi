// D4 cost of living: baseline x lifestyle x location price index x household size -> proposed BudgetLine[] with
// scope and essential defaults; rent line only when renting, from the pack's median rent.

import { describe, expect, it } from 'vitest';
import { createResolver } from '@planner/packs';
import { BUDGET_TO_PRICE } from '@planner/engine';
import { fixturePacks } from '../../engine/test/fixtures/packs.js';
import { costOfLiving, BASELINE_MONTHLY_AT_INDEX_1, LIFESTYLE_MULTIPLIER, type Answers } from '../src/index.js';

const packs = fixturePacks();
const resolver = createResolver(packs);
const ctx = { resolver, startYear: 2026 };

function answers(over: Answers = {}): Answers {
  return { homeLocationId: 'us/ca/fremont', lifestyle: 'comfortable', householdSize: 2, housing: 'own', ...over };
}

describe('cost-of-living estimator', () => {
  it('validates required answers', () => {
    const v = costOfLiving.validate({ lifestyle: 'modest' });
    expect(v.ok).toBe(false);
    expect(v.missing).toEqual(expect.arrayContaining(['homeLocationId', 'householdSize', 'housing']));
    expect(costOfLiving.validate(answers()).ok).toBe(true);
  });

  it('prices each category at baseline x lifestyle x the location index for that category', () => {
    const est = costOfLiving.estimate(answers(), ctx);
    const groceries = est.value.lines.find((l) => l.category === 'groceries');
    const dining = est.value.lines.find((l) => l.category === 'dining');
    const utilities = est.value.lines.find((l) => l.category === 'utilities');
    // fremont groceries 1.3 and dining 1.35 (city); utilities 1.2 from the region.
    expect(groceries?.amount).toBeCloseTo(BASELINE_MONTHLY_AT_INDEX_1.groceries * 1.0 * 1.3, 6);
    expect(dining?.amount).toBeCloseTo(BASELINE_MONTHLY_AT_INDEX_1.dining * 1.0 * 1.35, 6);
    expect(utilities?.amount).toBeCloseTo(BASELINE_MONTHLY_AT_INDEX_1.utilities * 1.2, 6);
    expect(groceries?.frequency).toBe('monthly');
    for (const line of est.value.lines) {
      expect(line.amount).toBeGreaterThan(0);
      expect(line.id).toMatch(/^col-/);
    }
  });

  it('applies the lifestyle multipliers 0.8 / 1.0 / 1.35', () => {
    const modest = costOfLiving.estimate(answers({ lifestyle: 'modest' }), ctx);
    const generous = costOfLiving.estimate(answers({ lifestyle: 'generous' }), ctx);
    const g = (e: typeof modest) => e.value.lines.find((l) => l.category === 'groceries')?.amount ?? NaN;
    expect(LIFESTYLE_MULTIPLIER.modest).toBe(0.8);
    expect(LIFESTYLE_MULTIPLIER.generous).toBe(1.35);
    expect(g(modest)).toBeCloseTo(BASELINE_MONTHLY_AT_INDEX_1.groceries * 0.8 * 1.3, 6);
    expect(g(generous)).toBeCloseTo(BASELINE_MONTHLY_AT_INDEX_1.groceries * 1.35 * 1.3, 6);
  });

  it('scales a one-person household by 0.65', () => {
    const one = costOfLiving.estimate(answers({ householdSize: 1 }), ctx);
    const two = costOfLiving.estimate(answers(), ctx);
    const g1 = one.value.lines.find((l) => l.category === 'groceries')?.amount ?? NaN;
    const g2 = two.value.lines.find((l) => l.category === 'groceries')?.amount ?? NaN;
    expect(g1 / g2).toBeCloseTo(0.65, 9);
  });

  it('sets scope defaults and essential defaults by category', () => {
    const est = costOfLiving.estimate(answers(), ctx);
    const by = (c: string) => est.value.lines.find((l) => l.category === c);
    expect(by('utilities')?.scope).toBe('home');
    expect(by('insurance')?.scope).toBe('home');
    expect(by('groceries')?.scope).toBe('follows-me');
    expect(by('dining')?.scope).toBe('follows-me');
    expect(by('transport')?.scope).toBe('follows-me');
    expect(by('leisure')?.scope).toBe('follows-me');
    expect(by('subscriptions')?.scope).toBe('everywhere');
    expect(by('gifts')?.scope).toBe('everywhere');
    expect(by('groceries')?.essential).toBe(true);
    expect(by('utilities')?.essential).toBe(true);
    expect(by('insurance')?.essential).toBe(true);
    expect(by('transport')?.essential).toBe(true);
    expect(by('dining')?.essential).toBe(false);
    expect(by('leisure')?.essential).toBe(false);
    expect(by('subscriptions')?.essential).toBe(false);
  });

  it('honours the household\'s own essential list when given (Decision 25)', () => {
    const est = costOfLiving.estimate(answers({ essential: ['groceries', 'dining'] }), ctx);
    const by = (c: string) => est.value.lines.find((l) => l.category === c);
    expect(by('dining')?.essential).toBe(true);
    expect(by('utilities')?.essential).toBe(false);
  });

  it('adds a rent line from the pack median only when renting', () => {
    const own = costOfLiving.estimate(answers(), ctx);
    expect(own.value.lines.find((l) => l.category === 'housing')).toBeUndefined();
    const rent = costOfLiving.estimate(answers({ housing: 'rent', bedrooms: '2' }), ctx);
    const housing = rent.value.lines.find((l) => l.category === 'housing');
    expect(housing?.amount).toBe(3_200); // region median 2br
    expect(housing?.scope).toBe('home');
    expect(housing?.essential).toBe(true);
    expect(rent.basis.rows.some((r) => r.path === 'housing.medianRentByBedrooms.2' && r.packId === 'us/ca')).toBe(true);
  });

  it('fails loudly when renting somewhere with no median rent in the chain', () => {
    expect(() => costOfLiving.estimate(answers({ homeLocationId: 'us/nv', housing: 'rent', bedrooms: '2' }), ctx)).toThrow(/medianRentByBedrooms/);
  });

  it('cites every price index row it used, at the level that answered', () => {
    const est = costOfLiving.estimate(answers(), ctx);
    for (const line of est.value.lines) {
      const path = `prices.${BUDGET_TO_PRICE[line.category]}`;
      expect(est.basis.rows.some((r) => r.path === path)).toBe(true);
    }
    expect(est.basis.rows.find((r) => r.path === 'prices.groceries')?.packId).toBe('us/ca/fremont');
    expect(est.basis.rows.find((r) => r.path === 'prices.utilities')?.packId).toBe('us/ca');
    expect(est.notes.join(' ')).toMatch(/draft/);
    expect(est.value.monthlyTotal).toBeCloseTo(est.value.lines.reduce((s, l) => s + l.amount, 0), 6);
  });

  it('fails loudly on an unknown home location', () => {
    expect(() => costOfLiving.estimate(answers({ homeLocationId: 'zz/none' }), ctx)).toThrow(/zz\/none/);
  });
});
