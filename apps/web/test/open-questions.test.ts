// Issue 64: a value the household has given is never asked about again. Accepting a card (or a form edit) that sets an
// open question's input answers it; a later sensitivity run does not list it again; and only a value nobody has set is
// called "the current default".
import { describe, expect, it } from 'vitest';
import { makeStore } from './helpers.js';

const q = (input: string, label: string) => ({ input, label, effectOnNetWorthAtLongevity: -500_000, effectForMinus10: 500_000 });
const LONGEVITY = q('household.people[0].longevityAge', 'Person 1 longevity');
const INFLATION = q('assumptions.inflationProfile.ratesPct.general', 'General inflation');

describe('open questions (issue 64)', () => {
  it('accepting a card that sets the input, or the object holding it, answers the question, and a new run keeps it answered', () => {
    const store = makeStore();
    store.setOpenQuestions('plan-a', [LONGEVITY, INFLATION]);
    const person = { ...store.getState().plans['plan-a']!.household.people[0]!, longevityAge: 92 };
    const id = store.propose({ planId: 'plan-a', title: 'Person 1', changes: [store.changeFor('plan-a', 'household.people[0]', 'Person 1', person)], source: { kind: 'assistant', quote: 'q' }, impact: 'low' });
    store.commit(id);
    const answered = () => Object.fromEntries(store.getState().openQuestions.map((x) => [x.input, x.answered]));
    expect(answered()).toEqual({ 'household.people[0].longevityAge': true, 'assumptions.inflationProfile.ratesPct.general': false });
    store.setOpenQuestions('plan-a', [LONGEVITY, INFLATION]);
    expect(store.getState().openQuestions.filter((x) => !x.answered).map((x) => x.input)).toEqual(['assumptions.inflationProfile.ratesPct.general']);
  });
  it('a card touching another path leaves the question open', () => {
    const store = makeStore();
    store.setOpenQuestions('plan-a', [LONGEVITY]);
    store.edit('plan-a', 'x', [store.changeFor('plan-a', 'budget[0].amount', 'amount', 123)]);
    expect(store.getState().openQuestions[0]!.answered).toBe(false);
  });
  it('says "the current default" only for a value nobody has set, and a value the household set is listed answered', () => {
    const store = makeStore();
    store.edit('plan-a', 'x', [store.changeFor('plan-a', 'household.people[0].longevityAge', 'longevity', 93)]);
    store.setOpenQuestions('plan-a', [LONGEVITY, INFLATION]);
    const byInput = Object.fromEntries(store.getState().openQuestions.map((x) => [x.input, x]));
    expect(byInput['assumptions.inflationProfile.ratesPct.general']!.text).toMatch(/still 3\? That is the current default; yes keeps it\./);
    expect(byInput['household.people[0].longevityAge']!.text).toMatch(/still 93\? Yes keeps it\.$/);
    expect(byInput['household.people[0].longevityAge']!.answered).toBe(true);
  });
});
