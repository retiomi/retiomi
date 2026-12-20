// The dependency map between pending cards (Decision 96, criterion 60(a), (i), (j), (k)): which earlier pending cards a
// card waits on, from what each writes. Pure: cards built by hand, no store.

import { US_PATHS } from '@planner/engine';
import { describe, expect, it } from 'vitest';
import { blockersOf, directBlockers, waitsOn } from '../src/state/card-dependencies.js';
import type { FactCard, FactChange } from '../src/state/types.js';

let n = 0;
const card = (title: string, changes: Partial<FactChange>[], over: Partial<FactCard> = {}): FactCard => ({
  id: `c${++n}`,
  planId: 'plan-1',
  title,
  changes: changes.map((c) => ({ path: '', label: '', old: undefined, new: undefined, ...c })),
  source: { kind: 'assistant' },
  impact: 'low',
  status: 'pending',
  createdOn: '2026-11-21',
  ...over,
});
const titles = (cards: FactCard[]) => cards.map((c) => c.title);

describe('the dependency map (criterion 60)', () => {
  it('two accounts wait in order; a budget line waits on neither', () => {
    const a1 = card('Account one', [{ path: 'accounts[3]', new: { id: 'a1' } }]);
    const a2 = card('Account two', [{ path: 'accounts[4]', new: { id: 'a2' } }]);
    const line = card('Line', [{ path: 'budget[9]', new: { id: 'l1', label: 'Line' } }]);
    const pending = [a1, a2, line];
    expect(titles(waitsOn(pending, a2.id))).toEqual(['Account one']);
    expect(waitsOn(pending, line.id)).toEqual([]);
    expect(waitsOn(pending, a1.id)).toEqual([]);
  });

  it('an account and a separate return row meet through the account group alone', () => {
    const acct = card('Account', [{ path: 'accounts[3]', new: { id: 'a1', returnKey: 'equity' } }]);
    const row = card('Row', [{ path: 'assumptions.returnProfile.perAccount.bonds', new: { expected: { nominalMeanPct: 4, deviationPct: 5 } } }]);
    expect(titles(waitsOn([acct, row], row.id))).toEqual(['Account']);
  });

  it('an income naming a pending person waits on that person', () => {
    const person = card('Person', [{ path: 'household.people[2]', new: { id: 'p3', label: 'Three' } }]);
    const income = card('Income', [{ path: 'income[0]', new: { id: 'inc', ownerId: 'p3', amountPerYear: 1 } }]);
    expect(titles(waitsOn([person, income], income.id))).toEqual(['Person']);
  });

  it('an income naming a person added by a whole-list change waits on that change (review round 1)', () => {
    const people = card('People', [{ path: 'household.people', old: [{ id: 'person-1' }], new: [{ id: 'person-1' }, { id: 'p3' }] }]);
    const income = card('Income', [{ path: 'income[0]', new: { id: 'inc', ownerId: 'p3' } }]);
    const unrelated = card('Other income', [{ path: 'budget[0]', new: { id: 'b', note: 'person-1' } }]);
    expect(titles(waitsOn([people, income], income.id))).toEqual(['People']);
    expect(waitsOn([people, unrelated], unrelated.id)).toEqual([]);
  });

  it('an income naming a renamed person id waits on the rename (review round 2)', () => {
    const rename = card('Rename', [{ path: 'household.people[2].id', old: 'third', new: 'renamed-person', entryId: 'third' }]);
    const income = card('Income', [{ path: 'income[0]', new: { id: 'inc', ownerId: 'renamed-person' } }]);
    expect(titles(waitsOn([rename, income], income.id))).toEqual(['Rename']);
  });

  it('a coverage tier waits on a pending move (where the household lives and is covered)', () => {
    const move = card('Move', [{ path: 'household.relocations[0]', new: { id: 'm1', when: { year: 2028, month: 1 }, homeLocationId: 'us/ca/cheaptown', taxResidence: 'us-ca' } }]);
    const tier = card('Gold', [{ path: `${US_PATHS.segments}[0].tier`, new: 'gold' }]);
    expect(titles(waitsOn([move, tier], tier.id))).toEqual(['Move']);
  });

  it('a strategy naming a person, then a change to that person, meet through the strategy group (60(j))', () => {
    const strategy = card('Strategy', [{ path: 'strategy', new: { spending: [{ id: 's', start: { kind: 'retirement', personId: 'person-1' }, policy: { kind: 'budget' } }] } }]);
    const person = card('Rename', [{ path: 'household.people[0].id', new: 'person-9' }]);
    expect(titles(waitsOn([strategy, person], person.id))).toEqual(['Strategy']);
  });

  it('a line serving a goal on a pending card waits on it, found before the links are worked out (60(k))', () => {
    const goal = card('Goal', [{ path: 'goals[1]', new: { id: 'goal-new', statement: 'A boat' } }]);
    const footprint = { changes: [{ path: 'budget[9]', new: { id: 'boat', label: 'Boat' } }], servesGoals: ['goal-new'] };
    expect(titles(blockersOf(footprint, 'plan-1', [goal]))).toEqual(['Goal']);
  });

  it('waiting is transitive, and the waits-for list names only direct blockers', () => {
    const c1 = card('Person', [{ path: 'household.people[2]', new: { id: 'p3' } }]);
    const c2 = card('Income', [{ path: 'income[0]', new: { id: 'inc', ownerId: 'p3' } }]);
    const c3 = card('Raise', [{ path: 'income[0].amountPerYear', new: 5, entryId: 'inc' }]);
    const pending = [c1, c2, c3];
    expect(titles(waitsOn(pending, c3.id))).toEqual(['Person', 'Income']);
    expect(titles(directBlockers(pending, c3.id))).toEqual(['Income']);
  });

  it('a card on a scenario never waits on a baseline card', () => {
    const base = card('Base account', [{ path: 'accounts[3]', new: { id: 'a1' } }]);
    const other = card('Scenario account', [{ path: 'accounts[3]', new: { id: 'a2' } }], { planId: 'plan-2' });
    expect(waitsOn([base, other], other.id)).toEqual([]);
  });

  it('a form card never waits and is never waited on (60(i))', () => {
    const form = card('Form edit', [{ path: 'accounts[0].balance', new: 1 }], { source: { kind: 'form' } });
    const later = card('Account', [{ path: 'accounts[3]', new: { id: 'a1' } }]);
    expect(waitsOn([later, form], form.id)).toEqual([]);
    expect(waitsOn([form, later], later.id)).toEqual([]);
  });
});

describe('the dependency map at its edges', () => {
  it('no pending cards gives no blockers; one card waits on nothing', () => {
    expect(blockersOf({ changes: [{ path: 'accounts[0]', new: {} }] }, 'plan-1', [])).toEqual([]);
    const only = card('Only', [{ path: 'accounts[3]', new: { id: 'a1' } }]);
    expect(waitsOn([only], only.id)).toEqual([]);
  });
});
