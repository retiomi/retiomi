// @vitest-environment jsdom
// Forms layout and entity lists (docs/design.md 3.2, 3.3, 3.7, 3.20, 3.23 to 3.27): one column with pairs only for one
// logical value, widths by answer, "(optional)" marks, rare fields under "More options", summary rows with visible
// Change and Remove, "Add another" below the list, and Remove that happens at once with an Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h, StrictMode } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { Pack, Resolver } from '@planner/packs';
import { exampleHousehold } from '../src/example/household.js';
import { addLabel, EntityList, itemName, UNDO_MS } from '../src/forms/EntityList.js';
import { isOptional, layoutFields, pairRows, widthClass } from '../src/forms/Form.js';
import { entityByKey, type FieldDef } from '../src/forms/registry.js';
import { PacksContext, type PacksContextValue } from '../src/packs/context.js';
import { StoreContext, useStoreState } from '../src/state/hooks.js';
import { type PlanStore } from '../src/state/store.js';
import type { LoadedPacks } from '../src/packs/load.js';
import { makeStore } from './helpers.js';
import type { Plan } from '@planner/engine';
import { clearTarget, openPath, openToAdd } from '../src/forms/navigation.js';
import { planSections } from '../src/plan/sections.js';
import { SubsectionList } from '../src/plan/PlanPanel.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const packs: PacksContextValue = { loaded: {} as LoadedPacks, packs: {} as Record<string, Pack>, resolver: {} as Resolver, listing: [] };

function Budget() {
  const plan = useStoreState((s) => s.plans['plan-a']!);
  return h(EntityList, { plan, def: entityByKey('budget') });
}

function renderBudget(store: PlanStore) {
  return render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(Budget))));
}

const paths = (rows: FieldDef[][]) => rows.map((r) => r.map((f) => f.path).join('+'));

describe('form layout', () => {
  it('pairs only adjacent fields that share a pair key', () => {
    const budget = entityByKey('budget');
    const { main, more } = layoutFields(budget.fields, exampleHousehold().budget[0] as unknown as Record<string, unknown>);
    expect(paths(main[0]!.rows)).toEqual(['label', 'category', 'amount+frequency', 'scope', 'essential']);
    // the rare ones fold under "More options": tax deductible, the date range, the decision
    expect(more.flatMap((s) => s.rows.flat().map((f) => f.path))).toEqual(['deductible', 'decisionId', 'start', 'end']);
    expect(pairRows([{ path: 'a', pair: 'x' } as FieldDef, { path: 'b' } as FieldDef, { path: 'c', pair: 'x' } as FieldDef]).map((r) => r.length)).toEqual([1, 1, 1]);
  });

  it('sizes each box to its answer and marks optional fields', () => {
    const f = (over: Partial<FieldDef>) => ({ path: 'x', label: 'X', schema: null, sample: null, ...over }) as unknown as FieldDef;
    expect(widthClass(f({ kind: 'integer', short: true }))).toBe('w-short');
    expect(widthClass(f({ kind: 'percent' }))).toBe('w-percent');
    expect(widthClass(f({ kind: 'money', unit: 'a month' }))).toBe('w-money w-unit');
    expect(widthClass(f({ kind: 'text' }))).toBe('w-text');
    expect(isOptional(f({ kind: 'money', optional: true }))).toBe(true);
    expect(isOptional(f({ kind: 'yearMonth', nullable: true }))).toBe(true);
    expect(isOptional(f({ kind: 'boolean', optional: true }))).toBe(false);
    expect(isOptional(f({ kind: 'money' }))).toBe(false);
  });

  it('names the add action after the thing', () => {
    expect(addLabel('account', 0)).toBe('Add an account');
    expect(addLabel('one-time cost', 0)).toBe('Add a one-time cost');
    expect(addLabel('person', 2)).toBe('Add another person');
    expect(itemName('Groceries · $1,400 a month')).toBe('Groceries');
  });
});

describe('entity list', () => {
  it('shows Change and Remove on every row and Add another below the list', () => {
    const { container } = renderBudget(makeStore());
    const rows = container.querySelectorAll('li.entity-row');
    expect(rows.length).toBe(8);
    for (const r of rows) {
      expect(r.querySelector('[data-action="open"]')!.textContent).toBe('Change ' + itemName(r.querySelector('[data-role="summary"]')!.textContent!));
      expect(r.querySelector('[data-action="remove"]')!.textContent).toMatch(/^Remove /);
    }
    const add = container.querySelector('[data-action="add"]')!;
    expect(add.textContent).toBe('Add another spending line');
    // the Add button comes after the list in reading order
    expect(container.querySelector('ul.entity-rows')!.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('removes at once, offers Undo that restores the row, and drops the offer after UNDO_MS', () => {
    vi.useFakeTimers();
    const store = makeStore();
    const { container } = renderBudget(store);
    const first = () => container.querySelector('li[data-index="0"] [data-role="summary"]')!.textContent;
    const before = first();
    fireEvent.click(container.querySelector('li[data-index="0"] [data-action="remove"]')!);
    expect(container.querySelectorAll('li.entity-row').length).toBe(7);
    const bar = container.querySelector('[data-testid="undo-remove"]')!;
    expect(bar.getAttribute('role')).toBe('status');
    expect(bar.textContent).toContain(`Removed ${itemName(before!)}`);
    expect(document.activeElement).toBe(container.querySelector('[data-action="undo-remove"]'));
    fireEvent.click(container.querySelector('[data-action="undo-remove"]')!);
    expect(container.querySelectorAll('li.entity-row').length).toBe(8);
    expect(first()).toBe(before);
    expect(container.querySelector('[data-testid="undo-remove"]')).toBeNull();

    fireEvent.click(container.querySelector('li[data-index="0"] [data-action="remove"]')!);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(container.querySelector('[data-testid="undo-remove"]')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(UNDO_MS);
    });
    expect(container.querySelector('[data-testid="undo-remove"]')).toBeNull();
  });

  it('hides Undo once a later change makes it impossible', () => {
    const store = makeStore();
    const { container } = renderBudget(store);
    fireEvent.click(container.querySelector('li[data-index="0"] [data-action="remove"]')!);
    expect(container.querySelector('[data-testid="undo-remove"]')).not.toBeNull();
    act(() => {
      store.edit('plan-a', 'Balance', [store.changeFor('plan-a', 'accounts[0].balance', 'balance', 1)]);
    });
    expect(container.querySelector('[data-testid="undo-remove"]')).toBeNull();
  });

  it('an empty list says what goes in it and offers the add action', () => {
    const store = makeStore();
    const plan = store.getState().plans['plan-a']!;
    store.replacePlan('plan-a', { ...plan, budget: [] }, 'empty', { kind: 'form' });
    const { container } = renderBudget(store);
    expect(container.querySelector('ul.entity-rows')).toBeNull();
    expect(container.querySelector('.empty')!.textContent).toMatch(/^No spending yet\./);
    expect(container.querySelector('[data-action="add"]')!.textContent).toBe('Add a spending line');
  });
});

// Issue 189: a coverage fact for a missing list points at the whole list ("goals", "household.people"); Open must bring
// that list into view and put focus on its Add button, also when the list sits in a closed subsection.
describe('opening a whole list (issue 189)', () => {
  const scrolled: Element[] = [];
  beforeEach(() => {
    scrolled.length = 0;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    } as Element['scrollIntoView'];
  });
  afterEach(() => {
    clearTarget();
  });

  function emptied(over: Partial<Plan>) {
    const store = makeStore();
    const plan = store.getState().plans['plan-a']!;
    store.replacePlan('plan-a', { ...plan, ...over }, 'empty', { kind: 'form' });
    return store;
  }
  function List({ entity }: { entity: string }) {
    const plan = useStoreState((s) => s.plans['plan-a']!);
    return h(EntityList, { plan, def: entityByKey(entity) });
  }
  const mountList = (store: PlanStore, entity: string) =>
    render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(List, { entity }))));
  function Subs({ topic }: { topic: string }) {
    const plan = useStoreState((s) => s.plans['plan-a']!);
    const section = planSections(plan).find((s) => s.id === topic)!;
    return h(SubsectionList, { plan, subsections: section.subsections });
  }
  const mountSubs = (store: PlanStore, topic: string) =>
    render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(Subs, { topic }))));

  it('focuses the empty goals list\'s Add button and scrolls the list into view', async () => {
    const { container } = mountList(emptied({ goals: [] }), 'goals');
    const add = container.querySelector('[data-action="add"]') as HTMLButtonElement;
    expect(add.textContent).toBe('Add a goal');
    act(() => openPath('goals'));
    await waitFor(() => expect(document.activeElement).toBe(add));
    expect(scrolled).toContain(container.querySelector('[data-testid="entity-list-goals"]'));
  });

  it('focuses "Add a person" for the people list', async () => {
    const store = emptied({ household: { ...makeStore().getState().plans['plan-a']!.household, people: [] } });
    const { container } = mountList(store, 'people');
    const add = container.querySelector('[data-action="add"]') as HTMLButtonElement;
    expect(add.textContent).toBe('Add a person');
    act(() => openPath('household.people'));
    await waitFor(() => expect(document.activeElement).toBe(add));
  });

  it('opens the closed subsection that holds the list and focuses its Add button', async () => {
    const { container } = mountSubs(emptied({ accounts: [] }), 'accounts');
    expect(container.querySelector('[data-action="add"]')).toBeNull();
    act(() => openPath('accounts'));
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('data-action')).toBe('add'));
    const opened = [...container.querySelectorAll('li.subsection.open')].map((li) => li.getAttribute('data-subsection'));
    expect(opened).toEqual(['accounts-cash']);
    expect(document.activeElement!.closest('li.subsection')!.getAttribute('data-subsection')).toBe('accounts-cash');
  });

  it('opens and focuses only the first of several lists for one collection', async () => {
    const { container } = mountSubs(emptied({ debts: [] }), 'debts');
    act(() => openPath('debts'));
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('data-action')).toBe('add'));
    const opened = [...container.querySelectorAll('li.subsection.open')].map((li) => li.getAttribute('data-subsection'));
    expect(opened).toEqual(['debts-cards']);
    expect(document.activeElement!.closest('li.subsection')!.getAttribute('data-subsection')).toBe('debts-cards');
  });

  // Codex round 1 on PR 190: a later list already open must not take the target from the first one
  const toggle = (container: HTMLElement, id: string) =>
    fireEvent.click(container.querySelector(`[data-subsection="${id}"] > .sub-head`)!);
  const focusedSub = () => document.activeElement?.closest('li.subsection')?.getAttribute('data-subsection') ?? null;

  it('the first accounts list takes focus even when a later one is already open', async () => {
    const { container } = mountSubs(emptied({ accounts: [] }), 'accounts');
    toggle(container, 'accounts-taxable');
    act(() => openPath('accounts'));
    await waitFor(() => expect(focusedSub()).toBe('accounts-cash'));
  });

  it('the first debt list takes focus even when a later one is already open', async () => {
    const { container } = mountSubs(emptied({ debts: [] }), 'debts');
    toggle(container, 'debts-auto');
    act(() => openPath('debts'));
    await waitFor(() => expect(focusedSub()).toBe('debts-cards'));
  });

  it('a stale target does not open a subsection or take focus when the section mounts later', () => {
    act(() => openPath('accounts', Date.now() - 10_000));
    const { container } = mountSubs(emptied({ accounts: [] }), 'accounts');
    expect(container.querySelectorAll('li.subsection.open').length).toBe(0);
  });

  it('a second Open of the same list acts again', async () => {
    const { container } = mountList(emptied({ goals: [] }), 'goals');
    const add = container.querySelector('[data-action="add"]') as HTMLButtonElement;
    act(() => openPath('goals'));
    await waitFor(() => expect(document.activeElement).toBe(add));
    add.blur();
    scrolled.length = 0;
    act(() => openPath('goals', Date.now() + 1));
    await waitFor(() => expect(document.activeElement).toBe(add));
    expect(scrolled.length).toBeGreaterThan(0);
  });
});

// Issue 200: Open on a missing list, and the empty dashboard's "Add a person", add the item and open its form, with
// the form in the middle of the view and its first field focused. One click adds one item.
describe('opening a missing list adds an item (issue 200)', () => {
  const scrolls: { el: Element; opts: unknown }[] = [];
  beforeEach(() => {
    scrolls.length = 0;
    Element.prototype.scrollIntoView = function (this: Element, opts?: unknown) {
      scrolls.push({ el: this, opts });
    } as Element['scrollIntoView'];
  });
  afterEach(() => {
    clearTarget();
  });

  function emptied(over: Partial<Plan>) {
    const store = makeStore();
    const plan = store.getState().plans['plan-a']!;
    store.replacePlan('plan-a', { ...plan, ...over }, 'empty', { kind: 'form' });
    return store;
  }
  const noPeople = () => ({ household: { ...makeStore().getState().plans['plan-a']!.household, people: [] } });
  function List({ entity }: { entity: string }) {
    const plan = useStoreState((s) => s.plans['plan-a']!);
    return h(EntityList, { plan, def: entityByKey(entity) });
  }
  const tree = (store: PlanStore, entity: string, strict = false) => {
    const inner = h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(List, { entity })));
    return strict ? h(StrictMode, null, inner) : inner;
  };
  function Subs({ topic }: { topic: string }) {
    const plan = useStoreState((s) => s.plans['plan-a']!);
    const section = planSections(plan).find((s) => s.id === topic)!;
    return h(SubsectionList, { plan, subsections: section.subsections });
  }
  const plan = (store: PlanStore) => store.getState().plans['plan-a']!;

  it('adds one goal, opens its form and focuses its first field', async () => {
    const store = emptied({ goals: [] });
    const { container } = render(tree(store, 'goals'));
    act(() => openToAdd('goals'));
    await waitFor(() => expect((plan(store).goals ?? []).length).toBe(1));
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.tagName).toMatch(/INPUT|SELECT|TEXTAREA/));
    const row = document.activeElement!.closest('li')!;
    expect(container.contains(row)).toBe(true);
    expect(row.querySelector('input, select, textarea')).toBe(document.activeElement);
    expect(scrolls.some((s) => s.el === row && (s.opts as { block?: string } | undefined)?.block === 'center')).toBe(true);
  });

  it('adds a person when the list mounts after the target, as on the topic switch from the empty dashboard', async () => {
    const store = emptied(noPeople());
    act(() => openToAdd('household.people'));
    render(tree(store, 'people'));
    await waitFor(() => expect(plan(store).household.people.length).toBe(1));
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.tagName).toMatch(/INPUT|SELECT|TEXTAREA/));
  });

  it('one click adds exactly one item, under StrictMode and re-renders; a second Open on the now filled list adds no more', async () => {
    const store = emptied({ goals: [] });
    const { rerender, container } = render(tree(store, 'goals', true));
    act(() => openToAdd('goals'));
    await waitFor(() => expect((plan(store).goals ?? []).length).toBe(1));
    rerender(tree(store, 'goals', true));
    await new Promise((r) => setTimeout(r, 50));
    expect((plan(store).goals ?? []).length).toBe(1);
    act(() => openToAdd('goals', Date.now() + 1));
    const addButton = container.querySelector('[data-action="add"]') as HTMLButtonElement;
    await waitFor(() => expect(document.activeElement).toBe(addButton));
    expect((plan(store).goals ?? []).length).toBe(1);
  });

  it('opens the closed subsection that holds the list and adds there', async () => {
    const store = emptied({ accounts: [] });
    const { container } = render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(Subs, { topic: 'accounts' }))));
    act(() => openToAdd('accounts'));
    await waitFor(() => expect(plan(store).accounts.length).toBe(1));
    const opened = [...container.querySelectorAll('li.subsection.open')].map((li) => li.getAttribute('data-subsection'));
    expect(opened).toEqual(['accounts-cash']);
  });

  it('on a list that already has items it only focuses Add, so a per-person fact adds no row for the wrong person', async () => {
    const store = makeStore();
    const before = plan(store).income.length;
    expect(before).toBeGreaterThan(0);
    const { container } = render(tree(store, 'income'));
    const addButton = container.querySelector('[data-action="add"]') as HTMLButtonElement;
    act(() => openToAdd('income'));
    await waitFor(() => expect(document.activeElement).toBe(addButton));
    expect(plan(store).income.length).toBe(before);
  });

  it('a subsection with no rows of its own adds nothing while the collection has items elsewhere', async () => {
    const store = makeStore();
    const all = plan(store).accounts;
    // keep only non-cash accounts, so the first (cash) subsection is empty but the collection is not
    store.replacePlan('plan-a', { ...plan(store), accounts: all.filter((a) => a.taxTreatment !== 'cash') }, 'no cash', { kind: 'form' });
    const before = plan(store).accounts.length;
    expect(before).toBeGreaterThan(0);
    render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(Subs, { topic: 'accounts' }))));
    act(() => openToAdd('accounts'));
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('data-action')).toBe('add'));
    expect(plan(store).accounts.length).toBe(before);
  });

  // Codex round 1 on PR 209: the first spending list ("Another kind of spending") shows no rows, so the line it adds
  // lands in another subsection; the focus must go with it
  it('with no spending at all, the added line\'s form gets the focus in the subsection it lands in', async () => {
    const store = emptied({ budget: [] });
    const { container } = render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(Subs, { topic: 'expenses' }))));
    act(() => openToAdd('budget'));
    await waitFor(() => expect(plan(store).budget.length).toBe(1));
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.tagName).toMatch(/INPUT|SELECT|TEXTAREA/));
    const row = document.activeElement!.closest('li')!;
    expect(container.contains(row)).toBe(true);
    expect(scrolls.some((s) => s.el === row && (s.opts as { block?: string } | undefined)?.block === 'center')).toBe(true);
  });

  it('a plain Open (a fact card, an item path) adds nothing', async () => {
    const store = emptied({ goals: [] });
    const { container } = render(tree(store, 'goals'));
    const addButton = container.querySelector('[data-action="add"]') as HTMLButtonElement;
    act(() => openPath('goals'));
    await waitFor(() => expect(document.activeElement).toBe(addButton));
    expect((plan(store).goals ?? []).length).toBe(0);
  });
});
