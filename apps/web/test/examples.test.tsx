// @vitest-environment jsdom
// Decision 71: the eight contract households are starting points. Opening one adds a scenario of its own and switches
// to it; no other scenario changes. Each must already be in the shape every screen reads (repair changes nothing and
// finds nothing missing), so a household that starts from one sees no gaps it did not make.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { CONTRACT_HOUSEHOLDS } from '@planner/engine';
import { ExamplePicker } from '../src/forms/TopicForms.js';
import { repairPlan, shapeProblems } from '../src/state/repair.js';
import { StoreContext } from '../src/state/hooks.js';
import { NOW, makeStore } from './helpers.js';

afterEach(cleanup);

describe('contract households as starting points', () => {
  it('each is already in repaired shape with nothing missing', () => {
    for (const ex of CONTRACT_HOUSEHOLDS) {
      const plan = ex.plan();
      expect(repairPlan(plan), ex.id).toEqual(plan);
      expect(shapeProblems(plan), ex.id).toEqual([]);
    }
  });

  it('addScenario copies the example as a scenario of its own and leaves the saved plan untouched', () => {
    const store = makeStore();
    const before = JSON.stringify(store.getState().plans['plan-a']);
    const source = CONTRACT_HOUSEHOLDS[0]!.plan();
    const id = store.addScenario(source, 'Example');
    const s = store.getState();
    expect(JSON.stringify(s.plans['plan-a'])).toBe(before);
    expect(s.plans[id]!.parentId).toBeNull();
    expect(s.plans[id]!.createdOn).toBe(NOW.slice(0, 10));
    expect(s.plans[id]!.accounts).toEqual(source.accounts);
    expect(s.baselineId).toBe('plan-a');
    expect(s.comparisonIds).toEqual(['plan-a']);
    source.accounts[0]!.balance = 1;
    expect(store.getState().plans[id]!.accounts[0]!.balance).toBe(2_000_000);
  });

  it('the picker opens the chosen example as the active scenario', () => {
    const store = makeStore();
    const ui = render(h(StoreContext.Provider, { value: store }, h(ExamplePicker)));
    fireEvent.change(ui.getByTestId('example-select'), { target: { value: 'with-pension' } });
    expect(ui.getByTestId('example-summary').textContent).toContain('pension');
    fireEvent.click(ui.getByText('Open this example as a new scenario'));
    const s = store.getState();
    const active = s.plans[s.activePlanId]!;
    expect(s.activePlanId).not.toBe('plan-a');
    expect(active.name).toBe('Example: Couple with a pension, 58 and 57');
    expect(active.income.some((i) => i.kind === 'pension')).toBe(true);
    expect(Object.keys(s.plans)).toHaveLength(2);
  });
});
