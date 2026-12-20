import { describe, expect, it } from 'vitest';
import { runProjection } from '../src/index.js';
import { fixtureHousehold, simpleHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

describe('smoke', () => {
  it('runs the fixture household to longevity without throwing', () => {
    const p = runProjection(fixtureHousehold(), fixturePacks(), { band: 'expected', startYear: 2026 });
    expect(p.endYear).toBe(2066);
    expect(p.years.length).toBe(41);
    expect(p.months.length).toBe(41 * 12);
    expect(Number.isFinite(p.headline.netWorthAtLongevityFuture)).toBe(true);
  });

  it('runs the simple household', () => {
    const p = runProjection(simpleHousehold(69), fixturePacks(), { band: 'expected', startYear: 2026 });
    expect(p.years.length).toBe(10);
  });
});
