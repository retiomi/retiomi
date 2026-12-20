// Decision 79: the claiming explorer. Every whole claiming age still open, for one person or a couple's grid; the
// current cell reproduces the plan's own projection; claiming later pays more per month and, for a long enough life,
// more in total, with a break-even age between; nobody with a choice left gives null.

import { describe, expect, it } from 'vitest';
import { CONTRACT_HOUSEHOLDS, exploreClaiming, runProjection, lifetimeFigures, type Plan, usPlan } from '../src/index.js';
import { shippedPacks } from './fixtures/shipped.js';

const packs = shippedPacks('2026-11-07');
const startYear = 2026;
const plan = (id: string): Plan => CONTRACT_HOUSEHOLDS.find((h) => h.id === id)!.plan();
const explore = (p: Plan) => exploreClaiming(p, packs, { band: 'expected', startYear, paths: 40, seed: 7 });

describe('claiming explorer (Decision 79)', () => {
  it('a couple gets the full grid of open ages; the current cell is the plan as it stands', () => {
    const p = plan('claiming-ages');
    const x = explore(p)!;
    expect(x.people).toHaveLength(2);
    expect(x.cells).toHaveLength(x.people[0]!.ages.length * x.people[1]!.ages.length);
    for (const person of x.people) {
      expect(person.ages.at(-1)).toBe(70);
      expect(person.ages).toContain(person.current);
    }
    const cur = x.cells.find((c) => c.key === x.currentKey)!;
    expect(cur.netWorthToday).toBeCloseTo(lifetimeFigures(runProjection(p, packs, { band: 'expected', startYear })).netWorth.today, 2);
    expect(cur.netWorthVsCurrentToday).toBe(0);
    expect(x.chances.map((c) => c.key)).toContain(x.currentKey);
    expect(x.chances.length).toBeLessThanOrEqual(3);
  });

  it('claiming at 70 pays more in lifetime benefits than at 62 for a long life, with a break-even age between', () => {
    const x = explore(plan('claiming-ages'))!;
    for (const be of x.breakEven) {
      expect(be.early).toBeLessThan(be.late);
      if (be.age !== null) {
        expect(be.age).toBeGreaterThan(be.late);
        expect(be.age).toBeLessThan(95);
      }
    }
    const i = 0;
    const others = x.people.map((p) => p.current);
    const at = (a: number) => x.cells.find((c) => c.ages.every((v, j) => (j === i ? v === a : v === others[j])))!;
    expect(at(70).benefitsToday).toBeGreaterThan(at(x.people[0]!.ages[0]!).benefitsToday);
  });

  it('the highest keys are the cells with the most estate and the most benefits', () => {
    const x = explore(plan('claiming-ages'))!;
    const maxNw = Math.max(...x.cells.map((c) => c.netWorthToday));
    expect(x.cells.find((c) => c.key === x.highestNetWorthKey)!.netWorthToday).toBe(maxNw);
    const maxB = Math.max(...x.cells.map((c) => c.benefitsToday));
    expect(x.cells.find((c) => c.key === x.highestBenefitsKey)!.benefitsToday).toBe(maxB);
  });

  it('nobody with a claim still ahead gives null; the plan is never changed', () => {
    const p = plan('medicare-single');
    const before = JSON.stringify(p);
    const x = explore(p);
    expect(JSON.stringify(p)).toBe(before);
    if (x) for (const person of x.people) expect(person.ages.length).toBeGreaterThan(0);
    const none: Plan = { ...p, modules: { us: { ...usPlan(p), benefits: [] } } };
    expect(explore(none)).toBeNull();
  });
});
