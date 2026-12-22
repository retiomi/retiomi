// Criterion 15: the ten most sensitive inputs; for the fixture, inflation profile and healthcare are in the top five.

import { describe, expect, it } from 'vitest';
import { CARE_COST_LEVER, materialiseInflation, runProjection, sensitivity, sensitivityCandidates, usPlan, US_PATHS } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();

describe('sensitivity (criterion 15)', () => {
  it('returns ten inputs sorted by size with the inflation profile in the top five', () => {
    const rows = sensitivity(fixtureHousehold(), packs, { band: 'expected', startYear: 2026 });
    expect(rows.length).toBe(10);
    const size = (r: (typeof rows)[number]): number => Math.max(Math.abs(r.effectOnNetWorthAtLongevity), Math.abs(r.effectForMinus10));
    for (let i = 1; i < rows.length; i++) expect(size(rows[i - 1]!)).toBeGreaterThanOrEqual(size(rows[i]!));
    const topFive = rows.slice(0, 5).map((r) => r.input);
    expect(topFive).toContain('assumptions.inflationProfile.ratesPct.general');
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

  describe('the care cost input (healthcare by expense, criterion 12)', () => {
    // person-1 types a usual cost of 2,000; person-2 gives none, so is charged the age default (the 45 to 64 row of
    // 200 at this home's care price index of 1.2: 240) and pays an ongoing cost of 4,800 that insurance does not cover
    const plan = () => {
      const p = fixtureHousehold();
      const cover = usPlan(p).coverage;
      for (const s of cover.segments) {
        if (s.personId === 'person-1') s.oopOverrideAnnual = 2_000;
        else delete s.oopOverrideAnnual;
      }
      cover.careCosts = [{ id: 'c1', personId: 'person-2', label: 'Ongoing prescription', amountAnnual: 4_800, fromYear: 2026, growth: 'none', covered: false }];
      return p;
    };
    const lever = () => sensitivityCandidates(plan(), packs).find((c) => c.label === 'healthcare out-of-pocket')!;
    const charged = (d: 1 | -1 | 0, personId: string): number => {
      const c = lever();
      const r = d === 0 ? runProjection(plan(), packs, { band: 'expected', startYear: 2026 }) : runProjection(c.apply(plan(), d), c.applyPacks!(packs, d), { band: 'expected', startYear: 2026 });
      return r.healthcare.filter((h) => h.year === 2026 && h.personId === personId).reduce((s, h) => s + h.outOfPocket, 0);
    };

    it('is one input, named for care cost and not for a rating', () => {
      const labels = sensitivityCandidates(plan(), packs).map((c) => c.label);
      expect(labels.filter((l) => l.startsWith('healthcare out-of-pocket'))).toEqual(['healthcare out-of-pocket']);
      expect(lever().input).toBe(CARE_COST_LEVER);
    });

    it('before a step the three figures are charged as given', () => {
      expect(charged(0, 'person-1')).toBeCloseTo(2_000, 6);
      expect(charged(0, 'person-2')).toBeCloseTo(240 + 4_800, 6);
    });

    it('one step up raises the typed figure, the default and the ongoing cost by a tenth', () => {
      expect(charged(1, 'person-1')).toBeCloseTo(2_200, 6);
      expect(charged(1, 'person-2')).toBeCloseTo(264 + 5_280, 6);
    });

    it('one step down lowers all three by a tenth', () => {
      expect(charged(-1, 'person-1')).toBeCloseTo(1_800, 6);
      expect(charged(-1, 'person-2')).toBeCloseTo(216 + 4_320, 6);
    });

    it('a step changes neither the plan nor the packs it was given', () => {
      const p = plan();
      const before = [JSON.stringify(p), JSON.stringify(packs)];
      const c = lever();
      c.apply(p, 1);
      c.applyPacks!(packs, 1);
      expect([JSON.stringify(p), JSON.stringify(packs)]).toEqual(before);
    });

    it('a plan with an ongoing cost and no coverage row still has the input; a plan with neither does not', () => {
      const p = plan();
      usPlan(p).coverage.segments = [];
      expect(sensitivityCandidates(p, packs).some((c) => c.input === CARE_COST_LEVER)).toBe(true);
      usPlan(p).coverage.careCosts = [];
      expect(sensitivityCandidates(p, packs).some((c) => c.input === CARE_COST_LEVER)).toBe(false);
    });

    it('the analysis runs the step with the scaled default', () => {
      const p = plan();
      const row = sensitivity(p, packs, { band: 'expected', startYear: 2026, top: 50 }).find((r) => r.input === CARE_COST_LEVER)!;
      const c = lever();
      const base = runProjection(p, packs, { band: 'expected', startYear: 2026, lean: true }).headline.netWorthAtLongevityToday;
      const up = runProjection(c.apply(p, 1), c.applyPacks!(packs, 1), { band: 'expected', startYear: 2026, lean: true }).headline.netWorthAtLongevityToday;
      const upPlanOnly = runProjection(c.apply(p, 1), packs, { band: 'expected', startYear: 2026, lean: true }).headline.netWorthAtLongevityToday;
      expect(row.effectOnNetWorthAtLongevity).toBeCloseTo(up - base, 6);
      expect(up).toBeLessThan(upPlanOnly);
    });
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
