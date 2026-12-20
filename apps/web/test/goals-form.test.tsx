// @vitest-environment jsdom
// The goals form's "Backed by" field: linked entries shown with Remove, one select that adds a link on choice,
// and editing another field of the goal leaves the links in place (the form writes one path per change).
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Pack, Resolver } from '@planner/packs';
import { exampleHousehold } from '../src/example/household.js';
import { backingOptions, Form, parseBackingValue } from '../src/forms/Form.js';
import { entityByKey } from '../src/forms/registry.js';
import { PacksContext, type PacksContextValue } from '../src/packs/context.js';
import { StoreContext, useStoreState } from '../src/state/hooks.js';
import { type PlanStore } from '../src/state/store.js';
import type { LoadedPacks } from '../src/packs/load.js';
import { makeStore } from './helpers.js';

afterEach(cleanup);

const packs: PacksContextValue = { loaded: {} as LoadedPacks, packs: {} as Record<string, Pack>, resolver: {} as Resolver, listing: [] };

function GoalForm({ index }: { index: number }) {
  const plan = useStoreState((s) => s.plans['plan-a']!);
  const def = entityByKey('goals');
  return h(Form, { plan, basePath: `goals[${index}]`, entityLabel: def.singular, fields: def.fields });
}

function renderGoal(store: PlanStore, index: number) {
  return render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(GoalForm, { index }))));
}

describe('backing options', () => {
  it('lists every linkable entry grouped by list, leaving out the ones already linked and empty groups', () => {
    const plan = exampleHousehold();
    const groups = backingOptions(plan, [{ entity: 'budget', id: 'leisure' }]);
    expect(groups.map((g) => g.group)).toEqual(['Spending lines', 'Income', 'Property', 'Retirement dates']);
    const spending = groups[0]!.options.map((o) => o.value);
    expect(spending).toContain('budget:groceries');
    expect(spending).not.toContain('budget:leisure');
    expect(groups[3]!.options).toEqual([
      { value: 'retirement:person-1', label: 'Person 1, retires 2029-06' },
      { value: 'retirement:person-2', label: 'Person 2, retires 2029-06' },
    ]);
  });

  it('parses "entity:id" and rejects anything else', () => {
    expect(parseBackingValue('budget:groceries')).toEqual({ entity: 'budget', id: 'groceries' });
    expect(parseBackingValue('')).toBeNull();
    expect(parseBackingValue('budget')).toBeNull();
    expect(parseBackingValue(':x')).toBeNull();
    expect(parseBackingValue('budget:')).toBeNull();
  });
});

describe('the Backed by field', () => {
  it('shows the goal links with their entries, adds one on choice and removes one on Remove', () => {
    const store = makeStore();
    const { container } = renderGoal(store, 1);
    const list = container.querySelector('[data-testid="backing-list"]')!;
    expect(list.querySelectorAll('.backing-links li')).toHaveLength(1);
    expect(list.querySelector('.backing-links li')!.textContent).toContain('Leisure, $800 a month');

    fireEvent.change(list.querySelector('select')!, { target: { value: 'budget:transport' } });
    let goal = store.getState().plans['plan-a']!.goals![1]!;
    expect(goal.backedBy).toEqual([{ entity: 'budget', id: 'leisure' }, { entity: 'budget', id: 'transport' }]);
    const record = store.getState().history.at(-1)!;
    expect(record.status).toBe('committed');
    expect(record.changes[0]!.path).toBe('goals[1].backedBy');

    const rows = container.querySelectorAll('[data-testid="backing-list"] .backing-links li');
    expect(rows).toHaveLength(2);
    fireEvent.click(rows[0]!.querySelector('[data-action="remove-backing"]')!);
    goal = store.getState().plans['plan-a']!.goals![1]!;
    expect(goal.backedBy).toEqual([{ entity: 'budget', id: 'transport' }]);
  });

  it('a link to a vanished entry is shown as such and can be removed', () => {
    const store = makeStore();
    store.edit('plan-a', 'x', [store.changeFor('plan-a', 'goals[0].backedBy', 'Backed by', [{ entity: 'oneTime', id: 'gone' }])]);
    const { container } = renderGoal(store, 0);
    const row = container.querySelector('.backing-links li')!;
    expect(row.getAttribute('data-dangling')).toBe('true');
    expect(row.textContent).toContain('oneTime gone (no longer in the plan)');
    fireEvent.click(row.querySelector('[data-action="remove-backing"]')!);
    expect(store.getState().plans['plan-a']!.goals![0]!.backedBy).toEqual([]);
  });

  it('a blank choice adds nothing', () => {
    const store = makeStore();
    const { container } = renderGoal(store, 1);
    const before = store.getState().history.length;
    fireEvent.change(container.querySelector('[data-testid="backing-list"] select')!, { target: { value: '' } });
    expect(store.getState().history.length).toBe(before);
  });

  it('editing another field of the goal keeps the links', () => {
    const store = makeStore();
    const { container } = renderGoal(store, 1);
    const input = container.querySelector('[data-field="statement"] input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Travel every spring' } });
    fireEvent.blur(input);
    const goal = store.getState().plans['plan-a']!.goals![1]!;
    expect(goal.statement).toBe('Travel every spring');
    expect(goal.backedBy).toEqual([{ entity: 'budget', id: 'leisure' }]);
  });
});
