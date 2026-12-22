// Issue 64: a question about a value the household has set, by a card or a form edit, is answered and stays answered.
// The engine names its inputs in its own form (people[*], an id for an index, budget groups, a mean without its band),
// and entries move; these carry the reproducers from the PR #68 reviews that fall in this scope.
import { describe, expect, it } from 'vitest';
import { CARE_COST_LEVER, sensitivity, sensitivityCandidates, US_PATHS } from '@planner/engine';
import { fixturePacks } from '../../../packages/engine/test/fixtures/packs.js';
import { inputPaths } from '../src/state/store.js';
import { executeTool } from '../src/assistant/tools.js';
import { makeStore, toolContext } from './assistant-harness.js';

describe('a set value answers its question (issue 64)', () => {
  const L = 'household.people[0].longevityAge';
  const q = (input: string) => ({ input, label: input, effectOnNetWorthAtLongevity: -1, effectForMinus10: 1 });
  const propose = (store: ReturnType<typeof makeStore>, changes: unknown[]) => executeTool('plan.propose', { title: 'T', quote: 'q', changes }, toolContext(store), 'strong');
  it('another spelling of a path answers the same question on Accept (review round 1)', async () => {
    const store = makeStore();
    store.setOpenQuestions('plan-a', [q(L)]);
    const r = await propose(store, [{ path: 'household.people.0.longevityAge', value: 94 }]);
    expect(r.isError, r.content).toBeFalsy();
    store.commit(store.getState().pendingCards[0]!.id);
    store.setOpenQuestions('plan-a', [q(L)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
  });
  it('a card answers the engine\'s own sensitivity question, named with a wildcard, across a rerun (review round 2)', async () => {
    const store = makeStore();
    const packs = fixturePacks();
    const rows = () => sensitivity(store.getState().plans['plan-a']!, packs, { band: 'expected', startYear: 2026 });
    store.setOpenQuestions('plan-a', rows());
    expect(store.getState().openQuestions.some((x) => x.input === 'household.people[*].longevityAge')).toBe(true);
    await propose(store, [{ path: 'household.people[0].longevityAge', value: 94 }, { path: 'household.people[1].longevityAge', value: 94 }]);
    store.commit(store.getState().pendingCards[0]!.id);
    store.setOpenQuestions('plan-a', rows());
    expect(store.getState().openQuestions.find((x) => x.input === 'household.people[*].longevityAge')?.answered).toBe(true);
  });
  it('resolves every form of sensitivity input to the plan paths it stands for (review round 2)', () => {
    const plan = makeStore().getState().plans['plan-a']!;
    expect(inputPaths(plan, 'household.people[*].longevityAge')).toEqual(['household.people[0].longevityAge', 'household.people[1].longevityAge']);
    expect(inputPaths(plan, 'realEstate.home.value')).toEqual(['realEstate[0].value']);
    const w = plan.income.findIndex((s) => s.id === 'work-1');
    expect(inputPaths(plan, 'income.work-1.amountPerYear')).toEqual([`income[${w}].amountPerYear`, `income[${w}].amountPerMonth`, `income[${w}].amountBasis`]);
    const essential = plan.budget.map((b, i) => (b.essential ? `budget[${i}].amount` : null)).filter((x) => x !== null);
    expect(inputPaths(plan, 'budget[essential].amount')).toEqual(essential);
    expect(inputPaths(plan, 'assumptions.inflationProfile.ratesPct.general')).toEqual(['assumptions.inflationProfile.ratesPct.general']);
  });
  it('a return-mean edit answers the engine\'s question, which names the mean without its band (review round 3)', async () => {
    const store = makeStore();
    const input = 'assumptions.returnProfile.perAccount.equity.nominalMeanPct';
    store.setOpenQuestions('plan-a', [q(input)]);
    const r = await propose(store, [{ path: 'assumptions.returnProfile.perAccount.equity.expected.nominalMeanPct', value: 6 }]);
    expect(r.isError, r.content).toBeFalsy();
    store.commit(store.getState().pendingCards[0]!.id);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
    store.setOpenQuestions('plan-a', [q(input)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
  });
  it('removing the first income does not answer a question about the second (review round 3)', async () => {
    const store = makeStore();
    const p = store.getState().plans['plan-a']!;
    const input = `income.${p.income[1]!.id}.amountPerYear`;
    store.setOpenQuestions('plan-a', [q(input)]);
    await propose(store, [{ path: 'income[0]', remove: true }]);
    store.commit(store.getState().pendingCards[0]!.id);
    expect(store.getState().openQuestions[0]!.answered).toBe(false);
    store.setOpenQuestions('plan-a', [q(input)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(false);
  });
  it('a change to an entry answers its question after the entry moves (review round 3)', async () => {
    const store = makeStore();
    const p = store.getState().plans['plan-a']!;
    const id = p.income[1]!.id;
    const input = `income.${id}.amountPerYear`;
    await propose(store, [{ path: 'income[1].amountPerYear', value: 100_000 }]);
    store.commit(store.getState().pendingCards[0]!.id);
    await propose(store, [{ path: 'income[0]', remove: true }]);
    store.commit(store.getState().pendingCards[0]!.id);
    store.setOpenQuestions('plan-a', [q(input)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
  });
  it('a form removal of the first income leaves the second income\'s question open (review round 4)', () => {
    const store = makeStore();
    const input = `income.${store.getState().plans['plan-a']!.income[1]!.id}.amountPerYear`;
    store.setOpenQuestions('plan-a', [q(input)]);
    store.edit('plan-a', 'remove first', [store.changeFor('plan-a', 'income[0]', 'income', undefined)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(false);
    store.setOpenQuestions('plan-a', [q(input)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(false);
  });
  it('an accepted new income is tracked where it lands after a form append moved it (review round 4)', async () => {
    const store = makeStore();
    const p = store.getState().plans['plan-a']!;
    const n = p.income.length;
    const entry = { ...p.income[0]!, id: 'new-income', label: 'New income', amountPerYear: 12_345 };
    await propose(store, [{ path: `income[${n}]`, value: entry }]);
    const card = store.getState().pendingCards[0]!.id;
    store.edit('plan-a', 'another income', [store.changeFor('plan-a', `income[${n}]`, 'income', { ...entry, id: 'other-income' })]);
    store.commit(card);
    expect(store.getState().plans['plan-a']!.income[n + 1]!.id).toBe('new-income');
    store.setOpenQuestions('plan-a', [q('income.new-income.amountPerYear')]);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
  });
  it('an income given as a monthly amount answers the yearly question (review round 5)', async () => {
    const store = makeStore();
    const p = store.getState().plans['plan-a']!;
    const i = 1;
    const input = `income.${p.income[i]!.id}.amountPerYear`;
    expect(inputPaths(p, input)).toEqual([`income[${i}].amountPerYear`, `income[${i}].amountPerMonth`, `income[${i}].amountBasis`]);
    store.setOpenQuestions('plan-a', [q(input)]);
    const r = await propose(store, [{ path: `income[${i}].amountBasis`, value: 'month' }, { path: `income[${i}].amountPerMonth`, value: 2_000 }]);
    expect(r.isError, r.content).toBeFalsy();
    store.commit(store.getState().pendingCards[0]!.id);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
    store.setOpenQuestions('plan-a', [q(input)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
  });
  it('removing a coverage segment answers no question about the segments that shift into its place (review round 1)', () => {
    const store = makeStore();
    const input = sensitivityCandidates(store.getState().plans['plan-a']!, fixturePacks()).find((c) => c.input === CARE_COST_LEVER)!.input;
    const path = input.replace('[*].oopOverrideAnnual', '[0]');
    store.edit('plan-a', 'Remove coverage segment', [store.changeFor('plan-a', path, 'segment', undefined)]);
    store.setOpenQuestions('plan-a', [q(input)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(false);
    const fresh = makeStore();
    fresh.edit('plan-a', 'care cost', [fresh.changeFor('plan-a', input.replace('[*]', '[0]'), 'care cost', 2_000)]);
    fresh.edit('plan-a', 'Remove coverage segment', [fresh.changeFor('plan-a', path, 'segment', undefined)]);
    fresh.setOpenQuestions('plan-a', [q(input)]);
    expect(fresh.getState().openQuestions[0]!.answered).toBe(false);
  });
  it('an edit to a row\'s usual care cost answers the care cost question, and an edit to another field of the row does not (healthcare by expense, criterion 13)', () => {
    expect(CARE_COST_LEVER).toBe('modules.us.coverage.segments[*].oopOverrideAnnual');
    const store = makeStore();
    store.setOpenQuestions('plan-a', [q(CARE_COST_LEVER)]);
    expect(store.getState().openQuestions[0]!.answered).toBeFalsy();
    store.edit('plan-a', 'tier', [store.changeFor('plan-a', 'modules.us.coverage.segments[0].tier', 'tier', 'gold')]);
    store.setOpenQuestions('plan-a', [q(CARE_COST_LEVER)]);
    expect(store.getState().openQuestions[0]!.answered).toBeFalsy();
    store.edit('plan-a', 'care cost', [store.changeFor('plan-a', 'modules.us.coverage.segments[0].oopOverrideAnnual', 'care cost', 2_000)]);
    store.setOpenQuestions('plan-a', [q(CARE_COST_LEVER)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
  });
  it('a question listed before the value was set is reworded with the value, never "the current default" (review round 1)', () => {
    const store = makeStore();
    const input = 'assumptions.inflationProfile.ratesPct.general';
    store.setOpenQuestions('plan-a', [q(input)]);
    store.edit('plan-a', 'inflation', [store.changeFor('plan-a', input, 'inflation', 4)]);
    store.setOpenQuestions('plan-a', [q(input)]);
    const question = store.getState().openQuestions[0]!;
    expect(question.answered).toBe(true);
    expect(question.text).not.toContain('current default');
    expect(question.text).toContain('still 4?');
  });
  it('a dotted path into a removed segment is no evidence, and an edit then removal on one card answers nothing (review round 2)', () => {
    const input = CARE_COST_LEVER;
    const s1 = makeStore();
    s1.edit('plan-a', 'care cost', [s1.changeFor('plan-a', `${US_PATHS.segments}.0.oopOverrideAnnual`, 'care cost', 2_000)]);
    s1.edit('plan-a', 'remove', [s1.changeFor('plan-a', `${US_PATHS.segments}[0]`, 'segment', undefined)]);
    s1.setOpenQuestions('plan-a', [q(input)]);
    expect(s1.getState().openQuestions[0]!.answered).toBe(false);
    const s2 = makeStore();
    s2.setOpenQuestions('plan-a', [q(input)]);
    s2.edit('plan-a', 'edit then remove', [s2.changeFor('plan-a', `${US_PATHS.segments}[0].oopOverrideAnnual`, 'care cost', 2_000), s2.changeFor('plan-a', `${US_PATHS.segments}[0]`, 'segment', undefined)]);
    expect(s2.getState().openQuestions[0]!.answered).toBe(false);
    s2.setOpenQuestions('plan-a', [q(input)]);
    expect(s2.getState().openQuestions[0]!.answered).toBe(false);
  });
});

