// The full monthly projection for the fixture household must run under 150 ms in vitest (wave 2 runs 1,000
// Monte Carlo paths on top of it inside a worker within 3 s). performance.now() is allowed in tests only.

import { describe, expect, it } from 'vitest';
import { runProjection } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

describe('performance', () => {
  it('fixture household (41 years) and a 70-year horizon each run under 150 ms', () => {
    const packs = fixturePacks();
    const plan = fixtureHousehold();
    runProjection(plan, packs, { band: 'expected', startYear: 2026 }); // warm the JIT once
    const t0 = performance.now();
    const p = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
    const t1 = performance.now();
    expect(p.years.length).toBe(41);
    expect(t1 - t0).toBeLessThan(150);

    const long = fixtureHousehold();
    long.household.people = long.household.people.map((x) => ({ ...x, longevityAge: 124 }));
    const t2 = performance.now();
    const q = runProjection(long, packs, { band: 'expected', startYear: 2026 });
    const t3 = performance.now();
    expect(q.years.length).toBe(70);
    expect(q.months.length).toBe(840);
    expect(t3 - t2).toBeLessThan(150);

    // lean mode (Monte Carlo) skips the monthly rows and is faster still
    const t4 = performance.now();
    const lean = runProjection(long, packs, { band: 'expected', startYear: 2026, lean: true });
    const t5 = performance.now();
    expect(lean.months.length).toBe(0);
    expect(lean.headline.netWorthAtLongevityFuture).toBe(q.headline.netWorthAtLongevityFuture);
    expect(t5 - t4).toBeLessThan(150);
  });

  it('the yearly return hook replaces the band mean per account and year (Monte Carlo seam)', () => {
    const packs = fixturePacks();
    const plan = fixtureHousehold();
    const flat = runProjection(plan, packs, { band: 'expected', startYear: 2026, lean: true, yearlyReturnPct: () => 7.5 });
    const band = runProjection(plan, packs, { band: 'expected', startYear: 2026, lean: true });
    // 7.5 for every account including cash differs from the band (cash 3.0), so the figures differ
    expect(flat.headline.netWorthAtLongevityFuture).not.toBe(band.headline.netWorthAtLongevityFuture);
    const same = runProjection(plan, packs, { band: 'expected', startYear: 2026, lean: true, yearlyReturnPct: (id) => (id === 'cash' ? 3 : 7.5) });
    expect(same.headline.netWorthAtLongevityFuture).toBeCloseTo(band.headline.netWorthAtLongevityFuture, 6);
  });
});
