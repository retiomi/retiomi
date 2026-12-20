// Criterion 15: the ten most sensitive inputs; for the fixture, inflation profile and healthcare are in the top five.

import { describe, expect, it } from 'vitest';
import { materialiseInflation, runProjection, sensitivity, sensitivityCandidates, usPlan, US_PATHS } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();

describe('sensitivity (criterion 15)', () => {
  it('returns ten inputs sorted by size with inflation profile and healthcare in the top five', () => {
    const rows = sensitivity(fixtureHousehold(), packs, { band: 'expected', startYear: 2026 });
    expect(rows.length).toBe(10);
    const size = (r: (typeof rows)[number]): number => Math.max(Math.abs(r.effectOnNetWorthAtLongevity), Math.abs(r.effectForMinus10));
    for (let i = 1; i < rows.length; i++) expect(size(rows[i - 1]!)).toBeGreaterThanOrEqual(size(rows[i]!));
    const topFive = rows.slice(0, 5).map((r) => r.input);
    expect(topFive).toContain('assumptions.inflationProfile.ratesPct.general');
    expect(topFive.some((i) => i.startsWith(US_PATHS.coverage))).toBe(true);
    // the return mean is the largest single input for this household
    expect(rows[0]!.input).toBe('assumptions.returnProfile.perAccount.equity.nominalMeanPct');
    // signs: more inflation lowers today's-dollar net worth, more return raises it
    expect(rows.find((r) => r.input === 'assumptions.inflationProfile.ratesPct.general')!.effectOnNetWorthAtLongevity).toBeLessThan(0);
    expect(rows[0]!.effectOnNetWorthAtLongevity).toBeGreaterThan(0);
    expect(rows[0]!.effectForMinus10).toBeLessThan(0);
  });

  it('each row equals its own paired run against the shared baseline', () => {
    const plan = fixtureHousehold();
    const rows = sensitivity(plan, packs, { band: 'expected', startYear: 2026, top: 3 });
    const base = runProjection(plan, packs, { band: 'expected', startYear: 2026, lean: true }).headline.netWorthAtLongevityToday;
    const candidates = sensitivityCandidates(plan, packs);
    for (const r of rows) {
      const c = candidates.find((x) => x.input === r.input)!;
      const up = runProjection(c.apply(plan, 1), packs, { band: 'expected', startYear: 2026, lean: true }).headline.netWorthAtLongevityToday;
      expect(r.effectOnNetWorthAtLongevity).toBeCloseTo(up - base, 6);
    }
    // candidates are pure: the plan passed in is untouched
    expect(plan).toEqual(fixtureHousehold());
  });

  it('candidates depend on what the plan has: no travel row without travel, an override row only with an override', () => {
    const plan = fixtureHousehold();
    const inputs = sensitivityCandidates(plan, packs).map((c) => c.input);
    expect(inputs).not.toContain('itineraries[*].legs + budget[travel]');
    expect(inputs).not.toContain(`${US_PATHS.segments}[*].premiumOverrideMonthly`);
    expect(inputs).toContain('realEstate.home.value');
    expect(inputs).toContain('income.work-1.amountPerYear');
    usPlan(plan).coverage.segments[0]!.premiumOverrideMonthly = 1_000;
    plan.budget.push({ id: 'trips', category: 'travel', label: 'trips', amount: 500, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'everywhere' });
    const more = sensitivityCandidates(plan, packs).map((c) => c.input);
    expect(more).toContain('itineraries[*].legs + budget[travel]');
    expect(more).toContain(`${US_PATHS.segments}[*].premiumOverrideMonthly`);
  });

  it('materialising the inflation profile as a custom table leaves the projection unchanged', () => {
    const plan = fixtureHousehold();
    const a = runProjection(plan, packs, { band: 'expected', startYear: 2026, lean: true }).headline.netWorthAtLongevityFuture;
    const m = materialiseInflation(plan, packs);
    expect(m.assumptions.inflationProfile.preset).toBe('custom');
    const b = runProjection(m, packs, { band: 'expected', startYear: 2026, lean: true }).headline.netWorthAtLongevityFuture;
    expect(b).toBeCloseTo(a, 6);
    plan.assumptions.inflationProfile.preset = 'lived';
    const lived = materialiseInflation(plan, packs);
    expect(lived.assumptions.inflationProfile.ratesPct.healthcare).toBe(6);
    expect(lived.assumptions.inflationProfile.ratesPct.general).toBe(4);
  });
});
