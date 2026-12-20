// @vitest-environment jsdom
// The card queue with the dependency map (Decision 96, criterion 60(e), (f), (g)): a waiting card shown with Accept
// disabled and a link to what it waits for, a form edit flagging a card before any click, a dismissal that frees its
// dependents and tells the assistant only about a misfit, and Accept all in proposal order.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { US_PATHS, usPlan } from '@planner/engine';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import { ConversationPanel } from '../src/conversation/ConversationPanel.js';
import { PacksContext } from '../src/packs/context.js';
import { StoreContext } from '../src/state/hooks.js';
import type { PlanStore } from '../src/state/store.js';
import type { FactChange } from '../src/state/types.js';
import type { EngineClient } from '../src/worker/client.js';
import type { Step } from '../e2e/fixtures/assistant/fake-provider.js';
import { exampleHousehold } from '../src/example/household.js';
import { fakeEngine, makeStore, NOW, packs, scriptedFetch, toolContext, type Recorded } from './assistant-harness.js';
import { executeTool } from '../src/assistant/tools.js';
import { memoryStorage, packsContextValue } from './helpers.js';

vi.mock('../src/forms/navigation.js', () => ({ openPath: vi.fn() }));
afterEach(cleanup);

const reply: Step = { message: { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'strong-fixture' };

function renderQueue(store: PlanStore, steps: Step[] = []): Recorded {
  const rec = scriptedFetch(steps);
  const analytics = { client: fakeEngine() as unknown as EngineClient, cache: new ResultCache(), startYear: 2026 };
  let n = 0;
  const deps = { fetch: rec.fetch, storage: memoryStorage(), now: () => new Date(NOW), newId: () => `p-${++n}` };
  const element = (): ReactNode => {
    const s = store.getState();
    return h(
      StoreContext.Provider,
      { value: store },
      h(
        PacksContext.Provider,
        { value: packsContextValue(packs()) },
        h(
          AnalyticsContext.Provider,
          { value: analytics },
          h(ConversationPanel, {
            store,
            plan: s.plans[s.activePlanId]!,
            topic: 'summary',
            pendingCards: s.pendingCards.filter((c) => c.planId === s.activePlanId),
            openQuestions: [],
            propose: store.propose,
            commit: store.commit,
            reject: store.reject,
            assistant: { available: true, dailyAllowance: 40 },
            deps,
          }),
        ),
      ),
    );
  };
  const r = render(element());
  store.subscribe(() => r.rerender(element()));
  return rec;
}

const card = (store: PlanStore, title: string, changes: Partial<FactChange>[]) =>
  store.propose({ planId: 'plan-a', title, changes: changes.map((c) => ({ path: '', label: c.path ?? '', old: undefined, new: undefined, ...c })), source: { kind: 'assistant', quote: 'q' }, impact: 'low' });
const account = (id: string, returnKey = 'equity') => ({ id, label: id, ownerId: 'person-1', taxTreatment: 'taxable', balance: 1000, returnKey, contributions: [] });
const n = exampleHousehold().accounts.length;
const cardEl = (id: string) => document.querySelector(`[data-card-id="${id}"]`) as HTMLElement;
const acceptOf = (id: string) => within(cardEl(id)).getByRole('button', { name: 'Accept' }) as HTMLButtonElement;

describe('the card queue (Decision 96)', () => {
  it('waiting card: shown with Accept disabled, the reason as its description, and a link that moves focus to the blocker (60(f))', () => {
    const store = makeStore();
    const first = card(store, 'Accounts: brokerage', [{ path: `accounts[${n}]`, new: account('b2') }]);
    const second = card(store, 'Accounts: cash', [{ path: `accounts[${n + 1}]`, new: account('c2') }]);
    renderQueue(store);
    expect(cardEl(second).dataset.state).toBe('waiting');
    expect(within(cardEl(second)).getByTestId('card-waits').textContent).toBe('Waits for: Accounts: brokerage');
    const accept = acceptOf(second);
    expect(accept.disabled).toBe(true);
    expect(document.getElementById(accept.getAttribute('aria-describedby')!)?.textContent).toContain('Accounts: brokerage');
    expect(acceptOf(first).disabled).toBe(false);
    const link = within(cardEl(second)).getByRole('button', { name: 'Accounts: brokerage' });
    link.focus();
    expect(document.activeElement).toBe(link);
    fireEvent.click(link);
    expect(document.activeElement).toBe(cardEl(first));
  });

  it('flag after edit: a form edit after the card was proposed flags it before any click', () => {
    const store = makeStore();
    const gold = card(store, 'Gold', [{ path: `${US_PATHS.segments}[0].tier`, old: 'silver', new: 'gold', listBefore: structuredClone(usPlan(exampleHousehold()).coverage.segments) as unknown[] }]);
    renderQueue(store);
    expect(cardEl(gold).dataset.state).toBe('ready');
    act(() => {
      store.edit('plan-a', 'Home', [store.changeFor('plan-a', 'household.homeLocationId', 'home', 'us/ca/cheaptown')]);
    });
    expect(cardEl(gold).dataset.state).toBe('stops');
    expect(within(cardEl(gold)).getByTestId('card-stops').textContent).toMatch(/^Would stop the plan: .*gold for person-1 in us\/ca\/cheaptown/);
    expect(acceptOf(gold).disabled).toBe(true);
  });

  it('dismissal: freeing a card that fits sends nothing; leaving one that cannot be accepted sends exactly one event (60(e))', async () => {
    const store = makeStore();
    const first = card(store, 'Accounts: brokerage', [{ path: `accounts[${n}]`, new: account('b2') }]);
    const second = card(store, 'Accounts: cash', [{ path: `accounts[${n + 1}]`, new: account('c2') }]);
    const goals = exampleHousehold().goals!.length;
    const budget = exampleHousehold().budget.length;
    const goal = card(store, 'Goal: a boat', [{ path: `goals[${goals}]`, new: { id: 'goal-boat', statement: 'A boat', kind: 'other', priority: 'want', setOn: '2026-11-21' } }]);
    const line = card(store, 'Boat line', [
      { path: `budget[${budget}]`, new: { id: 'boat', label: 'Boat', category: 'other', amount: 1000, frequency: 'yearly' } },
      { path: `goals[${goals}].backedBy`, old: undefined, new: [{ entity: 'budget', id: 'boat' }], entryId: 'goal-boat' },
    ]);
    const rec = renderQueue(store, [reply]);
    expect(cardEl(second).dataset.state).toBe('waiting');
    fireEvent.click(within(cardEl(first)).getByRole('button', { name: 'Dismiss' }));
    expect(cardEl(second).dataset.state).toBe('ready');
    expect(rec.requests).toHaveLength(0);

    expect(cardEl(line).dataset.state).toBe('waiting');
    fireEvent.click(within(cardEl(goal)).getByRole('button', { name: 'Dismiss' }));
    expect(cardEl(line).dataset.state).toBe('stops');
    expect(within(cardEl(line)).getByTestId('card-stops').textContent).toContain('the entry it changes is gone');
    await waitFor(() => expect(rec.requests).toHaveLength(1));
    const sent = JSON.stringify(rec.requests[0]!.messages.at(-1));
    expect(sent).toContain('Boat line');
    expect(sent).toContain('the entry it changes is gone');
  });

  it('accept all: in proposal order, skipping a card that would stop the plan and the card waiting on it (60(g))', () => {
    const store = makeStore();
    const a = card(store, 'Account one', [{ path: `accounts[${n}]`, new: account('a1') }]);
    const b = card(store, 'Line', [{ path: `budget[${exampleHousehold().budget.length}]`, new: { id: 'l1', label: 'Line', category: 'travel', amount: 1, frequency: 'yearly' } }]);
    const c = card(store, 'Account with no row', [{ path: `accounts[${n + 1}]`, new: account('a2', 'bonds') }]);
    const d = card(store, 'Account three', [{ path: `accounts[${n + 2}]`, new: account('a3') }]);
    renderQueue(store);
    fireEvent.click(screen.getByRole('button', { name: /Accept all/ }));
    const s = store.getState();
    expect(s.history.filter((x) => x.status === 'committed').map((x) => x.id)).toEqual([a, b]);
    expect(s.pendingCards.map((x) => x.id)).toEqual([c, d]);
    expect(screen.getByTestId('note-waiting').textContent).toBe('Accepted 2; 2 still waiting');
  });

  it('accept all with nothing it can accept still says so (review round 1)', () => {
    const store = makeStore();
    const a = card(store, 'Account with no row', [{ path: `accounts[${n}]`, new: account('a1', 'bonds') }]);
    const b = card(store, 'Account two', [{ path: `accounts[${n + 1}]`, new: account('a2') }]);
    renderQueue(store);
    fireEvent.click(screen.getByRole('button', { name: /Accept all/ }));
    expect(store.getState().pendingCards.map((x) => x.id)).toEqual([a, b]);
    expect(screen.getByTestId('note-waiting').textContent).toBe('Accepted 0; 2 still waiting');
  });

  it('accept all with two helper schedules: the first is written, the second stops instead of stacking, and the cards after it are still accepted (Decision 103)', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const ids: string[] = [];
    for (const bracketTopPct of [24, 22]) ids.push((JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2031, bracketTopPct }, ctx, 'strong')).content) as { cardId: string }).cardId);
    const cash = card(store, 'Cash update', [{ path: `accounts[${n - 1}].balance`, old: exampleHousehold().accounts[n - 1]!.balance, new: 151_000 }]);
    renderQueue(store);
    fireEvent.click(screen.getByRole('button', { name: /Accept all/ }));
    const s = store.getState();
    expect(s.history.filter((x) => x.status === 'committed').map((x) => x.id)).toEqual([ids[0], cash]);
    expect(s.pendingCards.map((x) => x.id)).toEqual([ids[1]]);
    expect(s.plans['plan-a']!.transfers.every((t) => t.generatedBy?.bracketTopPct === 24)).toBe(true);
    expect(cardEl(ids[1]!).dataset.state).toBe('stops');
    expect(screen.getByTestId('note-waiting').textContent).toBe('Accepted 2; 1 still waiting');
  });
});

