// Fail loudly: a required pack value that no level of the chain carries is a named error naming the location
// and the path; so are an unknown location, a missing return profile key, and a broken reference in the plan.

import { describe, expect, it } from 'vitest';
import { PackValueMissingError, UnknownLocationError } from '@planner/packs';
import { PlanError, ReturnProfileError, runProjection, usPlan, type Plan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

describe('named errors', () => {
  it('throws PackValueMissingError naming location and path when the chain has no value', () => {
    const packs = fixturePacks();
    delete packs['us/ca/fremont']!.prices!.healthcareOop;
    delete packs['us/ca']!.prices!.healthcareOop;
    delete packs['us']!.prices!.healthcareOop;
    // a household that gives no usual care cost is priced by the age default, which needs the place's care price index
    const plan = fixtureHousehold();
    for (const seg of usPlan(plan).coverage.segments) delete seg.oopOverrideAnnual;
    let caught: unknown;
    try {
      runProjection(plan, packs, { band: 'expected', startYear: 2026 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PackValueMissingError);
    const err = caught as PackValueMissingError;
    expect(err.name).toBe('PackValueMissingError');
    expect(err.locationId).toBe('us/ca/fremont');
    expect(err.path).toBe('prices.healthcareOop');
    expect(err.message).toContain('us/ca/fremont -> us/ca -> us');
  });

  it('throws UnknownLocationError for a calendar segment in a location with no pack', () => {
    const plan = fixtureHousehold();
    plan.calendar.patterns = [{ id: 'p', fromYear: 2030, toYear: 2030, segments: [{ startMonth: 1, endMonth: 2, locationId: 'us/ca/nowhere', housing: 'included' }] }];
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(UnknownLocationError);
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(/us\/ca\/nowhere/);
  });

  it('throws when the social insurance rules, the national tax table or the state table are missing', () => {
    const noSi = fixturePacks();
    delete noSi['us']!.socialInsurance;
    expect(() => runProjection(fixtureHousehold(), noSi, { band: 'expected', startYear: 2026 })).toThrow(/socialInsurance rules missing/);
    const noState = fixturePacks();
    delete noState['us/ca']!.taxes;
    expect(() => runProjection(fixtureHousehold(), noState, { band: 'expected', startYear: 2026 })).toThrow(/taxes for tax residence "us-ca" missing/);
  });

  it('throws ReturnProfileError for an account whose return key is not in the scenario profile', () => {
    const plan: Plan = fixtureHousehold();
    plan.accounts[0]!.returnKey = 'missing-key';
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(ReturnProfileError);
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(/perAccount\["missing-key"\]/);
  });

  // issue 74: a NaN account let the projection run with no withdrawals and n/a totals
  it('refuses an account whose balance is not a number, naming the account and the field', () => {
    const plan: Plan = fixtureHousehold();
    const a = plan.accounts[0]!;
    (a as unknown as Record<string, unknown>).balance = undefined;
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(PlanError);
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(new RegExp(`accounts\\.${a.id}\\.balance is missing`));
    a.balance = Number.NaN;
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(PlanError);
  });

  it('refuses a return band without a real mean or spread, naming the row, band, field and account (issue 74)', () => {
    for (const f of ['nominalMeanPct', 'deviationPct'] as const) {
      const plan: Plan = fixtureHousehold();
      const a = plan.accounts[0]!;
      const key = a.returnKey ?? a.id;
      delete (plan.assumptions.returnProfile.perAccount[key]!.expected as unknown as Record<string, unknown>)[f];
      expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(ReturnProfileError);
      expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(new RegExp(`perAccount\\["${key}"\\]\\.expected\\.${f} is missing for account "${a.id}"`));
    }
  });

  it('throws on a transfer or one-time expense naming an account that does not exist', () => {
    const plan = fixtureHousehold();
    plan.transfers = [{ id: 't', kind: 'conversion', fromAccountId: 'ira-9', toAccountId: 'roth-1', amount: 1, when: { year: 2030, month: 1 } }];
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(/transfers\.t\.fromAccountId "ira-9"/);
    const plan2 = fixtureHousehold();
    plan2.oneTime = [{ id: 'o', label: 'o', amount: 1, when: { year: 2030, month: 1 }, category: 'other', fromAccountId: 'nope' }];
    expect(() => runProjection(plan2, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(/oneTime\.o\.fromAccountId "nope"/);
  });
});

// Decision 94: the country module owns its part of the plan and checks it with a closed schema. A section that fails
// it, or is not there, stops the plan from running, and the error names the path.
describe('the module section of the plan (Decision 94)', () => {
  const run = (plan: Plan) => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 });
  const errorOf = (plan: Plan): Error => {
    try {
      run(plan);
    } catch (e) {
      return e as Error;
    }
    throw new Error('the plan ran');
  };

  it('runs the fixture household as written', () => {
    expect(run(fixtureHousehold()).years.length).toBeGreaterThan(0);
  });

  it('refuses an unknown field, naming where it is', () => {
    const plan = fixtureHousehold();
    (usPlan(plan).coverage as unknown as Record<string, unknown>)['segmentz'] = [];
    const e = errorOf(plan);
    expect(e).toBeInstanceOf(PlanError);
    expect(e.message).toMatch(/^modules\.us\.coverage: unknown field "segmentz"/);
    const deep = fixtureHousehold();
    (usPlan(deep).coverage.segments[1] as unknown as Record<string, unknown>)['premium'] = 1;
    expect(errorOf(deep).message).toMatch(/^modules\.us\.coverage\.segments\[1\]: unknown field "premium"/);
  });

  it('refuses a missing field, naming it', () => {
    const plan = fixtureHousehold();
    delete (usPlan(plan) as unknown as Record<string, unknown>)['filingStatus'];
    expect(errorOf(plan).message).toMatch(/^modules\.us: missing field "filingStatus"/);
    const benefit = fixtureHousehold();
    delete (usPlan(benefit).benefits[0] as unknown as Record<string, unknown>)['claimAge'];
    expect(errorOf(benefit).message).toMatch(/^modules\.us\.benefits\[0\]: missing field "claimAge"/);
  });

  it('refuses a version of the section the module does not know', () => {
    const plan = fixtureHousehold();
    (usPlan(plan) as unknown as Record<string, unknown>)['version'] = 2;
    expect(errorOf(plan).message).toMatch(/^modules\.us\.version: this version/);
  });

  it('refuses a value outside its list and a second benefit for one person', () => {
    const plan = fixtureHousehold();
    (usPlan(plan).coverage.segments[0] as unknown as Record<string, unknown>)['coverage'] = 'none-of-these';
    expect(errorOf(plan).message).toMatch(/^modules\.us\.coverage\.segments\[0\]\.coverage: /);
    const twice = fixtureHousehold();
    usPlan(twice).benefits.push({ id: 'again', personId: 'person-1', piaMonthly: 1, claimAge: 67 });
    expect(errorOf(twice).message).toMatch(/^modules\.us\.benefits\[2\]\.personId: "person-1" already has a benefit/);
  });

  it('refuses a plan with no section for a household in the United States: it is never defaulted', () => {
    const plan = fixtureHousehold();
    plan.modules = {};
    const e = errorOf(plan);
    expect(e).toBeInstanceOf(PlanError);
    expect(e.message).toMatch(/^modules\.us is missing/);
  });

  it('refuses a plan in the shape before version 2, which has no modules at all', () => {
    const { modules: _modules, ...rest } = fixtureHousehold();
    const old = { ...rest, schemaVersion: 1, healthcare: { segments: [], assumeEnhancedCreditsExtended: false } } as unknown as Plan;
    expect(errorOf(old).message).toMatch(/^modules\.us is missing/);
  });

  it('refuses a home whose root place has no registered module', () => {
    const plan = fixtureHousehold();
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026, countryModules: {} })).toThrow(/no country module for "us"/);
  });
});
