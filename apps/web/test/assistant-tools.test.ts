// The tool layer: validation, the read slice, propose-without-write, the decided-entity refusal (criterion 33),
// the health profile boundary (criterion 8), quoted pack text (criterion 4a), and the dual-dollar token (22a).
import { describe, expect, it } from 'vitest';
import { isFillToBracketTransfer, retiredFieldProblem, US_PATHS, usModule, usPlan, type Transfer } from '@planner/engine';
import { DECIDED_MESSAGE, executeTool, firstRetirementSpending, isDecidedPath, quotePackValue, TOOL_NAMES, toolDefinitions } from '../src/assistant/tools.js';
import { moneyToken, splitMoneyTokens } from '../src/assistant/money.js';

const renderMoneyTokens = (text: string) => splitMoneyTokens(text).map((s) => s.text).join('');
import { emptyPlan, exampleHousehold } from '../src/example/household.js';
import { fakeEngine, makeStore, START_YEAR, toolContext } from './assistant-harness.js';
import { CardRefusedError } from '../src/state/store.js';
import { PERSON_FIELDS } from '../src/state/repair.js';

describe('tool definitions', () => {
  it('exposes no plan.commit and gives the small tier only the extraction tools', () => {
    expect(TOOL_NAMES).not.toContain('plan.commit');
    const small = toolDefinitions('small').map((t) => t.name);
    expect(small).toEqual(expect.arrayContaining(['plan.read', 'plan.propose', 'memory.remember', 'conversation.handoff']));
    expect(small).not.toContain('projection.run');
    expect(small).not.toContain('interview.start');
    const strong = toolDefinitions('strong').map((t) => t.name);
    expect(strong).toEqual(expect.arrayContaining(['interview.start', 'interview.answer', 'estimate.run', 'projection.run', 'projection.explain', 'pack.lookup', 'levers.read', 'scenario.fork', 'conversion.fillToBracket', 'format.money']));
    for (const t of [...toolDefinitions('small'), ...toolDefinitions('strong')]) {
      expect(t.inputSchema['type']).toBe('object');
      expect(t.description).not.toMatch(/[\u2013\u2014]/);
    }
  });

  it('refuses an invalid input with isError and the message, and an unknown tool', async () => {
    const ctx = toolContext(makeStore());
    const bad = await executeTool('plan.read', { paths: [] }, ctx, 'small');
    expect(bad.isError).toBe(true);
    expect(bad.content).toMatch(/plan\.read: invalid input/);
    const unknown = await executeTool('plan.commit', {}, ctx, 'strong');
    expect(unknown.isError).toBe(true);
    expect(unknown.content).toMatch(/unknown tool "plan\.commit"/);
    const wrongTier = await executeTool('projection.run', {}, ctx, 'small');
    expect(wrongTier.isError).toBe(true);
  });
});

describe('plan.read', () => {
  it('returns the requested slice only (criterion 8)', async () => {
    const ctx = toolContext(makeStore());
    const r = await executeTool('plan.read', { paths: ['household.people[0]', 'accounts[1].balance'] }, ctx, 'small');
    const out = JSON.parse(r.content) as { values: Record<string, unknown> };
    expect(out.values['accounts[1].balance']).toBe(900_000);
    expect(Object.keys(out.values)).toEqual(['household.people[0]', 'accounts[1].balance']);
    expect(Object.keys(out.values['household.people[0]'] as object).sort()).toEqual([...PERSON_FIELDS].sort());
  });
});

describe('plan.propose', () => {
  it('sends back a card whose category or goal kind is not in the closed list, naming the list', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const n = store.getState().plans['plan-a']!.oneTime.length;
    const van = await executeTool('plan.propose', { title: 'Camper van', quote: 'a camper van in 2030 for 85,000', changes: [{ path: `oneTime[${n}]`, value: { id: 'ot-van', label: 'Camper van', amount: 85_000, when: { year: 2030, month: 1 }, category: 'vehicle' } }] }, ctx, 'small');
    expect(van.isError).toBe(true);
    expect(van.content).toContain('category "vehicle" is not one of housing, utilities');
    expect(van.content).toContain('a car or van is "transport"');
    const roof = await executeTool('plan.propose', { title: 'Roof', quote: 'a roof', changes: [{ path: `oneTime[${n}].category`, value: 'home' }] }, ctx, 'small');
    expect(roof.isError).toBe(true);
    expect(roof.content).toContain('category "home" is not one of');
    const g = store.getState().plans['plan-a']!.goals!.length;
    const goal = await executeTool('plan.propose', { title: 'Goal', quote: 'help our daughter', changes: [{ path: `goals[${g}]`, value: { id: 'g-x', statement: 'help our daughter with a deposit', kind: 'help-children', priority: 'must', setOn: '2026-11-06', backedBy: [] } }] }, ctx, 'small');
    expect(goal.isError).toBe(true);
    expect(goal.content).toContain('kind "help-children" is not one of stop-working, travel, home, family, giving, lifestyle, other');
    expect(store.getState().pendingCards).toHaveLength(0);
    // a value from the list, a change to another field, and a removal all pass
    const ok = await executeTool('plan.propose', { title: 'Camper van', quote: 'a camper van', changes: [{ path: `oneTime[${n}]`, value: { id: 'ot-van', label: 'Camper van', amount: 85_000, when: { year: 2030, month: 1 }, category: 'transport' } }] }, ctx, 'small');
    expect(ok.isError).toBeUndefined();
    const other = await executeTool('plan.propose', { title: 'Label', quote: 'x', changes: [{ path: 'budget[0].label', value: 'Rent and fees' }] }, ctx, 'small');
    expect(other.isError).toBeUndefined();
    const removal = await executeTool('plan.propose', { title: 'Drop', quote: 'x', changes: [{ path: 'budget[0]', remove: true }] }, ctx, 'small');
    expect(removal.isError).toBeUndefined();
  });

  it('sends back a date given as a year alone, nested or direct, and accepts a full year-month', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const n = store.getState().plans['plan-a']!.oneTime.length;
    const yearOnly = await executeTool('plan.propose', { title: 'Camper van', quote: 'a camper van in 2030', changes: [{ path: `oneTime[${n}]`, value: { id: 'ot-van', label: 'Camper van', amount: 85_000, when: { year: 2030 }, category: 'transport' } }] }, ctx, 'small');
    expect(yearOnly.isError).toBe(true);
    expect(yearOnly.content).toContain('when is a date and needs { year, month }');
    expect(yearOnly.content).toContain('use 1 (January)');
    const direct = await executeTool('plan.propose', { title: 'Retire', quote: 'retiring 2029', changes: [{ path: 'household.people[0].retirement', value: { year: 2029, month: 13 } }] }, ctx, 'small');
    expect(direct.isError).toBe(true);
    expect(direct.content).toContain('the value is a date');
    expect(store.getState().pendingCards).toHaveLength(0);
    const ok = await executeTool('plan.propose', { title: 'Camper van (month approximate)', quote: 'a camper van in 2030', changes: [{ path: `oneTime[${n}]`, value: { id: 'ot-van', label: 'Camper van', amount: 85_000, when: { year: 2030, month: 1 }, category: 'transport' } }] }, ctx, 'small');
    expect(ok.isError).toBeUndefined();
  });

  it('sends a property tax, home insurance or upkeep budget line back with the home path; other housing lines pass', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const n = store.getState().plans['plan-a']!.budget.length;
    const line = (label: string) => ({ id: `b-${label}`, category: 'housing', label, amount: 14_000, frequency: 'yearly', essential: true, deductible: false, start: null, end: null, scope: 'home' });
    const tax = await executeTool('plan.propose', { title: 'Property tax', quote: 'property tax runs about 14,000 a year', changes: [{ path: `budget[${n}]`, value: line('Property tax') }] }, ctx, 'small');
    expect(tax.isError).toBe(true);
    expect(tax.content).toContain('propose realEstate[0].propertyTaxAnnual');
    const ins = await executeTool('plan.propose', { title: 'Insurance', quote: 'home insurance is 2,400', changes: [{ path: `budget[${n}]`, value: line('Home insurance') }] }, ctx, 'small');
    expect(ins.isError).toBe(true);
    expect(ins.content).toContain('realEstate[0].insuranceAnnual');
    expect(store.getState().pendingCards).toHaveLength(0);
    const hoa = await executeTool('plan.propose', { title: 'HOA', quote: 'HOA is 400 a month', changes: [{ path: `budget[${n}]`, value: line('HOA dues') }] }, ctx, 'small');
    expect(hoa.isError).toBeUndefined();
    const onHome = await executeTool('plan.propose', { title: 'Property tax', quote: 'property tax runs about 14,000 a year', changes: [{ path: 'realEstate[0].propertyTaxAnnual', value: 14_000 }] }, ctx, 'small');
    expect(onHome.isError).toBeUndefined();
  });

  it('sends a card, car or student loan payment and a mortgage payment back with the debt path; a debt card passes (Decision 75)', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const n = store.getState().plans['plan-a']!.budget.length;
    const line = (label: string, category = 'other') => ({ id: `b-${label}`, category, label, amount: 450, frequency: 'monthly', essential: true, deductible: false, start: null, end: null, scope: 'home' });
    const car = await executeTool('plan.propose', { title: 'Car', quote: 'the car payment is 450 a month', changes: [{ path: `budget[${n}]`, value: line('Car payment', 'transport') }] }, ctx, 'small');
    expect(car.isError).toBe(true);
    expect(car.content).toContain('debts[0]');
    expect(car.content).toContain('kind: "auto"');
    const card = await executeTool('plan.propose', { title: 'Card', quote: 'we pay 300 on the credit card', changes: [{ path: `budget[${n}]`, value: line('Credit card payment') }] }, ctx, 'small');
    expect(card.content).toContain('kind: "creditCard"');
    const student = await executeTool('plan.propose', { title: 'Loans', quote: 'student loans are 250', changes: [{ path: `budget[${n}]`, value: line('Student loans', 'education') }] }, ctx, 'small');
    expect(student.content).toContain('kind: "student"');
    const mortgage = await executeTool('plan.propose', { title: 'Mortgage', quote: 'mortgage is 3,200 a month', changes: [{ path: `budget[${n}]`, value: line('Mortgage', 'housing') }] }, ctx, 'small');
    expect(mortgage.isError).toBe(true);
    expect(mortgage.content).toContain('realEstate[0].mortgage');
    expect(store.getState().pendingCards).toHaveLength(0);
    const insurance = await executeTool('plan.propose', { title: 'Car insurance', quote: 'car insurance is 150', changes: [{ path: `budget[${n}]`, value: line('Car insurance', 'insurance') }] }, ctx, 'small');
    expect(insurance.isError).toBeUndefined();
    const debt = await executeTool('plan.propose', { title: 'Car loan', quote: 'the car loan has 18k left at 5.9%, 450 a month', changes: [{ path: 'debts[0]', value: { id: 'debt-car', label: 'Car loan', kind: 'auto', balance: 18_000, ratePct: 5.9, paymentMonthly: 450 } }] }, ctx, 'small');
    expect(debt.isError).toBeUndefined();
  });

  it('sends back a goal link from a spending entry to a goal it plainly does not serve; a fitting link passes', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const plan = store.getState().plans['plan-a']!;
    const gift = { id: 'gift-wedding', label: 'Gift toward the wedding', category: 'gifts', amount: 50_000, when: { year: 2031, month: 6 } };
    const n = plan.oneTime.length;
    const toStop = await executeTool('plan.propose', { title: 'Gift', quote: 'give our son 50,000 toward his wedding', changes: [{ path: `oneTime[${n}]`, value: gift, servesGoals: ['goal-stop'] }] }, ctx, 'small');
    expect(toStop.isError).toBe(true);
    expect(toStop.content).toContain('does not serve the stop-working goal');
    const toTravel = await executeTool('plan.propose', { title: 'Gift', quote: 'give our son 50,000 toward his wedding', changes: [{ path: `oneTime[${n}]`, value: gift, servesGoals: ['goal-travel'] }] }, ctx, 'small');
    expect(toTravel.content).toContain('leave servesGoals out');
    expect(store.getState().pendingCards).toHaveLength(0);
    const unlinked = await executeTool('plan.propose', { title: 'Gift', quote: 'give our son 50,000 toward his wedding', changes: [{ path: `oneTime[${n}]`, value: gift }] }, ctx, 'small');
    expect(unlinked.isError).toBeUndefined();
    const trip = { id: 'trip-line', label: 'Travel', category: 'travel', amount: 1000, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'home' };
    const travel = await executeTool('plan.propose', { title: 'Travel', quote: '12,000 a year toward travel', changes: [{ path: `budget[${plan.budget.length}]`, value: trip, servesGoals: ['goal-travel'] }] }, ctx, 'small');
    expect(travel.isError).toBeUndefined();
  });

  it('builds a card with the old value and the quote and writes nothing', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const r = await executeTool('plan.propose', { title: 'Mortgage $350k', quote: 'about 350k left', changes: [{ path: 'realEstate[0].mortgage.balance', value: 350_000 }] }, ctx, 'small');
    expect(r.isError).toBeUndefined();
    const out = JSON.parse(r.content) as { cardId: string; changes: { old: unknown; new: unknown }[] };
    expect(out.changes[0]).toEqual({ path: 'realEstate[0].mortgage.balance', old: 400_000, new: 350_000 });
    expect(r.effects?.cardIds).toEqual([out.cardId]);
    expect(store.getState().plans['plan-a']!.realEstate[0]!.mortgage!.balance).toBe(400_000);
    const card = store.getState().pendingCards[0]!;
    expect(card.source).toEqual({ kind: 'assistant', quote: 'about 350k left' });
    expect(card.changes[0]!.label).toBe('real estate 0 mortgage balance');
    store.commit(card.id);
    expect(store.getState().plans['plan-a']!.realEstate[0]!.mortgage!.balance).toBe(350_000);
  });

  it('a goals[n].backedBy card with a list of links passes the path and shape checks and commits the link', async () => {
    const store = makeStore();
    const links = [{ entity: 'budget', id: 'leisure' }, { entity: 'itineraries', id: 'it-1' }];
    const r = await executeTool('plan.propose', { title: 'Travel goal backed by the leisure line', quote: 'the leisure money is for travel', changes: [{ path: 'goals[1].backedBy', value: links }] }, toolContext(store), 'small');
    expect(r.isError).toBeUndefined();
    const out = JSON.parse(r.content) as { changes: { path: string; old: unknown; new: unknown }[] };
    expect(out.changes[0]).toEqual({ path: 'goals[1].backedBy', old: [{ entity: 'budget', id: 'leisure' }], new: links });
    store.commit(store.getState().pendingCards[0]!.id);
    expect(store.getState().plans['plan-a']!.goals![1]!.backedBy).toEqual(links);
  });

  it('refuses a change without a value', async () => {
    const ctx = toolContext(makeStore());
    const noValue = await executeTool('plan.propose', { title: 'x', quote: 'q', changes: [{ path: 'name' }] }, ctx, 'small');
    expect(noValue.isError).toBe(true);
    expect(noValue.content).toMatch(/a value, or remove/);
  });

  it('criterion 33: refuses a change to a decided entity with the household-decision message', async () => {
    const plan = exampleHousehold();
    plan.decisions = [
      { id: 'd1', kind: 'money', statement: 'We keep the brokerage account as it is', affects: [{ entity: 'accounts', id: 'brokerage' }], madeOn: '2026-11-02' },
      { id: 'd2', kind: 'location', statement: 'We move to Nevada in 2030, not Washington', affects: [], madeOn: '2026-11-02' },
    ];
    plan.budget[0]!.decisionId = 'd3';
    const ctx = toolContext(makeStore(plan));
    const r = await executeTool('plan.propose', { title: 'x', quote: 'q', changes: [{ path: 'accounts[0].balance', value: 1 }] }, ctx, 'small');
    expect(r.isError).toBe(true);
    expect(r.content).toContain(DECIDED_MESSAGE);
    expect(isDecidedPath(plan, 'household.relocations[0].homeLocationId')).toBe(true);
    expect(isDecidedPath(plan, 'household.homeLocationId')).toBe(true);
    expect(isDecidedPath(plan, 'budget[0].amount')).toBe(true);
    expect(isDecidedPath(plan, 'decisions[1].statement')).toBe(true);
    expect(isDecidedPath(plan, 'accounts[1].balance')).toBe(false);
    expect(isDecidedPath(plan, 'budget[1].amount')).toBe(false);
    const ok = await executeTool('plan.propose', { title: 'x', quote: 'q', changes: [{ path: 'accounts[1].balance', value: 1 }] }, ctx, 'small');
    expect(ok.isError).toBeUndefined();
  });
});

describe('memory', () => {
  it('a decision is proposed as a card, a preference is remembered at once', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const d = await executeTool('memory.remember', { kind: 'decision', decisionKind: 'money', text: 'We do not sell the condo', quote: 'we decided not to sell the condo' }, ctx, 'small');
    const out = JSON.parse(d.content) as { cardId: string; decisionId: string };
    expect(store.getState().plans['plan-a']!.decisions).toHaveLength(0);
    store.commit(out.cardId);
    expect(store.getState().plans['plan-a']!.decisions[0]).toMatchObject({ id: out.decisionId, kind: 'money', statement: 'We do not sell the condo' });
    const p = await executeTool('memory.remember', { kind: 'preference', text: 'Round numbers are fine' }, ctx, 'small');
    expect(p.isError).toBeUndefined();
    expect(store.getState().memory[0]).toMatchObject({ kind: 'preference', text: 'Round numbers are fine' });
    const recall = JSON.parse((await executeTool('memory.recall', {}, ctx, 'small')).content) as { memory: unknown[]; decisions: unknown[] };
    expect(recall.memory).toHaveLength(1);
    expect(recall.decisions).toHaveLength(1);
  });

  it('question.keepDefault marks an open question answered and refuses an unknown one', async () => {
    const store = makeStore();
    store.setOpenQuestions('plan-a', [{ input: 'assumptions.inflationProfile.ratesPct.general', label: 'General inflation', effectOnNetWorthAtLongevity: -500_000, effectForMinus10: 500_000 }]);
    const ctx = toolContext(store);
    const r = await executeTool('question.keepDefault', { inputs: ['assumptions.inflationProfile.ratesPct.general'] }, ctx, 'small');
    expect(r.isError).toBeUndefined();
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
    expect((await executeTool('question.keepDefault', { inputs: ['nope'] }, ctx, 'small')).isError).toBe(true);
  });
});

describe('interviews and estimates', () => {
  it('interview.start returns the questions and flags the form; interview.answer reports what is missing, then estimates with a basis', async () => {
    const ctx = toolContext(makeStore());
    const start = await executeTool('interview.start', { estimatorId: 'cost-of-living' }, ctx, 'strong');
    expect(start.effects?.interview?.questions.some((q) => q.id === 'lifestyle')).toBe(true);
    const partial = await executeTool('interview.answer', { estimatorId: 'cost-of-living', answers: { lifestyle: 'modest' } }, ctx, 'strong');
    const p = JSON.parse(partial.content) as { complete: boolean; missing: string[] };
    expect(p.complete).toBe(false);
    expect(p.missing).toContain('housing');
    const answers = { homeLocationId: 'us/ca/fremont', lifestyle: 'comfortable', householdSize: 2, housing: 'own' };
    const done = await executeTool('interview.answer', { estimatorId: 'cost-of-living', answers }, ctx, 'strong');
    expect(done.isError).toBeUndefined();
    const out = JSON.parse(done.content) as { complete: boolean; estimate: { basis: { rows: unknown[] }; confidence: string } };
    expect(out.complete).toBe(true);
    expect(out.estimate.basis.rows.length).toBeGreaterThan(0);
    // healthcare by expense: no interview asks about health, and asking for a removed one names the two that are left
    for (const gone of ['healthcare-costs', 'healthcare-' + 'utilisation']) {
      const refused = await executeTool('interview.start', { estimatorId: gone }, ctx, 'strong');
      expect(refused.isError).toBe(true);
      expect(refused.content).toContain('(known: cost-of-living, travel)');
      expect(refused.effects?.interview).toBeUndefined();
    }
    const unknown = await executeTool('estimate.run', { estimatorId: 'nope', answers: {} }, ctx, 'strong');
    expect(unknown.isError).toBe(true);
    expect(unknown.content).toMatch(/unknown estimator/);
    const missing = await executeTool('estimate.run', { estimatorId: 'travel', answers: { nights: 10 } }, ctx, 'strong');
    expect(missing.isError).toBe(true);
    expect(missing.content).toMatch(/answers missing for/);
  });
});

describe('engine-backed tools', () => {
  it('projection.run returns the headline in both dollar modes with a money token, the sanity line and the chance of success', async () => {
    const calls: Record<string, number> = {};
    const ctx = toolContext(makeStore(), fakeEngine(calls));
    const r = await executeTool('projection.run', {}, ctx, 'strong');
    expect(r.isError).toBeUndefined();
    const out = JSON.parse(r.content) as { netWorthAtLongevity: { today: number; future: number; futureYear: number; moneyToken: string }; chanceOfSuccess: { pct: number; failing: { count: number } }; sanity: { realReturnPct: number }; basisRows: number; conversionWindow: unknown };
    expect(out.netWorthAtLongevity.moneyToken).toBe(moneyToken(out.netWorthAtLongevity.today, out.netWorthAtLongevity.future, out.netWorthAtLongevity.futureYear));
    expect(out.chanceOfSuccess).toMatchObject({ pct: 99, failing: { count: 10 } });
    expect(typeof out.sanity.realReturnPct).toBe('number');
    expect(out.basisRows).toBeGreaterThan(0);
    expect(calls).toEqual({ run: 1, monteCarlo: 1 });
    // Decision 102: the estate after the heirs' tax travels with its own money token and the rate
    const est = (JSON.parse(r.content) as { estateAfterTax: { today: number; future: number; futureYear: number; ratePct: number; moneyToken: string } }).estateAfterTax;
    expect(est.ratePct).toBe(24);
    expect(est.moneyToken).toBe(moneyToken(est.today, est.future, est.futureYear));
    expect(est.today).toBeLessThan(out.netWorthAtLongevity.today);
  });

  it('projection.run on a plan with nobody in it says it cannot tell instead of failing (issue 206, review round 1)', async () => {
    const plan = { ...exampleHousehold(), household: { ...exampleHousehold().household, people: [] } };
    const ctx = toolContext(makeStore(plan), fakeEngine({}));
    const r = await executeTool('projection.run', {}, ctx, 'strong');
    expect(r.isError).toBeUndefined();
    const out = JSON.parse(r.content) as { verdict: string; missing: string[] };
    expect(out.verdict).toBe('cannot-tell');
    expect(out.missing).toContain('Who is in the plan');
    expect(r.content).not.toContain('{{money:');
  });

  it('projection.run on a plan with no spending says it cannot tell and gives no chance of success (issue 206)', async () => {
    const plan = { ...exampleHousehold(), budget: [], oneTime: [] };
    const ctx = toolContext(makeStore(plan), fakeEngine({}));
    const r = await executeTool('projection.run', {}, ctx, 'strong');
    const out = JSON.parse(r.content) as { verdict: string; missing: string[]; chanceOfSuccess: unknown };
    expect(out.verdict).toBe('cannot-tell');
    expect(out.missing).toContain('Spending in retirement');
    expect(out.chanceOfSuccess).toBeNull();
    const full = JSON.parse(r.content) as { netWorthAtLongevity: unknown; estateAfterTax: unknown; depletionYear: unknown };
    expect(full.netWorthAtLongevity).toBeNull();
    expect(full.estateAfterTax).toBeNull();
    expect(r.content).not.toContain('{{money:');
    const ready = JSON.parse((await executeTool('projection.run', {}, toolContext(makeStore(), fakeEngine({})), 'strong')).content) as { verdict: string; missing: string[] };
    expect(ready.verdict).toBe('ready');
    expect(ready.missing).toEqual([]);
  });

  it('projection.run gives spending a month in the first full year of retirement as a money token (issue 193)', async () => {
    const store = makeStore();
    const ctx = toolContext(store, fakeEngine({}));
    const r = await executeTool('projection.run', {}, ctx, 'strong');
    const s = (JSON.parse(r.content) as { spendingFirstRetirementYear: { year: number; perMonthToday: number; perMonthFuture: number; moneyToken: string } | null }).spendingFirstRetirementYear;
    const plan = store.getState().plans[store.getState().activePlanId]!;
    const first = plan.household.people.map((x) => x.retirement).reduce((a, b) => (a.year < b.year || (a.year === b.year && a.month <= b.month) ? a : b));
    expect(s).not.toBeNull();
    expect(s!.year).toBe(first.month <= 1 ? first.year : first.year + 1);
    expect(s!.perMonthToday).toBeGreaterThan(0);
    expect(s!.perMonthToday).toBeLessThanOrEqual(s!.perMonthFuture);
    expect(s!.moneyToken).toBe(moneyToken(s!.perMonthToday, s!.perMonthFuture, s!.year));
  });

  it('a household already retired gets the projection\'s first year as its spending figure (issue 193)', async () => {
    const store = makeStore();
    const id = store.getState().activePlanId;
    const plan = store.getState().plans[id]!;
    const retired = { ...plan, household: { ...plan.household, people: plan.household.people.map((x) => ({ ...x, retirement: { year: 2020, month: 6 } })) } };
    const run = await fakeEngine({}).run(retired, 'expected', START_YEAR, false);
    const s = firstRetirementSpending(retired, run.result.projection);
    expect(s).not.toBeNull();
    expect(s!.year).toBe(run.result.projection.startYear);
  });

  it('projection.explain returns the attribution identity rows and quoted basis rows', async () => {
    const ctx = toolContext(makeStore());
    const r = await executeTool('projection.explain', { question: 'why is it only this much' }, ctx, 'strong');
    const out = JSON.parse(r.content) as { horizon: { closing: number; closingToday: number; deflationToToday: number }; byYear: { year: number }[]; basis: { source?: { data: string } }[] };
    expect(out.byYear.length).toBeGreaterThan(30);
    expect(Math.abs(out.horizon.closing - out.horizon.deflationToToday - out.horizon.closingToday)).toBeLessThan(0.01);
    for (const b of out.basis) if (b.source) expect(typeof b.source.data).toBe('string');
  });

  it('pack.lookup returns pack text as quoted, capped data with its basis (criterion 4a)', async () => {
    const ctx = toolContext(makeStore());
    const r = await executeTool('pack.lookup', { locationId: 'us/ca/fremont', path: 'prices.groceries' }, ctx, 'strong');
    const out = JSON.parse(r.content) as { value: unknown; basis: { packId: string; level: string; source?: { data: string } } };
    expect(typeof out.value).toBe('number');
    expect(out.basis.packId).toBeDefined();
    expect(out.basis.source?.data.startsWith('"')).toBe(true);
    const long = quotePackValue({ note: 'x'.repeat(2000), n: 2, list: ['a'] }) as { note: { data: string }; n: number; list: { data: string }[] };
    expect(long.note.data.length).toBe(500);
    expect(long.n).toBe(2);
    expect(long.list[0]!.data).toBe('"a"');
    const unknown = await executeTool('pack.lookup', { locationId: 'nowhere', path: 'prices.groceries' }, ctx, 'strong');
    expect(unknown.isError).toBe(true);
    const missing = JSON.parse((await executeTool('pack.lookup', { locationId: 'us/ca/fremont', path: 'prices.nothing' }, ctx, 'strong')).content) as { value: unknown };
    expect(missing.value).toBeNull();
  });

  it('levers.read hands the engine rows through as data; scenario.fork forks; fillToBracket proposes its card', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const levers = JSON.parse((await executeTool('levers.read', {}, ctx, 'strong')).content) as { beliefs: { label: string }[] };
    expect(levers.beliefs[0]!.label).toBe('Return band');
    const fork = JSON.parse((await executeTool('scenario.fork', { name: 'Six months in Asia' }, ctx, 'strong')).content) as { planId: string };
    expect(store.getState().plans[fork.planId]!.name).toBe('Six months in Asia');
    const ftb = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2032, bracketTopPct: 24 }, ctx, 'strong')).content) as { cardId: string; conversions: { year: number; fromAccountId: string; toAccountId: string }[]; totalConverted: number };
    // the tool proposes the card itself; nothing is written until the household accepts
    const card = store.getState().pendingCards.find((c) => c.id === ftb.cardId)!;
    expect(card.source.kind).toBe('assistant');
    expect(card.changes.length).toBeGreaterThan(0);
    expect(card.changes.every((c) => c.path.startsWith('transfers[') && c.old === undefined)).toBe(true);
    expect(card.changes[0]!.new).toMatchObject({ kind: 'conversion', toAccountId: 'roth-1', generatedBy: { helper: 'fill-to-bracket', bracketTopPct: 24 } });
    expect(ftb.conversions.every((c) => c.year >= 2030 && c.year <= 2032)).toBe(true);
    expect(store.getState().plans['plan-a']!.transfers).toHaveLength(0);
    const bad = await executeTool('conversion.fillToBracket', { fromYear: 2032, toYear: 2030, bracketTopPct: 24 }, ctx, 'strong');
    expect(bad.isError).toBe(true);
  });

  it('conversion.compare returns the engine comparison with a money token on every dollar figure and no verdict', async () => {
    const calls: Record<string, number> = {};
    const ctx = toolContext(makeStore(), fakeEngine(calls));
    const r = await executeTool('conversion.compare', { fromYear: 2030, toYear: 2034, bracketTopPcts: [22, 24, 37] }, ctx, 'strong');
    expect(r.isError).toBeUndefined();
    expect(calls['compareConversions']).toBe(1);
    const out = JSON.parse(r.content) as {
      baseline: { totalConverted: { today: number; future: number; moneyToken: string }; estateAtLongevity: { moneyToken: string } };
      rows: ({ bracketTopPct: number; priced: true; years: number; lifetimeTaxes: { moneyToken: string }; changeAgainstBaseline: { estateAtLongevity: { today: number; moneyToken: string } } } | { bracketTopPct: number; priced: false; reason: string })[];
      rankedByEstate: number[];
      rankedByLifetimeTaxes: number[];
      longevityYear: number;
    };
    expect(out.rows.map((x) => x.bracketTopPct)).toEqual([22, 24, 37]);
    expect(out.baseline.totalConverted.today).toBe(0);
    expect(out.baseline.estateAtLongevity.moneyToken).toMatch(/^\{\{money:-?\d+,-?\d+,\d{4}\}\}$/);
    const row = out.rows[1]!;
    if (!row.priced) throw new Error(row.reason);
    expect(row.years).toBeGreaterThan(0);
    expect(row.lifetimeTaxes.moneyToken).toMatch(/^\{\{money:/);
    expect(row.changeAgainstBaseline.estateAtLongevity.moneyToken).toMatch(/^\{\{money:/);
    const withAfter = JSON.parse(r.content) as { heirsTaxRatePct: number; baseline: { estateAfterTax: { moneyToken: string } }; rows: { priced: boolean; estateAfterTax?: { moneyToken: string }; changeAgainstBaseline?: { estateAfterTax: { moneyToken: string } } }[] };
    expect(withAfter.heirsTaxRatePct).toBe(24);
    expect(withAfter.baseline.estateAfterTax.moneyToken).toMatch(/^\{\{money:/);
    expect(withAfter.rows[1]!.estateAfterTax!.moneyToken).toMatch(/^\{\{money:/);
    expect(withAfter.rows[1]!.changeAgainstBaseline!.estateAfterTax.moneyToken).toMatch(/^\{\{money:/);
    const top = out.rows[2]!;
    expect(top.priced).toBe(false);
    if (!top.priced) expect(top.reason).toMatch(/top bracket/);
    expect(out.rankedByEstate.length).toBe(2);
    expect(out.rankedByLifetimeTaxes.length).toBe(2);
    expect(r.content).not.toMatch(/recommend|\bbest\b|optimal/i);
    // every dollar figure travels as a token: no bare dollar figure field in the payload
    const tokens = r.content.match(/\{\{money:/g) ?? [];
    expect(tokens.length).toBeGreaterThanOrEqual(5 + 2 * 10);
    const desc = toolDefinitions('strong').find((t) => t.name === 'conversion.compare')!.description;
    expect(desc).toMatch(/prices/);
    expect(desc).toMatch(/ranks? .*dollar effect/);
    expect(desc).toMatch(/never call/);
    expect(ctx.store.getState().plans['plan-a']!.transfers).toHaveLength(0);
    const bad = await executeTool('conversion.compare', { fromYear: 2034, toYear: 2030 }, ctx, 'strong');
    expect(bad.isError).toBe(true);
  });
});

describe('format.money and the token (criterion 22a)', () => {
  it('returns a token that renders today\'s dollars first with the future figure and year beside it', async () => {
    const ctx = toolContext(makeStore());
    const r = JSON.parse((await executeTool('format.money', { today: 16_600_000, future: 54_000_000, futureYear: 2069 }, ctx, 'strong')).content) as { token: string; renders: string };
    expect(r.token).toBe('{{money:16600000,54000000,2069}}');
    expect(r.renders).toBe("about $16.6M in today's dollars ($54M in 2069 dollars)");
    expect(renderMoneyTokens(`Net worth comes to ${r.token}.`)).toBe("Net worth comes to about $16.6M in today's dollars ($54M in 2069 dollars).");
    const segments = splitMoneyTokens(`a ${r.token} b`);
    expect(segments.map((s) => s.kind)).toEqual(['text', 'money', 'text']);
    expect(renderMoneyTokens('no token here')).toBe('no token here');
  });
});

// Decision 94: the fields the country module owns are proposed at the module's paths; a path from the plan's earlier
// shape is sent back, and so is a change that would leave the module's section failing its schema.
describe('plan.propose and the module-owned fields', () => {
  const propose = (ctx: ReturnType<typeof toolContext>, path: string, value: unknown) => executeTool('plan.propose', { title: 'x', quote: 'x', changes: [{ path, value }] }, ctx, 'small');

  it('refuses the earlier paths, naming where the field lives now, and writes no card', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const old: [string, unknown, RegExp][] = [
      ['healthcare.segments[0].tier', 'gold', /modules\.us\.coverage/],
      ['healthcare.assumeEnhancedCreditsExtended', true, /modules\.us\.coverage/],
      ['household.people[0].socialInsurance.claimAge', 68, /modules\.us\.benefits/],
      ['household.people[1].socialInsurance', { piaMonthly: 1, claimAge: 67 }, /modules\.us\.benefits/],
      ['household.filingStatus', 'single', /modules\.us\.filingStatus/],
      ['accounts[1].penaltyExempt', true, /modules\.us\.accountRules/],
    ];
    for (const [path, value, where] of old) {
      const r = await propose(ctx, path, value);
      expect(r.isError, path).toBe(true);
      expect(r.content, path).toMatch(/no longer part of the plan/);
      expect(r.content, path).toMatch(where);
    }
    expect(store.getState().pendingCards).toHaveLength(0);
  });

  it('refuses the earlier paths however they are spelled', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    for (const path of ['household.people.0.socialInsurance.claimAge', 'household[people][0][socialInsurance]', 'household[filingStatus]', 'accounts.0.penaltyExempt', 'accounts[0][penaltyExempt]', 'healthcare[segments][0].tier']) {
      const r = await propose(ctx, path, 62);
      expect(r.isError, path).toBe(true);
      expect(r.content, path).toMatch(/no longer part of the plan/);
    }
    expect(store.getState().pendingCards).toHaveLength(0);
  });

  it('refuses a proposed value that carries an earlier field to where it used to live', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const plan = store.getState().plans['plan-a']!;
    const person = plan.household.people[0]!;
    const account = plan.accounts[0]!;
    const cases: [string, unknown, RegExp][] = [
      ['household.people[0]', { ...person, socialInsurance: { piaMonthly: 3400, claimAge: 62 } }, /household\.people\[0\]\.socialInsurance.*modules\.us\.benefits/],
      ['household.people', [{ ...person, socialInsurance: { piaMonthly: 3400, claimAge: 62 } }], /household\.people\[0\]\.socialInsurance/],
      ['accounts[0]', { ...account, penaltyExempt: true }, /accounts\[0\]\.penaltyExempt.*modules\.us\.accountRules/],
      ['accounts', [{ ...account, penaltyExempt: true }], /accounts\[0\]\.penaltyExempt/],
      ['household', { ...plan.household, filingStatus: 'single' }, /household\.filingStatus.*modules\.us\.filingStatus/],
      ['household', { ...plan.household, people: [{ ...person, socialInsurance: { piaMonthly: 1, claimAge: 67 } }] }, /household\.people\[0\]\.socialInsurance/],
    ];
    for (const [path, value, where] of cases) {
      const r = await propose(ctx, path, value);
      expect(r.isError, path).toBe(true);
      expect(r.content, path).toMatch(/no longer part of the plan/);
      expect(r.content, path).toMatch(where);
    }
    // a card cannot replace the whole plan (the path must name something), so the plan root is judged directly
    expect(retiredFieldProblem([], { ...plan, healthcare: { segments: [] } })).toMatch(/^healthcare: .*modules\.us\.coverage/);
    expect(retiredFieldProblem([], { ...plan, accounts: [{ ...account, penaltyExempt: false }] })).toMatch(/^accounts\[0\]\.penaltyExempt: /);
    expect(retiredFieldProblem([], plan)).toBeNull();
    // the same names elsewhere are not the earlier fields: a budget line labelled so, a benefit's own fields
    const fine = await propose(ctx, 'budget[0].label', 'healthcare');
    expect(fine.isError).toBeFalsy();
    expect(store.getState().pendingCards).toHaveLength(1);
  });

  it('accepts the same facts at the module\'s paths, and the committed card writes them', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const now: [string, unknown][] = [
      ['modules.us.coverage.segments[0].tier', 'gold'],
      ['modules.us.benefits[0].claimAge', 68],
      ['modules.us.filingStatus', 'single'],
      ['modules.us.accountRules[0]', { accountId: 'ira-1', penaltyExempt: true }],
    ];
    for (const [path, value] of now) {
      const r = await propose(ctx, path, value);
      expect(r.isError, `${path}: ${r.content}`).toBeUndefined();
    }
    for (const c of [...store.getState().pendingCards]) store.commit(c.id);
    const us = usPlan(store.getState().plans['plan-a']!);
    expect(us.coverage.segments[0]!.tier).toBe('gold');
    expect(us.benefits[0]!.claimAge).toBe(68);
    expect(us.filingStatus).toBe('single');
    expect(us.accountRules).toEqual([{ accountId: 'ira-1', penaltyExempt: true }]);
  });

  it('sends back a change that would leave the section failing its schema, with the path', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const half = await propose(ctx, 'modules.us.benefits[2].claimAge', 67);
    expect(half.isError).toBe(true);
    expect(half.content).toMatch(/modules\.us\.benefits\[2\]: missing field "id"/);
    const unknown = await propose(ctx, 'modules.us.coverage.segmentz', []);
    expect(unknown.content).toMatch(/modules\.us\.coverage: unknown field "segmentz"/);
    const gone = await executeTool('plan.propose', { title: 'x', quote: 'x', changes: [{ path: 'modules.us', remove: true }] }, ctx, 'small');
    expect(gone.content).toMatch(/modules\.us is missing/);
    expect(store.getState().pendingCards).toHaveLength(0);
  });

  it('a decided healthcare path still guards the coverage choices at their new paths', () => {
    const plan = exampleHousehold();
    plan.decisions = [{ id: 'd', kind: 'healthcare', statement: 's', affects: [], madeOn: '2026-11-01' }];
    expect(isDecidedPath(plan, 'modules.us.coverage.segments[0].tier')).toBe(true);
    expect(isDecidedPath(plan, 'modules.us.coverage.segments[0].oopOverrideAnnual')).toBe(false);
    // every spelling of the path is the same field
    expect(isDecidedPath(plan, 'modules.us.coverage.segments.0.tier')).toBe(true);
    expect(isDecidedPath(plan, 'modules[us].coverage.segments.0.planId')).toBe(true);
    expect(isDecidedPath(plan, 'modules.us.coverage.segments.0.oopOverrideAnnual')).toBe(false);
  });
});

// Issue 36: an accepted accounts card left the plan unable to run (no return row for the new accounts).
describe('plan.propose refuses a card after which the plan cannot run', () => {
  const bands = { pessimistic: { nominalMeanPct: 5, deviationPct: 10 }, expected: { nominalMeanPct: 6, deviationPct: 10 }, optimistic: { nominalMeanPct: 7, deviationPct: 10 } };
  const account = { id: 'acct-1', label: 'New brokerage', ownerId: 'joint', taxTreatment: 'taxable', balance: 100_000, contributions: [] };

  it('refuses an account with no return row, names the row, and creates no card', async () => {
    const store = makeStore();
    const n = exampleHousehold().accounts.length;
    const r = await executeTool('plan.propose', { title: 'New account', quote: 'we have a new account', changes: [{ path: `accounts[${n}]`, value: account }] }, toolContext(store), 'strong');
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/perAccount\["acct-1"\] missing/);
    expect(store.getState().pendingCards).toHaveLength(0);
  });

  it('proposes the account with a returnKey naming an existing row, or with its row on the same card, and the committed plan runs', async () => {
    const n = exampleHousehold().accounts.length;
    for (const changes of [
      [{ path: `accounts[${n}]`, value: { ...account, returnKey: 'equity' } }],
      [{ path: `accounts[${n}]`, value: account }, { path: 'assumptions.returnProfile.perAccount.acct-1', value: bands }],
    ]) {
      const store = makeStore();
      const r = await executeTool('plan.propose', { title: 'New account', quote: 'we have a new account', changes }, toolContext(store), 'strong');
      expect(r.isError, r.content).toBeFalsy();
      const card = store.getState().pendingCards[0]!;
      store.commit(card.id);
      const plan = store.getState().plans[store.getState().activePlanId]!;
      await expect(fakeEngine().run(plan, 'expected', 2026, true)).resolves.toBeDefined();
    }
  });

  it('tells the model how an account gets its return', () => {
    const d = toolDefinitions('strong').find((t) => t.name === 'plan.propose')!.description;
    expect(d).toMatch(/returnKey/);
    expect(d).toMatch(/assumptions\.returnProfile\.perAccount/);
    expect(d).toMatch(/expected band/);
  });
});

describe('plan.propose on a fresh plan (issue 36)', () => {
  const person = { id: 'p1', label: 'Person 1', birth: { year: 1975, month: 1 }, retirement: { year: 2030, month: 1 }, longevityAge: 95 };
  it('proposes the first cards of an incomplete plan, and refuses accounts with no return row there too', async () => {
    const store = makeStore(emptyPlan('plan-1', '2026-11-21'));
    const ctx = toolContext(store);
    const people = await executeTool('plan.propose', { title: 'People', quote: 'q', changes: [{ path: 'household.people', value: [person] }] }, ctx, 'strong');
    expect(people.isError, people.content).toBeFalsy();
    const bare = await executeTool('plan.propose', { title: 'Accounts', quote: 'q', changes: [{ path: 'accounts', value: [{ id: 'a1', label: 'Brokerage', ownerId: 'p1', taxTreatment: 'taxable', balance: 100_000, contributions: [] }] }] }, ctx, 'strong');
    expect(bare.isError).toBe(true);
    expect(bare.content).toMatch(/perAccount\["a1"\] missing/);
    const keyed = await executeTool('plan.propose', { title: 'Accounts', quote: 'q', changes: [{ path: 'accounts', value: [{ id: 'a1', label: 'Brokerage', ownerId: 'p1', taxTreatment: 'taxable', balance: 100_000, returnKey: 'equity', contributions: [] }] }] }, ctx, 'strong');
    expect(keyed.isError, keyed.content).toBeFalsy();
  });
});

describe('plan.propose adds several entries to one list in one turn (issue 37)', () => {
  it('a new entry past the list end, after another pending card for the list, is proposed and lands at the end on Accept', async () => {
    const store = makeStore(emptyPlan('plan-1', '2026-11-21'));
    const ctx = toolContext(store);
    const account = (id: string, balance: number) => ({ id, label: id, ownerId: 'joint', taxTreatment: 'taxable', balance, returnKey: 'equity', contributions: [] });
    const first = await executeTool('plan.propose', { title: 'One', quote: 'q', changes: [{ path: 'accounts[0]', value: account('a1', 1) }] }, ctx, 'strong');
    const second = await executeTool('plan.propose', { title: 'Two', quote: 'q', changes: [{ path: 'accounts[1]', value: account('a2', 2) }] }, ctx, 'strong');
    expect(first.isError, first.content).toBeFalsy();
    expect(second.isError, second.content).toBeFalsy();
    // the second waits on the first (one list, Decision 96): out of order is refused, in order both land
    const [c1, c2] = store.getState().pendingCards;
    expect(() => store.commit(c2!.id)).toThrow(/waits for "One"/);
    store.commit(c1!.id);
    store.commit(c2!.id);
    expect(store.getState().plans['plan-1']!.accounts.map((a) => a.id)).toEqual(['a1', 'a2']);
  });
});

describe('plan.propose: new entries past the end of a list (issue 37, review round 1)', () => {
  it('links two new budget lines in one turn to the same goal; each lands after the other on Accept', async () => {
    const plan = exampleHousehold();
    const store = makeStore(plan);
    const ctx = toolContext(store);
    const n = plan.budget.length;
    const goal = 'goal-travel';
    for (const i of [0, 1]) {
      const r = await executeTool('plan.propose', { title: `Line ${i}`, quote: 'q', changes: [{ path: `budget[${n + i}]`, value: { id: `line-${i}`, label: `Line ${i}`, category: 'travel', amount: 1000, frequency: 'yearly' }, servesGoals: [goal] }] }, ctx, 'strong');
      expect(r.isError, r.content).toBeFalsy();
    }
    const [a, b] = store.getState().pendingCards;
    expect(() => store.commit(b!.id)).toThrow(/waits for "Line 0"/);
    store.commit(a!.id);
    store.commit(b!.id);
    const after = store.getState().plans[plan.id]!;
    expect(after.budget.slice(n).map((l) => l.id)).toEqual(['line-0', 'line-1']);
    // the second card was judged with the first applied, so the goal keeps both links (criterion 60(k))
    const backed = after.goals!.find((g) => g.id === goal)!.backedBy ?? [];
    expect(backed.filter((l) => l.entity === 'budget').map((l) => l.id)).toEqual(expect.arrayContaining(['line-0', 'line-1']));
  });

  it('refuses an entry without an id past the end, and takes several on one card in order', async () => {
    const plan = exampleHousehold();
    usPlan(plan).coverage.segments = [];
    const store = makeStore(plan);
    const ctx = toolContext(store);
    const seg = (personId: string) => ({ personId, fromAge: 0, toAge: 64, coverage: 'marketplace', tier: 'silver' });
    const past = await executeTool('plan.propose', { title: 'Second', quote: 'q', changes: [{ path: `${US_PATHS.segments}[1]`, value: seg('person-2') }] }, ctx, 'strong');
    expect(past.isError).toBe(true);
    expect(past.content).toMatch(/without an id goes at the next index; put several such entries on one card/);
    const both = await executeTool('plan.propose', { title: 'Both', quote: 'q', changes: [{ path: `${US_PATHS.segments}[0]`, value: seg('person-1') }, { path: `${US_PATHS.segments}[1]`, value: seg('person-2') }] }, ctx, 'strong');
    expect(both.isError, both.content).toBeFalsy();
    store.commit(store.getState().pendingCards[0]!.id);
    expect(usPlan(store.getState().plans[plan.id]!).coverage.segments.map((x) => x.personId)).toEqual(['person-1', 'person-2']);
  });
});

describe('plan.propose refuses a marketplace segment the location data does not price (issue 37)', () => {
  const seg = (tier: string) => ({ personId: 'person-1', fromAge: 0, toAge: 64, coverage: 'marketplace', tier });
  const commitAll = (store: ReturnType<typeof makeStore>) => store.getState().pendingCards.forEach((c) => store.commit(c.id));

  it('refuses an unpriced tier, naming the priced ones, and accepts a priced one', async () => {
    const store = makeStore(exampleHousehold());
    const ctx = toolContext(store);
    const top = await executeTool('plan.propose', { title: 'Platinum', quote: 'platinum plan', changes: [{ path: `${US_PATHS.segments}[0]`, value: seg('platinum') }] }, ctx, 'strong');
    expect(top.isError).toBe(true);
    expect(top.content).toMatch(/no marketplace prices for platinum for person-1 in us\/ca\/fremont \(priced there: bronze, silver, gold\)/);
    const priced = await executeTool('plan.propose', { title: 'Bronze', quote: 'bronze plan', changes: [{ path: `${US_PATHS.segments}[0]`, value: seg('bronze') }] }, ctx, 'strong');
    expect(priced.isError, priced.content).toBeFalsy();
  });

  it('is not bypassed by another spelling of the path, or by a move to a place that prices fewer tiers', async () => {
    const store = makeStore(exampleHousehold());
    const ctx = toolContext(store);
    const spelled = await executeTool('plan.propose', { title: 'Platinum', quote: 'platinum', changes: [{ path: 'modules[us].coverage.segments[0].tier', value: 'platinum' }] }, ctx, 'strong');
    expect(spelled.isError).toBe(true);
    const gold = await executeTool('plan.propose', { title: 'Gold', quote: 'gold', changes: [{ path: `${US_PATHS.segments}[0]`, value: seg('gold') }] }, ctx, 'strong');
    expect(gold.isError, gold.content).toBeFalsy();
    commitAll(store);
    // the fixture cheaptown prices silver only
    const move = await executeTool('plan.propose', { title: 'Move', quote: 'we move', changes: [{ path: 'household.relocations[0]', value: { id: 'move-1', when: { year: 2028, month: 6 }, homeLocationId: 'us/ca/cheaptown', taxResidence: 'us-ca' } }] }, ctx, 'strong');
    expect(move.isError).toBe(true);
    expect(move.content).toMatch(/gold for person-1 in us\/ca\/cheaptown \(priced there: silver\)/);
  });

  it('judges a card with the cards still pending: a move after a pending gold card is refused', async () => {
    const store = makeStore(exampleHousehold());
    const ctx = toolContext(store);
    const gold = await executeTool('plan.propose', { title: 'Gold', quote: 'gold', changes: [{ path: `${US_PATHS.segments}[0].tier`, value: 'gold' }] }, ctx, 'strong');
    expect(gold.isError, gold.content).toBeFalsy();
    const move = await executeTool('plan.propose', { title: 'Move', quote: 'we move', changes: [{ path: 'household.relocations[0]', value: { id: 'move-1', when: { year: 2028, month: 6 }, homeLocationId: 'us/ca/cheaptown', taxResidence: 'us-ca' } }] }, ctx, 'strong');
    expect(move.isError).toBe(true);
    expect(move.content).toMatch(/gold for person-1 in us\/ca\/cheaptown/);
  });

  it('replays pending cards as Accept would: two pending moves named at one index both count (review round 3)', async () => {
    const store = makeStore(exampleHousehold());
    const ctx = toolContext(store);
    const propose = (changes: unknown[]) => executeTool('plan.propose', { title: 'Fact', quote: 'q', changes }, ctx, 'strong');
    for (const [id, year, location] of [['move-0', 2028, 'us/ca/cheaptown'], ['move-1', 2030, 'us/ca/fremont']] as const) {
      const r = await propose([{ path: 'household.relocations[0]', value: { id, when: { year, month: 1 }, homeLocationId: location, taxResidence: 'us-ca' } }]);
      expect(r.isError, r.content).toBeFalsy();
    }
    const gold = await propose([{ path: `${US_PATHS.segments}[0].tier`, value: 'gold' }]);
    expect(gold.isError).toBe(true);
    expect(gold.content).toMatch(/gold for person-1 in us\/ca\/cheaptown/);
  });

  it('checks the homes the engine prices each year: a January move leaves only the new home', async () => {
    const plan = exampleHousehold();
    plan.household.homeLocationId = 'us/ca/cheaptown';
    plan.household.relocations = [{ id: 'move-1', when: { year: 2026, month: 1 }, homeLocationId: 'us/ca/fremont', taxResidence: 'us-ca' }];
    const store = makeStore(plan);
    const gold = await executeTool('plan.propose', { title: 'Gold', quote: 'gold', changes: [{ path: `${US_PATHS.segments}[0].tier`, value: 'gold' }] }, toolContext(store), 'strong');
    expect(gold.isError, gold.content).toBeFalsy();
  });

  it('lets a plan that already carries an unpriced segment take other cards', async () => {
    const plan = exampleHousehold();
    usPlan(plan).coverage.segments[0] = { ...usPlan(plan).coverage.segments[0]!, tier: 'platinum' };
    const store = makeStore(plan);
    const ctx = toolContext(store);
    const other = await executeTool('plan.propose', { title: 'Usual care cost', quote: 'about 2,000 a year', changes: [{ path: `${US_PATHS.segments}[1].oopOverrideAnnual`, value: 2_000 }] }, ctx, 'strong');
    expect(other.isError, other.content).toBeFalsy();
  });
});

describe('plan.propose judges a card against the committed plan with its blockers applied (Decision 96, criterion 60(h), (k))', () => {
  it('a budget line serving a goal on a pending card is proposed, linked, and lands after the goal', async () => {
    const plan = exampleHousehold();
    const store = makeStore(plan);
    const ctx = toolContext(store);
    const goal = await executeTool('plan.propose', { title: 'Goal', quote: 'a boat', changes: [{ path: `goals[${plan.goals!.length}]`, value: { id: 'goal-boat', statement: 'A boat', kind: 'other', priority: 'want', setOn: '2026-11-21' } }] }, ctx, 'strong');
    expect(goal.isError, goal.content).toBeFalsy();
    const line = await executeTool('plan.propose', { title: 'Boat line', quote: 'q', changes: [{ path: `budget[${plan.budget.length}]`, value: { id: 'boat', label: 'Boat', category: 'other', amount: 1000, frequency: 'yearly' }, servesGoals: ['goal-boat'] }] }, ctx, 'strong');
    expect(line.isError, line.content).toBeFalsy();
    expect(line.content).not.toMatch(/unknown goal/i);
    const [g, l] = store.getState().pendingCards;
    expect(l!.changes.find((c) => c.path.endsWith('.backedBy'))?.entryId).toBe('goal-boat');
    store.commit(g!.id);
    store.commit(l!.id);
    const after = store.getState().plans[plan.id]!;
    expect(after.goals!.find((x) => x.id === 'goal-boat')!.backedBy).toEqual([{ entity: 'budget', id: 'boat' }]);
  });

  it('a card meeting no pending card is proposed against the committed plan alone', async () => {
    const plan = exampleHousehold();
    const store = makeStore(plan);
    const ctx = toolContext(store);
    const acct = await executeTool('plan.propose', { title: 'Account', quote: 'q', changes: [{ path: `accounts[${plan.accounts.length}]`, value: { id: 'z1', label: 'z1', ownerId: 'person-1', taxTreatment: 'taxable', balance: 1, returnKey: 'equity', contributions: [] } }] }, ctx, 'strong');
    expect(acct.isError, acct.content).toBeFalsy();
    // a line at the committed list's end is a new entry at that index, not moved past an account card
    const line = await executeTool('plan.propose', { title: 'Line', quote: 'q', changes: [{ path: `budget[${plan.budget.length}]`, value: { id: 'l9', label: 'L', category: 'travel', amount: 1, frequency: 'yearly' } }] }, ctx, 'strong');
    expect(line.isError, line.content).toBeFalsy();
    expect(store.getState().pendingCards[1]!.changes[0]!.path).toBe(`budget[${plan.budget.length}]`);
  });
});

describe('no tool text names a removed health interview (healthcare by expense, section H5)', () => {
  it('every tool description, on both tiers, leaves out the two removed estimator ids and the health band', () => {
    for (const t of [...toolDefinitions('small'), ...toolDefinitions('strong')]) {
      const text = JSON.stringify(t);
      for (const gone of ['healthcare-costs', 'healthcare-' + 'utilisation', "segment's band"]) expect(text, t.name).not.toContain(gone);
    }
  });
});

describe('plan.propose: care costs as dollars (healthcare by expense, section H5)', () => {
  it('a usual figure on the coverage rows and a first ongoing cost land on cards and commit to a plan with no problem', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    expect(usPlan(store.getState().plans['plan-a']!).coverage.careCosts).toBeUndefined();
    const entry = { id: 'care-1', personId: 'person-1', label: 'Ongoing prescription', amountAnnual: 4_800, fromYear: 2026, growth: 'healthcare', covered: true };
    const r = await executeTool(
      'plan.propose',
      { title: 'Care costs', quote: '$3,000 a year out of pocket and $400 a month for a prescription', changes: [{ path: `${US_PATHS.segments}[0].oopOverrideAnnual`, value: 3_000 }, { path: `${US_PATHS.careCosts}[0]`, value: entry }] },
      ctx,
      'small',
    );
    expect(r.isError, r.content).toBeUndefined();
    for (const id of r.effects!.cardIds!) store.commit(id);
    const us = usPlan(store.getState().plans['plan-a']!);
    expect(us.coverage.segments[0]!.oopOverrideAnnual).toBe(3_000);
    expect(us.coverage.careCosts).toEqual([entry]);
    const plan = store.getState().plans['plan-a']!;
    expect(usModule.plan.problems(plan.modules['us'], plan)).toEqual([]);
  });

  it('a field the entry does not have is refused, naming it', async () => {
    const r = await executeTool('plan.propose', { title: 'Care', quote: 'q', changes: [{ path: `${US_PATHS.careCosts}[0]`, value: { id: 'care-1', personId: 'person-1', label: 'x', amountAnnual: 1, fromYear: 2026, growth: 'healthcare', covered: true, reason: 'y' } }] }, toolContext(makeStore()), 'small');
    expect(r.isError).toBe(true);
    expect(r.content).toContain('reason');
  });
});

describe('plan.propose refuses a path the plan does not have (cards eval, income-from-age)', () => {
  it('refuses income under household, and a key the plan or household does not have, naming the right places', async () => {
    const store = makeStore(exampleHousehold());
    const ctx = toolContext(store);
    const annuity = { id: 'annuity-person-1', label: 'Annuity, Person 1', ownerId: 'person-1', kind: 'annuity', amountPerMonth: 1500, amountBasis: 'month', fromAge: 59.5, startBasis: 'age' };
    const under = await executeTool('plan.propose', { title: 'Annuity', quote: 'q', changes: [{ path: 'household.income[0]', value: annuity }] }, ctx, 'strong');
    expect(under.isError).toBe(true);
    expect(under.content).toMatch(/household has no field "income"/);
    expect(under.content).toMatch(/people, homeLocationId, taxResidence, relocations/);
    const top = await executeTool('plan.propose', { title: 'X', quote: 'q', changes: [{ path: 'pensions[0]', value: annuity }] }, ctx, 'strong');
    expect(top.isError).toBe(true);
    expect(top.content).toMatch(/the plan has no field "pensions"/);
    const whole = await executeTool('plan.propose', { title: 'Household', quote: 'q', changes: [{ path: 'household', value: { ...exampleHousehold().household, income: [annuity] } }] }, ctx, 'strong');
    expect(whole.isError).toBe(true);
    expect(whole.content).toMatch(/household has no field "income"/);
    for (const key of ['people.extra', '0', '']) {
      const odd = await executeTool('plan.propose', { title: 'Household', quote: 'q', changes: [{ path: 'household', value: { ...exampleHousehold().household, [key]: 123 } }] }, ctx, 'strong');
      expect(odd.isError, key).toBe(true);
      expect(odd.content).toContain(`household has no field "${key}"`);
    }
    expect(store.getState().pendingCards).toHaveLength(0);
    const right = await executeTool('plan.propose', { title: 'Annuity', quote: 'q', changes: [{ path: `income[${exampleHousehold().income.length}]`, value: annuity }] }, ctx, 'strong');
    expect(right.isError, right.content).toBeFalsy();
  });
});

describe('plan.propose: a mortgage given as years left (issue 42)', () => {
  it('takes balance, rate and years left; Accept writes the payment worked out from them', async () => {
    const plan = exampleHousehold();
    const home = plan.realEstate.findIndex((r) => r.isPrimaryHome);
    const store = makeStore(plan);
    const r = await executeTool('plan.propose', { title: 'Mortgage', quote: '$300k left at 2.5%, 22 years to go', changes: [{ path: `realEstate[${home}].mortgage`, value: { balance: 300_000, ratePct: 2.5, termYearsLeft: 22 } }] }, toolContext(store), 'strong');
    expect(r.isError, r.content).toBeFalsy();
    store.commit(store.getState().pendingCards[0]!.id);
    const m = store.getState().plans[plan.id]!.realEstate[home]!.mortgage!;
    expect(m.termYearsLeft).toBe(22);
    expect(m.paymentMonthly).toBeCloseTo(1478.52, 2);
  });
  it('still refuses a mortgage with neither a payment nor years left, naming both', async () => {
    const plan = exampleHousehold();
    const home = plan.realEstate.findIndex((r) => r.isPrimaryHome);
    const store = makeStore(plan);
    const r = await executeTool('plan.propose', { title: 'Mortgage', quote: 'q', changes: [{ path: `realEstate[${home}].mortgage`, value: { balance: 300_000, ratePct: 2.5 } }] }, toolContext(store), 'strong');
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/mortgage\.paymentMonthly \(or mortgage\.termYearsLeft\)/);
  });
});

describe('conversion.search and the helper card (criterion 65)', () => {
  it('is strong tier only, and its description leaves the goal and the option to the household', () => {
    expect(toolDefinitions('small').map((t) => t.name)).not.toContain('conversion.search');
    const def = toolDefinitions('strong').find((t) => t.name === 'conversion.search')!;
    expect(def).toBeDefined();
    expect(def.description).toMatch(/household picks the goal and the option/);
    expect(def.description).toMatch(/never call one better, right or the one to pick/);
    expect(def.description).toMatch(/If they have not said which goal, ask them; never pick it for them/);
    expect(def.description).not.toMatch(/recommend|\bbest\b|optimal/i);
  });

  it('asks for the goal when none is given, and runs nothing', async () => {
    const calls: Record<string, number> = {};
    const ctx = toolContext(makeStore(), fakeEngine(calls));
    const r = JSON.parse((await executeTool('conversion.search', {}, ctx, 'strong')).content) as { needsGoal: boolean; note: string };
    expect(r.needsGoal).toBe(true);
    expect(r.note).toMatch(/Ask the household/);
    expect(calls['searchConversions']).toBeUndefined();
  });

  it('returns the options in the goal\'s order with a money token on every dollar figure, and a limited option proposed through fillToBracket equals it to the cent', async () => {
    const calls: Record<string, number> = {};
    const engine = fakeEngine(calls);
    // the example household at 100 Monte Carlo paths: this test reads the output's shape and tokens, not the figures,
    // and a search at 1,000 paths took twice as long (issue 156)
    const plan = exampleHousehold();
    plan.assumptions = { ...plan.assumptions, monteCarloPaths: 100 };
    const store = makeStore(plan);
    const ctx = toolContext(store, engine);
    const r = await executeTool('conversion.search', { goal: 'taxes' }, ctx, 'strong');
    expect(r.isError).toBeUndefined();
    const out = JSON.parse(r.content) as {
      orderedBy: string;
      baseline: Record<string, unknown>;
      options: { position: number; sentence: string; bracketTopPct: number; fromYear: number; toYear: number; limit: 'none' | 'medicare' | 'marketplace'; totalConverted: { moneyToken: string; change: { moneyToken: string } }; lifetimeTaxes: { today: number; moneyToken: string }; lifetimeSurcharges: { moneyToken: string }; estateAfterTax: { moneyToken: string; change: { moneyToken: string } }; monteCarlo?: { chanceOfSuccessPct: number; estateAfterTax10thPercentile: { moneyToken: string }; estateAfterTax90thPercentile: { moneyToken: string } } }[];
    };
    expect(out.orderedBy).toMatch(/lowest lifetime taxes/);
    expect(out.options.length).toBeGreaterThan(0);
    expect(out.options.length).toBeLessThanOrEqual(5);
    // every dollar figure travels as a token: four figures with a change each per option and the baseline, and two
    // Monte Carlo percentiles on the first three options and the baseline
    const withMc = Math.min(3, out.options.length) + 1;
    const tokens = r.content.match(/\{\{money:/g) ?? [];
    expect(tokens.length).toBe((out.options.length + 1) * 8 + withMc * 2);
    for (const o of out.options) {
      expect(o.sentence).toMatch(/^Fills the \d+% bracket/);
      expect(o.estateAfterTax.change.moneyToken).toMatch(/^\{\{money:/);
    }
    expect(out.options[0]!.monteCarlo!.estateAfterTax10thPercentile.moneyToken).toMatch(/^\{\{money:/);
    // the goal's order: lifetime taxes and surcharges, lowest first (the engine's whole-dollar figure)
    const search = (await engine.searchConversions(store.getState().plans['plan-a']!, 'expected', 2026, { goal: 'taxes' })).result;
    expect(out.options.map((o) => o.sentence)).toEqual(search.options.map((o) => o.sentence));
    expect(r.content).not.toMatch(/recommend|\bbest\b|optimal/i);

    // the household picks an option (a limited one where the search returned one); the card carries exactly its schedule
    const pick = out.options.find((o) => o.limit !== 'none') ?? out.options[0]!;
    const option = search.options[pick.position - 1]!;
    const proposed = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: pick.fromYear, toYear: pick.toYear, bracketTopPct: pick.bracketTopPct, limit: pick.limit }, ctx, 'strong')).content) as { cardId: string; limit: string };
    expect(proposed.limit).toBe(pick.limit);
    const card = store.getState().pendingCards.find((c) => c.id === proposed.cardId)!;
    const added = card.changes.filter((c) => c.old === undefined).map((c) => c.new as { when: { year: number }; fromAccountId: string; amount: number });
    const cents = (x: { when: { year: number }; fromAccountId: string; amount: number }) => `${x.when.year}:${x.fromAccountId}:${x.amount.toFixed(2)}`;
    expect(added.map(cents).sort()).toEqual(option.generatedTransfers.map(cents).sort());
  }, 120_000);

  it('a limit reaches the helper: the card is the engine\'s limited schedule and records the limit', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const r = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2037, bracketTopPct: 32, limit: 'medicare' }, ctx, 'strong')).content) as { cardId: string };
    const card = store.getState().pendingCards.find((c) => c.id === r.cardId)!;
    expect(card.title).toMatch(/under the Medicare surcharge/);
    for (const c of card.changes) expect(c.new).toMatchObject({ generatedBy: { helper: 'fill-to-bracket', bracketTopPct: 32, limit: 'medicare' } });
  });

  it('on a plan already holding a helper schedule, the card removes it and keeps the typed conversion: Accept leaves only the new schedule', async () => {
    const store = makeStore();
    const typed = { id: 'typed-conv', kind: 'conversion' as const, fromAccountId: 'ira-2', toAccountId: 'roth-1', amount: 12_345, when: { year: 2031, month: 6 } };
    store.edit('plan-a', 'typed conversion', [store.changeFor('plan-a', 'transfers[0]', 'conversion', typed)]);
    const ctx = toolContext(store);
    const first = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2033, bracketTopPct: 24 }, ctx, 'strong')).content) as { cardId: string };
    store.commit(first.cardId);
    const afterFirst = store.getState().plans['plan-a']!.transfers;
    expect(afterFirst.filter((t) => t.generatedBy?.helper === 'fill-to-bracket').length).toBeGreaterThan(0);
    const second = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2031, toYear: 2034, bracketTopPct: 22 }, ctx, 'strong')).content) as { cardId: string; removesEarlierHelperConversions: number };
    expect(second.removesEarlierHelperConversions).toBe(afterFirst.length - 1);
    const card = store.getState().pendingCards.find((c) => c.id === second.cardId)!;
    const added = card.changes.filter((c) => c.old === undefined).map((c) => c.new);
    store.commit(second.cardId);
    const final = store.getState().plans['plan-a']!.transfers;
    expect(final.find((t) => t.id === 'typed-conv')).toEqual(typed);
    expect(final.filter((t) => t.id !== 'typed-conv')).toEqual(added);
    expect(final.every((t) => t.id === 'typed-conv' || t.generatedBy?.bracketTopPct === 22)).toBe(true);
  });

  it('a plan changed while the schedule is computed gets no card, and a card whose replaced conversion has gone is refused at Accept: a typed conversion is never removed', async () => {
    const store = makeStore();
    const typed: Transfer = { id: 'typed', kind: 'conversion', fromAccountId: 'ira-2', toAccountId: 'roth-1', amount: 9_999, when: { year: 2031, month: 6 } };
    const first = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2030, bracketTopPct: 24 }, toolContext(store), 'strong')).content) as { cardId: string };
    store.commit(first.cardId);
    const n = store.getState().plans['plan-a']!.transfers.length;
    store.edit('plan-a', 'typed', [store.changeFor('plan-a', `transfers[${n}]`, 'conversion', typed)]);
    const removeHelpers = () => {
      const t = store.getState().plans['plan-a']!.transfers;
      const at = t.map((x, i) => (isFillToBracketTransfer(x) ? i : -1)).filter((i) => i >= 0).reverse();
      store.edit('plan-a', 'remove the old schedule', at.map((i) => store.changeFor('plan-a', `transfers[${i}]`, 'old', undefined)));
    };
    // (a) the household edits while the engine computes
    const engine = fakeEngine();
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const gated = { ...engine, fillToBracket: async (...a: Parameters<typeof engine.fillToBracket>) => { const r = await engine.fillToBracket(...a); await gate; return r; } };
    const pending = executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2030, bracketTopPct: 22 }, toolContext(store, gated), 'strong');
    await Promise.resolve();
    const snapshot = store.getState().plans['plan-a']!;
    removeHelpers();
    open();
    const r = await pending;
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/plan changed while the schedule was computed/);
    expect(store.getState().plans['plan-a']!.transfers).toEqual([typed]);
    // (b) the card is proposed, then the old schedule is removed by hand before Accept
    store.replacePlan('plan-a', snapshot, 'restore', { kind: 'form' });
    const restored = store.getState().plans['plan-a']!;
    expect(restored.transfers.some(isFillToBracketTransfer)).toBe(true);
    const card = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2030, bracketTopPct: 22 }, toolContext(store), 'strong')).content) as { cardId: string };
    removeHelpers();
    expect(() => store.commit(card.cardId)).toThrow();
    expect(store.getState().plans['plan-a']!.transfers).toEqual([typed]);
  });

  it('two helper cards made before either is accepted never stack: the second is refused at Accept', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const a = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2031, bracketTopPct: 24 }, ctx, 'strong')).content) as { cardId: string };
    const b = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2031, bracketTopPct: 22 }, ctx, 'strong')).content) as { cardId: string };
    store.commit(a.cardId);
    const afterA = store.getState().plans['plan-a']!.transfers;
    expect(() => store.commit(b.cardId)).toThrow(CardRefusedError);
    expect(store.getState().plans['plan-a']!.transfers).toEqual(afterA);
    expect(afterA.every((t) => t.generatedBy?.bracketTopPct === 24)).toBe(true);
  });

  it('a helper conversion the household recorded a decision on is not replaced', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const first = JSON.parse((await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2031, bracketTopPct: 24 }, ctx, 'strong')).content) as { cardId: string };
    store.commit(first.cardId);
    const id = store.getState().plans['plan-a']!.transfers[0]!.id;
    store.recordDecision({ planId: 'plan-a', kind: 'money', statement: 'Keep this conversion', affects: [{ entity: 'transfers', id }], source: { kind: 'form' } });
    const pendingBefore = store.getState().pendingCards.length;
    const out = await executeTool('conversion.fillToBracket', { fromYear: 2030, toYear: 2031, bracketTopPct: 22 }, ctx, 'strong');
    expect(out.isError).toBe(true);
    expect(out.content).toContain(DECIDED_MESSAGE);
    expect(store.getState().pendingCards.length).toBe(pendingBefore);
  });

  it('conversion.compare and conversion.fillToBracket take the same default accounts, so a row and its card are one schedule', async () => {
    const ctx = toolContext(makeStore());
    const input = { fromYear: 2030, toYear: 2037 };
    const comparison = JSON.parse((await executeTool('conversion.compare', { ...input, bracketTopPcts: [35] }, ctx, 'strong')).content) as { rows: { totalConverted: { future: number } }[] };
    const fill = JSON.parse((await executeTool('conversion.fillToBracket', { ...input, bracketTopPct: 35 }, ctx, 'strong')).content) as { totalConverted: number };
    expect(fill.totalConverted).toBeCloseTo(comparison.rows[0]!.totalConverted.future, 2);
  });
});

// Healthcare by expense, section H5: a person holds the person's listed fields and nothing else, so a proposal
// cannot put any other field on one, by the path into a person or by a value written over one.
describe('plan.propose refuses a field a person does not have (healthcare by expense, criterion 14)', () => {
  // any name outside the list; the names the plan used to hold are refused the same way and by the same rule
  const EXTRA = [['mood', 'calm'], ['health' + 'Profile', { conditions: ['x'] }]] as const;
  const propose = (store: ReturnType<typeof makeStore>, change: Record<string, unknown>) => executeTool('plan.propose', { title: 'x', quote: 'q', changes: [change] }, toolContext(store), 'small');

  for (const [field, value] of EXTRA) {
    it(`"${field}" is refused by its path, on a whole person, in the people list and in the whole household, and no card is made`, async () => {
      const store = makeStore();
      const household = store.getState().plans['plan-a']!.household;
      const person = { ...household.people[0]!, [field]: value };
      const people = [household.people[0]!, { ...household.people[1]!, [field]: value }];
      const changes = [
        { path: `household.people[0].${field}`, value },
        { path: `household.people.0.${field}`, value },
        { path: `household.people[0].${field}.deeper`, value: 1 },
        { path: `household.people[0].${field}`, remove: true },
        { path: 'household.people[0]', value: person },
        { path: 'household.people', value: people },
        { path: 'household', value: { ...household, people } },
      ];
      for (const change of changes) {
        const r = await propose(store, change);
        expect(r.isError, `${change.path}: ${r.content}`).toBe(true);
        expect(r.content).toContain(`a person has no field "${field}"`);
        expect(r.content).toContain(`A person's fields are ${PERSON_FIELDS.join(', ')}`);
      }
      expect(store.getState().pendingCards).toHaveLength(0);
    });
  }

  it('the refusal names the person the field was on', async () => {
    const store = makeStore();
    const household = store.getState().plans['plan-a']!.household;
    const r = await propose(store, { path: 'household', value: { ...household, people: [household.people[0]!, { ...household.people[1]!, mood: 'calm' }] } });
    expect(r.content).toContain('household.people[1]: a person has no field "mood"');
  });

  it('a change to a listed field is accepted, by its path and on a whole person', async () => {
    const store = makeStore();
    const byPath = await propose(store, { path: 'household.people[0].label', value: 'Sam' });
    expect(byPath.isError, byPath.content).toBeUndefined();
    store.commit(store.getState().pendingCards[0]!.id);
    expect(store.getState().plans['plan-a']!.household.people[0]!.label).toBe('Sam');
    const whole = await propose(store, { path: 'household.people[0]', value: { ...store.getState().plans['plan-a']!.household.people[0]!, label: 'Sam again' } });
    expect(whole.isError, whole.content).toBeUndefined();
    store.commit(store.getState().pendingCards[0]!.id);
    expect(Object.keys(store.getState().plans['plan-a']!.household.people[0]!).sort()).toEqual([...PERSON_FIELDS].sort());
    const deep = await propose(store, { path: 'household.people[0].birth.year', value: 1970 });
    expect(deep.isError, deep.content).toBeUndefined();
  });

  it('removing a whole person still makes a card', async () => {
    const plan = exampleHousehold();
    // a third person nothing else in the plan names, so the removal is refused for no other reason
    plan.household.people.push({ ...plan.household.people[1]!, id: 'person-3', label: 'Third' });
    const store = makeStore(plan);
    const r = await propose(store, { path: 'household.people[2]', remove: true });
    expect(r.isError, r.content).toBeUndefined();
    expect(store.getState().pendingCards).toHaveLength(1);
  });
});
