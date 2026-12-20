// @vitest-environment jsdom
// Decision 56: the model links an entry to the goals it serves on the card that proposes it (servesGoals), and the
// entry's own form shows those goals as chips the household removes with × or adds to from a select. Many to many.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Pack, Resolver } from '@planner/packs';
import { executeTool } from '../src/assistant/tools.js';
import { goalsBlock } from '../src/assistant/prompt.js';
import { exampleHousehold } from '../src/example/household.js';
import { Form } from '../src/forms/Form.js';
import { entityByKey } from '../src/forms/registry.js';
import { PacksContext, type PacksContextValue } from '../src/packs/context.js';
import { backingTarget, goalsBackedBy, setGoalsFor, withServedGoals } from '../src/state/goal-links.js';
import { StoreContext, useStoreState } from '../src/state/hooks.js';
import type { PlanStore } from '../src/state/store.js';
import { makeStore, toolContext } from './assistant-harness.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const TRIP = { id: 'it-portugal', label: 'Portugal', recurrence: 'once', firstYear: 2030, lastYear: null, legs: [] };

describe('goal links from the entry side', () => {
  it('names the entity and item for the paths a goal can link to, and nothing else', () => {
    expect(backingTarget('budget[3].amount')).toEqual({ entity: 'budget', itemPath: 'budget[3]' });
    expect(backingTarget('household.relocations[0]')).toEqual({ entity: 'relocations', itemPath: 'household.relocations[0]' });
    expect(backingTarget('household.people[1].retirement')).toEqual({ entity: 'retirement', itemPath: 'household.people[1]' });
    expect(backingTarget('household.people[1].birth')).toBeNull();
    expect(backingTarget('accounts[0].balance')).toBeNull();
    expect(backingTarget('goals[0]')).toBeNull();
  });

  it('setGoalsFor adds and removes only this entry, keeping each goal\'s other links', () => {
    const plan = exampleHousehold();
    const groceries = { entity: 'budget' as const, id: 'groceries' };
    const add = setGoalsFor(plan, groceries, ['goal-stop', 'goal-travel']);
    expect(add.map((c) => [c.path, c.new])).toEqual([
      ['goals[0].backedBy', [...plan.goals![0]!.backedBy!, groceries]],
      ['goals[1].backedBy', [...plan.goals![1]!.backedBy!, groceries]],
    ]);
    expect(setGoalsFor(plan, { entity: 'budget', id: 'leisure' }, [])).toEqual([{ path: 'goals[1].backedBy', label: 'Backed by', old: plan.goals![1]!.backedBy, new: [] }]);
    expect(setGoalsFor(plan, { entity: 'budget', id: 'leisure' }, ['goal-travel'])).toEqual([]);
  });

  it('withServedGoals links a new entry on the same card, into a goal proposed on that card too, and refuses an unknown goal', () => {
    const plan = exampleHousehold();
    const n = plan.itineraries.length;
    const trip = { path: `itineraries[${n}]`, label: 'trip', old: undefined, new: TRIP };
    const linked = withServedGoals(plan, [trip], [['goal-travel']]);
    expect(linked.ok && linked.changes.map((c) => c.path)).toEqual([`itineraries[${n}]`, 'goals[1].backedBy']);
    expect(linked.ok && linked.changes[1]!.new).toEqual([{ entity: 'budget', id: 'leisure' }, { entity: 'itineraries', id: 'it-portugal' }]);
    const goal = { path: 'goals[2]', label: 'goal', old: undefined, new: { id: 'g-new', statement: 'See Portugal', kind: 'travel', priority: 'want', setOn: '2026-11-07', backedBy: [] } };
    const both = withServedGoals(plan, [goal, trip], [undefined, ['g-new', 'goal-travel']]);
    expect(both.ok && (both.changes[0]!.new as { backedBy: unknown }).backedBy).toEqual([{ entity: 'itineraries', id: 'it-portugal' }]);
    const bad = withServedGoals(plan, [trip], [['goal-nope']]);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.message).toContain('The goal ids are: goal-stop, goal-travel');
    const wrongPlace = withServedGoals(plan, [{ path: 'accounts[0].balance', label: 'b', old: 1, new: 2 }], [['goal-travel']]);
    expect(wrongPlace.ok).toBe(false);
  });

  it('plan.propose carries servesGoals onto the card, and accepting the card links the entry', async () => {
    const store = makeStore();
    const n = store.getState().plans['plan-a']!.itineraries.length;
    const r = await executeTool('plan.propose', { title: 'Portugal in 2030', quote: 'a month in Portugal in 2030', changes: [{ path: `itineraries[${n}]`, value: TRIP, servesGoals: ['goal-travel'] }] }, toolContext(store), 'small');
    expect(r.isError).toBeUndefined();
    const card = store.getState().pendingCards[0]!;
    expect(card.changes.map((c) => c.path)).toEqual([`itineraries[${n}]`, 'goals[1].backedBy']);
    store.commit(card.id);
    const plan = store.getState().plans['plan-a']!;
    expect(goalsBackedBy(plan, { entity: 'itineraries', id: 'it-portugal' })).toEqual(['goal-travel']);
    const bad = await executeTool('plan.propose', { title: 'x', quote: 'x', changes: [{ path: 'budget[0].amount', value: 900, servesGoals: ['nope'] }] }, toolContext(store), 'small');
    expect(bad.isError).toBe(true);
  });

  it('the goals block gives each goal its id so the model can name it', () => {
    const block = goalsBlock(exampleHousehold());
    expect(block).toContain('goals[0] id goal-stop');
    expect(block).toContain('goals[1] id goal-travel');
  });
});

const packs: PacksContextValue = { loaded: {} as never, packs: {} as Record<string, Pack>, resolver: {} as Resolver, listing: [] };

function BudgetForm({ index }: { index: number }) {
  const plan = useStoreState((s) => s.plans['plan-a']!);
  const def = entityByKey('budget');
  return h(Form, { plan, basePath: `budget[${index}]`, entityLabel: def.singular, fields: def.fields });
}

function renderBudget(store: PlanStore, index: number) {
  return render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(BudgetForm, { index }))));
}

describe('goal chips on an entry form', () => {
  it('shows the goals the line serves, × unlinks one, the select links another, and both may be linked at once', () => {
    const store = makeStore();
    const leisure = store.getState().plans['plan-a']!.budget.findIndex((b) => b.id === 'leisure');
    const { container } = renderBudget(store, leisure);
    const chips = () => [...container.querySelectorAll('[data-testid="goal-chips"] .chip')].map((c) => c.getAttribute('data-goal'));
    expect(chips()).toEqual(['goal-travel']);
    fireEvent.change(container.querySelector('[data-action="link-goal"]')!, { target: { value: 'goal-stop' } });
    expect(chips()).toEqual(['goal-stop', 'goal-travel']);
    expect(container.querySelector('[data-action="link-goal"]')).toBeNull();
    fireEvent.click(container.querySelector('.chip[data-goal="goal-travel"] [data-action="unlink-goal"]')!);
    expect(chips()).toEqual(['goal-stop']);
    const plan = store.getState().plans['plan-a']!;
    expect(plan.goals![1]!.backedBy).toEqual([]);
    expect(plan.goals![0]!.backedBy).toContainEqual({ entity: 'budget', id: 'leisure' });
  });

  it('is absent when the plan has no goals', () => {
    const store = makeStore();
    const p = store.getState().plans['plan-a']!;
    store.edit(p.id, 'clear', [{ path: 'goals', label: 'goals', old: p.goals, new: [] }]);
    const { container } = renderBudget(store, 0);
    expect(container.querySelector('[data-testid="goal-chips"]')).toBeNull();
  });
});
