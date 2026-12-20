import { describe, expect, it } from 'vitest';
import { emptyPlan, exampleHousehold } from '../src/example/household.js';
import { FACT_KEYS, planCoverage } from '../src/state/coverage.js';
import { usPlan, type RealEstate } from '@planner/engine';

const TODAY = { year: 2026, month: 11 };

describe('plan coverage', () => {
  it('an empty plan has only its pre-set home place given; goals, people, savings and spending are missing', () => {
    const c = planCoverage(emptyPlan('p', '2026-11-03'), TODAY);
    expect(c.given).toBe(1);
    expect(c.topics.find((t) => t.topic === 'household')?.facts.map((f) => f.state)).toEqual(['missing', 'missing', 'given']);
    expect(c.topics.find((t) => t.topic === 'accounts')?.missing).toBe(1);
    expect(c.topics.find((t) => t.topic === 'expenses')?.missing).toBe(5);
    // with nobody in the plan, income and healthcare still show what is missing
    expect(c.topics.find((t) => t.topic === 'income')?.missing).toBe(1);
    expect(c.topics.find((t) => t.topic === 'healthcare')?.missing).toBe(1);
  });

  it('counts add up and every non-given fact says what the planner uses instead', () => {
    const c = planCoverage(exampleHousehold(), TODAY);
    expect(c.given + c.assumed + c.missing).toBe(c.total);
    for (const t of c.topics) {
      expect(t.given + t.assumed + t.missing).toBe(t.facts.length);
      for (const f of t.facts) if (f.state !== 'given') expect(f.fallback, f.id).toBeTruthy();
    }
  });

  it('the example household has given facts in every checklist topic', () => {
    const c = planCoverage(exampleHousehold(), TODAY);
    for (const id of ['household', 'accounts', 'home', 'income', 'expenses', 'healthcare'] as const) {
      expect(c.topics.find((t) => t.topic === id)?.given, id).toBeGreaterThan(0);
    }
  });

  it('a person with no coverage after retiring shows a coverage gap', () => {
    const plan = exampleHousehold();
    const p = plan.household.people[0]!;
    usPlan(plan).coverage.segments = usPlan(plan).coverage.segments.filter((s) => s.personId !== p.id || s.fromAge < 60).map((s) => (s.personId === p.id ? { ...s, toAge: 60 } : s));
    const c = planCoverage(plan, TODAY);
    const fact = c.topics.find((t) => t.topic === 'healthcare')?.facts.find((f) => f.id === `healthcare:${p.id}`);
    expect(fact?.state).toBe('missing');
  });
});

describe('debts and mortgage facts (Decision 75)', () => {
  it('an unasked mortgage and unasked debts are assumed with an ask; a paid-off home and an empty debts list are given', () => {
    const plan = exampleHousehold();
    const home = plan.realEstate.findIndex((r) => r.isPrimaryHome);
    delete plan.realEstate[home]!.mortgage;
    delete plan.debts;
    let c = planCoverage(plan, TODAY);
    const mortgage = () => c.topics.find((t) => t.topic === 'home')?.facts.find((f) => f.key === 'home:mortgage');
    const debts = () => c.topics.find((t) => t.topic === 'debts')?.facts.find((f) => f.key === 'debts:any');
    expect(mortgage()?.state).toBe('assumed');
    expect(mortgage()?.ask).toContain('paid off');
    expect(debts()?.state).toBe('assumed');
    expect(debts()?.fallback).toBe('Counted as none');
    plan.realEstate[home]!.mortgage = { balance: 0, ratePct: 0, paymentMonthly: 0 };
    plan.debts = [];
    c = planCoverage(plan, TODAY);
    expect(mortgage()).toMatchObject({ state: 'given', label: 'Mortgage: paid off' });
    expect(debts()).toMatchObject({ state: 'given', label: 'Other debts: none' });
    expect(FACT_KEYS).toEqual(expect.arrayContaining(['home:mortgage', 'debts:any']));
  });
});

describe('goal backing facts', () => {
  const backing = (plan: Parameters<typeof planCoverage>[0]) => planCoverage(plan, TODAY).topics.find((t) => t.topic === 'household')!.facts.filter((f) => f.key === 'household:goal-backing');

  it('is a fact name the guides may use', () => {
    expect(FACT_KEYS).toContain('household:goal-backing');
  });

  it('a plan with no goals has no backing facts; the example has one given fact per goal naming what backs it', () => {
    expect(backing(emptyPlan('p', '2026-11-03'))).toEqual([]);
    const facts = backing(exampleHousehold());
    expect(facts.map((f) => [f.id, f.state, f.path])).toEqual([
      ['household:goal:goal-stop:backing', 'given', 'goals[0]'],
      ['household:goal:goal-travel:backing', 'given', 'goals[1]'],
    ]);
    expect(facts[0]!.label).toContain('Person 1, Person 2');
    expect(facts[1]!.label).toContain('Leisure');
  });

  it('a goal with no backing is missing, with a plain fallback and a sentence to send shaped by its kind', () => {
    const plan = exampleHousehold();
    plan.goals![1]!.backedBy = [];
    const f = backing(plan)[1]!;
    expect(f.state).toBe('missing');
    expect(f.fallback).toBe('Nothing in the plan backs this goal yet');
    expect(f.ask).toBe('We want to budget about $… a year for travel from …');
    plan.goals![1]!.kind = 'family';
    expect(backing(plan)[1]!.ask).toBe('We want to give the kids about $… in …');
  });

  it('a goal whose links partly point at vanished entries is assumed, and the fallback names the dangling links', () => {
    const plan = exampleHousehold();
    plan.goals![0]!.backedBy = [{ entity: 'retirement', id: 'person-1' }, { entity: 'oneTime', id: 'gone' }];
    const f = backing(plan)[0]!;
    expect(f.state).toBe('assumed');
    expect(f.fallback).toBe('Some links point at entries no longer in the plan: oneTime gone');
    expect(f.ask).toBe('I plan to stop working in …');
  });
});

describe('region facts (issue 3)', () => {
  const WHY = 'Property tax here follows the purchase price';
  const find = (plan: ReturnType<typeof exampleHousehold>, key: string, regionFacts: { key: string; why: string }[] = []) =>
    planCoverage(plan, TODAY, regionFacts).topics.flatMap((t) => t.facts).find((f) => f.key === key);

  it('an assumed fact a region switches on becomes missing, gains the why after its fallback and, for a home missing its purchase date or price, asks for them', () => {
    // the example home has its price and date, which exempt it (issue 109), so the switch test removes the date first
    const plan = exampleHousehold();
    delete plan.realEstate[0]!.purchaseDate;
    const before = find(plan, 'home:tax')!;
    expect(before.state).toBe('assumed');
    const after = find(plan, 'home:tax', [{ key: 'home:tax', why: WHY }])!;
    expect(after.state).toBe('missing');
    expect(after.fallback).toBe(`${before.fallback}. ${WHY}`);
    expect(after.ask).toBe('We bought Home in … for about $…');
    expect(after.path).toBe('realEstate[0].purchasePrice');
    const c = planCoverage(plan, TODAY, [{ key: 'home:tax', why: WHY }]);
    expect(c.given + c.assumed + c.missing).toBe(c.total);
    expect(c.missing).toBe(planCoverage(plan, TODAY).missing + 1);
    // a zero price, as the form makes a new home, is no price
    const noPrice = exampleHousehold();
    noPrice.realEstate[0]!.purchasePrice = 0;
    expect(find(noPrice, 'home:tax', [{ key: 'home:tax', why: WHY }])!.state).toBe('missing');
  });

  it('in California a home with its purchase price and date is assumed, not missing (issue 109)', () => {
    const plan = exampleHousehold();
    expect(plan.realEstate[0]).toMatchObject({ locationId: 'us/ca/fremont', purchasePrice: 900_000, purchaseDate: { year: 2012, month: 5 } });
    const f = find(plan, 'home:tax', [{ key: 'home:tax', why: WHY }])!;
    expect(f.state).toBe('assumed');
    expect(f.ask).toBe('Our property tax is about $… a year.');
    expect(f.path).toBe('realEstate[0].propertyTaxAnnual');
  });

  it('every other property follows the same rule: no price is missing, price and date or a planned purchase is assumed', () => {
    const facts = (rental: Partial<RealEstate>, drop: (keyof RealEstate)[] = []) => {
      const plan = exampleHousehold();
      const r: RealEstate = { id: 'rental', label: 'Rental', locationId: 'us/ca/fremont', value: 800_000, isPrimaryHome: false, ...rental };
      for (const k of drop) delete r[k];
      plan.realEstate.push(r);
      return planCoverage(plan, TODAY, [{ key: 'home:tax', why: WHY }]).topics.flatMap((t) => t.facts);
    };
    const none = facts({}).find((f) => f.id === 'home:rental:tax')!;
    expect(none.state).toBe('missing');
    expect(none.ask).toBe('We bought Rental in … for about $…');
    expect(none.path).toBe('realEstate[1].purchasePrice');
    // the primary home, which has both, is not swept along
    expect(facts({}).find((f) => f.id === 'home:tax')!.state).toBe('assumed');
    expect(facts({ purchasePrice: 500_000, purchaseDate: { year: 2015, month: 3 } }).find((f) => f.id === 'home:rental:tax')!.state).toBe('assumed');
    expect(facts({ purchasePrice: 0, plannedPurchase: { when: { year: 2028, month: 6 }, fromAccountId: 'brokerage' } }).find((f) => f.id === 'home:rental:tax')!.state).toBe('assumed');
  });

  it('a given fact stays given; an unknown key does nothing; a fact the plan does not produce is not invented', () => {
    const plan = exampleHousehold();
    plan.realEstate[0]!.propertyTaxAnnual = 12_000;
    const taxed = planCoverage(plan, TODAY, [{ key: 'home:tax', why: WHY }, { key: 'home:shoe-size', why: 'x' }]);
    expect(taxed.topics.flatMap((t) => t.facts).find((f) => f.key === 'home:tax')?.state).toBe('given');
    expect(taxed.total).toBe(planCoverage(plan, TODAY).total);
    // a renting household has no home:tax fact at all, switched on or not
    const renter = exampleHousehold();
    renter.realEstate = [];
    renter.budget.push({ id: 'rent', label: 'Rent', category: 'housing', amount: 3_000, frequency: 'monthly', essential: true, deductible: false, start: null, end: null, scope: 'home' });
    const cov = planCoverage(renter, TODAY, [{ key: 'home:tax', why: WHY }]);
    expect(cov.topics.flatMap((t) => t.facts).some((f) => f.key === 'home:tax')).toBe(false);
  });
});

describe('pay and other income (issue 66)', () => {
  const income = (plan: ReturnType<typeof exampleHousehold>) => planCoverage(plan, TODAY).topics.find((t) => t.topic === 'income')!.facts;
  it('rent stored on a property counts as other income given', () => {
    const plan = exampleHousehold();
    plan.realEstate[0] = { ...plan.realEstate[0]!, rentalIncomeAnnual: 36_000 };
    const other = income(plan).find((f) => f.key === 'income:other');
    expect(other?.state).toBe('given');
    expect(other?.label).toBe('Pensions and other income (1)');
  });
  it('a plan with neither another income stream nor rent has no other-income fact', () => {
    expect(income(exampleHousehold()).some((f) => f.key === 'income:other')).toBe(false);
  });
  it('the pay fact names the period: from now until the month the person retires', () => {
    const plan = exampleHousehold();
    plan.household.people[0] = { ...plan.household.people[0]!, retirement: { year: 2027, month: 3 } };
    plan.income = plan.income.filter((s) => s.ownerId !== 'person-1');
    const pay = income(plan).find((f) => f.id === 'income:person-1:work')!;
    expect(pay.state).toBe('missing');
    expect(pay.label).toBe('Person 1: pay before tax from now until retiring in Mar 2027');
    expect(pay.ask).toBe('Person 1 earns about $… a year before tax until retiring in Mar 2027.');
  });
  it('a person whose only earnings are self-employment is not asked for a salary (Decision 99)', () => {
    const plan = exampleHousehold();
    plan.household.people[0] = { ...plan.household.people[0]!, retirement: { year: 2030, month: 6 } };
    plan.income = [
      ...plan.income.filter((s) => s.ownerId !== 'person-1'),
      { id: 'business', label: 'Consulting', ownerId: 'person-1', kind: 'selfEmployment', amountPerYear: 110_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true },
    ];
    const facts = income(plan);
    expect(facts.find((f) => f.id === 'income:person-1:work')?.state).toBe('given');
    // business profit is pay, not "other income"
    expect(facts.some((f) => f.key === 'income:other')).toBe(false);
  });
});

// issue 75: stated travel is kept as a travel budget line or a one-time trip, which the Travel topic never read
describe('travel the household gave counts under Travel (issue 75)', () => {
  const year = (plan: ReturnType<typeof exampleHousehold>) => planCoverage(plan, TODAY).topics.find((t) => t.topic === 'live-travel')!.facts.find((f) => f.id === 'live-travel:year')!;
  it('with no calendar, itinerary or travel line, the year is assumed at home', () => {
    const f = year(exampleHousehold());
    expect(f.state).toBe('assumed');
    expect(f.fallback).toBe('At home all year, no trips');
  });
  it('a travel budget line makes it given', () => {
    const plan = exampleHousehold();
    plan.budget.push({ ...plan.budget[0]!, id: 'trips', label: 'Trips', category: 'travel', amount: 1_000 });
    expect(year(plan).state).toBe('given');
  });
  it('a travel one-time cost makes it given', () => {
    const plan = exampleHousehold();
    plan.oneTime.push({ id: 'big-trip', label: 'Big trip', amount: 15_000, when: { year: 2028, month: 6 }, category: 'travel' });
    expect(year(plan).state).toBe('given');
  });
  it('a line in another category does not', () => {
    const plan = exampleHousehold();
    plan.oneTime.push({ id: 'roof', label: 'Roof', amount: 15_000, when: { year: 2028, month: 6 }, category: 'other' });
    expect(year(plan).state).toBe('assumed');
  });
});


describe('home insurance from the typical premium where the home is (issue 110)', () => {
  const ins = (plan: ReturnType<typeof exampleHousehold>, insured: string[], id = 'home:insurance') =>
    planCoverage(plan, TODAY, [], insured).topics.flatMap((t) => t.facts).find((f) => f.id === id)!;

  it('no typed figure but a pack figure: assumed; no pack figure: missing, counted as zero; typed: given', () => {
    const plan = exampleHousehold();
    delete plan.realEstate[0]!.insuranceAnnual;
    const assumed = ins(plan, ['home']);
    expect(assumed.state).toBe('assumed');
    expect(assumed.fallback).toBe('Estimated from the typical premium where the home is');
    expect(assumed.ask).toBe('Home insurance costs about $… a year.');
    const missing = ins(plan, []);
    expect(missing.state).toBe('missing');
    expect(missing.fallback).toBe('Counted as zero');
    expect(ins(exampleHousehold(), ['home']).state).toBe('given');
  });

  it('every other property by its own id', () => {
    const plan = exampleHousehold();
    plan.realEstate.push({ id: 'rental', label: 'Rental', locationId: 'us/ca/fremont', value: 800_000, isPrimaryHome: false });
    expect(ins(plan, ['rental'], 'home:rental:insurance')).toMatchObject({ state: 'assumed', fallback: 'Estimated from the typical premium where the home is', ask: 'Insurance on Rental costs about $… a year.' });
    expect(ins(plan, ['home'], 'home:rental:insurance')).toMatchObject({ state: 'missing', fallback: 'Counted as zero' });
  });
});
