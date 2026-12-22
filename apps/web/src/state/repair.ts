// Plan repair: the assistant's cards carry whatever value the model wrote, and plans saved before a check existed can
// hold an item with a list or a date left out (an account with no contributions list, a budget line with no end).
// repairPlan fills only those empty containers and open dates, never removes or changes a value the household gave,
// so every screen can read the plan without guarding each field; on load alone it takes off a planned purchase or sale
// with no date, which no screen can hold, and names it. shapeProblems names what it cannot fill: a missing
// number or name only the household can give.

import { repairUsSection, resolveIncomeEntries, resolveMortgageEntries, type Person, type Plan } from '@planner/engine';
import { exampleHousehold } from '../example/household.js';
import { deepClone } from './clone.js';
import type { FactChange } from './types.js';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isYearMonth = (v: unknown): boolean => isObj(v) && typeof v.year === 'number' && typeof v.month === 'number';

function list(o: Obj, key: string): void {
  if (!Array.isArray(o[key])) o[key] = [];
}
function nullable(o: Obj, key: string): void {
  if (o[key] === undefined) o[key] = null;
}
function items(o: Obj, key: string): Obj[] {
  list(o, key);
  return (o[key] as unknown[]).filter(isObj);
}

/** A person's fields, checked against the type so one added there cannot be forgotten here. Nothing else is kept on
 *  a person: the record is not covered by a closed schema, so a stored or imported household could carry anything. */
export const PERSON_FIELDS = ['id', 'label', 'birth', 'retirement', 'longevityAge'] as const satisfies readonly (keyof Person)[];
type Exhaustive<T extends never> = T;
export type PersonFieldsListed = Exhaustive<Exclude<keyof Person, (typeof PERSON_FIELDS)[number]>>;

/** A copy of the plan with every missing list, container and open-ended date filled with its empty default, and
 *  with nothing on a person but the person's listed fields: the one value repair ever removes. */
export function repairPlan(plan: Plan, removed?: FactChange[]): Plan {
  const p = deepClone(plan) as unknown as Obj;
  const ex = exampleHousehold() as unknown as Obj;

  if (!isObj(p.household)) p.household = {};
  const h = p.household as Obj;
  list(h, 'people');
  h.people = (h.people as unknown[]).map((person) => (isObj(person) ? Object.fromEntries(Object.entries(person).filter(([k]) => (PERSON_FIELDS as readonly string[]).includes(k))) : person));
  list(h, 'relocations');

  for (const key of [
    'accounts',
    'realEstate',
    'income',
    'budget',
    'oneTime',
    'transfers',
    'itineraries',
    'decisions',
    'goals',
    'packOverrides',
  ])
    list(p, key);
  for (const a of items(p, 'accounts')) list(a, 'contributions');
  for (const a of items(p, 'accounts'))
    for (const c of (a.contributions as unknown[]).filter(isObj)) nullable(c, 'to');
  for (const s of items(p, 'income')) nullable(s, 'to');
  // an income line with no rise category made every year's income, and so its tax, NaN (issue 163); the form starts a
  // new line at `general`, so a line that arrives without the choice gets the same
  for (const s of items(p, 'income')) if (s.colaCategory === undefined || s.colaCategory === null) s.colaCategory = 'general';
  for (const b of items(p, 'budget')) {
    nullable(b, 'start');
    nullable(b, 'end');
  }
  // On load only (a `removed` sink given): a planned purchase or sale with no date stops every figure, and the form
  // that holds it hides Purchased, so it is taken off and recorded with its old value (issue 112). A card's check
  // repairs without the sink, so shapeProblems still refuses a card that writes one.
  if (removed)
    items(p, 'realEstate').forEach((r, i) => {
      for (const key of ['plannedPurchase', 'plannedSale'] as const) {
        const g = r[key];
        if (g === undefined || (isObj(g) && isYearMonth(g.when))) continue;
        removed.push({ path: `realEstate[${i}].${key}`, label: `${typeof r.label === 'string' ? r.label : `property ${i + 1}`}: ${key === 'plannedSale' ? 'planned sale' : 'planned purchase'} with no date`, old: g, new: undefined });
        delete r[key];
      }
    });
  for (const it of items(p, 'itineraries')) list(it, 'legs');
  for (const d of items(p, 'decisions')) list(d, 'affects');
  for (const g of items(p, 'goals')) list(g, 'backedBy');

  if (!isObj(p.calendar)) p.calendar = {};
  const cal = p.calendar as Obj;
  for (const pat of items(cal, 'patterns')) list(pat, 'segments');
  for (const o of items(cal, 'overrides')) list(o, 'segments');

  // the country module's own fields: its lists, through the module (Decision 94); a missing section is never invented
  repairUsSection(p as unknown as Plan);

  // Whole sections missing: the same starting values a new plan gets.
  for (const key of ['assumptions', 'withdrawal'])
    if (!isObj(p[key])) p[key] = deepClone(ex[key]);
  const as = p.assumptions as Obj;
  const exAs = ex.assumptions as Obj;
  for (const key of Object.keys(exAs))
    if (as[key] === undefined) as[key] = deepClone(exAs[key]);
  const w = p.withdrawal as Obj;
  if (!Array.isArray(w.order)) w.order = [...((ex.withdrawal as Obj).order as string[])];
  if (!isObj(p.legacy)) p.legacy = { amountTodayDollars: 0 };
  if (typeof (p.legacy as Obj).amountTodayDollars !== 'number') (p.legacy as Obj).amountTodayDollars = 0;
  if (!isObj(p.ltc)) p.ltc = { approach: 'self-fund' };

  // income given as a monthly amount or a starting age: the yearly amount and start month follow those words; a
  // mortgage given as years left: its payment follows the balance, the rate and those years (issue 42)
  return resolveMortgageEntries(resolveIncomeEntries(p as unknown as Plan));
}

const REQUIRED: { key: keyof Plan & string; noun: string; fields: string[] }[] = [
  { key: 'accounts', noun: 'account', fields: ['id', 'label', 'ownerId', 'taxTreatment', 'balance'] },
  { key: 'realEstate', noun: 'property', fields: ['id', 'label', 'locationId', 'value', 'isPrimaryHome'] },
  { key: 'income', noun: 'income', fields: ['id', 'label', 'ownerId', 'kind', 'amountPerYear', 'from'] },
  { key: 'budget', noun: 'budget line', fields: ['id', 'category', 'label', 'amount', 'frequency'] },
  { key: 'oneTime', noun: 'one-time cost', fields: ['id', 'label', 'amount', 'when', 'category'] },
  { key: 'debts', noun: 'debt', fields: ['id', 'label', 'kind', 'balance', 'ratePct', 'paymentMonthly'] },
];

/** Fields a plan item needs that repairPlan cannot invent, as "accounts[5] (401k): balance". */
export function shapeProblems(plan: Plan): string[] {
  const out: string[] = [];
  const p = plan as unknown as Obj;
  const people =
    isObj(p.household) && Array.isArray((p.household as Obj).people)
      ? ((p.household as Obj).people as unknown[])
      : [];
  people.forEach((person, i) => {
    if (!isObj(person)) return void out.push(`household.people[${i}]: not an object`);
    for (const f of ['id', 'label', 'birth', 'retirement', 'longevityAge'])
      if (person[f] === undefined || person[f] === null) out.push(`household.people[${i}]: ${f}`);
  });
  for (const r of REQUIRED) {
    const arr = Array.isArray(p[r.key]) ? (p[r.key] as unknown[]) : [];
    arr.forEach((item, i) => {
      if (!isObj(item)) return void out.push(`${r.key}[${i}]: not an object`);
      const name = typeof item.label === 'string' ? ` (${item.label})` : '';
      for (const f of r.fields)
        if (item[f] === undefined || item[f] === null) out.push(`${r.key}[${i}]${name}: ${f}`);
      // an account's balance must be a real number: the engine refuses anything else (issue 74)
      if (r.key === 'accounts' && item.balance !== undefined && item.balance !== null && (typeof item.balance !== 'number' || !Number.isFinite(item.balance))) out.push(`${r.key}[${i}]${name}: balance`);
    });
  }
  // a planned purchase needs its month and the account that pays (Decision 87); a loan needs all three of its numbers
  const homes = Array.isArray(p.realEstate) ? (p.realEstate as unknown[]) : [];
  // a mortgage needs its balance, its rate and a payment (given, or worked out from the years left): the engine reads a
  // missing payment as NaN and every figure after it is lost
  homes.forEach((r, i) => {
    if (!isObj(r) || !isObj(r.mortgage)) return;
    const name = typeof r.label === 'string' ? ` (${r.label})` : '';
    for (const f of ['balance', 'ratePct']) if (typeof (r.mortgage as Obj)[f] !== 'number') out.push(`realEstate[${i}]${name}: mortgage.${f}`);
    // the payment, or the years left that it is worked out from (issue 42)
    if (typeof (r.mortgage as Obj).paymentMonthly !== 'number') out.push(`realEstate[${i}]${name}: mortgage.paymentMonthly (or mortgage.termYearsLeft)`);
  });
  homes.forEach((r, i) => {
    if (!isObj(r) || !isObj(r.plannedPurchase)) return;
    const pp = r.plannedPurchase as Obj;
    const name = typeof r.label === 'string' ? ` (${r.label})` : '';
    for (const f of ['when', 'fromAccountId']) if (pp[f] === undefined || pp[f] === null) out.push(`realEstate[${i}]${name}: plannedPurchase.${f}`);
    if (isObj(pp.loan)) for (const f of ['sharePct', 'ratePct', 'termYears']) if (typeof (pp.loan as Obj)[f] !== 'number') out.push(`realEstate[${i}]${name}: plannedPurchase.loan.${f}`);
  });
  // a planned sale needs its month and the account its proceeds go to, a debt's lump sum its month (issue 112)
  homes.forEach((r, i) => {
    if (!isObj(r) || !isObj(r.plannedSale)) return;
    const name = typeof r.label === 'string' ? ` (${r.label})` : '';
    for (const f of ['when', 'proceedsToAccountId']) if (r.plannedSale[f] === undefined || r.plannedSale[f] === null) out.push(`realEstate[${i}]${name}: plannedSale.${f}`);
  });
  (Array.isArray(p.debts) ? (p.debts as unknown[]) : []).forEach((d, i) => {
    if (isObj(d) && isObj(d.lumpSum) && (d.lumpSum.when === undefined || d.lumpSum.when === null)) out.push(`debts[${i}]${typeof d.label === 'string' ? ` (${d.label})` : ''}: lumpSum.when`);
  });
  return out;
}
