// @vitest-environment jsdom
// Issue 112: a planned purchase or sale with no date stopped every figure with a TypeError. A stored plan already in
// that state is repaired on load, the form never leaves one behind, and the assistant's cards are refused.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProjection, type Plan } from '@planner/engine';
import { loadPackDir } from '@planner/packs/node';
import { exampleHousehold } from '../src/example/household.js';
import { formWritePath, waitsForDate } from '../src/forms/Form.js';
import { EntityList } from '../src/forms/EntityList.js';
import { entityByKey } from '../src/forms/registry.js';
import { PacksContext } from '../src/packs/context.js';
import { StoreContext, useActivePlan } from '../src/state/hooks.js';
import { getAtPath } from '../src/state/paths.js';
import { repairPlan, shapeProblems } from '../src/state/repair.js';
import { fromStored, initialState, toStored, type PlanStore } from '../src/state/store.js';
import type { FactChange } from '../src/state/types.js';
import { makeStore, packsContextValue } from './helpers.js';

afterEach(cleanup);

const packs = loadPackDir(join(dirname(fileURLToPath(import.meta.url)), '../../../packs/'), { now: '2026-11-07' }).packs;
const run = (p: Plan) => runProjection(p, packs, { band: 'expected', startYear: 2026 });
const fields = entityByKey('realEstate').fields;
const home = (p: Plan) => p.realEstate[0]! as unknown as Record<string, unknown>;

/** One change through the form's own edit path, as Form.commit makes it: refused while the group waits for its date. */
function formCommit(store: PlanStore, path: string, value: unknown): void {
  const field = fields.find((f) => f.path === path)!;
  if (waitsForDate(getAtPath(store.getState().plans['plan-a']!, 'realEstate[0]') as Record<string, unknown>, fields, field) !== undefined) return;
  store.edit('plan-a', 'x', [store.changeFor('plan-a', `realEstate[0].${formWritePath(fields, field, value)}`, field.label, value)]);
}
const storePlan = (store: PlanStore) => store.getState().plans['plan-a']!;

describe('a stored plan with a dateless planned purchase or sale (issue 112)', () => {
  const shapes: [string, string, unknown][] = [
    ['plannedPurchase: {}', 'plannedPurchase', {}],
    ['plannedPurchase: { fromAccountId }', 'plannedPurchase', { fromAccountId: 'cash' }],
    ['plannedSale: { sellingCostPct }', 'plannedSale', { sellingCostPct: 6 }],
  ];
  for (const [name, key, group] of shapes) {
    it(`${name} is removed on load, the rest of the property kept, and the projection runs`, () => {
      const plan = exampleHousehold();
      const before = structuredClone(home(plan));
      home(plan)[key] = group;
      const removed: FactChange[] = [];
      const repaired = repairPlan(plan, removed);
      expect(home(repaired)[key]).toBeUndefined();
      expect(home(repaired)).toEqual(before);
      expect(removed.map((c) => c.path)).toEqual([`realEstate[0].${key}`]);
      expect(removed[0]!.old).toEqual(group);
      expect(() => run(repaired)).not.toThrow();
    });
  }

  it('loading the stored household records what was removed, with its old value, as a committed card', () => {
    const plan = exampleHousehold();
    home(plan).plannedSale = { sellingCostPct: 6 };
    const state = fromStored(JSON.parse(JSON.stringify(toStored(initialState(plan)))) as unknown);
    expect(home(state.plans[state.activePlanId]!).plannedSale).toBeUndefined();
    const card = state.history.at(-1)!;
    expect(card.status).toBe('committed');
    expect(card.title).toMatch(/Home.*planned sale.*no date/i);
    expect(card.changes[0]).toMatchObject({ path: 'realEstate[0].plannedSale', old: { sellingCostPct: 6 }, new: undefined });
  });
});

describe('the property form never leaves a dateless group (issue 112)', () => {
  it('clearing "Buy in" removes the whole planned purchase, and Purchased shows again', () => {
    const store = makeStore();
    formCommit(store, 'plannedPurchase.when', { year: 2030, month: 6 });
    formCommit(store, 'plannedPurchase.fromAccountId', 'cash');
    expect(home(storePlan(store)).plannedPurchase).toEqual({ when: { year: 2030, month: 6 }, fromAccountId: 'cash' });
    formCommit(store, 'plannedPurchase.when', undefined);
    expect(home(storePlan(store)).plannedPurchase).toBeUndefined();
    expect(fields.find((f) => f.path === 'purchaseDate')!.showWhen!(home(storePlan(store)))).toBe(true);
  });

  it('clearing the sale date removes the whole planned sale', () => {
    const store = makeStore();
    formCommit(store, 'plannedSale.when', { year: 2035, month: 6 });
    formCommit(store, 'plannedSale.sellingCostPct', 6);
    formCommit(store, 'plannedSale.when', undefined);
    expect(home(storePlan(store)).plannedSale).toBeUndefined();
  });

  it('writes nothing for "Selling cost" or "Paid from" before their group\'s date, so the projection runs', () => {
    const store = makeStore();
    formCommit(store, 'plannedSale.sellingCostPct', 6);
    formCommit(store, 'plannedPurchase.fromAccountId', 'cash');
    expect(home(storePlan(store)).plannedSale).toBeUndefined();
    expect(home(storePlan(store)).plannedPurchase).toBeUndefined();
    expect(() => run(storePlan(store))).not.toThrow();
  });
});

describe('Purchased shows unless there is a dated planned purchase (issue 112)', () => {
  const shown = fields.find((f) => f.path === 'purchaseDate')!.showWhen!;
  it('shows for no planned purchase or a dateless one, hides for a dated one', () => {
    expect(shown({})).toBe(true);
    expect(shown({ plannedPurchase: {} })).toBe(true);
    expect(shown({ plannedPurchase: { fromAccountId: 'cash' } })).toBe(true);
    expect(shown({ plannedPurchase: { when: { year: 2030, month: 6 } } })).toBe(false);
  });
});

describe('shapeProblems: a planned sale and a debt lump sum need their date (issue 112)', () => {
  it('names plannedSale.when and plannedSale.proceedsToAccountId', () => {
    const plan = exampleHousehold();
    home(plan).plannedSale = { sellingCostPct: 6 };
    expect(shapeProblems(plan)).toEqual(['realEstate[0] (Home): plannedSale.when', 'realEstate[0] (Home): plannedSale.proceedsToAccountId']);
  });
  it('names debts[i].lumpSum.when', () => {
    const plan = exampleHousehold();
    plan.debts = [{ id: 'd', label: 'Car', kind: 'auto', balance: 1000, ratePct: 5, paymentMonthly: 100, lumpSum: { amount: 500 } as never }];
    expect(shapeProblems(plan)).toEqual(['debts[0] (Car): lumpSum.when']);
  });
});

describe('a dated group\'s other fields wait for its date (issue 112, review round 1)', () => {
  function renderHomes(store: PlanStore) {
    function View() {
      return h(EntityList, { plan: useActivePlan(), def: entityByKey('realEstate') });
    }
    const ui = render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packsContextValue({}) }, h(View))));
    fireEvent.click(ui.container.querySelector('[data-action="open"]')!);
    return ui;
  }
  const type = (ui: ReturnType<typeof render>, label: string, value: string) => {
    fireEvent.change(ui.getByLabelText(label), { target: { value } });
    fireEvent.blur(ui.getByLabelText(label));
  };

  it('with no sale date, Selling cost is disabled, says to give the date first, and writes nothing', () => {
    const store = makeStore();
    const ui = renderHomes(store);
    const cost = ui.getByLabelText('Selling cost') as HTMLInputElement;
    expect(cost.disabled).toBe(true);
    expect(ui.container.querySelector('[data-field="plannedSale.sellingCostPct"]')!.textContent).toContain('Give Sale date first');
    type(ui, 'Selling cost', '6');
    expect(home(storePlan(store)).plannedSale).toBeUndefined();
  });

  it('a cost tried in one scenario never reaches another scenario\'s sale', () => {
    const store = makeStore();
    const b = store.forkScenario('plan-a', 'B');
    const ui = renderHomes(store);
    type(ui, 'Selling cost', '6');
    act(() => store.setActivePlan(b));
    fireEvent.change(ui.getByLabelText('Sale date month'), { target: { value: '6' } });
    type(ui, 'Sale date year', '2035');
    expect(home(store.getState().plans[b]!).plannedSale).toEqual({ when: { year: 2035, month: 6 } });
    expect(home(storePlan(store)).plannedSale).toBeUndefined();
  });

  it('once a card gives a dated sale, Selling cost edits normally and a later date change keeps it', () => {
    const store = makeStore();
    const ui = renderHomes(store);
    type(ui, 'Selling cost', '6');
    act(() => {
      const id = store.propose({ planId: 'plan-a', title: 'Sale', source: { kind: 'assistant' }, impact: 'high', changes: [store.changeFor('plan-a', 'realEstate[0].plannedSale', 'sale', { when: { year: 2035, month: 6 }, proceedsToAccountId: 'cash', sellingCostPct: 4 })] });
      store.commit(id);
    });
    expect((ui.getByLabelText('Selling cost') as HTMLInputElement).disabled).toBe(false);
    type(ui, 'Selling cost', '8');
    expect(home(storePlan(store)).plannedSale).toMatchObject({ sellingCostPct: 8 });
    type(ui, 'Sale date year', '2036');
    expect(home(storePlan(store)).plannedSale).toEqual({ when: { year: 2036, month: 6 }, proceedsToAccountId: 'cash', sellingCostPct: 8 });
  });
});

// Issue 120: a mortgage typed field by field through the form is named by the engine while half-filled, never NaN.
describe('a half-filled mortgage through the form (issue 120)', () => {
  it('clearing the payment names it; giving the years left projects again', () => {
    const store = makeStore();
    formCommit(store, 'mortgage.paymentMonthly', undefined);
    expect(() => run(storePlan(store))).toThrow(/realEstate\.[\w-]+\.mortgage\.paymentMonthly/);
    formCommit(store, 'mortgage.termYearsLeft', 20);
    const out = run(storePlan(store));
    expect(out.warnings.some((w) => w.includes('NaN'))).toBe(false);
  });
});
