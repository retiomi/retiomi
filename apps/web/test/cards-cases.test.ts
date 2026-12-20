// The cards eval cases (evals/cards/cases.json) are well formed: unique ids, paths that parse against the plan model,
// newItem only at a list index, open-question setups that the store accepts, and the date the ages are written for.
import { describe, expect, it } from 'vitest';
import rawCases from '../evals/cards/cases.json' with { type: 'json' };
import { caseStartPlan, scoreCase, suiteProblems, type CardsSuite } from '../evals/cards/score.js';
import { exampleHousehold } from '../src/example/household.js';
import { parsePath } from '../src/state/paths.js';
import { makeStore } from './assistant-harness.js';

const suite = rawCases as unknown as CardsSuite;

describe('cards eval cases', () => {
  it('has about thirty cases with unique ids', () => {
    expect(suite.cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(suite.cases.map((c) => c.id)).size).toBe(suite.cases.length);
  });

  it('every expected, forbidden and same-card path parses once [i] is replaced by an index, and starts at a plan field', () => {
    expect(suiteProblems(suite, exampleHousehold())).toEqual([]);
    const plan = exampleHousehold() as unknown as Record<string, unknown>;
    for (const c of suite.cases) {
      const paths = [...c.expect.map((e) => e.path), ...(c.forbid ?? []).filter((f) => f !== '*'), ...(c.sameCard ?? []).flat()];
      for (const p of paths) {
        const tokens = parsePath(p.replace(/\[i\]/g, '[0]'));
        expect(tokens.length, `${c.id}: ${p}`).toBeGreaterThan(0);
        // debts and strategy are optional plan fields (Decisions 75, 76): the example leaves it out, as an unasked household would
        expect([...Object.keys(plan), 'debts', 'strategy'], `${c.id}: ${p}`).toContain(String(tokens[0]));
      }
    }
  });

  it('suiteProblems names duplicate ids and unparseable or foreign paths', () => {
    const broken: CardsSuite = {
      about: '',
      now: '2026-11-04',
      cases: [
        { id: 'a', message: 'x', expect: [{ path: 'nowhere.y', value: 1 }] },
        { id: 'a', message: 'x', expect: [{ path: 'goals.statement', value: { newItem: { kind: 'travel' } } }] },
        { id: 'b', message: ' ', expect: [], forbid: ['[[]]'] },
      ],
    };
    expect(suiteProblems(broken, exampleHousehold())).toEqual([
      'a: "nowhere.y" does not start with a plan field',
      'a: duplicate case id',
      'a: newItem at "goals.statement" must end in a list index',
      'b: empty message',
      'b: paths: cannot parse "[[]]"',
    ]);
  });

  it('the setup open questions are accepted by the store and the expected answers name them', () => {
    for (const c of suite.cases) {
      if (!c.setup?.openQuestions) continue;
      const store = makeStore();
      store.setOpenQuestions('plan-a', c.setup.openQuestions);
      const inputs = store.getState().openQuestions.map((q) => q.input);
      for (const q of c.expectAnswered ?? []) expect(inputs, c.id).toContain(q);
    }
  });

  it('the suite date is the one the ages are written against', () => {
    expect(suite.now).toBe('2026-11-04');
    // 58 and 56 this year: born 1968 and 1970 (FACTS_RULE: this year minus the age, January when unknown)
    const ages = suite.cases.find((c) => c.id === 'ages-both')!;
    expect(ages.expect.map((e) => e.value)).toEqual([{ yearMonth: { year: 1968, month: 1 } }, { yearMonth: { year: 1970, month: 1 } }]);
  });
});

// Issue 205: start dates. The date cases start from an empty plan, as a household that has just begun does.
describe('start-date cases (issue 205)', () => {
  it('dates-now, pay-to-retirement and cost-from-event exist and start from an empty plan', () => {
    for (const id of ['dates-now', 'pay-to-retirement', 'cost-from-event']) {
      const k = suite.cases.find((c) => c.id === id);
      expect(k, id).toBeDefined();
      expect(k!.setup?.plan, id).toBe('empty');
      const start = caseStartPlan(k!, suite.now);
      expect(start.household.people, id).toHaveLength(0);
      expect(start.budget, id).toHaveLength(0);
      expect(start.income, id).toHaveLength(0);
    }
  });

  it('every other case starts from the example household', () => {
    const other = suite.cases.find((c) => c.setup?.plan === undefined)!;
    expect(caseStartPlan(other, suite.now).household.people.length).toBeGreaterThan(0);
  });
});

// Review round 1 on PR 211: the date matchers hold the exact months the brief names, no looser.
describe('start-date matchers are exact (issue 205)', () => {
  const kase = (id: string) => suite.cases.find((c) => c.id === id)!;
  const score = (id: string, items: { path: string; new: Record<string, unknown> }[]) => {
    const k = kase(id);
    const cards = items.map((it) => ({ title: it.path, planId: 'plan-cards-empty', changes: [{ path: it.path, old: undefined, new: it.new }] }));
    return scoreCase(k, { plan: caseStartPlan(k, suite.now), cards, reply: '', message: k.message, answeredQuestions: [] });
  };
  const line = (amount: number, start: unknown) => ({ id: `l${amount}`, label: 'x', category: 'utilities', amount, frequency: 'monthly', start });
  const pay = (amountPerYear: number, to: unknown) => ({ id: `p${amountPerYear}`, label: 'Pay', ownerId: 'a', kind: 'work', amountPerYear, from: { year: 2026, month: 11 }, to });

  it('a cost the household has now must start in the eval month, not null', () => {
    const nov = { year: 2026, month: 11 };
    expect(score('dates-now', [{ path: 'budget[0]', new: line(300, nov) }, { path: 'budget[1]', new: line(1500, nov) }]).pass).toBe(true);
    expect(score('dates-now', [{ path: 'budget[0]', new: line(300, null) }, { path: 'budget[1]', new: line(1500, null) }]).pass).toBe(false);
  });

  it('pay must run to the retirement month, January 2027, not December', () => {
    const jan = { year: 2027, month: 1 };
    const dec = { year: 2026, month: 12 };
    expect(score('pay-to-retirement', [{ path: 'income[0]', new: pay(110000, jan) }, { path: 'income[1]', new: pay(200000, jan) }]).pass).toBe(true);
    expect(score('pay-to-retirement', [{ path: 'income[0]', new: pay(110000, dec) }, { path: 'income[1]', new: pay(200000, dec) }]).pass).toBe(false);
  });
});
