import { describe, expect, it } from 'vitest';
import { exampleHousehold } from '../src/example/household.js';
import { MemoryStore, parseEnvelope, Vault } from '@planner/storage';
import { CardRefusedError, cardState, createStore, EarlierVersionError, fromStored, initialState, toStored, type PlanStore } from '../src/state/store.js';
import { createResolver } from '@planner/packs';
import { unpricedMarketplaceSegments, US_PATHS, usPlan } from '@planner/engine';
import { fixturePacks } from '../../../packages/engine/test/fixtures/packs.js';
import { executeTool } from '../src/assistant/tools.js';
import { waitsOn } from '../src/state/card-dependencies.js';
import { toolContext } from './assistant-harness.js';
import { planSummary } from '../src/assistant/prompt.js';
import { Session } from '../src/storage/session.js';
import { makeStore } from './helpers.js';

describe('store: propose, commit, reject', () => {
  it('a proposed card writes nothing until commit, then writes and leaves a committed record', () => {
    const store = makeStore();
    const cardId = store.propose({
      planId: 'plan-a',
      title: 'Mortgage balance',
      changes: [store.changeFor('plan-a', 'realEstate[0].mortgage.balance', 'mortgage balance', 350_000)],
      source: { kind: 'assistant', quote: 'we have about 350k left' },
      impact: 'low',
    });
    expect(store.getState().plans['plan-a']!.realEstate[0]!.mortgage!.balance).toBe(400_000);
    expect(store.getState().pendingCards).toHaveLength(1);
    store.commit(cardId);
    expect(store.getState().plans['plan-a']!.realEstate[0]!.mortgage!.balance).toBe(350_000);
    expect(store.getState().pendingCards).toHaveLength(0);
    const record = store.getState().history[0]!;
    expect(record.status).toBe('committed');
    expect(record.changes[0]).toMatchObject({ path: 'realEstate[0].mortgage.balance', old: 400_000, new: 350_000 });
    expect(record.source.quote).toBe('we have about 350k left');
    expect(store.getState().commitsSinceExport).toBe(1);
  });

  it('reject leaves the plan alone and records the rejection', () => {
    const store = makeStore();
    const id = store.propose({ planId: 'plan-a', title: 'x', changes: [store.changeFor('plan-a', 'accounts[0].balance', 'balance', 1)], source: { kind: 'assistant' }, impact: 'high' });
    store.reject(id);
    expect(store.getState().plans['plan-a']!.accounts[0]!.balance).toBe(2_400_000);
    expect(store.getState().history[0]!.status).toBe('rejected');
    expect(store.getState().commitsSinceExport).toBe(0);
  });

  it('a form edit is propose and commit in one step with the same record shape', () => {
    const store = makeStore();
    const id = store.edit('plan-a', 'Edit account', [store.changeFor('plan-a', 'accounts[0].balance', 'balance', 2_500_000)]);
    const record = store.getState().history.find((c) => c.id === id)!;
    expect(record.status).toBe('committed');
    expect(record.source.kind).toBe('form');
    expect(record.changes[0]).toMatchObject({ path: 'accounts[0].balance', old: 2_400_000, new: 2_500_000 });
    expect(store.getState().plans['plan-a']!.accounts[0]!.balance).toBe(2_500_000);
  });

  it('refuses an empty card and an unknown plan', () => {
    const store = makeStore();
    expect(() => store.propose({ planId: 'plan-a', title: 'x', changes: [], source: { kind: 'form' }, impact: 'low' })).toThrow(/at least one change/);
    expect(() => store.propose({ planId: 'nope', title: 'x', changes: [{ path: 'name', label: 'n', old: 1, new: 2 }], source: { kind: 'form' }, impact: 'low' })).toThrow(/no plan "nope"/);
    expect(() => store.commit('missing')).toThrow(/no pending card/);
  });

  it('notifies subscribers once per write', () => {
    const store = makeStore();
    let calls = 0;
    const off = store.subscribe(() => calls++);
    store.edit('plan-a', 'x', [store.changeFor('plan-a', 'name', 'name', 'B')]);
    expect(calls).toBe(2); // propose + commit
    off();
    store.edit('plan-a', 'x', [store.changeFor('plan-a', 'name', 'name', 'C')]);
    expect(calls).toBe(2);
  });
});

describe('store: scenarios', () => {
  it('forkScenario deep-copies with a parentId and leaves the source untouched', () => {
    const store = makeStore();
    const id = store.forkScenario('plan-a', 'Six months in Asia');
    const fork = store.getState().plans[id]!;
    expect(fork.parentId).toBe('plan-a');
    expect(fork.name).toBe('Six months in Asia');
    expect(fork.accounts).toEqual(store.getState().plans['plan-a']!.accounts);
    store.edit(id, 'x', [store.changeFor(id, 'assumptions.forecastMode', 'band', 'pessimistic')]);
    expect(store.getState().plans['plan-a']!.assumptions.forecastMode).toBe('expected');
    expect(store.getState().plans[id]!.assumptions.forecastMode).toBe('pessimistic');
    expect(store.getState().comparisonIds).toEqual(['plan-a', id]);
  });

  it('replacePlan records the top-level keys that changed as one card', () => {
    const store = makeStore();
    const id = store.forkScenario('plan-a', 'Fees');
    const next = { ...store.getState().plans[id]!, accounts: store.getState().plans[id]!.accounts.map((a) => ({ ...a, balance: a.balance * 0.9 })) };
    const cardId = store.replacePlan(id, next, 'Apply lever: fees', { kind: 'lever' });
    const card = store.getState().history.find((c) => c.id === cardId)!;
    expect(card.changes.map((c) => c.path)).toEqual(['accounts']);
    expect(store.getState().plans[id]!.accounts[0]!.balance).toBe(2_160_000);
    expect(store.getState().plans[id]!.id).toBe(id);
  });
});

describe('store: decisions and memory', () => {
  it('a decision becomes a plan Decision and a memory entry; edit and delete go through cards', () => {
    const store = makeStore();
    const { decisionId, cardId } = store.recordDecision({ planId: 'plan-a', kind: 'money', statement: 'We decided not to sell the condo', source: { kind: 'assistant', quote: 'we decided not to sell the condo' } });
    const plan = store.getState().plans['plan-a']!;
    expect(plan.decisions).toHaveLength(1);
    expect(plan.decisions[0]).toMatchObject({ id: decisionId, kind: 'money', statement: 'We decided not to sell the condo', madeOn: '2026-11-02' });
    expect(store.getState().memory[0]).toMatchObject({ kind: 'decision', text: 'We decided not to sell the condo', decisionId });
    expect(store.getState().history.find((c) => c.id === cardId)!.changes[0]!.path).toBe('decisions[0]');

    store.updateDecision('plan-a', decisionId, { statement: 'We keep the condo', rationale: 'rental income' });
    expect(store.getState().plans['plan-a']!.decisions[0]).toMatchObject({ statement: 'We keep the condo', rationale: 'rental income' });
    expect(store.getState().memory[0]!.text).toBe('We keep the condo');

    store.deleteDecision('plan-a', decisionId);
    expect(store.getState().plans['plan-a']!.decisions).toHaveLength(0);
    expect(store.getState().memory).toHaveLength(0);
    expect(store.getState().history.filter((c) => c.status === 'committed')).toHaveLength(3);
  });

  it('an exclusion decision carries the lever id', () => {
    const store = makeStore();
    store.recordDecision({ planId: 'plan-a', kind: 'exclusion', statement: 'Not for us: reverse mortgage', rationale: 'we want to leave the house', leverId: 'housing.reverse-mortgage', source: { kind: 'form' } });
    expect(store.getState().plans['plan-a']!.decisions[0]!.leverId).toBe('housing.reverse-mortgage');
  });

  it('remember keeps preferences and facts outside the plan', () => {
    const store = makeStore();
    store.remember({ kind: 'preference', text: 'Prefers to see figures per month' });
    expect(store.getState().memory[0]).toMatchObject({ kind: 'preference', madeOn: '2026-11-02T10:00:00.000Z' });
  });
});

describe('store: open questions', () => {
  it('phrases the top sensitivities with the current default and keeps answered ones answered', () => {
    const store = makeStore();
    store.setOpenQuestions('plan-a', [
      { input: 'assumptions.inflationProfile.ratesPct.general', label: 'General inflation', effectOnNetWorthAtLongevity: -500_000, effectForMinus10: 480_000 },
      { input: 'household.people[0].longevityAge', label: 'Longevity of person-1', effectOnNetWorthAtLongevity: -200_000, effectForMinus10: 180_000 },
    ]);
    const qs = store.getState().openQuestions;
    expect(qs).toHaveLength(2);
    expect(qs[0]!.text).toContain('general inflation');
    expect(qs[0]!.text).toContain('3');
    expect(qs[0]!.currentValue).toBe('3');
    store.answerQuestion(qs[0]!.id);
    store.setOpenQuestions('plan-a', [
      { input: 'assumptions.inflationProfile.ratesPct.general', label: 'General inflation', effectOnNetWorthAtLongevity: -500_000, effectForMinus10: 480_000 },
    ]);
    expect(store.getState().openQuestions.filter((q) => !q.answered)).toHaveLength(0);
    expect(store.getState().openQuestions.filter((q) => q.answered)).toHaveLength(1);
  });
});

describe('store: stored shape', () => {
  it('round-trips through the stored envelope as version 2 and rejects a household with no active plan', () => {
    const store = makeStore();
    const stored = toStored(store.getState());
    expect(stored.version).toBe(2);
    expect(Object.values(stored.state.plans).every((p) => p.schemaVersion === 2)).toBe(true);
    expect(fromStored(JSON.parse(JSON.stringify(stored)))).toEqual(store.getState());
    expect(() => fromStored({ version: 2, state: { plans: {}, activePlanId: 'x' } })).toThrow(/activePlanId/);
  });

  it('refuses a household in the earlier shape, a version it does not know, and an earlier-shape plan inside a current household', () => {
    const state = JSON.parse(JSON.stringify(makeStore().getState())) as Record<string, unknown>;
    expect(() => fromStored({ version: 1, state })).toThrow(EarlierVersionError);
    expect(() => fromStored({ version: 1, state })).toThrow(/made by an earlier version of the planner and cannot be read/);
    expect(() => fromStored({ version: 3, state })).toThrow(EarlierVersionError);
    expect(() => fromStored({ version: 3, state })).toThrow(/a version of the planner this one does not know and cannot be read/);
    const oldPlan = JSON.parse(JSON.stringify(toStored(makeStore().getState()))) as { state: { plans: Record<string, Record<string, unknown>> } };
    oldPlan.state.plans['plan-a']!['schemaVersion'] = 1;
    expect(() => fromStored(oldPlan)).toThrow(/made by an earlier version/);
  });

  it('refuses a current household whose module section is in a version the module does not know, bytes unchanged', async () => {
    const stored = JSON.parse(JSON.stringify(toStored(makeStore().getState()))) as { state: { plans: Record<string, { modules: { us: { version: number } } }> } };
    stored.state.plans['plan-a']!.modules.us.version = 3;
    expect(() => fromStored(stored)).toThrow(/modules\.us\.version/);
    expect(() => fromStored(stored)).toThrow(/Nothing was changed/);
    const adapter = new MemoryStore();
    await Vault.open(adapter, { iterations: 1000, schemaVersion: 2 }).create('a long passphrase for tests', stored);
    const bytes = await adapter.export();
    const s = new Session({ adapter });
    await s.boot();
    await expect(s.unlock('a long passphrase for tests')).rejects.toThrow(/modules\.us\.version/);
    expect(await adapter.export()).toEqual(bytes);
  });

  it('refuses a current household whose module section fails the module\'s schema, whatever is wrong with it, and repairs nothing', () => {
    type Stored = { state: { plans: Record<string, { modules: Record<string, Record<string, unknown>> }> } };
    const broken = (change: (plan: Stored['state']['plans'][string]) => void): Stored => {
      const stored = JSON.parse(JSON.stringify(toStored(makeStore().getState()))) as Stored;
      change(stored.state.plans['plan-a']!);
      return stored;
    };
    const cases: [string, Stored, RegExp][] = [
      ['a missing list', broken((p) => delete p.modules['us']!['benefits']), /modules\.us: missing field "benefits"/],
      ['an unknown field', broken((p) => ((p.modules['us']!['coverage'] as Record<string, unknown>)['segmentz'] = [])), /modules\.us\.coverage: unknown field "segmentz"/],
      ['no version', broken((p) => delete p.modules['us']!['version']), /modules\.us: missing field "version"/],
      ['no section', broken((p) => delete p.modules['us']), /modules\.us is missing/],
      ['no modules at all', broken((p) => delete (p as Record<string, unknown>)['modules']), /modules\.us is missing/],
    ];
    for (const [name, stored, words] of cases) {
      const before = JSON.stringify(stored);
      expect(() => fromStored(stored), name).toThrow(words);
      expect(() => fromStored(stored), name).toThrow(/Nothing was changed/);
      expect(JSON.stringify(stored), name).toBe(before);
    }
  });

  it('markExported resets the backup counter', () => {
    const store = makeStore();
    store.edit('plan-a', 'x', [store.changeFor('plan-a', 'name', 'name', 'B')]);
    store.markExported();
    expect(store.getState().commitsSinceExport).toBe(0);
    expect(store.getState().lastExportOn).toBe('2026-11-02T10:00:00.000Z');
  });
});

describe('session undo', () => {
  it('restores the plan before a commit, and only while it is the latest change', () => {
    let n = 0;
    const store = createStore(initialState(exampleHousehold()), { now: () => '2026-11-03T10:00:00.000Z', newId: () => `u-${++n}` });
    const planId = store.getState().activePlanId;
    const before = store.getState().plans[planId]!.accounts[0]!.balance;
    const a = store.edit(planId, 'Balance', [store.changeFor(planId, 'accounts[0].balance', 'balance', before + 1000)]);
    expect(store.canUndo(a)).toBe(true);
    const b = store.edit(planId, 'Balance again', [store.changeFor(planId, 'accounts[0].balance', 'balance', before + 2000)]);
    expect(store.canUndo(a)).toBe(false);
    expect(() => store.undo(a)).toThrow(/changed after/);
    store.undo(b);
    expect(store.getState().plans[planId]!.accounts[0]!.balance).toBe(before + 1000);
    expect(store.canUndo(a)).toBe(true);
    store.undo(a);
    expect(store.getState().plans[planId]!.accounts[0]!.balance).toBe(before);
  });
});

// Decision 94: nothing saved before version 2 is converted. A stored household or an export file in the earlier shape
// does not open, the message says why, and the stored bytes are left exactly as they were.
describe('session: a household saved by an earlier version', () => {
  const FAST = { iterations: 1_000 };
  const PASS = 'correct horse battery';
  const session = (adapter: MemoryStore) => new Session({ adapter, vaultOptions: FAST, now: () => '2026-11-16T10:00:00.000Z' });
  /** A record as an earlier release (or a release not yet written) saved it: its own version outside and inside. */
  async function recordOf(version: number): Promise<{ adapter: MemoryStore; bytes: Uint8Array }> {
    const adapter = new MemoryStore();
    const state = JSON.parse(JSON.stringify(initialState(exampleHousehold()))) as unknown;
    await Vault.open<unknown>(adapter, { ...FAST, schemaVersion: version }).create(PASS, { version, state });
    return { adapter, bytes: await adapter.export() };
  }

  it('a new household is saved as version 2, in the envelope and inside it, and opens after a reload', async () => {
    const adapter = new MemoryStore();
    const first = session(adapter);
    await first.boot();
    await first.createNew(PASS, exampleHousehold());
    first.store!.edit('plan-a', 'Rename', [first.store!.changeFor('plan-a', 'name', 'name', 'Renamed')]);
    await first.flushWrites();
    expect(parseEnvelope(await adapter.export()).app.schemaVersion).toBe(2);

    const again = session(adapter);
    await again.boot();
    expect(again.getPhase()).toEqual({ kind: 'landing', hasStored: true });
    await again.unlock(PASS);
    const state = again.currentState()!;
    expect(state.plans['plan-a']!.name).toBe('Renamed');
    expect(state.plans['plan-a']!.schemaVersion).toBe(2);
    expect(toStored(state).version).toBe(2);
  });

  // Healthcare by expense, section H5 (criterion 14): a field a person does not have never reaches the plan in
  // memory, the saved plan or the next prompt, from an imported file or from a pending card accepted after it.
  describe('a file whose person carries a field the plan does not have', () => {
    const EXTRA: Record<string, unknown> = { mood: 'calm', ['health' + 'Profile']: { conditions: ['asthma'] } };
    const gone = (text: string) => !text.includes('calm') && !text.includes('asthma') && !text.includes('mood') && !text.includes('health' + 'Profile');
    /** A current-version file whose plan has the extra fields on a person, and a pending card that writes them again. */
    async function fileWithExtra(): Promise<Uint8Array> {
      const adapter = new MemoryStore();
      const state = JSON.parse(JSON.stringify(initialState(exampleHousehold()))) as { plans: Record<string, { household: { people: Record<string, unknown>[] } }>; pendingCards: unknown[] };
      Object.assign(state.plans['plan-a']!.household.people[0]!, structuredClone(EXTRA));
      const person = { ...state.plans['plan-a']!.household.people[1]!, ...structuredClone(EXTRA), label: 'Renamed by the card' };
      state.pendingCards.push({ id: 'card-old', planId: 'plan-a', title: 'Rename', changes: [{ path: 'household.people[1]', label: 'person', old: state.plans['plan-a']!.household.people[1], new: person }], source: { kind: 'form' }, impact: 'low', status: 'pending', proposedOn: '2026-11-01T10:00:00.000Z' });
      await Vault.open<unknown>(adapter, { ...FAST, schemaVersion: 2 }).create(PASS, { version: 2, state });
      return adapter.export();
    }
    const saved = async (adapter: MemoryStore): Promise<string> => {
      const vault = Vault.open<unknown>(adapter, { ...FAST, schemaVersion: 2 });
      await vault.unlock(PASS);
      return JSON.stringify((vault.get() as { state: { plans: unknown } }).state.plans);
    };

    it('the imported plan does not have it in memory, in what is saved, or in the next prompt', async () => {
      const adapter = new MemoryStore();
      const s = session(adapter);
      await s.boot();
      await s.createNew(PASS, exampleHousehold());
      await s.importFile(await fileWithExtra(), PASS);
      const plan = s.currentState()!.plans['plan-a']!;
      expect(gone(JSON.stringify(plan))).toBe(true);
      expect(gone(planSummary(plan))).toBe(true);
      s.store!.edit('plan-a', 'Rename', [s.store!.changeFor('plan-a', 'name', 'name', 'Renamed')]);
      await s.flushWrites();
      expect(gone(await saved(adapter))).toBe(true);
    });

    it('accepting the pending card that carries it writes the card\'s listed fields and not the field', async () => {
      const adapter = new MemoryStore();
      const s = session(adapter);
      await s.boot();
      await s.createNew(PASS, exampleHousehold());
      await s.importFile(await fileWithExtra(), PASS);
      expect(s.currentState()!.pendingCards.map((c) => c.id)).toEqual(['card-old']);
      s.store!.commit('card-old');
      const plan = s.currentState()!.plans['plan-a']!;
      expect(plan.household.people[1]!.label).toBe('Renamed by the card');
      expect(gone(JSON.stringify(plan))).toBe(true);
      expect(gone(planSummary(plan))).toBe(true);
      await s.flushWrites();
      expect(gone(await saved(adapter))).toBe(true);
    });
  });

  for (const [version, words] of [[1, /made by an earlier version of the planner and cannot be read/], [3, /a version of the planner this one does not know and cannot be read/]] as const) {
    it(`a stored household of version ${version} does not open and its bytes are unchanged`, async () => {
      const { adapter, bytes } = await recordOf(version);
      const s = session(adapter);
      await s.boot();
      await expect(s.unlock(PASS)).rejects.toThrow(words);
      expect(s.store).toBeNull();
      expect(s.getPhase().kind).not.toBe('unlocked');
      await s.flushWrites();
      expect(await adapter.export()).toEqual(bytes);
      // refused every time, and still there for the household's own clear action
      await expect(s.unlock(PASS)).rejects.toThrow(words);
      expect(await adapter.export()).toEqual(bytes);
    });

    it(`an export file of version ${version} is refused and the household already stored is unchanged`, async () => {
      const { bytes: file } = await recordOf(version);
      const adapter = new MemoryStore();
      const s = session(adapter);
      await s.boot();
      await s.createNew(PASS, exampleHousehold());
      await s.flushWrites();
      const before = await adapter.export();
      await expect(s.importFile(file, PASS)).rejects.toThrow(words);
      expect(await adapter.export()).toEqual(before);
      // the open household is still open and still saves
      expect(s.getPhase()).toEqual({ kind: 'unlocked', mode: 'saved' });
    });
  }

  it('only the household\'s own clear action removes an earlier-version record', async () => {
    const { adapter, bytes } = await recordOf(1);
    const s = session(adapter);
    await s.boot();
    await expect(s.unlock(PASS)).rejects.toThrow(EarlierVersionError);
    expect(await adapter.export()).toEqual(bytes);
    await s.clearStored();
    expect(s.getPhase()).toEqual({ kind: 'landing', hasStored: false });
  });
});

describe('store: Accept judges each card (Decision 96, criterion 60)', () => {
  const checks = { resolver: createResolver(fixturePacks()), startYear: 2026 };
  const checkedStore = (plan = exampleHousehold()) => {
    let n = 0;
    return createStore(initialState(plan), { now: () => '2026-11-02T10:00:00.000Z', newId: () => `id-${++n}`, checks: () => checks });
  };
  const propose = (store: PlanStore, title: string, changes: unknown[]) =>
    executeTool('plan.propose', { title, quote: 'q', changes }, toolContext(store), 'strong').then((r) => {
      expect(r.isError, r.content).toBeFalsy();
      return store.getState().pendingCards.at(-1)!;
    });
  const move = (id: string, location: string) => ({ path: 'household.relocations[0]', value: { id, when: { year: 2028, month: 1 }, homeLocationId: location, taxResidence: 'us-ca' } });
  const account = (id: string, returnKey: string) => ({ id, label: id, ownerId: 'person-1', taxTreatment: 'taxable', balance: 1000, returnKey, contributions: [] });
  const planOf = (store: PlanStore) => store.getState().plans['plan-a']!;
  const formEdit = (store: PlanStore, path: string, value: unknown) => store.edit('plan-a', 'Form', [store.changeFor('plan-a', path, path, value)]);

  it('round 4 order: gold waits on both January moves, and is refused once only cheaptown is left', async () => {
    const store = checkedStore();
    const cheap = await propose(store, 'Move to cheaptown', [move('move-0', 'us/ca/cheaptown')]);
    const fremont = await propose(store, 'Move to fremont', [move('move-1', 'us/ca/fremont')]);
    const gold = await propose(store, 'Gold', [{ path: `${US_PATHS.segments}[0].tier`, value: 'gold' }]);
    const state = () => store.getState();
    expect(cardState(state(), gold.id, checks)).toMatchObject({ kind: 'waiting', on: [{ id: cheap.id }, { id: fremont.id }] });
    expect(waitsOn(state().pendingCards, gold.id).map((c) => c.id)).toEqual([cheap.id, fremont.id]);
    expect(waitsOn(state().pendingCards, fremont.id).map((c) => c.id)).toEqual([cheap.id]);

    // the only allowed order leaves a plan that runs
    const ordered = checkedStore();
    const ids = [await propose(ordered, 'a', [move('move-0', 'us/ca/cheaptown')]), await propose(ordered, 'b', [move('move-1', 'us/ca/fremont')]), await propose(ordered, 'c', [{ path: `${US_PATHS.segments}[0].tier`, value: 'gold' }])].map((c) => c.id);
    for (const id of ids) ordered.commit(id);
    expect(unpricedMarketplaceSegments(ordered.getState().plans['plan-a']!, checks)).toEqual([]);

    // fremont dismissed, cheaptown accepted: gold would stop the plan, and commit refuses it with that reason
    store.reject(fremont.id);
    store.commit(cheap.id);
    const judged = cardState(state(), gold.id, checks);
    expect(judged.kind).toBe('stops');
    expect(judged.kind === 'stops' && judged.reason).toMatch(/gold for person-1 in us\/ca\/cheaptown/);
    expect(() => store.commit(gold.id)).toThrow(/gold for person-1 in us\/ca\/cheaptown/);
  });

  it('commit refuses a waiting card and a card that would stop the plan, and a refusal changes nothing', async () => {
    const store = checkedStore();
    const first = await propose(store, 'Accounts: brokerage two', [{ path: 'accounts[5]', value: account('b2', 'equity') }]);
    const second = await propose(store, 'Accounts: cash two', [{ path: 'accounts[6]', value: account('c2', 'cash') }]);
    const before = JSON.stringify(store.getState());
    expect(() => store.commit(second.id)).toThrow(CardRefusedError);
    expect(() => store.commit(second.id)).toThrow(/waits for "Accounts: brokerage two"/);
    expect(JSON.stringify(store.getState())).toBe(before);

    // a form removes the cash row; the cash account card would now stop the plan
    store.reject(first.id);
    formEdit(store, 'assumptions.returnProfile.perAccount.cash', undefined);
    const mid = JSON.stringify(store.getState());
    expect(() => store.commit(second.id)).toThrow(/the plan would not run/);
    expect(JSON.stringify(store.getState())).toBe(mid);
    expect(store.getState().pendingCards.map((c) => c.id)).toContain(second.id);
  });

  it('entry placement: a change never lands on the wrong entry (60(l))', async () => {
    // a line serving a pending goal: the goal dismissed, the line is refused and no goal is made
    const store = checkedStore();
    const n = exampleHousehold().goals!.length;
    const goal = await propose(store, 'Goal', [{ path: `goals[${n}]`, value: { id: 'goal-boat', statement: 'A boat', kind: 'other', priority: 'want', setOn: '2026-11-21' } }]);
    const line = await propose(store, 'Boat line', [{ path: `budget[${exampleHousehold().budget.length}]`, value: { id: 'boat', label: 'Boat', category: 'other', amount: 1000, frequency: 'yearly' }, servesGoals: ['goal-boat'] }]);
    store.reject(goal.id);
    expect(cardState(store.getState(), line.id, checks)).toEqual({ kind: 'stops', reason: 'the entry it changes is gone' });
    expect(() => store.commit(line.id)).toThrow(/the entry it changes is gone/);
    expect(planOf(store).goals!.some((g) => g.id === 'goal-boat')).toBe(false);

    // a form replaces accounts[0]: the pending balance change for the old first account is refused
    const s2 = checkedStore();
    const bal = await propose(s2, 'Balance', [{ path: 'accounts[0].balance', value: 1 }]);
    expect(bal.changes[0]!.entryId).toBe('brokerage');
    s2.replacePlan('plan-a', { ...planOf(s2), accounts: [account('other', 'equity') as never, ...planOf(s2).accounts.slice(1)] }, 'Form', { kind: 'form' });
    expect(() => s2.commit(bal.id)).toThrow(/the entry it changes is gone/);
    expect(planOf(s2).accounts[0]!.balance).toBe(1000);

    // a tier change to segment 0 lands while the segments are unchanged, and is refused after a form removes it
    const s3 = checkedStore();
    const tier = await propose(s3, 'Bronze', [{ path: `${US_PATHS.segments}[0].tier`, value: 'bronze' }]);
    expect(tier.changes[0]!.listBefore).toBeDefined();
    const s4 = checkedStore();
    const tier4 = await propose(s4, 'Bronze', [{ path: `${US_PATHS.segments}[0].tier`, value: 'bronze' }]);
    s3.commit(tier.id);
    expect(usPlan(planOf(s3)).coverage.segments[0]!.tier).toBe('bronze');
    formEdit(s4, US_PATHS.segments, usPlan(planOf(s4)).coverage.segments.slice(1));
    expect(() => s4.commit(tier4.id)).toThrow(/the list changed; propose it again/);
  });

  it('stored card without ids: a change with no entryId or listBefore is placed by index as before', () => {
    const store = checkedStore();
    const id = store.propose({ planId: 'plan-a', title: 'Old card', changes: [{ path: 'accounts[1].balance', label: 'balance', old: 900_000, new: 200 }], source: { kind: 'assistant' }, impact: 'low' });
    store.commit(id);
    expect(planOf(store).accounts[1]!.balance).toBe(200);
  });

  it('flag after edit: a form edit after a card was proposed changes its state before any click', async () => {
    const store = checkedStore();
    const gold = await propose(store, 'Gold', [{ path: `${US_PATHS.segments}[0].tier`, value: 'gold' }]);
    expect(cardState(store.getState(), gold.id, checks)).toEqual({ kind: 'ready' });
    formEdit(store, 'household.homeLocationId', 'us/ca/cheaptown');
    const judged = cardState(store.getState(), gold.id, checks);
    expect(judged.kind).toBe('stops');
    expect(judged.kind === 'stops' && judged.reason).toMatch(/gold for person-1 in us\/ca\/cheaptown/);
  });

  it('a strategy naming a person, then a change to that person id: the change waits, is refused after the strategy, and is ready once the strategy is dismissed (60(j))', () => {
    const make = () => {
      const store = checkedStore();
      const strategy = store.propose({ planId: 'plan-a', title: 'Strategy', changes: [{ path: 'strategy', label: 'strategy', old: undefined, new: { spending: [{ id: 's1', start: { kind: 'retirement', personId: 'person-2' }, policy: { kind: 'budget' } }] } }], source: { kind: 'assistant' }, impact: 'low' });
      const rename = store.propose({ planId: 'plan-a', title: 'Rename', changes: [{ path: 'household.people[1].id', label: 'id', old: 'person-2', new: 'person-9', entryId: 'person-2' }], source: { kind: 'assistant' }, impact: 'low' });
      return { store, strategy, rename };
    };
    const a = make();
    expect(cardState(a.store.getState(), a.rename, checks).kind).toBe('waiting');
    a.store.commit(a.strategy);
    const judged = cardState(a.store.getState(), a.rename, checks);
    expect(judged).toMatchObject({ kind: 'stops', reason: expect.stringMatching(/strategy would not be sound/) });
    expect(() => a.store.commit(a.rename)).toThrow(CardRefusedError);
    const b = make();
    b.store.reject(b.strategy);
    expect(cardState(b.store.getState(), b.rename, checks).kind).not.toBe('waiting');
  });

  it('a lever applied by the household commits at once, even with an assistant card pending on the same area', async () => {
    const store = checkedStore();
    await propose(store, 'Accounts: brokerage two', [{ path: 'accounts[5]', value: account('b2', 'equity') }]);
    const next = { ...planOf(store), accounts: planOf(store).accounts.map((a, i) => (i === 0 ? { ...a, balance: 5 } : a)) };
    store.replacePlan('plan-a', next, 'Lever: spend less', { kind: 'lever' });
    expect(planOf(store).accounts[0]!.balance).toBe(5);
  });

  it('review rounds 1 and 2: a card that removes an entry and then names a later one by index is refused; a removal then a new entry at the end lands at the end', async () => {
    const store = checkedStore();
    const original = planOf(store).accounts.map((a) => a.id);
    const r = await executeTool('plan.propose', { title: 'Remove and change', quote: 'q', changes: [{ path: 'accounts[0]', remove: true }, { path: 'accounts[1].balance', value: 777 }] }, toolContext(store), 'strong');
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/already removes an entry from accounts/);
    const added = { ...account('review-new', 'equity') };
    const c = await propose(store, 'Replace first account', [{ path: 'accounts[0]', remove: true }, { path: `accounts[${original.length}]`, value: added }]);
    expect(c.changes[1]!.entryId).toBeUndefined();
    store.commit(c.id);
    expect(planOf(store).accounts.map((a) => a.id)).toEqual([...original.slice(1), 'review-new']);
  });

  it('review round 2: removing coverage segment 0 and changing segment 1 on one card is refused', async () => {
    const store = checkedStore();
    const r = await executeTool('plan.propose', { title: 'Coverage', quote: 'q', changes: [{ path: `${US_PATHS.segments}[0]`, remove: true }, { path: `${US_PATHS.segments}[1].oopOverrideAnnual`, value: 2_000 }] }, toolContext(store), 'strong');
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/already removes an entry/);
  });

  it('review round 2: a goal link names the entry its change wrote, even when a later change on the card removes an earlier entry', async () => {
    const plan = exampleHousehold();
    plan.goals = [{ id: 'review-goal', statement: 'Lifestyle', kind: 'lifestyle', priority: 'want', setOn: '2026-11-21' }];
    const target = plan.budget[1]!;
    const store = checkedStore(plan);
    const c = await propose(store, 'Adjust spending', [{ path: 'budget[1].amount', value: 123, servesGoals: ['review-goal'] }, { path: 'budget[0]', remove: true }]);
    store.commit(c.id);
    const after = planOf(store);
    expect(after.budget.find((b) => b.id === target.id)!.amount).toBe(123);
    expect(after.goals![0]!.backedBy).toEqual([{ entity: 'budget', id: target.id }]);
  });

  it('review round 1: a new entry without an id never overwrites one a form added since', async () => {
    const store = checkedStore();
    const n = usPlan(planOf(store)).coverage.segments.length;
    const seg = { personId: 'person-1', fromAge: 100, toAge: 110, coverage: 'employer', employerPremiumMonthly: 100 };
    const c = await propose(store, 'Segment', [{ path: `${US_PATHS.segments}[${n}]`, value: seg }]);
    const other = { ...seg, personId: 'person-2', employerPremiumMonthly: 999 };
    formEdit(store, `${US_PATHS.segments}[${n}]`, other);
    expect(() => store.commit(c.id)).toThrow(/the list changed; propose it again/);
    expect(usPlan(planOf(store)).coverage.segments[n]).toEqual(other);
  });

  it('review round 1: an income whose owner was on a dismissed card would stop the plan', async () => {
    const store = checkedStore();
    const people = planOf(store).household.people;
    const person = await propose(store, 'Third person', [{ path: `household.people[${people.length}]`, value: { ...people[0]!, id: 'p3', label: 'Third' } }]);
    const income = await propose(store, 'Pension', [{ path: `income[${planOf(store).income.length}]`, value: { id: 'p3-income', label: 'Pension', ownerId: 'p3', kind: 'pension', amountPerYear: 1000, from: { year: 2028, month: 1 } } }]);
    store.reject(person.id);
    expect(() => store.commit(income.id)).toThrow(/ownerId "p3" is not a person in the household/);
  });

  it('review round 3: a statement card for an existing line records its entry, so a form replacing that line refuses it', () => {
    const store = checkedStore();
    const b = planOf(store).budget[0]!;
    const id = store.propose({ planId: 'plan-a', title: 'Import', changes: [{ path: 'budget[0].amount', label: 'amount', old: b.amount, new: 123 }], source: { kind: 'estimator', quote: 'q' }, impact: 'low' });
    expect(store.getState().pendingCards[0]!.changes[0]!.entryId).toBe(b.id);
    formEdit(store, 'budget[0]', { ...b, id: 'replacement', amount: 999 });
    expect(() => store.commit(id)).toThrow(/the entry it changes is gone/);
    expect(planOf(store).budget[0]!.amount).toBe(999);
  });


  it('review round 4: a whole existing account named at its old index after a pending removal updates it, never adds a copy', async () => {
    const store = checkedStore();
    const original = { ...planOf(store).accounts[1]!, balance: 321 };
    const a = await propose(store, 'Remove first', [{ path: 'accounts[0]', remove: true }]);
    const b = await propose(store, 'Update second', [{ path: 'accounts[1]', value: original }]);
    store.commit(a.id);
    store.commit(b.id);
    const matching = planOf(store).accounts.filter((x) => x.id === original.id);
    expect(matching).toHaveLength(1);
    expect(matching[0]!.balance).toBe(321);
  });


  it('review rounds 3 to 5: a goal link names the entry its change wrote; a later change removing or renaming that entry is refused, and renaming first links the new id', async () => {
    const plan = exampleHousehold();
    plan.goals = [{ id: 'review-goal', statement: 'Lifestyle', kind: 'lifestyle', priority: 'want', setOn: '2026-11-21' }];
    const store = checkedStore(plan);
    const p = planOf(store);
    const target = p.budget[1]!.id;
    const serve = { path: 'budget[1].amount', value: 123, servesGoals: ['review-goal'] };
    const refused = [
      [{ path: 'budget[1].id', value: 'renamed-budget' }],
      [{ path: 'budget.1.id', value: 'renamed-budget' }],
      [{ path: 'budget[1]', remove: true }],
      [{ path: 'budget', value: p.budget.map((b, i) => (i === 1 ? { ...b, id: 'renamed-budget' } : b)) }],
    ];
    for (const tail of refused) {
      const r = await executeTool('plan.propose', { title: 'Linked', quote: 'q', changes: [serve, ...tail] }, toolContext(store), 'strong');
      expect(r.isError, JSON.stringify(tail)).toBe(true);
      expect(r.content).toMatch(/removes or renames the entry this change links to a goal/);
    }
    // a reorder, then a rename of the other entry: the link still names the entry the change wrote
    const reorder = await propose(store, 'Reorder', [serve, { path: 'budget', value: [p.budget[1], p.budget[0], ...p.budget.slice(2)] }, { path: 'budget[1].id', value: 'renamed-other' }]);
    store.commit(reorder.id);
    expect(planOf(store).goals![0]!.backedBy).toEqual([{ entity: 'budget', id: target }]);
    const fresh = checkedStore(structuredClone(plan));
    const c = await propose(fresh, 'Rename then serve', [{ path: 'budget[1].id', value: 'renamed-budget' }, serve]);
    fresh.commit(c.id);
    expect(planOf(fresh).goals![0]!.backedBy).toEqual([{ entity: 'budget', id: 'renamed-budget' }]);
  });

  it('review round 6: a goal link is kept after an earlier same-card reorder of the goals, or a clearing of its links', async () => {
    for (const first of ['reorder', 'clear'] as const) {
      const plan = exampleHousehold();
      const link = { entity: 'budget' as const, id: plan.budget[0]!.id };
      const g = { id: 'g1', statement: 'Lifestyle', kind: 'lifestyle' as const, priority: 'want' as const, setOn: '2026-11-21' };
      plan.goals = first === 'reorder' ? [g, { ...g, id: 'g2', backedBy: [link] }] : [{ ...g, backedBy: [link] }];
      const store = checkedStore(plan);
      const lead = first === 'reorder' ? { path: 'goals', value: [plan.goals[1], plan.goals[0]] } : { path: 'goals[0].backedBy', value: [] };
      const c = await propose(store, 'Boundary', [lead, { path: 'budget[0].amount', value: 123, servesGoals: ['g1'] }]);
      store.commit(c.id);
      expect(planOf(store).goals!.find((x) => x.id === 'g1')!.backedBy, first).toEqual([link]);
    }
  });

  it('review round 7: an income given by age can serve a goal before the repair derives its dates', async () => {
    const store = checkedStore();
    const p = planOf(store);
    const goal = p.goals![0]!.id;
    const value = { id: 'age-pension', label: 'Pension', ownerId: 'person-1', kind: 'pension', amountPerMonth: 300, amountBasis: 'month', fromAge: 59.5, startBasis: 'age' };
    const c = await propose(store, 'Pension', [{ path: `income[${p.income.length}]`, value, servesGoals: [goal] }]);
    store.commit(c.id);
    expect(planOf(store).goals!.find((g) => g.id === goal)!.backedBy).toContainEqual({ entity: 'income', id: 'age-pension' });
  });
});

