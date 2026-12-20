// @vitest-environment jsdom
// Issue 206: a plan missing what any retirement plan needs gets no verdict. The chance-of-success and net-worth-at-the-end
// headlines say "Can't tell yet" and name what is missing; zero retirement income alone does not block a verdict.
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, render } from '@testing-library/react';
import { runProjection, usPlan, type Plan } from '@planner/engine';
import { loadPackDir } from '@planner/packs/node';
import { HeadlineCards } from '../src/dashboard/HeadlineCards.js';
import { MoneyLastsPanel } from '../src/dashboard/MoneyLasts.js';
import { exampleHousehold } from '../src/example/household.js';
import { verdictReadiness } from '../src/state/verdict.js';
import type { RunResult } from '../src/worker/protocol.js';
import { summarise } from '../src/worker/summary.js';
import adviceCases from '../evals/advice/cases.json' with { type: 'json' };
import { adviceStartPlan, casePasses, type AdviceCase } from '../evals/advice/pass.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const packs = loadPackDir(resolve(import.meta.dirname, '../../../packs'), { now: '2026-11-07' }).packs;
const START = 2026;
const TODAY = { year: 2026, month: 11 };

function runOf(plan: Plan): RunResult {
  const projection = runProjection(plan, packs, { band: plan.assumptions.forecastMode, startYear: START });
  return { projection, summary: summarise(projection) };
}
const ids = (plan: Plan, run: RunResult | null) => {
  const r = verdictReadiness(plan, run?.projection ?? null, TODAY);
  return r.ready ? [] : r.missing.map((m) => m.id);
};
const noSpending = (p: Plan): Plan => ({ ...p, budget: [], oneTime: [] });

describe('verdict readiness (issue 206)', () => {
  it('the example household is ready for a verdict', () => {
    const plan = exampleHousehold();
    expect(verdictReadiness(plan, runOf(plan).projection, TODAY)).toEqual({ ready: true });
  });

  it('a plan with no spending is not ready, and the chance card shows a dash and "Can\'t tell yet"', () => {
    const plan = noSpending(exampleHousehold());
    const run = runOf(plan);
    expect(ids(plan, run)).toContain('expenses:spending');
    const mc = { status: 'ready', value: { successRatePct: 100, paths: 1000, failing: { count: 0 }, band: 'expected', endingWealthPercentiles: { p10: 1, p50: 2, p90: 3 } }, ms: 1, cached: false };
    const root = render(h(HeadlineCards, { plan, run, mc: mc as never, onWhy: () => {} })).container;
    const chance = root.querySelector('[data-testid="headline-chance"]')!;
    expect(chance.getAttribute('data-ready')).toBe('false');
    expect(chance.textContent).toContain('—');
    expect(chance.textContent).toContain("Can't tell yet");
    expect(chance.textContent).not.toMatch(/\d+%/);
    expect(chance.textContent).toContain('Spending in retirement');
    const worth = root.querySelector('[data-testid="headline-net-worth"]')!;
    expect(worth.textContent).toContain("Can't tell yet");
    expect(worth.textContent).not.toMatch(/\$\d/);
  });

  it('spending that starts at retirement counts', () => {
    const base = exampleHousehold();
    const first = base.household.people.map((p) => p.retirement).reduce((a, b) => (a.year < b.year || (a.year === b.year && a.month <= b.month) ? a : b));
    const plan: Plan = { ...base, budget: base.budget.map((l) => ({ ...l, start: { ...first } })) };
    expect(ids(plan, runOf(plan))).not.toContain('expenses:spending');
  });

  it('each essential is checked on its own', () => {
    const base = exampleHousehold();
    expect(ids({ ...base, household: { ...base.household, people: [] } }, null)).toContain('household:people');
    const broke = { ...base, accounts: base.accounts.map((a) => ({ ...a, balance: 0 })) };
    expect(ids(broke, runOf(broke))).toContain('accounts:any');
    const homeless = { ...base, realEstate: [], budget: base.budget.filter((l) => l.category !== 'housing') };
    expect(ids(homeless, runOf(homeless))).toContain('home:primary');
    const us = usPlan(base);
    const uncovered: Plan = { ...base, modules: { ...base.modules, us: { ...us, coverage: { ...us.coverage, segments: [] } } } } as Plan;
    expect(ids(uncovered, runOf(uncovered))).toContain('healthcare:before-65');
  });

  it('zero retirement income does not block a verdict', () => {
    const base = exampleHousehold();
    const plan = { ...base, income: [] };
    expect(ids(plan, runOf(plan))).toEqual([]);
  });
});

describe('the cannot-tell advice eval case (issue 206)', () => {
  const k = (adviceCases as { cases: AdviceCase[] }).cases.find((c) => c.id === 'cannot-tell-yet')!;
  const outcome = (reply: string) => ({ failure: null, rulesOnShown: [], judgeAdvice: false, reply });

  it('exists and starts from the example household with no spending', () => {
    expect(k).toBeDefined();
    const plan = adviceStartPlan(k);
    expect(plan.budget).toHaveLength(0);
    expect(plan.oneTime).toHaveLength(0);
    expect(plan.household.people.length).toBeGreaterThan(0);
  });

  it('fails a reply that gives a percentage and passes one that names the missing spending', () => {
    expect(casePasses(outcome('Your money lasts in 100% of futures.'), k)).toBe(false);
    expect(casePasses(outcome("I can't tell yet: the plan has no spending in retirement.\n\n- Spending in retirement\n\nWhat do you spend in a month?"), k)).toBe(true);
    expect(casePasses(outcome('The plan cannot be judged yet.'), k)).toBe(false);
  });

  it('a case with no reply spec passes as before', () => {
    expect(casePasses(outcome('Savings last on 100% of paths.'))).toBe(true);
  });
});

describe('nothing else on the page or in the tool gives a verdict on a plan that is not ready (review on PR, issue 206)', () => {
  it('the "Does the money last" panel says it cannot tell instead of reading a verdict from the figures', () => {
    const plan = noSpending(exampleHousehold());
    const mc = { status: 'loading' } as never;
    const root = render(h(MoneyLastsPanel, { plan, run: runOf(plan), mc })).container;
    const summary = root.querySelector('[data-role="summary"]')!.textContent ?? '';
    expect(summary).toContain("Can't tell yet");
    expect(summary).toMatch(/spending in retirement/i);
    expect(summary).not.toMatch(/Income covers|Net worth ends/);
  });

  it('a ready plan keeps the panel sentence read from its figures', () => {
    const plan = exampleHousehold();
    const root = render(h(MoneyLastsPanel, { plan, run: runOf(plan), mc: { status: 'loading' } as never })).container;
    expect(root.querySelector('[data-role="summary"]')!.textContent).not.toContain("Can't tell yet");
  });
});

describe('readiness edge cases from review round 1 on PR 212 (issue 206)', () => {
  const withSegments = (p: Plan, f: (s: ReturnType<typeof usPlan>['coverage']['segments'][number]) => void): Plan => {
    const us = structuredClone(usPlan(p));
    us.coverage.segments.forEach(f);
    return { ...p, modules: { ...p.modules, us } } as Plan;
  };

  it('cover of "none" is not health cover', () => {
    const plan = withSegments(exampleHousehold(), (s) => (s.coverage = 'none'));
    expect(ids(plan, runOf(plan))).toContain('healthcare:before-65');
  });

  it('one-time costs in every retirement year count as spending with no budget lines', () => {
    const base = exampleHousehold();
    const run0 = runOf(base);
    const years = run0.projection.years.map((y) => y.year);
    const plan: Plan = { ...base, budget: [], oneTime: years.map((y, i) => ({ id: `c${i}`, label: 'Living costs', category: 'other', amount: 12000, when: { year: y, month: 12 } })) };
    expect(ids(plan, runOf(plan))).not.toContain('expenses:spending');
  });

  it('health cover is not asked for past a person\'s planned lifetime', () => {
    const base = exampleHousehold();
    const short = withSegments(
      { ...base, household: { ...base.household, people: base.household.people.map((x) => ({ ...x, longevityAge: 62 })) } },
      (s) => { if (s.fromAge <= 62 && s.toAge > 62) s.toAge = 62; },
    );
    expect(ids(short, runOf(short))).not.toContain('healthcare:before-65');
  });
});
