// The cards eval scorer (evals/cards/score.ts): every matcher, forbid, newItem, any-index paths, same-card groups,
// hand-typed dollar detection, a passing and a failing fixture, and one case run end to end through the real loop
// with the fake provider so the eval's plumbing is proven without a key.
import { describe, expect, it } from 'vitest';
import type { Plan } from '@planner/engine';
import { recorded } from '../e2e/fixtures/assistant/fake-provider.js';
import { applyCards, dollarFigures, handTypedDollars, matchValue, scoreCase, type CardsCase, type CardsSuite, type ScoredCard } from '../evals/cards/score.js';
import rawCases from '../evals/cards/cases.json' with { type: 'json' };
import { runTurn } from '../src/assistant/loop.js';
import { exampleHousehold } from '../src/example/household.js';
import { loopDeps, makeStore, scriptedFetch } from './assistant-harness.js';

const suite = rawCases as unknown as CardsSuite;

function card(title: string, changes: { path: string; old?: unknown; new: unknown }[]): ScoredCard {
  return { title, planId: 'plan-a', changes: changes.map((c) => ({ path: c.path, old: c.old, new: c.new })) };
}

function score(c: Partial<CardsCase> & { expect: CardsCase['expect'] }, cards: ScoredCard[], reply = 'Done.', answered: string[] = []) {
  const full: CardsCase = { id: 't', message: c.message ?? 'hello', ...c };
  return scoreCase(full, { plan: exampleHousehold(), cards, reply, message: full.message, answeredQuestions: answered });
}

describe('matchValue', () => {
  it('exact: primitives and whole objects by deep equality', () => {
    expect(matchValue(3, 3, 'p')).toBeNull();
    expect(matchValue('us-nv', 'us-nv', 'p')).toBeNull();
    expect(matchValue(true, true, 'p')).toBeNull();
    expect(matchValue(null, null, 'p')).toBeNull();
    expect(matchValue({ year: 2029, month: 6 }, { year: 2029, month: 6 }, 'p')).toBeNull();
    expect(matchValue(3, 2.75, 'p')).toBe('p: expected 3 but found 2.75');
    expect(matchValue(3, undefined, 'p')).toBe('p: expected 3 but found nothing');
    expect(matchValue('a', 'A', 'p')).toMatch(/expected "a" but found "A"/);
  });

  it('approx: a number within the tolerance', () => {
    expect(matchValue({ approx: 180_000, tolerance: 5_000 }, 183_000, 'p')).toBeNull();
    expect(matchValue({ approx: 180_000, tolerance: 5_000 }, 190_000, 'p')).toBe('p: expected 180000 give or take 5000 but found 190000');
    expect(matchValue({ approx: 180_000, tolerance: 5_000 }, '180000', 'p')).toMatch(/expected a number near 180000 but found "180000"/);
  });

  it('oneOf: any of the inner matchers', () => {
    expect(matchValue({ oneOf: ['rental', 'passive'] }, 'passive', 'p')).toBeNull();
    expect(matchValue({ oneOf: [1, { approx: 10, tolerance: 1 }] }, 10.5, 'p')).toBeNull();
    expect(matchValue({ oneOf: ['rental', 'passive'] }, 'work', 'p')).toBe('p: expected one of "rental", "passive" but found "work"');
  });

  it('yearMonth: an object with year and month, the month optional, never a bare number', () => {
    expect(matchValue({ yearMonth: { year: 1968, month: 1 } }, { year: 1968, month: 1 }, 'p')).toBeNull();
    expect(matchValue({ yearMonth: { year: 2032 }, monthAny: true }, { year: 2032, month: 7 }, 'p')).toBeNull();
    expect(matchValue({ yearMonth: { year: 1968, month: 1 } }, { year: 1968, month: 5 }, 'p')).toBe('p: expected month 1 but found 5');
    expect(matchValue({ yearMonth: { year: 1968, month: 1 } }, { year: 1967, month: 1 }, 'p')).toBe('p: expected year 1968 but found 1967');
    expect(matchValue({ yearMonth: { year: 1968, month: 1 } }, 1968, 'p')).toBe('p: expected a year-month { year 1968, month 1 } but found 1968');
    expect(matchValue({ yearMonth: { year: 1968 }, monthAny: true }, { year: 1968 }, 'p')).toBe('p: expected a year-month { year 1968, any month } but found {"year":1968}');
    expect(matchValue({ yearMonth: { year: 1968 }, monthAny: true }, { year: 1968, month: 13 }, 'p')).toBe('p: month 13 is not 1 to 12');
  });

  it('contains: a string holding the text, case-insensitive', () => {
    expect(matchValue({ contains: 'portugal' }, 'Two months a year in Portugal', 'p')).toBeNull();
    expect(matchValue({ contains: 'deposit' }, 'Help with a house', 'p')).toBe('p: expected text containing "deposit" but found "Help with a house"');
    expect(matchValue({ contains: 'deposit' }, 42, 'p')).toMatch(/but found 42/);
  });

  it('newItem below the top of an expectation is refused', () => {
    expect(matchValue({ newItem: { a: 1 } }, { a: 1 }, 'p')).toMatch(/only valid at the top/);
  });
});

describe('scoreCase: expectations against the proposed plan', () => {
  it('debts the example leaves out: a new debt matches debts[i], an empty list matches debts, a budget line is forbidden (Decision 75)', () => {
    const debt = { id: 'debt-card', label: 'Credit card', kind: 'creditCard', balance: 8000, ratePct: 22, paymentMonthly: 300 };
    const newDebt = suite.cases.find((c) => c.id === 'debt-credit-card')!;
    expect(score(newDebt, [card('Card', [{ path: 'debts[0]', new: debt }])]).pass).toBe(true);
    expect(score(newDebt, [card('Card', [{ path: 'debts[0]', new: debt }, { path: 'budget[8]', new: { label: 'Card payment' } }])]).pass).toBe(false);
    const none = suite.cases.find((c) => c.id === 'debt-none-besides-mortgage')!;
    expect(score(none, [card('No debts', [{ path: 'debts', new: [] }])]).pass).toBe(true);
    expect(score(none, [card('Nothing', [{ path: 'realEstate[0].mortgage', new: undefined }])]).pass).toBe(false);
  });

  it('passes when a card holds the exact value and fails naming the path, expected and found', () => {
    const ok = score({ expect: [{ path: 'accounts[0].balance', value: 2_600_000 }] }, [card('Brokerage', [{ path: 'accounts[0].balance', old: 2_400_000, new: 2_600_000 }])]);
    expect(ok).toEqual({ pass: true, failures: [] });
    const bad = score({ expect: [{ path: 'accounts[0].balance', value: 2_600_000 }] }, [card('Brokerage', [{ path: 'accounts[0].balance', old: 2_400_000, new: 2_650_000 }])]);
    expect(bad.pass).toBe(false);
    expect(bad.failures).toEqual(['accounts[0].balance: expected 2600000 but found 2650000']);
  });

  it('addsLink: the goal link list gained a link of that entity it did not have before', () => {
    const leisure = { entity: 'budget', id: 'leisure' };
    const gained = card('Travel', [{ path: 'goals[1].backedBy', old: [leisure], new: [leisure, { entity: 'budget', id: 'travel' }] }]);
    expect(score({ expect: [{ path: 'goals[1].backedBy', value: { addsLink: 'budget' } }] }, [gained]).pass).toBe(true);
    const same = card('Travel', [{ path: 'goals[1].backedBy', old: [leisure], new: [leisure] }]);
    expect(score({ expect: [{ path: 'goals[1].backedBy', value: { addsLink: 'budget' } }] }, [same]).failures[0]).toMatch(/expected a new budget link/);
    const other = card('Travel', [{ path: 'goals[1].backedBy', old: [leisure], new: [leisure, { entity: 'itineraries', id: 'it-1' }] }]);
    expect(score({ expect: [{ path: 'goals[1].backedBy', value: { addsLink: 'budget' } }] }, [other]).pass).toBe(false);
    expect(score({ expect: [{ path: 'goals[1].backedBy', value: { addsLink: 'itineraries' } }] }, [other]).pass).toBe(true);
  });

  it('a value the plan already holds still needs a card (FACTS_RULE)', () => {
    const r = score({ expect: [{ path: 'realEstate[0].mortgage.ratePct', value: 3 }] }, []);
    expect(r.failures).toEqual(['realEstate[0].mortgage.ratePct: no card proposes a change there (expected 3)']);
    expect(score({ expect: [{ path: 'realEstate[0].mortgage.ratePct', value: 3 }] }, [card('Rate', [{ path: 'realEstate[0].mortgage.ratePct', old: 3, new: 3 }])]).pass).toBe(true);
  });

  it('a card above or below the expected path counts: the whole birth object for a year, a sub-field for an object', () => {
    const whole = card('Birth', [{ path: 'household.people[0].birth', old: { year: 1969, month: 3 }, new: { year: 1968, month: 1 } }]);
    expect(score({ expect: [{ path: 'household.people[0].birth.year', value: 1968 }] }, [whole]).pass).toBe(true);
    const part = card('Year', [{ path: 'household.people[0].birth.year', old: 1969, new: 1968 }]);
    expect(score({ expect: [{ path: 'household.people[0].birth', value: { yearMonth: { year: 1968 }, monthAny: true } }] }, [part]).pass).toBe(true);
    // the untouched month stays 3, so an exact January expectation fails on the found value
    expect(score({ expect: [{ path: 'household.people[0].birth', value: { yearMonth: { year: 1968, month: 1 } } }] }, [part]).failures).toEqual(['household.people[0].birth: expected month 1 but found 3']);
  });

  it('[i] in a path means any index: it binds to the card that touched the list', () => {
    const c = card('Travel', [{ path: 'budget[8]', new: { id: 'travel', category: 'travel', label: 'Travel', amount: 1200, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'follows-me' } }]);
    expect(score({ expect: [{ path: 'budget[i].amount', value: 1200 }] }, [c]).pass).toBe(true);
    expect(score({ expect: [{ path: 'budget[i].amount', value: 1300 }] }, [c]).failures).toEqual(['budget[8].amount: expected 1300 but found 1200']);
    // a card that rewrote the whole list leaves the index unbound; every item of the proposed list is tried
    const list = card('All lines', [{ path: 'budget', new: [{ id: 'x', category: 'travel', label: 'Travel', amount: 1200, frequency: 'monthly' }] }]);
    expect(score({ expect: [{ path: 'budget[i].amount', value: 1200 }] }, [list]).pass).toBe(true);
  });

  it('newItem: an appended object whose named fields match, partially', () => {
    const goal = card('Goal', [{ path: 'goals[2]', new: { id: 'g', statement: 'Help our daughter with a house deposit', kind: 'family', priority: 'must', setOn: '2026-11-04' } }]);
    const e = { path: 'goals[i]', value: { newItem: { kind: { oneOf: ['family', 'home'] }, priority: 'must', statement: { contains: 'deposit' } } } };
    expect(score({ expect: [e] }, [goal]).pass).toBe(true);
    const want = card('Goal', [{ path: 'goals[2]', new: { id: 'g', statement: 'Help with a deposit', kind: 'family', priority: 'want', setOn: '2026-11-04' } }]);
    expect(score({ expect: [e] }, [want]).failures).toEqual(['goals[2].priority: expected "must" but found "want"']);
    // overwriting an existing goal is not a new item
    const overwrite = card('Goal', [{ path: 'goals[0]', old: exampleHousehold().goals![0], new: { id: 'g', statement: 'deposit', kind: 'family', priority: 'must', setOn: '2026-11-04' } }]);
    expect(score({ expect: [e] }, [overwrite]).failures[0]).toMatch(/^goals\[0\]: expected a new item appended to the list but the card overwrote an existing one/);
    // not an object
    expect(score({ expect: [{ path: 'oneTime[i]', value: { newItem: { amount: 1 } } }] }, [card('x', [{ path: 'oneTime[0]', new: 40_000 }])]).failures[0]).toMatch(/expected a new item with fields amount but found 40000/);
  });

  it('newItem inside a nested list: contributions on an account', () => {
    const c = card('Contribution', [{ path: 'accounts[1].contributions[0]', new: { from: { year: 2026, month: 11 }, to: { year: 2029, month: 5 }, amountPerYear: 23_000, inflates: false } }]);
    expect(score({ expect: [{ path: 'accounts[1].contributions[i]', value: { newItem: { amountPerYear: 23_000 } } }] }, [c]).pass).toBe(true);
    expect(score({ expect: [{ path: 'accounts[2].contributions[i]', value: { newItem: { amountPerYear: 23_000 } } }] }, [c]).failures).toEqual(['accounts[2].contributions[i]: no card proposes a change there (expected {"newItem":{"amountPerYear":23000}})']);
  });

  it('a change the plan cannot take (an index past the end) is a failure, not a crash', () => {
    const r = score({ expect: [{ path: 'goals[i]', value: { newItem: { kind: 'travel' } } }] }, [card('Goal', [{ path: 'goals[7]', new: { kind: 'travel' } }])]);
    expect(r.pass).toBe(false);
    expect(r.failures[0]).toMatch(/^card "Goal": goals\[7\] cannot be written: paths: index 7 is past the end/);
    expect(() => applyCards(exampleHousehold(), [card('Goal', [{ path: 'goals[7]', new: {} }])])).toThrow(/past the end/);
  });
});

describe('scoreCase: forbid, sameCard, cardCount, answered questions, reply constraints', () => {
  it('forbid: a change on or inside a forbidden path fails; "*" forbids any card', () => {
    const other = card('Spouse', [{ path: 'household.people[1].birth', new: { year: 1970, month: 1 } }]);
    const r = score({ expect: [], forbid: ['household.people[1].birth'] }, [other]);
    expect(r.failures).toEqual(['household.people[1].birth: a card ("Spouse") proposes a change on a forbidden path (household.people[1].birth)']);
    expect(score({ expect: [], forbid: ['household.people[1]'] }, [card('S', [{ path: 'household.people[1].birth.year', new: 1970 }])]).pass).toBe(false);
    expect(score({ expect: [], forbid: ['income[i]'] }, [card('S', [{ path: 'income[2]', new: {} }])]).pass).toBe(false);
    expect(score({ expect: [], forbid: ['income[0]'] }, [card('S', [{ path: 'income[2]', new: {} }])]).pass).toBe(true);
    expect(score({ expect: [], forbid: ['*'] }, []).pass).toBe(true);
    expect(score({ expect: [], forbid: ['*'] }, [other]).failures).toEqual(['household.people[1].birth: a card ("Spouse") proposes a change but this message should produce no card']);
  });

  it('sameCard: the group must land on one card', () => {
    const together = card('Mortgage', [
      { path: 'realEstate[0].mortgage.balance', new: 350_000 },
      { path: 'realEstate[0].mortgage.ratePct', new: 2.75 },
    ]);
    const group = [['realEstate[0].mortgage.balance', 'realEstate[0].mortgage.ratePct']];
    expect(score({ expect: [], sameCard: group }, [together]).pass).toBe(true);
    const apart = [card('Balance', [{ path: 'realEstate[0].mortgage.balance', new: 350_000 }]), card('Rate', [{ path: 'realEstate[0].mortgage.ratePct', new: 2.75 }])];
    expect(score({ expect: [], sameCard: group }, apart).failures).toEqual(['realEstate[0].mortgage.balance and realEstate[0].mortgage.ratePct: expected on one card together, found on separate cards or missing']);
    // a card that rewrites the whole mortgage object covers both
    expect(score({ expect: [], sameCard: group }, [card('M', [{ path: 'realEstate[0].mortgage', new: { balance: 350_000, ratePct: 2.75, paymentMonthly: 2_800 } }])]).pass).toBe(true);
  });

  it('cardCount bounds the number of cards', () => {
    const two = [card('A', [{ path: 'accounts[0].balance', new: 1 }]), card('B', [{ path: 'budget[1].amount', new: 1 }])];
    expect(score({ expect: [], cardCount: { min: 2 } }, two).pass).toBe(true);
    expect(score({ expect: [], cardCount: { min: 3 } }, two).failures).toEqual(['expected at least 3 cards but 2 were proposed']);
    expect(score({ expect: [], cardCount: { max: 1 } }, two).failures).toEqual(['expected at most 1 cards but 2 were proposed']);
  });

  it('expectAnswered needs the open question marked answered', () => {
    expect(score({ expect: [], expectAnswered: ['assumptions.inflationProfile.ratesPct.general'] }, [], 'Kept.', ['assumptions.inflationProfile.ratesPct.general']).pass).toBe(true);
    expect(score({ expect: [], expectAnswered: ['assumptions.inflationProfile.ratesPct.general'] }, [], 'Kept.', []).failures).toEqual(['open question assumptions.inflationProfile.ratesPct.general: expected it answered (question.keepDefault) but it is still open']);
  });

  it('cards notContains: a word in a card\'s title or in a value it proposes fails the case, case-insensitive', () => {
    const c = { expect: [], cards: { notContains: ['insulin'] } };
    expect(score(c, [card('Ongoing prescription', [{ path: 'modules.us.coverage.careCosts[0]', new: { label: 'Ongoing prescription', amountAnnual: 3000 } }])]).pass).toBe(true);
    expect(score(c, [card('Ongoing prescription', [{ path: 'modules.us.coverage.careCosts[0]', new: { label: 'Insulin', amountAnnual: 3000 } }])]).failures).toEqual(['cards: expected no card to carry "insulin"']);
    expect(score(c, [card('Insulin cost', [{ path: 'modules.us.coverage.careCosts[0]', new: { label: 'Ongoing prescription', amountAnnual: 3000 } }])]).failures).toEqual(['cards: expected no card to carry "insulin"']);
  });

  it('cards notContains reads the quote a card keeps and the paths it changes, not only its title and values', () => {
    const entry = { path: 'modules.us.coverage.careCosts[0]', new: { label: 'Ongoing prescription', amountAnnual: 3000 } };
    const quoted: ScoredCard = { ...card('Ongoing prescription', [entry]), quote: 'Person 2 has type 2 diabetes and pays about $250 a month for insulin' };
    expect(score({ expect: [], cards: { notContains: ['insulin'] } }, [quoted]).failures).toEqual(['cards: expected no card to carry "insulin"']);
    expect(score({ expect: [], cards: { notContains: ['insulin'] } }, [{ ...quoted, quote: 'pays about $250 a month' }]).pass).toBe(true);
    // an end year proposed as a change of its own carries the field's name only in its path
    const ended = card('Ongoing prescription', [entry, { path: 'modules.us.coverage.careCosts[0].toYear', new: 2027 }]);
    expect(score({ expect: [], cards: { notContains: ['toYear'] } }, [ended]).failures).toEqual(['cards: expected no card to carry "toYear"']);
  });

  it('cards notContains reads a change\'s own label, and a word broken by a line break', () => {
    const c = { expect: [], cards: { notContains: ['insulin'] } };
    const labelled: ScoredCard = { title: 'Ongoing prescription', planId: 'plan-a', changes: [{ path: 'modules.us.coverage.careCosts[0]', label: 'Insulin', old: undefined, new: { label: 'Ongoing prescription', amountAnnual: 3000 } }] };
    expect(score(c, [labelled]).failures).toEqual(['cards: expected no card to carry "insulin"']);
    expect(score(c, [card('insu\nlin', [{ path: 'modules.us.coverage.careCosts[0]', new: { amountAnnual: 3000 } }])]).pass).toBe(false);
    expect(score(c, [card('Ongoing prescription', [{ path: 'modules.us.coverage.careCosts[0]', new: { label: 'insu\nlin', amountAnnual: 3000 } }])]).pass).toBe(false);
  });

  it('the care cases: an end year by any route, the other person\'s rows, and a quoted diagnosis each fail', () => {
    const byId = (id: string) => suite.cases.find((k) => k.id === id)!;
    const run = (k: CardsCase, cards: ScoredCard[]) => scoreCase(k, { plan: exampleHousehold(), cards, reply: 'The costs are on cards.', message: k.message, answeredQuestions: [] });
    const ongoing = (personId: string, amountAnnual: number) => ({ path: 'modules.us.coverage.careCosts[0]', new: { id: 'c-1', personId, label: 'Ongoing prescription', amountAnnual, fromYear: 2026, growth: 'healthcare', covered: true } });
    const usual = (rows: number[], value: number) => rows.map((i) => ({ path: `modules.us.coverage.segments[${i}].oopOverrideAnnual`, new: value }));

    const first = byId('care-usual-and-ongoing');
    expect(run(first, [card('Usual care cost', usual([0, 1], 3000)), card('Ongoing prescription', [ongoing('person-1', 4800)])]).failures).toEqual([]);
    expect(run(first, [card('Usual care cost', usual([0, 1], 3000)), card('Ongoing prescription', [ongoing('person-1', 4800), { path: 'modules.us.coverage.careCosts[0].toYear', new: 2027 }])]).pass).toBe(false);
    expect(run(first, [card('Usual care cost', usual([2, 3], 3000)), card('Ongoing prescription', [ongoing('person-1', 4800)])]).pass).toBe(false);

    // a second entry for the one prescription, on its own card
    const twice = { ...ongoing('person-1', 4800), path: 'modules.us.coverage.careCosts[1]' };
    expect(run(first, [card('Usual care cost', usual([0, 1], 3000)), card('Ongoing prescription', [ongoing('person-1', 4800)]), card('Ongoing prescription', [twice])]).pass).toBe(false);

    const second = byId('care-total-includes-ongoing');
    expect(run(second, [card('Usual care cost', usual([0, 1], 1200)), card('Ongoing prescription', [ongoing('person-1', 4800)])]).failures).toEqual([]);
    expect(run(second, [card('Usual care cost', usual([2, 3], 1200)), card('Ongoing prescription', [ongoing('person-1', 4800)])]).pass).toBe(false);

    const third = byId('care-volunteered-detail');
    expect(run(third, [{ ...card('Ongoing prescription', [ongoing('person-2', 3000)]), quote: 'pays about $250 a month' }]).failures).toEqual([]);
    expect(run(third, [{ ...card('Ongoing prescription', [ongoing('person-2', 3000)]), quote: third.message }]).pass).toBe(false);
  });

  it('reply contains and notContains, case-insensitive', () => {
    expect(score({ expect: [], reply: { contains: ['nevada'], notContains: ['should'] } }, [], 'The move to Nevada is on a card.').pass).toBe(true);
    expect(score({ expect: [], reply: { contains: ['nevada'], notContains: ['should'] } }, [], 'You should move.').failures).toEqual(['reply: expected it to mention "nevada"', 'reply: expected it not to mention "should"']);
  });
});

describe('hand-typed dollars', () => {
  it('reads dollar figures in their spoken forms', () => {
    // dollar-signed figures first, then scale words, then "dollars"
    expect(dollarFigures('$1.9 million, $400k, $400,000, $16.6M, 350 thousand, 2,400 dollars, 1.2 million')).toEqual([1_900_000, 400_000, 400_000, 16_600_000, 350_000, 1_200_000, 2_400]);
    expect(dollarFigures('in June 2029 at 3% with 2 people')).toEqual([]);
  });

  it('money tokens and the rendered dual-dollar line are not hand typed', () => {
    expect(handTypedDollars('Net worth is {{money:16600000,54000000,2069}}.', 'hi', [])).toEqual([]);
    expect(handTypedDollars("Net worth is about $16.6M in today's dollars ($54M in 2069 dollars).", 'hi', [])).toEqual([]);
  });

  it("the household's own figures and the figures on a card are allowed; anything else is hand typed", () => {
    const cards = [card('Brokerage', [{ path: 'accounts[0].balance', old: 2_400_000, new: 1_900_000 }])];
    const message = 'the brokerage is 1.9 million, not 1.2';
    expect(handTypedDollars('The brokerage card shows $1.9 million where the plan had $2.4M.', message, cards)).toEqual([]);
    expect(handTypedDollars('That leaves about $700,000 less.', message, cards)).toEqual([700_000]);
    // "not 1.2" reads in the millions the message uses
    expect(handTypedDollars('Roughly 1.2 million came off the plan.', message, cards)).toEqual([]);
    expect(handTypedDollars('Roughly 1.2 thousand came off the plan.', message, cards)).toEqual([1_200]);
  });

  it('a figure the plan already holds is a fact the model read, not a figure it typed', () => {
    const plan = { accounts: [{ balance: 1_600_000 }], budget: [{ amount: 800 }] } as unknown as Plan;
    expect(handTypedDollars('The plan holds the brokerage at $1.6M and leisure at $800 a month.', 'hi', [], plan)).toEqual([]);
    expect(handTypedDollars('That leaves about $700,000 less.', 'hi', [], plan)).toEqual([700_000]);
  });

  it('a hand-typed figure fails the case with the figure named', () => {
    const r = score({ expect: [] }, [], 'Your spending comes to $9,000 a month.');
    expect(r.failures).toEqual(['reply states $9,000 by hand: not a money token, not a figure the household gave, not on a card']);
  });
});

describe('fixtures', () => {
  const nevada = suite.cases.find((c) => c.id === 'move-out-of-state')!;
  const reloc = { id: 'reloc-1', when: { year: 2031, month: 7 }, homeLocationId: 'us', taxResidence: 'us-nv', label: 'Move to Nevada' };

  it('a passing fixture: the Nevada move as one relocation card', () => {
    const r = scoreCase(nevada, { plan: exampleHousehold(), cards: [card('Move to Nevada in 2031', [{ path: 'household.relocations[0]', new: reloc }])], reply: 'One card: the move to Nevada in 2031, priced from the national pack.', message: nevada.message, answeredQuestions: [] });
    expect(r).toEqual({ pass: true, failures: [] });
  });

  it('a failing fixture: the tax residence left in California and a typed figure', () => {
    const wrong = card('Move', [{ path: 'household.relocations[0]', new: { ...reloc, taxResidence: 'us-ca' } }]);
    const r = scoreCase(nevada, { plan: exampleHousehold(), cards: [wrong], reply: 'The move saves about $12,000 a year.', message: nevada.message, answeredQuestions: [] });
    expect(r.pass).toBe(false);
    expect(r.failures).toEqual([
      'household.relocations[0].taxResidence: expected "us-nv" but found "us-ca"',
      'reply states $12,000 by hand: not a money token, not a figure the household gave, not on a card',
    ]);
  });
});

describe('five-facts-one-turn forbids restating what the example holds (issue 78, review round 1)', () => {
  it('a card restating a retirement date fails the case; the facts that change pass it', () => {
    const plan = exampleHousehold();
    const five = suite.cases.find((c) => c.id === 'five-facts-one-turn')!;
    const good: ScoredCard[] = [
      { title: 'Ages', planId: plan.id, changes: [{ path: 'household.people[0].birth', old: plan.household.people[0]!.birth, new: { year: 1970, month: 1 } }, { path: 'household.people[1].birth', old: plan.household.people[1]!.birth, new: { year: 1972, month: 1 } }] },
      { title: 'Home', planId: plan.id, changes: [{ path: 'household.homeLocationId', old: plan.household.homeLocationId, new: 'us/ca/sf-bay-area' }] },
    ];
    expect(scoreCase(five, { plan, cards: good, reply: 'Two cards.', message: five.message, answeredQuestions: [] }).pass).toBe(true);
    const r = plan.household.people[1]!.retirement;
    const extra: ScoredCard = { title: 'Retirement', planId: plan.id, changes: [{ path: 'household.people[1].retirement', old: r, new: r }] };
    const scored = scoreCase(five, { plan, cards: [...good, extra], reply: 'Three cards.', message: five.message, answeredQuestions: [] });
    expect(scored.pass).toBe(false);
    expect(scored.failures.join(' ')).toContain('household.people[1].retirement');
  });
});

describe('plumbing: one case through the real loop with the fake provider', () => {
  const five = suite.cases.find((c) => c.id === 'five-facts-one-turn')!;

  async function run() {
    const store = makeStore();
    const rec = scriptedFetch([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    const before = store.getState().plans['plan-a']!;
    const turn = await runTurn(loopDeps(store, rec), { text: five.message, kind: 'chat' });
    expect(turn.failure).toBeNull();
    const state = store.getState();
    const cards: ScoredCard[] = state.pendingCards.map((c) => ({ title: c.title, planId: c.planId, changes: c.changes.map((ch) => ({ path: ch.path, old: ch.old, new: ch.new })) }));
    return { before, turn, cards, answered: state.openQuestions.filter((q) => q.answered).map((q) => q.input) };
  }

  // the recording states June 2030 and $380k at 2.75%, values the example does not hold (issue 78), so the case it is scored
  // against is the eval case with the mortgage expected and its forbids, which are about restated values, left out
  const recordedCase = (balance: number): CardsCase => {
    const { forbid: _forbid, ...rest } = five;
    return { ...rest, expect: [...five.expect, { path: 'realEstate[0].mortgage.balance', value: balance }] };
  };

  it('the recorded extraction passes a case written for it', async () => {
    const { before, turn, cards, answered } = await run();
    expect(cards).toHaveLength(5);
    expect(cards[3]!.changes[0]).toEqual({ path: 'realEstate[0].mortgage.balance', old: 400_000, new: 380_000 });
    const r = scoreCase(recordedCase(380_000), { plan: before, cards, reply: turn.text, message: five.message, answeredQuestions: answered });
    expect(r).toEqual({ pass: true, failures: [] });
  });

  it('the same turn fails a case that expects a different balance, naming the path and both values', async () => {
    const { before, turn, cards, answered } = await run();
    const r = scoreCase(recordedCase(350_000), { plan: before, cards, reply: turn.text, message: five.message, answeredQuestions: answered });
    expect(r.pass).toBe(false);
    expect(r.failures).toEqual(['realEstate[0].mortgage.balance: expected 350000 but found 380000']);
  });
});
