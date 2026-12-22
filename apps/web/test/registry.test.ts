// Criterion 19 (forms parity): every plan field a card can set has a registry entry, and every registry field is
// editable through propose + commit, producing the same record a card produces.
import { describe, expect, it } from 'vitest';
import type { Plan } from '@planner/engine';
import { exampleHousehold } from '../src/example/household.js';
import { coveredShapes, entityByKey, REGISTRY, type FieldDef } from '../src/forms/registry.js';
import { getAtPath, leafPaths, shapeOfPath } from '../src/state/paths.js';
import { PERSON_FIELDS } from '../src/state/repair.js';
import { createStore, initialState } from '../src/state/store.js';
import { usPlan, US_PATHS } from '@planner/engine';

/** Record keys in the plan that are not list indices: fold them to "*" so a shape names the field, not the key. */
function normalise(shape: string): string {
  return shape
    .replace(/inflationProfile\.ratesPct\.[A-Za-z]+/, 'inflationProfile.ratesPct.*')
    .replace(/returnProfile\.perAccount\.[^.]+\.[^.]+\./, 'returnProfile.perAccount.*.*.')
    .replace(/returnProfile\.equitySharePct\.[^.]+/, 'returnProfile.equitySharePct.*')
    .replace(/dailySpend\.[A-Za-z]+/, 'dailySpend.*')
    .replace(/basis\.answers\.[^.]+/, 'basis.answers.*');
}

/** The example household with every optional field present, so optional model fields are walked too. */
function maximalPlan(): Plan {
  const p = exampleHousehold();
  p.household.relocations = [{ id: 'rel-1', when: { year: 2030, month: 1 }, homeLocationId: 'us/ca/san-jose', taxResidence: 'us-ca', label: 'Move' }];
  usPlan(p).benefits[0]!.colaCategory = 'general';
  p.accounts[0]!.contributions = [{ from: { year: 2026, month: 1 }, to: { year: 2029, month: 5 }, amountPerYear: 10_000, employerMatchPerYear: 2_000, inflates: true }];
  usPlan(p).accountRules = [{ accountId: 'ira-1', penaltyExempt: true }];
  usPlan(p).soloPlans = [{ id: 'solo-1', incomeId: p.income[0]!.id, accountId: 'ira-1', deferral: 'max', employer: 'max' }];
  p.accounts[1]!.withdrawalRank = 1;
  p.realEstate[0]!.mortgage!.endDate = { year: 2040, month: 1 };
  p.realEstate[0]!.propertyTaxAnnual = 9_000;
  p.realEstate[0]!.appreciationCategory = 'housing';
  p.realEstate[0]!.rentalIncomeAnnual = 0;
  p.realEstate[0]!.plannedSale = { when: { year: 2040, month: 6 }, proceedsToAccountId: 'brokerage', sellingCostPct: 6, gainExclusionOverride: 500_000 };
  p.income[0]!.survivorPct = 50;
  p.income[0]!.colaFixedPct = 2;
  p.income[0]!.taxablePct = 85;
  p.income[0]!.lumpSumOffer = 650_000;
  p.income[0]!.toAccountId = 'cash';
  p.income[0]!.amountBasis = 'year';
  p.income[0]!.amountPerMonth = 20_000;
  p.income[0]!.startBasis = 'date';
  p.income[0]!.fromAge = 50;
  p.budget[0]!.decisionId = 'd-1';
  p.oneTime = [{ id: 'ot-1', label: 'roof', amount: 20_000, when: { year: 2031, month: 6 }, category: 'housing', fromAccountId: 'cash', deductible: false }];
  p.transfers = [{ id: 'tr-1', kind: 'conversion', fromAccountId: 'ira-1', toAccountId: 'roth-1', amount: 50_000, when: { year: 2030, month: 12 }, taxFromAccountId: 'brokerage', label: 'x', generatedBy: { helper: 'fill-to-bracket', bracketTopPct: 24, limit: 'medicare' } }];
  p.calendar = {
    patterns: [{ id: 'pat-1', fromYear: 2030, toYear: 2037, segments: [{ startMonth: 1, endMonth: 3, locationId: 'us/ca/san-jose', housing: 'rent', rentPerMonth: 2_000, itineraryId: 'it-1', decisionId: 'd-1' }] }],
    overrides: [{ year: 2033, segments: [{ startMonth: 11, endMonth: 12, locationId: 'us/ca/sf-bay-area', housing: 'itinerary', itineraryId: 'it-1' }] }],
  };
  p.itineraries = [{ id: 'it-1', label: 'cruise', legs: [{ locationId: 'us/ca/sf-bay-area', nights: 10, lodgingPerNight: 200, dailySpend: { dining: 50 }, transportToNext: 300, notes: 'n' }], recurrence: 'everyNYears', everyN: 2, firstYear: 2030, lastYear: 2040, style: 'mid-range', decisionId: 'd-1' }];
  usPlan(p).coverage.segments[0] = {
    ...usPlan(p).coverage.segments[0]!,
    locationId: 'us/ca/fremont',
    planId: 'x',
    premiumOverrideMonthly: 500,
    oopOverrideAnnual: 1_000,
    employerPremiumMonthly: 100,
    decisionId: 'd-1',
  };
  usPlan(p).coverage.careCosts = [{ id: 'care-1', personId: 'person-1', label: 'Ongoing prescription', amountAnnual: 4_800, fromYear: 2030, toYear: 2040, growth: 'healthcare', covered: true }];
  p.ltc = { approach: 'insured', reserveTodayDollars: 1, insurancePremiumAnnual: 2, insuranceBenefitMonthly: 3 };
  p.decisions = [{ id: 'd-1', kind: 'exclusion', statement: 's', rationale: 'r', affects: [{ entity: 'budget', id: 'dining' }], madeOn: '2026-01-01', leverId: 'x' }];
  p.packOverrides = [{ locationId: 'us/ca/fremont', path: 'prices.groceries', value: 1.2 }];
  return p;
}

describe('registry covers every plan field', () => {
  it('every leaf path of the example household and of a maximal plan has a registry field', () => {
    const covered = coveredShapes();
    const missing = new Set<string>();
    for (const plan of [exampleHousehold(), maximalPlan()]) {
      for (const path of leafPaths(plan)) {
        const shape = normalise(shapeOfPath(path));
        if (!covered.has(shape)) missing.add(shape);
      }
    }
    expect([...missing].sort()).toEqual([]);
  });

  it('every registry field has a unique path within its entity and a sample its schema accepts', () => {
    for (const e of REGISTRY) {
      const seen = new Set<string>();
      const check = (f: FieldDef, where: string) => {
        expect(seen.has(`${where}${f.path}`), `${e.key} ${where}${f.path} duplicated`).toBe(false);
        seen.add(`${where}${f.path}`);
        expect(f.schema.safeParse(f.sample).success, `${e.key}.${where}${f.path} sample rejected`).toBe(true);
      };
      for (const f of e.fields) check(f, '');
      for (const n of e.nested ?? []) for (const f of n.fields) check(f, `${n.path}.`);
    }
  });
});

describe('the person form asks for nothing but the person (healthcare by expense, section H5)', () => {
  it('every field of the person form is one of the person\'s listed fields', () => {
    const person = entityByKey('people');
    expect(person.fields.map((f) => f.path.split('.')[0]).filter((f) => !(PERSON_FIELDS as readonly string[]).includes(f!))).toEqual([]);
  });
});

describe('the healthcare forms ask for money only (healthcare by expense, criterion 8)', () => {
  it('the coverage form has "Usual care cost" in its main fields and none of the four health fields', () => {
    const coverage = entityByKey('healthSegments');
    const usual = coverage.fields.find((f) => f.path === 'oopOverrideAnnual')!;
    expect({ label: usual.label, unit: usual.unit, kind: usual.kind, advanced: usual.advanced, group: usual.group }).toEqual({ label: 'Usual care cost', unit: 'a year', kind: 'money', advanced: undefined, group: undefined });
    expect(usual.help).toContain('Ongoing care costs');
    expect(usual.help).toContain('national average');
    const paths = coverage.fields.map((f) => f.path);
    for (const gone of ['health' + 'Band', 'care' + 'Level', 'cap' + 'Years', 'tob' + 'acco']) expect(paths).not.toContain(gone);
    expect(Object.keys(coverage.create!(exampleHousehold(), 'x') as object).sort()).toEqual(['coverage', 'fromAge', 'personId', 'tier', 'toAge']);
  });

  it('the "Ongoing care costs" form sits under healthcare and holds the entry\'s fields, with nothing that says what the cost is for', () => {
    const care = entityByKey('careCosts');
    expect({ label: care.label, topic: care.topic, collection: care.collection }).toEqual({ label: 'Ongoing care costs', topic: 'healthcare', collection: US_PATHS.careCosts });
    expect(care.fields.map((f) => f.path)).toEqual(['id', 'personId', 'label', 'amountAnnual', 'fromYear', 'toYear', 'growth', 'covered']);
    expect(care.intro).toBe('An amount you pay yourself each year for something that lasts, such as a regular prescription or care at home. You do not need to say what it is for.');
    expect(care.create!(exampleHousehold(), 'care-1')).toMatchObject({ id: 'care-1', personId: 'person-1', amountAnnual: 0, growth: 'healthcare', covered: true });
  });
});

describe('every registry field is editable through propose + commit', () => {
  it('adds each entity, sets each field and finds a committed record with that path', () => {
    let n = 0;
    const store = createStore(initialState(exampleHousehold()), { now: () => '2026-11-02T10:00:00.000Z', newId: () => `id-${++n}` });
    const planId = 'plan-a';
    let edits = 0;
    const setField = (basePath: string, f: FieldDef, label: string) => {
      const path = basePath === '' ? f.path : `${basePath}.${f.path}`;
      const cardId = store.edit(planId, `${label}: ${f.label}`, [store.changeFor(planId, path, f.label, f.sample)]);
      const record = store.getState().history.find((c) => c.id === cardId);
      expect(record?.status).toBe('committed');
      expect(record?.source.kind).toBe('form');
      expect(record?.changes[0]?.path).toBe(path);
      expect(getAtPath(store.getState().plans[planId], path)).toEqual(f.sample);
      edits++;
    };
    for (const e of REGISTRY) {
      if (e.collection === null) {
        for (const f of e.fields) setField(e.base ?? '', f, e.label);
        continue;
      }
      const plan = store.getState().plans[planId]!;
      const items = (getAtPath(plan, e.collection) as unknown[] | undefined) ?? []; // debts is absent until the first one
      const index = items.length;
      const entity = e.create!(plan, `new-${e.key}`);
      store.edit(planId, `Add ${e.singular}`, [{ path: `${e.collection}[${index}]`, label: e.singular, old: undefined, new: entity }]);
      expect((getAtPath(store.getState().plans[planId], e.collection) as unknown[]).length).toBe(index + 1);
      for (const f of e.fields) setField(`${e.collection}[${index}]`, f, e.singular);
      for (const nested of e.nested ?? []) {
        const nestedPath = `${e.collection}[${index}].${nested.path}`;
        const existing = (getAtPath(store.getState().plans[planId], nestedPath) as unknown[] | undefined) ?? [];
        store.edit(planId, `Add ${nested.singular}`, [{ path: `${nestedPath}[${existing.length}]`, label: nested.singular, old: undefined, new: nested.create() }]);
        for (const f of nested.fields) setField(`${nestedPath}[${existing.length}]`, f, nested.singular);
      }
    }
    expect(edits).toBeGreaterThan(100);
    expect(store.getState().history.every((c) => c.status === 'committed')).toBe(true);
  });
});

// Decision 94: the forms write the country module's fields at the module's paths, and nowhere in the earlier shape.
describe('the module-owned fields in the registry', () => {
  it('benefits, account rules, coverage and the filing status sit under modules.us', () => {
    expect(entityByKey('benefits').collection).toBe('modules.us.benefits');
    expect(entityByKey('accountRules').collection).toBe('modules.us.accountRules');
    expect(entityByKey('healthSegments').collection).toBe('modules.us.coverage.segments');
    expect(entityByKey('healthcare').base).toBe('modules.us.coverage');
    expect(entityByKey('filing').base).toBe('modules.us');
    const shapes = coveredShapes();
    for (const s of ['modules.us.filingStatus', 'modules.us.benefits[].claimAge', 'modules.us.benefits[].piaMonthly', 'modules.us.accountRules[].penaltyExempt', 'modules.us.coverage.segments[].tier', 'modules.us.coverage.assumeEnhancedCreditsExtended']) expect(shapes.has(s), s).toBe(true);
  });

  it('no registry field is at a path of the earlier shape', () => {
    const old = [...coveredShapes()].filter((s) => /^healthcare(\.|$)|socialInsurance|^household\.filingStatus$|^accounts\[\]\.penaltyExempt$/.test(s));
    expect(old).toEqual([]);
  });

  it('a form edit of a claim age and a coverage tier lands at the new path and is in the committed record', () => {
    const store = createStore(initialState(exampleHousehold()));
    const claim = `${entityByKey('benefits').collection}[1].claimAge`;
    const tier = `${entityByKey('healthSegments').collection}[0].tier`;
    store.edit('plan-a', 'Claim age', [store.changeFor('plan-a', claim, 'claim age', 69)]);
    store.edit('plan-a', 'Tier', [store.changeFor('plan-a', tier, 'tier', 'bronze')]);
    const plan = store.getState().plans['plan-a']!;
    expect(usPlan(plan).benefits[1]!.claimAge).toBe(69);
    expect(usPlan(plan).coverage.segments[0]!.tier).toBe('bronze');
    expect(store.getState().history.map((c) => c.changes[0]!.path)).toEqual(['modules.us.benefits[1].claimAge', 'modules.us.coverage.segments[0].tier']);
  });

  it("the heirs' tax rate takes 0 to 50 and may be left out (Decision 102)", () => {
    const f = entityByKey('assumptions')!.fields.find((x) => x.path === 'heirsTaxRatePct')!;
    for (const ok of [0, 24, 50, undefined]) expect(f.schema.safeParse(ok).success).toBe(true);
    for (const bad of [51, -1, '24']) expect(f.schema.safeParse(bad).success).toBe(false);
  });
});
