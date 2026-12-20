// Decision 98 (issue 11): a state pack may carry its own poverty-guideline rows. Alaska's are read before the national
// ones, so its premium credit, cliff, no-credit floor and Medicaid line are tested on Alaska's guideline, while the
// credit tables still come from the national pack. Every other state is priced as before.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createResolver, PackValueMissingError, type FplRow, type HealthcareFile, type Pack } from '@planner/packs';
import type { Plan } from '../src/index.js';
import { resolveInflation } from '../src/inflation.js';
import { COUNTRY_MODULES } from '../src/modules/index.js';
import type { MarketplaceYearResult } from '../src/modules/us/healthcare.js';
import { fixtureHousehold } from './fixtures/household.js';
import { PACKS_ROOT, shippedPacks } from './fixtures/shipped.js';

const shipped = shippedPacks('2026-11-23');
const akRows = (JSON.parse(readFileSync(join(PACKS_ROOT, 'us/ak/healthcare.json'), 'utf8')) as HealthcareFile).subsidy!.fpl.rows;
const akRow = (year: number): FplRow => {
  const row = akRows.find((r) => r.year === year);
  if (!row) throw new Error(`no Alaska row for ${year}`);
  return row;
};

function livingIn(loc: string, jurisdiction: string, people: 1 | 2): Plan {
  const plan = fixtureHousehold();
  plan.household.homeLocationId = loc;
  plan.household.taxResidence = jurisdiction;
  if (people === 1) {
    plan.household.people = plan.household.people.slice(0, 1);
    const us = plan.modules['us'] as { filingStatus: string; benefits: { personId: string }[]; coverage: { segments: { personId: string }[] } };
    us.filingStatus = 'single';
    us.benefits = us.benefits.filter((b) => b.personId === 'person-1');
    us.coverage.segments = us.coverage.segments.filter((s) => s.personId === 'person-1');
  }
  return plan;
}

/** The US module's marketplace pricing for one year, with the year's tested income set directly. */
function marketplaceIn(plan: Plan, packs: Record<string, Pack>, year: number, magi: number | null): MarketplaceYearResult {
  const resolver = createResolver(packs, plan.packOverrides);
  const inflation = resolveInflation(plan.assumptions.inflationProfile, resolver, plan.household.homeLocationId);
  const people = plan.household.people;
  const country = COUNTRY_MODULES['us']!.setup({ plan, resolver, inflation, startYear: 2026, deathYear: people.map(() => 2070), sink: { basis: () => {}, warn: () => {} } });
  const view = {
    year,
    ages: people.map((p) => year - p.birth.year),
    alive: people.map(() => true),
    anyAlive: true,
    householdSize: people.length,
    homeLocationId: plan.household.homeLocationId,
    taxResidence: plan.household.taxResidence,
    streamIncomeEstimate: () => 0,
  };
  const rules = country.yearRules(view);
  const hc = country.healthcareYear(view, rules, magi === null ? null : ({ magiMarketplace: magi } as never));
  return (hc as unknown as { marketplace: MarketplaceYearResult }).marketplace;
}

describe('Alaska is priced on its own poverty guideline (Decision 98)', () => {
  it('tests the premium credit on the Alaska guideline, and the basis names the Alaska pack', () => {
    const mp = marketplaceIn(livingIn('us/ak', 'us-ak', 2), shipped, 2027, 60_000);
    const row = akRow(2026);
    expect(mp.fpl).toBe(row.base + row.perAdditionalPerson);
    expect(mp.fpl).toBeGreaterThan(21_640);
    const b = mp.basis.find((x) => x.path === 'healthcare.subsidy.fpl.rows[2026]');
    expect(b?.packId).toBe('us/ak');
    expect(b?.level).toBe('region');
  });

  it('still reads the national credit tables, and the cliff is 4 times the Alaska guideline', () => {
    const mp = marketplaceIn(livingIn('us/ak', 'us-ak', 2), shipped, 2027, 60_000);
    expect(mp.law.label.startsWith('ACA baseline, 2027 table')).toBe(true);
    const lawBasis = mp.basis.find((x) => x.path.startsWith('healthcare.subsidy.laws['));
    expect(lawBasis?.packId).toBe('us');
    const row = akRow(2026);
    expect(mp.cliff.thresholdIncome).toBeCloseTo(4 * (row.base + row.perAdditionalPerson), 6);
  });

  it("draws the Medicaid line on Alaska's current-year guideline", () => {
    const plan = livingIn('us/ak', 'us-ak', 1);
    const line = 1.38 * akRow(2026).base;
    expect(marketplaceIn(plan, shipped, 2026, null).medicaidLine).toBeCloseTo(line, 6);
    expect(marketplaceIn(plan, shipped, 2026, line - 100).band).toBe('medicaid');
    expect(marketplaceIn(plan, shipped, 2026, line + 100).band).not.toBe('medicaid');
  });

  it('leaves every other state on the national guideline', () => {
    const mp = marketplaceIn(livingIn('us/ca/fremont', 'us-ca', 2), shipped, 2026, 60_000);
    expect(mp.fpl).toBe(21_150);
    expect(mp.basis.find((x) => x.path === 'healthcare.subsidy.fpl.rows[2025]')?.packId).toBe('us');
  });

  it('stops with the missing-value error when no pack in the chain carries the credit tables', () => {
    const packs = structuredClone(shipped);
    const us = packs['us'] as Pack;
    const { laws, ...fplOnly } = us.healthcare!.subsidy!;
    void laws;
    packs['us'] = { ...us, healthcare: { ...us.healthcare!, subsidy: fplOnly } };
    let err: unknown;
    try {
      marketplaceIn(livingIn('us/ak', 'us-ak', 2), packs, 2027, 60_000);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(PackValueMissingError);
    expect((err as PackValueMissingError).path).toBe('healthcare.subsidy.laws');
    expect((err as PackValueMissingError).chain).toEqual(['us/ak', 'us']);
  });
});
