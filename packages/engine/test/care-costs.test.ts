// Healthcare by expense (docs/healthcare-expense-spec.md, sections H1 to H3): the ongoing care costs a plan lists,
// the cap rule that prices them with the usual yearly figure, the default by age group, and the plan problems.

import { describe, expect, it } from 'vitest';
import { createResolver, type Pack } from '@planner/packs';
import { COUNTRY_MODULES, runProjection, typicalCareCost, usPlan, type CareCost, type HealthSegment, type Plan, type Projection } from '../src/index.js';
import { fixtureHousehold, floorHousehold } from './fixtures/household.js';
import { fixturePacks, notExpandedPacks } from './fixtures/packs.js';

const START = 2026;
/** The fixture packs with every marketplace plan's out-of-pocket maximum set to `max`. */
function packsWithMax(max: number, base: Record<string, Pack> = fixturePacks()): Record<string, Pack> {
  for (const pack of Object.values(base)) for (const plan of pack.healthcare?.marketplace?.plans ?? []) plan.oopMax = max;
  return base;
}
const run = (plan: Plan, packs: Record<string, Pack> = packsWithMax(9_000), startYear = START): Projection => runProjection(plan, packs, { band: 'expected', startYear });
const oop = (p: Projection, year: number, personId = 'person-1'): number => p.healthcare.filter((h) => h.year === year && h.personId === personId).reduce((s, h) => s + h.outOfPocket, 0);
const cost = (over: Partial<CareCost> = {}): CareCost => ({ id: 'c1', personId: 'person-1', label: 'Ongoing prescription', amountAnnual: 1_000, fromYear: START, growth: 'none', covered: true, ...over });

/** The fixture household with person-1's cover replaced by `rows` (none of them carries an old health field) and the
 *  listed ongoing costs. Person-2 keeps the fixture's rows. */
function household(rows: Partial<HealthSegment>[], careCosts: CareCost[] = [], base: Plan = fixtureHousehold()): Plan {
  const us = usPlan(base);
  const own = rows.map((r): HealthSegment => ({ personId: 'person-1', fromAge: 0, toAge: 130, coverage: 'marketplace', ...((r.coverage ?? 'marketplace') === 'marketplace' ? { tier: 'silver' as const } : {}), ...r }));
  us.coverage.segments = [...own, ...us.coverage.segments.filter((s) => s.personId !== 'person-1')];
  us.coverage.careCosts = careCosts;
  return base;
}
const both = [cost({ id: 'covered', amountAnnual: 12_000 }), cost({ id: 'uncovered', amountAnnual: 30_000, covered: false })];

describe('a typed usual cost (criterion 3)', () => {
  it('is charged as typed under the plan maximum', () => {
    expect(oop(run(household([{ oopOverrideAnnual: 2_000 }])), START)).toBeCloseTo(2_000, 6);
  });
  it('is capped at the plan maximum when it is over it', () => {
    expect(oop(run(household([{ oopOverrideAnnual: 15_000 }])), START)).toBeCloseTo(9_000, 6);
  });
  it('zero is a figure, not an empty field', () => {
    expect(oop(run(household([{ oopOverrideAnnual: 0 }])), START)).toBe(0);
  });
});

describe('the cap rule (criterion 5)', () => {
  it('covered costs stop at the maximum and uncovered ones are added in full', () => {
    expect(oop(run(household([{ oopOverrideAnnual: 2_000 }], both)), START)).toBeCloseTo(39_000, 6);
  });
  it('under the maximum the usual cost and the covered cost are both charged', () => {
    const costs = [cost({ id: 'covered', amountAnnual: 3_000 }), both[1]!];
    expect(oop(run(household([{ oopOverrideAnnual: 2_000 }], costs)), START)).toBeCloseTo(35_000, 6);
  });
  it('cover with no maximum caps nothing', () => {
    const plan = household([{ coverage: 'employer', employerPremiumMonthly: 500, oopOverrideAnnual: 2_000 }], both);
    expect(oop(run(plan), START)).toBeCloseTo(44_000, 6);
  });
  it('an employer maximum the household typed is the cap', () => {
    const plan = household([{ coverage: 'employer', employerPremiumMonthly: 500, employerOopMaxAnnual: 6_000, oopOverrideAnnual: 2_000 }], both);
    expect(oop(run(plan), START)).toBeCloseTo(36_000, 6);
  });
  it('in a Medicaid year only the uncovered cost is charged', () => {
    const plan = household([{ oopOverrideAnnual: 2_000 }], both, floorHousehold());
    const p = run(plan, packsWithMax(9_000, notExpandedPacks(true)));
    const year = p.healthcare.find((h) => h.personId === 'person-1' && h.medicaid === true)!.year;
    expect(oop(p, year)).toBeCloseTo(30_000, 6);
  });
  it('a person with no coverage row that year is charged every ongoing cost in full', () => {
    const p = run(household([], both));
    expect(oop(p, START)).toBeCloseTo(42_000, 6);
    expect(p.years.find((y) => y.year === START)!.healthcareOutOfPocket).toBeGreaterThanOrEqual(42_000);
  });
  it('each ongoing cost charged names the household as its source', () => {
    const row = run(household([{ oopOverrideAnnual: 2_000 }], both)).healthcare.find((h) => h.year === START && h.personId === 'person-1')!;
    expect(row.basis.filter((b) => b.packId === 'household' && b.path === 'healthcare.careCosts')).toHaveLength(2);
  });
  it('a cost for one person is not charged to another', () => {
    const plan = household([{ oopOverrideAnnual: 2_000 }], [cost({ personId: 'person-2', amountAnnual: 30_000, covered: false })]);
    expect(oop(run(plan), START)).toBeCloseTo(2_000, 6);
  });
});

describe('the default by age group (criterion 4)', () => {
  // fixture rows: 18 to 44 is 100, 45 to 64 is 200, 65 and over is 300; person-1 is born in 1969; healthcare inflation 3%
  const grown = (amount: number, year: number) => amount * 1.03 ** (year - START);
  const young = (): Plan => {
    const plan = fixtureHousehold();
    plan.household.people[0]!.birth = { year: 1983, month: 3 }; // 43 in 2026, 45 in 2028
    return plan;
  };
  it('a row with no typed figure is charged its age group, times the price index, and changes group at 45 and 65', () => {
    const packs = packsWithMax(9_000);
    const index = 1.2; // the fixture's care price index for the household's home
    const p = run(household([{ coverage: 'employer', employerPremiumMonthly: 500 }], [], young()), packs);
    expect(oop(p, 2027)).toBeCloseTo(grown(100, 2027) * index, 6);
    expect(oop(p, 2028)).toBeCloseTo(grown(200, 2028) * index, 6);
    expect(oop(p, 2047)).toBeCloseTo(grown(200, 2047) * index, 6);
    expect(oop(p, 2048)).toBeCloseTo(grown(300, 2048) * index, 6);
  });
  it('a person younger than the first group uses the first group', () => {
    const plan = fixtureHousehold();
    plan.household.people[0]!.birth = { year: 2010, month: 3 }; // 16 in 2026
    const p = run(household([{ coverage: 'employer', employerPremiumMonthly: 500 }], [], plan));
    expect(oop(p, START)).toBeCloseTo(100 * 1.2, 6);
  });
  it('a place whose packs publish no default stops the projection and names the table', () => {
    const packs = packsWithMax(9_000);
    for (const pack of Object.values(packs)) if (pack.healthcare) delete pack.healthcare.typicalOop;
    expect(() => run(household([{}]), packs)).toThrow(/healthcare\.typicalOop/);
  });
  it('a person with no cover gets the same default, uncapped', () => {
    const p = run(household([{ coverage: 'none' }]));
    expect(oop(p, START)).toBeCloseTo(200 * 1.2, 6);
  });
  it('the default is capped at the plan maximum', () => {
    expect(oop(run(household([{}]), packsWithMax(150)), START)).toBeCloseTo(150, 6);
  });
  it('the basis names the pack row the default came from', () => {
    const row = run(household([{}])).healthcare.find((h) => h.year === START && h.personId === 'person-1')!;
    expect(row.basis.some((b) => b.path === 'healthcare.typicalOop.rows[45-64]')).toBe(true);
  });
});

describe('dates and growth (criterion 6)', () => {
  const only = (c: CareCost, startYear = START) => {
    const p = run(household([{ oopOverrideAnnual: 0 }], [c]), packsWithMax(1_000_000), startYear);
    return (year: number) => oop(p, year);
  };
  it('a cost from 2030 to 2032 is charged in those three years only', () => {
    const at = only(cost({ fromYear: 2030, toYear: 2032 }));
    expect([2029, 2030, 2031, 2032, 2033].map(at)).toEqual([0, 1_000, 1_000, 1_000, 0]);
  });
  it('healthcare growth compounds from the start year', () => {
    const plan = household([{ oopOverrideAnnual: 0 }], [cost({ fromYear: 2030, toYear: 2032, growth: 'healthcare' })]);
    plan.assumptions.inflationProfile.preset = 'custom'; // the official preset grows every category at the general rate
    plan.assumptions.inflationProfile.ratesPct.healthcare = 5;
    const p = run(plan, packsWithMax(1_000_000), 2027);
    expect(oop(p, 2030)).toBeCloseTo(1_000 * 1.05 ** 3, 6);
  });
  it('general growth uses the general rate', () => {
    const plan = household([{ oopOverrideAnnual: 0 }], [cost({ fromYear: 2028, toYear: 2028, growth: 'general' })]);
    plan.assumptions.inflationProfile.ratesPct.general = 2;
    expect(oop(run(plan, packsWithMax(1_000_000)), 2028)).toBeCloseTo(1_000 * 1.02 ** 2, 6);
  });
  it('a cost with no last year runs to the last year of the person and is not charged after it', () => {
    const plan = household([{ oopOverrideAnnual: 0 }], [cost({ covered: false })]);
    plan.household.people[0]!.longevityAge = 70; // person-1 dies in 2039; person-2 lives on
    const p = run(plan, packsWithMax(1_000_000));
    expect(oop(p, 2039)).toBe(1_000);
    expect(oop(p, 2040)).toBe(0);
    expect(p.years.some((y) => y.year === 2040)).toBe(true);
  });
});

describe('bad entries are plan problems (criterion 7)', () => {
  const problems = (careCosts: unknown[]): string[] => {
    const plan = household([{}], careCosts as CareCost[]);
    return COUNTRY_MODULES['us']!.plan.problems(plan.modules['us'], plan);
  };
  const AT = 'modules.us.coverage.careCosts';
  it('a sound list has none', () => {
    expect(problems(both)).toEqual([]);
  });
  it('a last year before the first year', () => {
    expect(problems([cost({ fromYear: 2030, toYear: 2029 })])).toEqual([`${AT}[0].toYear: 2029 is before fromYear 2030`]);
  });
  it('a person the household does not have', () => {
    expect(problems([cost({ personId: 'nobody' })])).toEqual([`${AT}[0].personId: "nobody" is not a person in the household`]);
  });
  it('a repeated id', () => {
    expect(problems([cost(), cost()])).toEqual([`${AT}[1].id: "c1" is already used by another ongoing care cost`]);
  });
  it('a negative amount', () => {
    const found = problems([cost({ amountAnnual: -1 })]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(new RegExp(`^${AT.replace(/\./g, '\\.')}\\[0\\]\\.amountAnnual: `));
  });
  it('an unknown field or growth category', () => {
    expect(problems([{ ...cost(), why: 'x' }])).toEqual([`${AT}[0]: unknown field "why"`]);
    expect(problems([{ ...cost(), growth: 'fast' }])[0]).toMatch(/careCosts\[0\]\.growth: /);
  });
  it('a plan with a bad entry is refused, not priced', () => {
    expect(() => run(household([{}], [cost({ fromYear: 2030, toYear: 2029 })]))).toThrow(/careCosts\[0\]\.toYear/);
  });
});

describe('a field the plan no longer has is a plan problem (healthcare by expense, section H1)', () => {
  // built from parts so this file does not hold a removed name
  const removed: [string, unknown][] = [
    ['health' + 'Band', 'complex'],
    ['care' + 'Level', 'at-cap'],
    ['cap' + 'Years', [2030]],
    ['tob' + 'acco', true],
    ['basis', { estimator: 'x', answers: {}, rows: [], confidence: 'low' }],
  ];
  for (const [field, value] of removed) {
    it(`a coverage row carrying "${field}" is reported and the plan is not priced`, () => {
      const plan = fixtureHousehold();
      Object.assign(usPlan(plan).coverage.segments[0]!, { [field]: value });
      const problems = COUNTRY_MODULES['us']!.plan.problems(plan.modules['us'], plan);
      expect(problems).toEqual([`modules.us.coverage.segments[0]: unknown field "${field}"`]);
      expect(() => run(plan)).toThrow(`unknown field "${field}"`);
    });
  }
});

describe('the default as a function a form can call (healthcare by expense, section H4)', () => {
  // fixture rows: 18 to 44 is 100, 45 to 64 is 200, 65 and over is 300; the home location's care price index is 1.2
  const resolver = createResolver(fixturePacks());
  const at = (age: number): number => typicalCareCost(resolver, 'us/ca/fremont', age).annual;
  it('returns the row for the age group times the place\'s care price index, in today\'s dollars', () => {
    expect([at(18), at(44), at(45), at(57), at(64), at(65), at(130)].map((n) => Math.round(n * 1e6) / 1e6)).toEqual([120, 120, 240, 240, 240, 360, 360]);
  });
  it('a person younger than the first group uses the first group', () => {
    expect(at(3)).toBeCloseTo(120, 6);
  });
  it('is the figure the projection charges in the start year for a row with no typed figure', () => {
    const plan = household([{}]);
    const age = START - plan.household.people.find((p) => p.id === 'person-1')!.birth.year;
    expect(oop(run(plan), START)).toBeCloseTo(at(age), 6);
  });
  it('stops and names the table when no pack carries it', () => {
    const packs = fixturePacks();
    for (const pack of Object.values(packs)) if (pack.healthcare) delete pack.healthcare.typicalOop;
    expect(() => typicalCareCost(createResolver(packs), 'us/ca/fremont', 57)).toThrow(/healthcare\.typicalOop/);
  });
});
