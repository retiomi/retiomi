// Issue 78: restating a value the plan already holds makes no card; the open question it answers is answered, entries
// are matched by id, and a card with something new keeps only what changes.
import { describe, expect, it } from 'vitest';
import { executeTool } from '../src/assistant/tools.js';
import { tierBlock } from '../src/assistant/prompt.js';
import { makeStore, toolContext } from './assistant-harness.js';

const q = (input: string) => ({ input, label: input, effectOnNetWorthAtLongevity: -1, effectForMinus10: 1 });
const propose = (store: ReturnType<typeof makeStore>, changes: unknown[]) => executeTool('plan.propose', { title: 'T', quote: 'q', changes }, toolContext(store), 'strong');
const plan = (store: ReturnType<typeof makeStore>) => store.getState().plans['plan-a']!;

describe('a restated value makes no card (issue 78)', () => {
  it('restating a held retirement date: no card, alreadyInPlan, and its open question answered', async () => {
    const store = makeStore();
    const path = 'household.people[0].retirement';
    store.setOpenQuestions('plan-a', [q(path)]);
    const r = await propose(store, [{ path, value: { ...plan(store).household.people[0]!.retirement } }]);
    expect(r.isError, r.content).toBeFalsy();
    expect(JSON.parse(r.content)).toMatchObject({ alreadyInPlan: [path] });
    expect(store.getState().pendingCards).toHaveLength(0);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
  });

  it('a card with one held and one new value keeps only the change', async () => {
    const store = makeStore();
    const i = plan(store).realEstate.findIndex((r) => r.mortgage);
    const m = plan(store).realEstate[i]!.mortgage!;
    const r = await propose(store, [{ path: `realEstate[${i}].mortgage.balance`, value: m.balance }, { path: `realEstate[${i}].mortgage.ratePct`, value: m.ratePct + 1 }]);
    expect(r.isError, r.content).toBeFalsy();
    const card = store.getState().pendingCards[0]!;
    expect(card.changes.map((c) => c.path)).toEqual([`realEstate[${i}].mortgage.ratePct`]);
  });

  it('a whole entry is matched by its id after a pending removal moves it', async () => {
    const store = makeStore();
    const [first, second] = plan(store).budget;
    store.setOpenQuestions('plan-a', [q(`budget.${second!.id}.amount`)]);
    const removal = await propose(store, [{ path: 'budget[0]', remove: true }]);
    expect(removal.isError, removal.content).toBeFalsy();
    expect(first).toBeDefined();
    // the model names the restated entry at the index it holds once the removal is applied
    const same = await propose(store, [{ path: 'budget[0]', value: { ...second! } }]);
    expect(same.isError, same.content).toBeFalsy();
    expect(JSON.parse(same.content)).toHaveProperty('alreadyInPlan');
    expect(store.getState().pendingCards).toHaveLength(1);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
    const changed = await propose(store, [{ path: 'budget[0]', value: { ...second!, amount: second!.amount + 10 } }]);
    expect(changed.isError, changed.content).toBeFalsy();
    expect(store.getState().pendingCards).toHaveLength(2);
  });

  it('a new goal link still makes a card, carrying only the link', async () => {
    const store = makeStore();
    const p = plan(store);
    const goal = (p.goals ?? []).find((g) => !(g.backedBy ?? []).some((b) => b.entity === 'budget' && b.id === p.budget[0]!.id));
    expect(goal, 'the example needs a goal the first budget line does not back').toBeDefined();
    const r = await propose(store, [{ path: 'budget[0].amount', value: p.budget[0]!.amount, servesGoals: [goal!.id] }]);
    expect(r.isError, r.content).toBeFalsy();
    const card = store.getState().pendingCards[0]!;
    expect(card.changes.every((c) => c.path.startsWith('goals'))).toBe(true);
  });

  it('the prompt tells the assistant to say so in one line', () => {
    expect(tierBlock('small')).toContain('when plan.propose answers that the plan already holds it (alreadyInPlan), say so in one line');
  });
});

describe('a refused proposal answers nothing (issue 78, push review)', () => {
  it('a restated value on a card that is refused leaves its open question open', async () => {
    const store = makeStore();
    const path = 'household.people[0].retirement';
    store.setOpenQuestions('plan-a', [q(path)]);
    // the second change is refused when the card is checked whole (an account with no return row), after placement
    const r = await propose(store, [{ path, value: { ...plan(store).household.people[0]!.retirement } }, { path: 'accounts[5]', value: { id: 'extra', label: 'Extra', ownerId: 'person-1', taxTreatment: 'cash', balance: 1, contributions: [] } }]);
    expect(r.isError).toBe(true);
    expect(store.getState().openQuestions[0]!.answered).toBeFalsy();
  });
});

describe('a repeated change on one card answers nothing the plan does not hold (issue 78, review round 1)', () => {
  it('rate 4 twice: one card with one change, and the question stays open after the card is dismissed', async () => {
    const store = makeStore();
    const path = 'realEstate[0].mortgage.ratePct';
    store.setOpenQuestions('plan-a', [q(path)]);
    const r = await propose(store, [{ path, value: 4 }, { path, value: 4 }]);
    expect(r.isError, r.content).toBeFalsy();
    const card = store.getState().pendingCards[0]!;
    expect(card.changes.map((c) => [c.path, c.new])).toEqual([[path, 4]]);
    expect(store.getState().openQuestions[0]!.answered).toBeFalsy();
    store.reject(card.id);
    store.setOpenQuestions('plan-a', [q(path)]);
    expect(store.getState().openQuestions[0]!.answered).toBeFalsy();
  });
});
