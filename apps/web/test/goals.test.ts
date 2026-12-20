// Goals against the plan: a goal is backed only by a plan entry it links to. goalBacking resolves each link to the
// entry's label and a one-line summary, reports links whose entry is gone as dangling, and gives a status word;
// goalsForLever names the goals a lever row bears on. Nothing here judges whether a goal is funded.
import { describe, expect, it } from 'vitest';
import type { Goal, Plan } from '@planner/engine';
import { exampleHousehold } from '../src/example/household.js';
import { backingEntry, backingWords, goalBacking, goalsForLever } from '../src/state/goals.js';

function goal(backedBy: Goal['backedBy'], kind: Goal['kind'] = 'other'): Goal {
  return { id: 'g', statement: 'A goal', kind, priority: 'want', setOn: '2026-11-01', ...(backedBy === undefined ? {} : { backedBy }) };
}

/** The example household with one of every entity a goal can link to. */
function richPlan(): Plan {
  const plan = exampleHousehold();
  plan.oneTime = [{ id: 'roof', label: 'New roof', amount: 20_000, when: { year: 2031, month: 6 }, category: 'housing' }];
  plan.transfers = [
    { id: 'conv', kind: 'conversion', fromAccountId: 'ira-1', toAccountId: 'roth-1', amount: 50_000, when: { year: 2030, month: 12 } },
    { id: 'buffer', kind: 'transfer', fromAccountId: 'brokerage', toAccountId: 'cash', amount: 10_000, when: { year: 2029, month: 1 }, label: 'cash buffer' },
  ];
  plan.itineraries = [
    { id: 'europe', label: 'Europe in spring', legs: [], recurrence: 'annual', firstYear: 2029, lastYear: null },
    { id: 'cruise', label: 'cruise', legs: [], recurrence: 'once', firstYear: 2031, lastYear: 2031 },
    { id: 'asia', label: 'asia', legs: [], recurrence: 'everyNYears', everyN: 3, firstYear: 2030, lastYear: null },
    { id: 'default-n', label: 'every other year', legs: [], recurrence: 'everyNYears', firstYear: 2030, lastYear: null },
  ];
  plan.household.relocations = [
    { id: 'move', when: { year: 2032, month: 3 }, homeLocationId: 'us/ca/san-jose', taxResidence: 'us-ca', label: 'the move south' },
    { id: 'move-2', when: { year: 2040, month: 1 }, homeLocationId: 'us/ca', taxResidence: 'us-ca' },
  ];
  plan.realEstate.push({ id: 'cabin', label: 'cabin', locationId: 'us/ca', value: 300_000, purchasePrice: 200_000, isPrimaryHome: false, plannedSale: { when: { year: 2035, month: 7 }, proceedsToAccountId: 'cash', sellingCostPct: 5 } });
  return plan;
}

describe('backingEntry', () => {
  const plan = richPlan();

  it('resolves every entity kind to the entry label and a one-line summary', () => {
    expect(backingEntry(plan, { entity: 'budget', id: 'leisure' })).toEqual({ entity: 'budget', id: 'leisure', label: 'Leisure', summary: '$800 a month' });
    expect(backingEntry(plan, { entity: 'oneTime', id: 'roof' })).toEqual({ entity: 'oneTime', id: 'roof', label: 'New roof', summary: '$20,000 in 2031-06' });
    expect(backingEntry(plan, { entity: 'itineraries', id: 'europe' })?.summary).toBe('every year from 2029');
    expect(backingEntry(plan, { entity: 'itineraries', id: 'cruise' })?.summary).toBe('once, 2031');
    expect(backingEntry(plan, { entity: 'itineraries', id: 'asia' })?.summary).toBe('every 3 years from 2030');
    expect(backingEntry(plan, { entity: 'itineraries', id: 'default-n' })?.summary).toBe('every 2 years from 2030');
    expect(backingEntry(plan, { entity: 'transfers', id: 'conv' })).toEqual({ entity: 'transfers', id: 'conv', label: 'Conversion', summary: '$50,000 in 2030-12' });
    expect(backingEntry(plan, { entity: 'transfers', id: 'buffer' })).toEqual({ entity: 'transfers', id: 'buffer', label: 'cash buffer', summary: '$10,000 in 2029-01' });
    expect(backingEntry(plan, { entity: 'income', id: 'work-1' })).toEqual({ entity: 'income', id: 'work-1', label: 'Salary, Person 1', summary: '$250,000 a year from 2026-01' });
    expect(backingEntry(plan, { entity: 'realEstate', id: 'home' })).toEqual({ entity: 'realEstate', id: 'home', label: 'Home', summary: 'worth $1,600,000' });
    expect(backingEntry(plan, { entity: 'realEstate', id: 'cabin' })?.summary).toBe('worth $300,000, sold 2035-07');
    expect(backingEntry(plan, { entity: 'relocations', id: 'move' })).toEqual({ entity: 'relocations', id: 'move', label: 'The Move South', summary: 'to us/ca/san-jose in 2032-03' });
    expect(backingEntry(plan, { entity: 'relocations', id: 'move-2' })?.label).toBe('Move');
    expect(backingEntry(plan, { entity: 'retirement', id: 'person-1' })).toEqual({ entity: 'retirement', id: 'person-1', label: 'Person 1', summary: 'retires 2029-06' });
  });

  it('a plain transfer with no label reads Transfer', () => {
    const p = richPlan();
    const unlabelled = { ...p.transfers[1]! };
    delete unlabelled.label;
    p.transfers[1] = unlabelled;
    expect(backingEntry(p, { entity: 'transfers', id: 'buffer' })?.label).toBe('Transfer');
  });

  it('returns null for an id no entry of that kind has', () => {
    for (const entity of ['budget', 'oneTime', 'itineraries', 'transfers', 'income', 'realEstate', 'relocations', 'retirement'] as const) {
      expect(backingEntry(plan, { entity, id: 'nope' }), entity).toBeNull();
    }
  });
});

describe('goalBacking', () => {
  const plan = richPlan();

  it('no links, or backedBy absent, is unbacked with nothing resolved', () => {
    expect(goalBacking(plan, goal([]))).toEqual({ status: 'unbacked', entries: [], dangling: [] });
    expect(goalBacking(plan, goal(undefined))).toEqual({ status: 'unbacked', entries: [], dangling: [] });
  });

  it('links that all point at vanished entries are unbacked, and the links are kept as dangling', () => {
    const links = [{ entity: 'budget' as const, id: 'gone' }, { entity: 'retirement' as const, id: 'person-9' }];
    expect(goalBacking(plan, goal(links))).toEqual({ status: 'unbacked', entries: [], dangling: links });
  });

  it('some links resolving and some dangling is partly backed', () => {
    const r = goalBacking(plan, goal([{ entity: 'budget', id: 'leisure' }, { entity: 'oneTime', id: 'gone' }]));
    expect(r.status).toBe('partly');
    expect(r.entries.map((e) => e.label)).toEqual(['Leisure']);
    expect(r.dangling).toEqual([{ entity: 'oneTime', id: 'gone' }]);
  });

  it('every link resolving is backed, in link order', () => {
    const r = goalBacking(plan, goal([{ entity: 'retirement', id: 'person-2' }, { entity: 'retirement', id: 'person-1' }]));
    expect(r.status).toBe('backed');
    expect(r.entries.map((e) => `${e.label} ${e.summary}`)).toEqual(['Person 2 retires 2029-06', 'Person 1 retires 2029-06']);
    expect(r.dangling).toEqual([]);
  });

  it('the example household has both goals backed', () => {
    const ex = exampleHousehold();
    expect(ex.goals!.map((g) => goalBacking(ex, g).status)).toEqual(['backed', 'backed']);
  });
});

describe('backingWords', () => {
  const plan = richPlan();
  it('names the first entry, counts the rest, and says plainly when nothing backs the goal', () => {
    expect(backingWords(goalBacking(plan, goal([])))).toBe('nothing in the plan yet');
    expect(backingWords(goalBacking(plan, goal([{ entity: 'budget', id: 'gone' }])))).toBe('nothing in the plan yet');
    expect(backingWords(goalBacking(plan, goal([{ entity: 'budget', id: 'leisure' }])))).toBe('backed by Leisure');
    expect(backingWords(goalBacking(plan, goal([{ entity: 'retirement', id: 'person-1' }, { entity: 'retirement', id: 'person-2' }, { entity: 'budget', id: 'leisure' }])))).toBe('backed by Person 1 +2 more');
  });
});

describe('goalsForLever', () => {
  const plan = richPlan();
  plan.goals = [
    { id: 'stop', statement: 'Stop at 58', kind: 'stop-working', priority: 'must', setOn: '2026-11-01', backedBy: [{ entity: 'retirement', id: 'person-1' }] },
    { id: 'roof', statement: 'A sound roof', kind: 'home', priority: 'want', setOn: '2026-11-01', backedBy: [{ entity: 'oneTime', id: 'roof' }] },
    { id: 'move', statement: 'Live near the sea', kind: 'home', priority: 'want', setOn: '2026-11-01', backedBy: [{ entity: 'relocations', id: 'move' }, { entity: 'budget', id: 'leisure' }] },
    { id: 'words', statement: 'Stop working some day', kind: 'stop-working', priority: 'want', setOn: '2026-11-01', backedBy: [] },
    { id: 'no-links', statement: 'Nothing linked', kind: 'other', priority: 'want', setOn: '2026-11-01' },
  ];

  it('matches goals whose links name an entity the row is about', () => {
    expect(goalsForLever(plan, { leverId: 'spending.one-time-drop:roof', entityIds: ['roof'] }).map((g) => g.id)).toEqual(['roof']);
    expect(goalsForLever(plan, { leverId: 'housing.relocation:move', entityIds: ['move'] }).map((g) => g.id)).toEqual(['move']);
  });

  it('a row about no entity bears on no goal unless it moves a retirement date', () => {
    expect(goalsForLever(plan, { leverId: 'portfolio.fees' })).toEqual([]);
    expect(goalsForLever(plan, { leverId: 'spending.cut-10', entityIds: [] })).toEqual([]);
  });

  it('time-and-work levers and any lever about retiring bear on the stop-working goals backed by a retirement date, not the ones in words only', () => {
    expect(goalsForLever(plan, { leverId: 'time.retire-later' }).map((g) => g.id)).toEqual(['stop']);
    expect(goalsForLever(plan, { leverId: 'time-and-work/part-time' }).map((g) => g.id)).toEqual(['stop']);
    expect(goalsForLever(plan, { leverId: 'income.retire-and-claim' }).map((g) => g.id)).toEqual(['stop']);
  });

  it('a retirement lever that is also about an entity lists each goal once, in plan order', () => {
    expect(goalsForLever(plan, { leverId: 'time.second-earner-date', entityIds: ['roof'] }).map((g) => g.id)).toEqual(['stop', 'roof']);
  });

  it('a plan without goals yields nothing', () => {
    const bare = exampleHousehold();
    delete bare.goals;
    expect(goalsForLever(bare, { leverId: 'time.retire-later' })).toEqual([]);
  });
});
