// Plan coverage: for every fact the planner uses, is it something the household told us, something the planner
// fills in with a stated default or a local price rule, or something still missing. Presence only, never judgement
// about the numbers. The summary's coverage map and the topic list both read this one function.

import { ageAtYearEnd, benefitPath, givenPurchasePrice, segmentPath, usPlan, US_PATHS, type GoalKind, type Person, type Plan, type RealEstate } from '@planner/engine';
import { exampleReturnProfile } from '../example/household.js';
import { formatYearMonth } from '../format/plan.js';
import { goalBacking } from './goals.js';
import { TOPICS, type TopicId } from './topics.js';

export type FactState = 'given' | 'assumed' | 'missing';

export interface CoverageFact {
  /** Stable within a plan: topic plus a short key, e.g. "household:person-1:benefit". */
  id: string;
  /** The fact's name with no person or account in it, e.g. "household:benefit". Guides name facts by this. */
  key: string;
  topic: TopicId;
  label: string;
  state: FactState;
  /** What the planner uses in place of the fact, said plainly. Set for assumed and missing facts. */
  fallback?: string;
  /** Plan path the forms open for this fact. */
  path: string;
  /** A sentence the household could send to the assistant to fill the fact. Set for assumed and missing facts. */
  ask?: string;
}

export interface TopicCoverage {
  topic: TopicId;
  label: string;
  facts: CoverageFact[];
  given: number;
  assumed: number;
  missing: number;
}

export interface PlanCoverage {
  topics: TopicCoverage[];
  given: number;
  assumed: number;
  missing: number;
  total: number;
}

/** Every fact name coverage can produce. Guides may name only these (a test holds the two together). */
export const FACT_KEYS: readonly string[] = [
  'household:goals', 'household:goal-backing', 'household:people', 'household:home', 'household:dates', 'household:benefit',
  'accounts:any', 'accounts:basis', 'accounts:saving',
  'home:primary', 'home:property', 'home:tax', 'home:insurance', 'home:maintenance', 'home:mortgage',
  'debts:any',
  'income:any', 'income:work', 'income:other',
  'expenses:housing', 'expenses:utilities', 'expenses:groceries', 'expenses:transport', 'expenses:insurance', 'expenses:other',
  'healthcare:any', 'healthcare:coverage',
  'live-travel:year', 'live-travel:moves',
  'money-flows:order',
  'estate:legacy', 'estate:ltc',
  'assumptions:returns', 'assumptions:inflation',
];

const CORE_BUDGET: { category: string; label: string }[] = [
  { category: 'housing', label: 'Housing costs (rent, HOA, property upkeep)' },
  { category: 'utilities', label: 'Utilities' },
  { category: 'groceries', label: 'Groceries' },
  { category: 'transport', label: 'Transport' },
  { category: 'insurance', label: 'Insurance (home, car, umbrella)' },
];

/** A sentence the household could send to put the entry behind a goal of this kind into the plan. */
const BACKING_ASK: Record<GoalKind, string> = {
  'stop-working': 'I plan to stop working in …',
  travel: 'We want to budget about $… a year for travel from …',
  home: 'We plan to move to … in …, or buy … for about $… in …',
  family: 'We want to give the kids about $… in …',
  giving: 'We want to give about $… a year to … from …',
  lifestyle: 'We want to spend about $… a year on … from …',
  other: 'The plan should hold about $… a year for this from …',
};

function who(p: Person, plan: Plan): string {
  if (plan.household.people.length < 2) return '';
  return `${p.label}: `;
}

/** A fact a region pack switches on (packs' facts.json): the planner must ask for it instead of assuming, and says why. */
export interface RegionFactSwitch {
  key: string;
  why: string;
}

/**
 * @param regionFacts facts switched on by the packs of the plan's home and planned moves (state/region-facts.ts). A fact
 * in this list that coverage would report as assumed becomes missing, its fallback gaining the pack's why. Given facts
 * stay given; a fact coverage does not produce for this plan is not invented; unknown keys do nothing.
 * @param packInsured ids of the homes whose place carries a typical insurance premium (state/region-facts.ts, issue
 * 110): with no typed premium, such a home's insurance is assumed from it rather than missing.
 */
export function planCoverage(plan: Plan, today: { year: number; month: number } = currentYearMonth(), regionFacts: readonly RegionFactSwitch[] = [], packInsured: readonly string[] = []): PlanCoverage {
  const facts: CoverageFact[] = [];
  const add = (f: CoverageFact) => facts.push(f);
  const people = plan.household.people;

  // Household: what retirement is for comes first
  const goals = plan.goals ?? [];
  add(
    goals.length > 0
      ? { id: 'household:goals', key: 'household:goals', topic: 'household', label: `What you want retirement to be (${goals.length} ${goals.length === 1 ? 'goal' : 'goals'})`, state: 'given', path: 'goals' }
      : { id: 'household:goals', key: 'household:goals', topic: 'household', label: 'What you want retirement to be', state: 'missing', fallback: 'The plan has no goals to be read against', path: 'goals', ask: 'We want to stop working at … and spend the first years …' },
  );
  // What in the plan carries each goal: a link to a budget line, a trip, a one-time cost or a retirement date.
  goals.forEach((g, i) => {
    const b = goalBacking(plan, g);
    const id = `household:goal:${g.id}:backing`;
    const path = `goals[${i}]`;
    const label = `What backs "${g.statement}"`;
    if (b.status === 'backed') add({ id, key: 'household:goal-backing', topic: 'household', label: `${label}: ${b.entries.map((e) => e.label).join(', ')}`, state: 'given', path });
    else if (b.status === 'partly') add({ id, key: 'household:goal-backing', topic: 'household', label, state: 'assumed', fallback: `Some links point at entries no longer in the plan: ${b.dangling.map((d) => `${d.entity} ${d.id}`).join(', ')}`, path, ask: BACKING_ASK[g.kind] });
    else add({ id, key: 'household:goal-backing', topic: 'household', label, state: 'missing', fallback: 'Nothing in the plan backs this goal yet', path, ask: BACKING_ASK[g.kind] });
  });
  add(
    people.length > 0
      ? { id: 'household:people', key: 'household:people', topic: 'household', label: `People in the plan (${people.length})`, state: 'given', path: 'household.people' }
      : { id: 'household:people', key: 'household:people', topic: 'household', label: 'Who is in the plan', state: 'missing', fallback: 'No projection without at least one person', path: 'household.people', ask: 'There are two of us; I was born in … and plan to retire in …' },
  );
  add(
    plan.household.homeLocationId
      ? { id: 'household:home', key: 'household:home', topic: 'household', label: 'Where you live', state: 'given', path: 'household.homeLocationId' }
      : { id: 'household:home', key: 'household:home', topic: 'household', label: 'Where you live', state: 'missing', fallback: 'Prices and taxes need a place', path: 'household.homeLocationId', ask: 'We live in …' },
  );
  people.forEach((p, i) => {
    const base = `household.people[${i}]`;
    add({ id: `household:${p.id}:dates`, key: 'household:dates', topic: 'household', label: `${who(p, plan)}birth and retirement dates`, state: 'given', path: base });
    const benefit = benefitPath(plan, p.id);
    // a benefit is income, where the household looks for it; the key stays, since guides and packs name it (issue 83)
    add(
      benefit !== null
        ? { id: `household:${p.id}:benefit`, key: 'household:benefit', topic: 'income', label: `${who(p, plan)}retirement benefit estimate`, state: 'given', path: benefit }
        : { id: `household:${p.id}:benefit`, key: 'household:benefit', topic: 'income', label: `${who(p, plan)}retirement benefit estimate`, state: 'missing', fallback: 'Counted as no benefit', path: US_PATHS.benefits, ask: `${p.label}'s statement shows about $… a month at full retirement age.` },
    );
  });

  // Accounts
  add(
    plan.accounts.length > 0
      ? { id: 'accounts:any', key: 'accounts:any', topic: 'accounts', label: `Savings and investment accounts (${plan.accounts.length})`, state: 'given', path: 'accounts' }
      : { id: 'accounts:any', key: 'accounts:any', topic: 'accounts', label: 'Savings and investment accounts', state: 'missing', fallback: 'Counted as no savings', path: 'accounts', ask: 'We have about $… in 401(k)s, $… in IRAs and $… in a brokerage account.' },
  );
  plan.accounts.forEach((a, i) => {
    if (a.taxTreatment === 'taxable' && !a.taxable) {
      add({ id: `accounts:${a.id}:basis`, key: 'accounts:basis', topic: 'accounts', label: `${a.label}: cost basis`, state: 'assumed', fallback: 'Treated as all gain when sold', path: `accounts[${i}].taxable`, ask: `What we paid for the investments in ${a.label} is about $…` });
    }
  });
  const working = people.filter((p) => p.retirement.year > today.year || (p.retirement.year === today.year && p.retirement.month > today.month));
  // saving until retirement is asked only of someone with a year of saving left: retiring this year leaves none (issue 84)
  for (const p of working.filter((q) => q.retirement.year > today.year)) {
    const owned = plan.accounts.filter((a) => a.ownerId === p.id || a.ownerId === 'joint');
    const saves = owned.some((a) => a.contributions.length > 0);
    add(
      saves
        ? { id: `accounts:${p.id}:saving`, key: 'accounts:saving', topic: 'accounts', label: `${who(p, plan)}saving until retirement`, state: 'given', path: 'accounts' }
        : { id: `accounts:${p.id}:saving`, key: 'accounts:saving', topic: 'accounts', label: `${who(p, plan)}saving until retirement`, state: 'assumed', fallback: 'Counted as no new savings', path: 'accounts', ask: `${p.label} puts about $… a year into a 401(k) until retiring.` },
    );
  }

  // Home and real estate. Each property-tax fact remembers its home, for the region switch below (issue 109).
  const taxHome = new Map<string, number>();
  const untypedInsurance = (homeId: string): Pick<CoverageFact, 'state' | 'fallback'> =>
    packInsured.includes(homeId) ? { state: 'assumed', fallback: 'Estimated from the typical premium where the home is' } : { state: 'missing', fallback: 'Counted as zero' };
  const primary = plan.realEstate.find((r) => r.isPrimaryHome);
  const renting = plan.budget.some((b) => b.category === 'housing' && /rent/i.test(b.label));
  if (primary) {
    const i = plan.realEstate.indexOf(primary);
    taxHome.set('home:tax', i);
    add({ id: 'home:primary', key: 'home:primary', topic: 'home', label: `${primary.label}: value`, state: 'given', path: `realEstate[${i}]` });
    add(
      primary.propertyTaxAnnual !== undefined
        ? { id: 'home:tax', key: 'home:tax', topic: 'home', label: 'Property tax', state: 'given', path: `realEstate[${i}].propertyTaxAnnual` }
        : { id: 'home:tax', key: 'home:tax', topic: 'home', label: 'Property tax', state: 'assumed', fallback: 'Estimated from the local tax rule', path: `realEstate[${i}].propertyTaxAnnual`, ask: 'Our property tax is about $… a year.' },
    );
    add(
      primary.insuranceAnnual !== undefined
        ? { id: 'home:insurance', key: 'home:insurance', topic: 'home', label: 'Home insurance', state: 'given', path: `realEstate[${i}].insuranceAnnual` }
        : { id: 'home:insurance', key: 'home:insurance', topic: 'home', label: 'Home insurance', ...untypedInsurance(primary.id), path: `realEstate[${i}].insuranceAnnual`, ask: 'Home insurance costs about $… a year.' },
    );
    // A mortgage with nothing owed is the household saying the home is paid off (Decision 75).
    const m = primary.mortgage;
    add(
      m
        ? { id: 'home:mortgage', key: 'home:mortgage', topic: 'home', label: m.balance > 0 ? 'Mortgage' : 'Mortgage: paid off', state: 'given', path: `realEstate[${i}].mortgage` }
        : { id: 'home:mortgage', key: 'home:mortgage', topic: 'home', label: 'Mortgage', state: 'assumed', fallback: 'Counted as paid off', path: `realEstate[${i}].mortgage`, ask: 'We owe about $… on the mortgage at …%, paying $… a month. (Or: the house is paid off.)' },
    );
    add(
      primary.maintenancePctOfValue !== undefined
        ? { id: 'home:maintenance', key: 'home:maintenance', topic: 'home', label: 'Upkeep', state: 'given', path: `realEstate[${i}].maintenancePctOfValue` }
        : { id: 'home:maintenance', key: 'home:maintenance', topic: 'home', label: 'Upkeep', state: 'assumed', fallback: 'A standard share of the home value', path: `realEstate[${i}].maintenancePctOfValue`, ask: 'We spend about $… a year keeping up the house.' },
    );
  } else if (renting) {
    add({ id: 'home:primary', key: 'home:primary', topic: 'home', label: 'Rent', state: 'given', path: 'budget' });
  } else {
    add({ id: 'home:primary', key: 'home:primary', topic: 'home', label: 'Your home, or your rent', state: 'missing', fallback: 'No housing cost or home value', path: 'realEstate', ask: 'We own a home worth about $…, with $… left on the mortgage.' });
  }

  // Every other property has the same facts as the home, led by its label (issue 82). Rent counts under Income and HOA
  // as a housing line, so neither is repeated here; a planned purchase's loan is its own and has no default to report.
  plan.realEstate.forEach((r, i) => {
    if (r === primary) return;
    const base = `realEstate[${i}]`;
    const id = (f: string) => `home:${r.id}:${f}`;
    taxHome.set(id('tax'), i);
    add({ id: id('value'), key: 'home:property', topic: 'home', label: `${r.label}: value`, state: 'given', path: base });
    add(
      r.propertyTaxAnnual !== undefined
        ? { id: id('tax'), key: 'home:tax', topic: 'home', label: `${r.label}: property tax`, state: 'given', path: `${base}.propertyTaxAnnual` }
        : { id: id('tax'), key: 'home:tax', topic: 'home', label: `${r.label}: property tax`, state: 'assumed', fallback: 'Estimated from the local tax rule', path: `${base}.propertyTaxAnnual`, ask: `The property tax on ${r.label} is about $… a year.` },
    );
    add(
      r.insuranceAnnual !== undefined
        ? { id: id('insurance'), key: 'home:insurance', topic: 'home', label: `${r.label}: insurance`, state: 'given', path: `${base}.insuranceAnnual` }
        : { id: id('insurance'), key: 'home:insurance', topic: 'home', label: `${r.label}: insurance`, ...untypedInsurance(r.id), path: `${base}.insuranceAnnual`, ask: `Insurance on ${r.label} costs about $… a year.` },
    );
    if (!r.plannedPurchase) {
      const m = r.mortgage;
      add(
        m
          ? { id: id('mortgage'), key: 'home:mortgage', topic: 'home', label: m.balance > 0 ? `${r.label}: mortgage` : `${r.label}: mortgage paid off`, state: 'given', path: `${base}.mortgage` }
          : { id: id('mortgage'), key: 'home:mortgage', topic: 'home', label: `${r.label}: mortgage`, state: 'assumed', fallback: 'Counted as paid off', path: `${base}.mortgage`, ask: `We owe about $… on ${r.label} at …%, paying $… a month. (Or: it is paid off.)` },
      );
    }
    add(
      r.maintenancePctOfValue !== undefined
        ? { id: id('maintenance'), key: 'home:maintenance', topic: 'home', label: `${r.label}: upkeep`, state: 'given', path: `${base}.maintenancePctOfValue` }
        : { id: id('maintenance'), key: 'home:maintenance', topic: 'home', label: `${r.label}: upkeep`, state: 'assumed', fallback: 'A standard share of its value', path: `${base}.maintenancePctOfValue`, ask: `We spend about $… a year keeping up ${r.label}.` },
    );
  });

  // Debts other than a mortgage (Decision 75): an empty list is the household saying they have none.
  if (people.length > 0) {
    const debts = plan.debts;
    add(
      debts !== undefined
        ? { id: 'debts:any', key: 'debts:any', topic: 'debts', label: debts.length === 0 ? 'Other debts: none' : `Other debts (${debts.length})`, state: 'given', path: 'debts' }
        : { id: 'debts:any', key: 'debts:any', topic: 'debts', label: 'Credit cards, car, student and other loans', state: 'assumed', fallback: 'Counted as none', path: 'debts', ask: 'Besides the mortgage we owe $… on … at …%, paying $… a month. (Or: we have no other debts.)' },
    );
  }

  // Income
  if (people.length === 0) {
    add({ id: 'income:any', key: 'income:any', topic: 'income', label: 'Pay, pensions and other income', state: 'missing', fallback: 'Counted as no income', path: 'income', ask: 'I earn about $… a year before tax.' });
  }
  for (const p of working) {
    // business profit is pay too (Decision 99): a self-employed person is not asked for a salary
    const has = plan.income.some((s) => (s.kind === 'work' || s.kind === 'selfEmployment') && (s.ownerId === p.id || s.ownerId === 'joint'));
    // the pay the plan needs is from now until the person stops, so the words name that month (issue 66)
    const until = formatYearMonth(p.retirement);
    const label = `${who(p, plan)}pay before tax from now until retiring in ${until}`;
    add(
      has
        ? { id: `income:${p.id}:work`, key: 'income:work', topic: 'income', label, state: 'given', path: 'income' }
        : { id: `income:${p.id}:work`, key: 'income:work', topic: 'income', label, state: 'missing', fallback: 'Counted as no pay', path: 'income', ask: `${p.label} earns about $… a year before tax until retiring in ${until}.` },
    );
  }
  // rent from a property the plan holds is stored on that property, not as an income stream, and counts as given (issue 66)
  // a count, not the household's own labels: those reach the system prompt, which refuses some punctuation (review round 1)
  const otherIncome = plan.income.filter((s) => s.kind !== 'work' && s.kind !== 'selfEmployment').length + plan.realEstate.filter((r) => (r.rentalIncomeAnnual ?? 0) > 0).length;
  if (otherIncome > 0) add({ id: 'income:other', key: 'income:other', topic: 'income', label: `Pensions and other income (${otherIncome})`, state: 'given', path: 'income' });

  // Expenses
  for (const c of CORE_BUDGET) {
    const has = plan.budget.some((b) => b.category === c.category) || (c.category === 'housing' && primary !== undefined);
    add(
      has
        ? { id: `expenses:${c.category}`, key: `expenses:${c.category}`, topic: 'expenses', label: c.label, state: 'given', path: 'budget' }
        : { id: `expenses:${c.category}`, key: `expenses:${c.category}`, topic: 'expenses', label: c.label, state: 'missing', fallback: 'Counted as zero', path: 'budget', ask: `We spend about $… a month on ${c.label.split(' (')[0]!.toLowerCase()}.` },
    );
  }
  const other = plan.budget.filter((b) => !CORE_BUDGET.some((c) => c.category === b.category));
  if (other.length > 0) add({ id: 'expenses:other', key: 'expenses:other', topic: 'expenses', label: `Other regular spending (${other.length} lines)`, state: 'given', path: 'budget' });

  // Healthcare: every person covered from now to the end of the plan
  if (people.length === 0) {
    add({ id: 'healthcare:any', key: 'healthcare:any', topic: 'healthcare', label: 'Health coverage', state: 'missing', fallback: 'No premiums or out-of-pocket costs counted', path: US_PATHS.segments, ask: 'We have coverage through work until we retire, then …' });
  }
  people.forEach((p) => {
    const segs = usPlan(plan).coverage.segments.filter((s) => s.personId === p.id).sort((a, b) => a.fromAge - b.fromAge);
    let age = Math.max(ageAtYearEnd(p.birth, today.year), 0);
    const end = p.longevityAge;
    let gap = false;
    for (const s of segs) {
      if (s.fromAge > age) gap = true;
      age = Math.max(age, s.toAge + 1);
    }
    if (age <= end) gap = true;
    const index = usPlan(plan).coverage.segments.findIndex((s) => s.personId === p.id);
    const path = index >= 0 ? segmentPath(index) : US_PATHS.segments;
    add(
      segs.length === 0
        ? { id: `healthcare:${p.id}`, key: 'healthcare:coverage', topic: 'healthcare', label: `${who(p, plan)}health coverage`, state: 'missing', fallback: 'No premiums or out-of-pocket costs counted', path, ask: `${p.label} has employer coverage until retiring, then …` }
        : gap
          ? { id: `healthcare:${p.id}`, key: 'healthcare:coverage', topic: 'healthcare', label: `${who(p, plan)}health coverage for every year`, state: 'missing', fallback: 'Years without a plan cost nothing', path, ask: `Between retiring and 65, ${p.label} will buy a marketplace plan.` }
          : { id: `healthcare:${p.id}`, key: 'healthcare:coverage', topic: 'healthcare', label: `${who(p, plan)}health coverage for every year`, state: 'given', path },
    );
  });

  // Where you live and travel
  add(
    // travel the household gave is often kept as a travel budget line or a one-time trip, not a calendar (issue 75)
    plan.calendar.patterns.length > 0 || plan.itineraries.length > 0 || plan.budget.some((b) => b.category === 'travel') || plan.oneTime.some((o) => o.category === 'travel')
      ? { id: 'live-travel:year', key: 'live-travel:year', topic: 'live-travel', label: 'Where you spend the year, and travel', state: 'given', path: 'calendar' }
      : { id: 'live-travel:year', key: 'live-travel:year', topic: 'live-travel', label: 'Where you spend the year, and travel', state: 'assumed', fallback: 'At home all year, no trips', path: 'calendar', ask: 'We spend winters in … and take one big trip a year costing about $…' },
  );
  add(
    plan.household.relocations.length > 0
      ? { id: 'live-travel:moves', key: 'live-travel:moves', topic: 'live-travel', label: 'Planned moves', state: 'given', path: 'household.relocations' }
      : { id: 'live-travel:moves', key: 'live-travel:moves', topic: 'live-travel', label: 'Planned moves', state: 'assumed', fallback: 'You stay where you are', path: 'household.relocations', ask: 'We plan to move to … in …' },
  );

  // Withdrawals and transfers
  const defaultOrder = ['cash', 'taxable', 'taxDeferred', 'taxFree'];
  add(
    plan.withdrawal.order.join() !== defaultOrder.join() || plan.withdrawal.withinTier === 'custom'
      ? { id: 'money-flows:order', key: 'money-flows:order', topic: 'money-flows', label: 'Which accounts to draw first', state: 'given', path: 'withdrawal' }
      : { id: 'money-flows:order', key: 'money-flows:order', topic: 'money-flows', label: 'Which accounts to draw first', state: 'assumed', fallback: 'Cash, then taxable, then tax-deferred, then tax-free', path: 'withdrawal' },
  );

  // Estate
  add(
    plan.legacy.amountTodayDollars > 0
      ? { id: 'estate:legacy', key: 'estate:legacy', topic: 'estate', label: 'What you want to leave', state: 'given', path: 'legacy' }
      : { id: 'estate:legacy', key: 'estate:legacy', topic: 'estate', label: 'What you want to leave', state: 'assumed', fallback: 'No amount set aside', path: 'legacy', ask: 'We would like to leave about $… to the kids.' },
  );
  add(
    plan.ltc.approach !== 'self-fund' || plan.ltc.reserveTodayDollars !== undefined
      ? { id: 'estate:ltc', key: 'estate:ltc', topic: 'estate', label: 'Long-term care', state: 'given', path: 'ltc' }
      : { id: 'estate:ltc', key: 'estate:ltc', topic: 'estate', label: 'Long-term care', state: 'assumed', fallback: 'Paid from savings, no reserve', path: 'ltc', ask: 'We have long-term care insurance paying $… a month.' },
  );

  // Assumptions
  // New plans start from the starter return table; only a profile the household changed counts as given.
  const rp = plan.assumptions.returnProfile;
  const ret = rp.preset === 'custom' && JSON.stringify(rp) !== JSON.stringify(exampleReturnProfile());
  add(
    ret
      ? { id: 'assumptions:returns', key: 'assumptions:returns', topic: 'assumptions', label: 'Investment returns', state: 'given', path: 'assumptions.returnProfile' }
      : { id: 'assumptions:returns', key: 'assumptions:returns', topic: 'assumptions', label: 'Investment returns', state: 'assumed', fallback: 'Starter rates for stocks and cash', path: 'assumptions.returnProfile' },
  );
  const inf = plan.assumptions.inflationProfile.preset === 'custom';
  add(
    inf
      ? { id: 'assumptions:inflation', key: 'assumptions:inflation', topic: 'assumptions', label: 'Inflation', state: 'given', path: 'assumptions.inflationProfile' }
      : { id: 'assumptions:inflation', key: 'assumptions:inflation', topic: 'assumptions', label: 'Inflation', state: 'assumed', fallback: plan.assumptions.inflationProfile.preset === 'lived' ? 'Prices as households feel them' : 'Official index rates', path: 'assumptions.inflationProfile' },
  );

  // Region switches: the pack says the default is unreliable here, so an assumed fact must be asked for.
  // A home's tax is the exception (issue 109): where the rule follows the purchase price, a home with its price and
  // date, or a planned purchase, is taxed on its own price, so the estimate stands; without them it asks for them.
  const switched = new Map(regionFacts.map((r) => [r.key, r.why]));
  facts.forEach((f, i) => {
    const why = switched.get(f.key);
    if (why === undefined || f.state !== 'assumed') return;
    const at = taxHome.get(f.id);
    const home: RealEstate | undefined = at === undefined ? undefined : plan.realEstate[at];
    if (home && (home.plannedPurchase || (givenPurchasePrice(home) !== undefined && home.purchaseDate))) return;
    const asks = home ? { ask: `We bought ${home.label} in … for about $…`, path: `realEstate[${at}].purchasePrice` } : {};
    facts[i] = { ...f, state: 'missing', fallback: f.fallback ? `${f.fallback}. ${why}` : why, ...asks };
  });

  const topics: TopicCoverage[] = TOPICS.filter((t) => facts.some((f) => f.topic === t.id)).map((t) => {
    const own = facts.filter((f) => f.topic === t.id);
    return { topic: t.id, label: t.label, facts: own, ...count(own) };
  });
  const totals = count(facts);
  return { topics, ...totals, total: facts.length };
}

function count(facts: CoverageFact[]): { given: number; assumed: number; missing: number } {
  let given = 0;
  let assumed = 0;
  let missing = 0;
  for (const f of facts) {
    if (f.state === 'given') given += 1;
    else if (f.state === 'assumed') assumed += 1;
    else missing += 1;
  }
  return { given, assumed, missing };
}

export function currentYearMonth(): { year: number; month: number } {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}
