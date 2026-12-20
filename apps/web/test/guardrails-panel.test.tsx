// @vitest-environment jsdom
// "With guardrails" (Decision 106, criterion 67): the section's working, failed, nothing-to-act-on and
// no-retirement-years states; both chances with the plan's first; a chart and its table for each plan; the cuts and the
// lifetime difference in words, with the no-cut wording when there is none; the counterpart named; never the words
// better, best, should or recommend; and Use guardrails from retirement only for a plan with none, putting a card and
// changing nothing until it is accepted. The engine is faked; the shape it answers with is the engine's own.
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement as h } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { withGuardrails, type GuardrailCounterpart, type GuardrailExploration, type GuardrailFigures, type Plan } from '@planner/engine';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import { sectionsFor } from '../src/dashboard/Dashboard.js';
import { COUNTERPART, GuardrailsPanel, NO_CUT, NO_RETIREMENT_YEARS, NOTHING_TO_ACT_ON, WORKING } from '../src/dashboard/Guardrails.js';
import { exampleHousehold } from '../src/example/household.js';
import { StoreContext } from '../src/state/hooks.js';
import type { PlanStore } from '../src/state/store.js';
import type { EngineClient } from '../src/worker/client.js';
import type { RunResult } from '../src/worker/protocol.js';
import { makeStore } from './helpers.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

const YEARS = [2040, 2041, 2042];

function figures(over: Partial<GuardrailFigures> = {}): GuardrailFigures {
  return {
    successRatePct: 82,
    spendingByYear: YEARS.map((year, i) => ({ year, p10: 90_000 + i, p50: 100_000 + i, p90: 110_000 + i })),
    cutSharePct: 0,
    medianYearsCut: null,
    medianFirstCutYear: null,
    medianLowestPct: null,
    lowestPct: null,
    lifetimeSpendingToday: 3_000_000,
    ...over,
  };
}

const CUT = { cutSharePct: 50, medianYearsCut: 4, medianFirstCutYear: 2041, medianLowestPct: 81, lowestPct: 70 };

/** A whole report: the plan at 82%, the counterpart at 91%, half the guarded plan's futures cut. */
function whole(kind: GuardrailCounterpart, cut: Partial<GuardrailFigures> = CUT): GuardrailExploration {
  const guarded = figures({ ...cut, lifetimeSpendingToday: 2_900_000 });
  const plain = figures();
  const mine = COUNTERPART[kind].guarded === 'plan' ? guarded : plain;
  const theirs = COUNTERPART[kind].guarded === 'plan' ? plain : guarded;
  return {
    reason: null,
    counterpart: kind,
    retirementYear: 2040,
    endYear: 2042,
    paths: 1000,
    seed: 7,
    chances: { planPct: 82, counterpartPct: 91 },
    plan: { ...mine, successRatePct: 82 },
    other: { ...theirs, successRatePct: 91 },
    lifetimeDifferenceToday: theirs.lifetimeSpendingToday - mine.lifetimeSpendingToday,
  };
}

const nothingToActOn: GuardrailExploration = { reason: 'noOptionalSpending', counterpart: null, retirementYear: 2040, endYear: 2042, paths: 1000, seed: 7, chances: null, plan: null, other: null, lifetimeDifferenceToday: null };
const noRetirementYears: GuardrailExploration = { reason: 'noRetirementYears', counterpart: 'guardrailsAdded', retirementYear: 2090, endYear: 2042, paths: 1000, seed: 7, chances: { planPct: 82, counterpartPct: 91 }, plan: null, other: null, lifetimeDifferenceToday: null };

function mount(answer: () => Promise<GuardrailExploration>, plan: Plan = exampleHousehold()): { root: HTMLElement; store: PlanStore; plan: Plan; calls: () => number } {
  let calls = 0;
  const client = {
    exploreGuardrails: () => {
      calls += 1;
      return answer().then((result) => ({ result, ms: 1, cached: false }));
    },
  } as unknown as EngineClient;
  const store = makeStore(plan);
  const person = plan.household.people[0]!;
  const run = { projection: { years: YEARS.map((year, i) => ({ year, ages: { [person.id]: 65 + i } })) } } as unknown as RunResult;
  const view = render(
    h(StoreContext.Provider, { value: store }, h(AnalyticsContext.Provider, { value: { client, startYear: 2026, cache: new ResultCache() } }, h(GuardrailsPanel, { plan, run }))),
  );
  return { root: view.container, store, plan, calls: () => calls };
}

const ready = async (root: HTMLElement, selector: string): Promise<void> => {
  await waitFor(() => expect(root.querySelector(selector)).not.toBeNull());
};
const text = (root: HTMLElement): string => root.textContent ?? '';

describe('the section is mounted in both places', () => {
  it('straight after the 4% section in the summary set and in Withdrawals and transfers, and nowhere else', () => {
    for (const topic of ['summary', 'money-flows'] as const) {
      const sections = [...sectionsFor(topic)];
      expect(sections.indexOf('guardrails')).toBe(sections.indexOf('benchmark') + 1);
    }
    for (const topic of ['household', 'accounts', 'home', 'debts', 'income', 'expenses', 'healthcare', 'live-travel', 'estate'] as const) {
      expect(sectionsFor(topic).has('guardrails')).toBe(false);
    }
  });
});

describe('the states', () => {
  it('working: says so and shows no figures', () => {
    const { root } = mount(() => new Promise(() => undefined));
    expect(text(root)).toContain(WORKING);
    expect(root.querySelector('[data-testid="guardrails-figures"]')).toBeNull();
    expect(root.querySelector('[data-testid="guardrails-charts"]')).toBeNull();
  });

  it('failed: shows the engine\'s message and no figures', async () => {
    const { root } = mount(() => Promise.reject(new Error('boom')));
    await ready(root, '[role="alert"]');
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('boom');
    expect(root.querySelector('[data-testid="guardrails-figures"]')).toBeNull();
    expect(root.querySelector('[data-testid="guardrails-charts"]')).toBeNull();
  });

  it('nothing to act on: says so and shows no figures', async () => {
    const { root } = mount(() => Promise.resolve(nothingToActOn));
    await ready(root, '[data-role="none"]');
    expect(text(root)).toContain(NOTHING_TO_ACT_ON);
    expect(root.querySelector('[data-testid="guardrails-figures"]')).toBeNull();
    expect(root.querySelector('[data-testid="guardrails-charts"]')).toBeNull();
    expect(root.querySelector('[data-action="use-guardrails"]')).toBeNull();
  });

  it('no retirement years: both chances and that wording, and nothing else', async () => {
    const { root } = mount(() => Promise.resolve(noRetirementYears));
    await ready(root, '[data-role="no-retirement-years"]');
    expect(text(root)).toContain(NO_RETIREMENT_YEARS);
    const chance = root.querySelector('[data-field="chance"]')!.textContent!;
    expect(chance).toContain('Your plan 82%');
    expect(chance).toContain('91%');
    expect(root.querySelector('[data-field="cuts"]')).toBeNull();
    expect(root.querySelector('[data-field="lifetime"]')).toBeNull();
    expect(root.querySelector('[data-testid="guardrails-charts"]')).toBeNull();
  });
});

describe('with figures', () => {
  it('both chances with the plan\'s first, a chart and its table for each plan, the cuts and the difference in words, the counterpart named', async () => {
    const { root, calls } = mount(() => Promise.resolve(whole('guardrailsAdded')));
    await ready(root, '[data-testid="guardrails-charts"]');
    expect(calls()).toBe(1);
    const chance = root.querySelector('[data-field="chance"]')!.textContent!;
    expect(chance.indexOf('Your plan 82%')).toBeGreaterThanOrEqual(0);
    expect(chance.indexOf('Your plan 82%')).toBeLessThan(chance.indexOf('91%'));
    expect(chance).toContain('1,000 simulated futures');
    // a chart and a table for each plan, each table with one row per retirement year
    for (const id of ['guardrails-chart-plan', 'guardrails-chart-other']) {
      const chart = root.querySelector(`[data-testid="${id}"]`)!;
      expect(chart.querySelector('svg [data-series="today"]')).not.toBeNull();
      expect(chart.querySelector('svg [data-series="band"]')).not.toBeNull();
      expect(chart.querySelector('svg [data-series="future"]')).toBeNull();
      const rows = [...chart.querySelectorAll('[data-testid="chart-table"] tbody tr')];
      expect(rows.map((r) => Number(r.querySelector('th')!.textContent))).toEqual(YEARS);
    }
    const cuts = root.querySelector('[data-field="cuts"]')!.textContent!;
    expect(cuts).toContain('50 in 100');
    expect(cuts).toContain('4 years');
    expect(cuts).toContain('2041');
    expect(cuts).toContain('81%');
    expect(cuts).toContain('70%');
    const lifetime = root.querySelector('[data-field="lifetime"]')!;
    expect(lifetime.getAttribute('data-difference')).toBe('-100000');
    expect(lifetime.textContent).toContain('less');
    expect(lifetime.textContent).toContain('difference between the two middle figures');
    const named = root.querySelector('[data-role="counterpart"]')!;
    expect(named.getAttribute('data-kind')).toBe('guardrailsAdded');
    expect(named.textContent).toContain('guardrails on optional spending from retirement');
  });

  it('each of the four counterparts is named in its own words, and a guarded plan\'s cuts are the plan\'s', async () => {
    const seen = new Set<string>();
    for (const kind of Object.keys(COUNTERPART) as GuardrailCounterpart[]) {
      const { root } = mount(() => Promise.resolve(whole(kind)));
      await ready(root, '[data-testid="guardrails-charts"]');
      const named = root.querySelector('[data-role="counterpart"]')!.textContent!;
      expect(named).toContain(COUNTERPART[kind].label);
      expect(named).toContain(COUNTERPART[kind].is);
      seen.add(named);
      const cuts = root.querySelector('[data-field="cuts"]')!.textContent!;
      expect(cuts.startsWith(COUNTERPART[kind].guarded === 'plan' ? 'In your plan' : COUNTERPART[kind].label)).toBe(true);
      expect(root.querySelector('[data-field="lifetime"]')!.textContent).toContain(COUNTERPART[kind].guarded === 'plan' ? 'more' : 'less');
      cleanup();
    }
    expect(seen.size).toBe(4);
  });

  it('with no cut in any future it says so, and never "typically"', async () => {
    const { root } = mount(() => Promise.resolve(whole('guardrailsAdded', {})));
    await ready(root, '[data-testid="guardrails-charts"]');
    const cuts = root.querySelector('[data-field="cuts"]')!.textContent!;
    expect(cuts).toContain(NO_CUT);
    expect(cuts).not.toContain('typically');
    expect(cuts).not.toContain('0 years');
  });
});

describe('the wording', () => {
  it('never says better, best, should or recommend, in any state', async () => {
    const states: [() => Promise<GuardrailExploration>, string][] = [
      [() => new Promise(() => undefined), '[data-role="working"]'],
      [() => Promise.reject(new Error('the plan has a value the engine cannot price')), '[role="alert"]'],
      [() => Promise.resolve(nothingToActOn), '[data-role="none"]'],
      [() => Promise.resolve(noRetirementYears), '[data-role="no-retirement-years"]'],
      [() => Promise.resolve(whole('guardrailsAdded', {})), '[data-testid="guardrails-charts"]'],
      ...(Object.keys(COUNTERPART) as GuardrailCounterpart[]).map((kind): [() => Promise<GuardrailExploration>, string] => [() => Promise.resolve(whole(kind)), '[data-testid="guardrails-charts"]']),
    ];
    for (const [answer, selector] of states) {
      const { root } = mount(answer);
      await ready(root, selector);
      const words = text(root).toLowerCase();
      for (const banned of ['better', 'best', 'should', 'recommend']) expect(words, `${selector}: "${banned}"`).not.toContain(banned);
      cleanup();
    }
  });
});

describe('Use guardrails from retirement', () => {
  it('shows for a plan with no guardrails, puts a card, and changes nothing until the card is accepted', async () => {
    const { root, store, plan } = mount(() => Promise.resolve(whole('guardrailsAdded')));
    await ready(root, '[data-action="use-guardrails"]');
    const before = JSON.stringify(store.getState().plans[plan.id]);
    act(() => void fireEvent.click(root.querySelector('[data-action="use-guardrails"]')!));
    const pending = store.getState().pendingCards;
    expect(pending.length).toBe(1);
    expect(pending[0]!.status).toBe('pending');
    expect(pending[0]!.changes).toEqual([{ path: 'strategy', label: 'strategy', old: plan.strategy, new: withGuardrails(plan).strategy }]);
    expect(JSON.stringify(store.getState().plans[plan.id])).toBe(before);
    // accepting the card is what changes the plan
    act(() => store.commit(pending[0]!.id));
    expect(store.getState().plans[plan.id]!.strategy).toEqual(withGuardrails(plan).strategy);
  });

  it('shows for an unguarded spend-down too, and never for a plan that already has guardrails', async () => {
    const a = mount(() => Promise.resolve(whole('spendDownGuardrailAdded')));
    await ready(a.root, '[data-testid="guardrails-charts"]');
    expect(a.root.querySelector('[data-action="use-guardrails"]')).not.toBeNull();
    cleanup();
    for (const kind of ['guardrailsRemoved', 'spendDownGuardrailRemoved'] as const) {
      const { root } = mount(() => Promise.resolve(whole(kind)), withGuardrails(exampleHousehold()));
      await ready(root, '[data-testid="guardrails-charts"]');
      expect(root.querySelector('[data-action="use-guardrails"]')).toBeNull();
      cleanup();
    }
  });
});

describe('round 1 review findings', () => {
  const spending = (years: number[], v = [90_000, 100_000, 110_000]) => years.map((year) => ({ year, p10: v[0]!, p50: v[1]!, p90: v[2]! }));
  const withYears = (x: GuardrailExploration, years: number[], v?: number[]): GuardrailExploration => ({
    ...x,
    retirementYear: years[0]!,
    endYear: years[years.length - 1]!,
    plan: { ...x.plan!, spendingByYear: spending(years, v) },
    other: { ...x.other!, spendingByYear: spending(years, v) },
  });

  it('a one-year retirement still draws the median and the range in each chart', async () => {
    const { root } = mount(() => Promise.resolve(withYears(whole('guardrailsAdded'), [2042])));
    await ready(root, '[data-testid="guardrails-charts"]');
    for (const id of ['guardrails-chart-plan', 'guardrails-chart-other']) {
      const chart = root.querySelector(`[data-testid="${id}"]`)!;
      expect(chart.querySelector('svg circle[data-series="today"]')).not.toBeNull();
      const bar = chart.querySelector('svg line[data-series="band"]')!;
      expect(bar).not.toBeNull();
      expect(Number(bar.getAttribute('y1'))).not.toBe(Number(bar.getAttribute('y2')));
      expect(chart.querySelectorAll('[data-testid="chart-table"] tbody tr').length).toBe(1);
    }
  });

  it('two instances on one page each label their own region', async () => {
    const plan = exampleHousehold();
    const client = { exploreGuardrails: () => Promise.resolve({ result: whole('guardrailsAdded'), ms: 1, cached: false }) } as unknown as EngineClient;
    const run = { projection: { years: YEARS.map((year) => ({ year, ages: {} })) } } as unknown as RunResult;
    const panel = () => h(GuardrailsPanel, { plan, run });
    const view = render(h(StoreContext.Provider, { value: makeStore(plan) }, h(AnalyticsContext.Provider, { value: { client, startYear: 2026, cache: new ResultCache() } }, panel(), panel())));
    await waitFor(() => expect(view.container.querySelectorAll('[data-testid="guardrails-charts"]').length).toBe(2));
    const panels = [...view.container.querySelectorAll('[data-testid="panel-guardrails"]')];
    const ids = panels.map((p) => p.getAttribute('aria-labelledby')!);
    expect(new Set(ids).size).toBe(2);
    panels.forEach((p, i) => expect(p.querySelector('h3')!.id).toBe(ids[i]));
  });

  it('a plan with a guardrails phase and a guarded spend-down: the counterpart is said to keep the spend-down, never to follow the budget in every year', async () => {
    const plan = exampleHousehold();
    const person = plan.household.people[0]!;
    plan.strategy = {
      ...(plan.strategy ?? {}),
      spending: [
        { id: 'g', start: { kind: 'start' }, policy: { kind: 'guardrails', triggerPct: 5, cutPct: 10, maxCutPct: 30 } as never },
        { id: 't', start: { kind: 'age', personId: person.id, age: 80 } as never, policy: { kind: 'target', personId: person.id, age: 95, floorToday: 0, guardrail: { triggerPct: 5, cutPct: 10, maxCutPct: 30 } } },
      ],
    };
    const { root } = mount(() => Promise.resolve(whole('guardrailsRemoved')), plan);
    await ready(root, '[data-testid="guardrails-charts"]');
    const named = root.querySelector('[data-role="counterpart"]')!.textContent!;
    expect(named).toMatch(/spend-down/);
    expect(named).not.toMatch(/every year/);
    cleanup();
    // a plan with guardrails only says nothing about a spend-down
    const plain = mount(() => Promise.resolve(whole('guardrailsRemoved')), withGuardrails(exampleHousehold()));
    await ready(plain.root, '[data-testid="guardrails-charts"]');
    expect(plain.root.querySelector('[data-role="counterpart"]')!.textContent).not.toMatch(/spend-down/);
  });

  it('the table names the ends of the range, true when every future spends the same', async () => {
    const { root } = mount(() => Promise.resolve(withYears(whole('guardrailsAdded'), YEARS, [100, 100, 100])));
    await ready(root, '[data-testid="guardrails-charts"]');
    const head = root.querySelector('[data-testid="guardrails-chart-plan"] thead')!.textContent!;
    expect(head).not.toMatch(/futures spend (less|more) than/);
    expect(head).toMatch(/10th percentile/);
    expect(head).toMatch(/90th percentile/);
  });

  it('a share of cut futures too small to round to 1 in 100 is never written as 0 in 100', async () => {
    const { root } = mount(() => Promise.resolve(whole('guardrailsAdded', { ...CUT, cutSharePct: 0.1, medianYearsCut: 1 })));
    await ready(root, '[data-testid="guardrails-charts"]');
    const cuts = root.querySelector('[data-field="cuts"]')!.textContent!;
    expect(cuts).not.toContain('0 in 100 simulated futures');
    expect(cuts).toContain('fewer than 1 in 100 simulated futures');
    expect(cuts).toContain('1 year');
  });
});

