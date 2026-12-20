// @vitest-environment jsdom
// Criterion 61 (app half), Decision 102: the dashboard's net-worth-at-the-end card, the scenario comparison and the
// net worth summary line of Reports each show the estate after the heirs' tax beside net worth, labelled with the
// rate, in the dollars that view shows net worth in. (The conversion options section is in conversion-options.test.tsx.)
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { runProjection, type Plan } from '@planner/engine';
import { loadPackDir } from '@planner/packs/node';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import { Comparison } from '../src/dashboard/Comparison.js';
import { HeadlineCards } from '../src/dashboard/HeadlineCards.js';
import { exampleHousehold } from '../src/example/household.js';
import { formatMoney } from '../src/format/money.js';
import { Reports } from '../src/reports/Reports.js';
import { StoreContext } from '../src/state/hooks.js';
import type { EngineClient } from '../src/worker/client.js';
import type { RunResult } from '../src/worker/protocol.js';
import { summarise } from '../src/worker/summary.js';
import { makeStore } from './helpers.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const packs = loadPackDir(resolve(import.meta.dirname, '../../../packs'), { now: '2026-11-07' }).packs;
const START = 2026;

function runOf(plan: Plan): RunResult {
  const projection = runProjection(plan, packs, { band: plan.assumptions.forecastMode, startYear: START });
  return { projection, summary: summarise(projection) };
}

const client = {
  async run(plan: Plan, band: 'expected', startYear: number) {
    const projection = runProjection(plan, packs, { band, startYear });
    return { result: { projection, summary: summarise(projection) }, ms: 1, cached: false };
  },
  monteCarlo: () => new Promise(() => {}),
  benchmark: () => new Promise(() => {}),
} as unknown as EngineClient;

function withContext(plan: Plan, child: ReturnType<typeof h>) {
  const store = makeStore(plan);
  return render(h(StoreContext.Provider, { value: store }, h(AnalyticsContext.Provider, { value: { client, cache: new ResultCache(), startYear: START } }, child)));
}

const lived = (p: Plan): Plan => ({ ...p, assumptions: { ...p.assumptions, deflator: 'lived' } });
const rate = (p: Plan, r: number): Plan => ({ ...p, assumptions: { ...p.assumptions, heirsTaxRatePct: r } });

describe('estate after tax in the app (criterion 61)', () => {
  it('the dashboard end card shows it under net worth, labelled with the rate, in the deflator the card uses', () => {
    for (const plan of [exampleHousehold(), lived(rate(exampleHousehold(), 35))]) {
      const run = runOf(plan);
      const { container } = render(h(HeadlineCards, { plan, run, mc: { status: 'loading' }, onWhy: () => {} }));
      const card = container.querySelector('[data-testid="headline-net-worth"]')!;
      const line = card.querySelector('[data-role="estate-after-tax"]')!;
      const want = plan.assumptions.deflator === 'lived' ? run.summary.estateAfterTax.todayLived : run.summary.estateAfterTax.today;
      expect(line.getAttribute('data-value')).toBe(String(Math.round(want)));
      expect(line.textContent).toContain(`after the heirs' tax at ${plan.assumptions.heirsTaxRatePct ?? 24}%`);
      expect(line.textContent).toContain(formatMoney(want, { compact: true }));
      expect(want).toBeLessThan(plan.assumptions.deflator === 'lived' ? run.summary.netWorth.todayLived : run.summary.netWorth.today);
      cleanup();
    }
  });

  it('the scenario comparison shows it in today’s and future dollars with the rate', async () => {
    const plan = exampleHousehold();
    const run = runOf(plan);
    const { container } = withContext(plan, h(Comparison));
    await waitFor(() => expect(container.querySelector('[data-role="estate-after-tax-today"]')).not.toBeNull());
    expect(container.querySelector('[data-role="estate-after-tax-today"]')!.textContent).toBe(formatMoney(run.summary.estateAfterTax.today));
    expect(container.querySelector('[data-role="estate-after-tax-future"]')!.textContent).toContain(formatMoney(run.summary.estateAfterTax.future));
    expect(container.textContent).toContain("Estate after the heirs' tax at 24% (today's dollars)");
  });

  it('Reports’ net worth summary line ends with it in the view’s dollars', async () => {
    for (const plan of [exampleHousehold(), lived(rate(exampleHousehold(), 40))]) {
      const run = runOf(plan);
      const { container } = withContext(plan, h(Reports, { plan }));
      await waitFor(() => expect(container.querySelector('[data-testid="report-networth"] [data-role="summary"]')).not.toBeNull());
      const text = container.querySelector('[data-testid="report-networth"] [data-role="summary"]')!.textContent!;
      const want = plan.assumptions.deflator === 'lived' ? run.summary.estateAfterTax.todayLived : run.summary.estateAfterTax.today;
      expect(text).toContain(`${formatMoney(want, { compact: true })} after the heirs' tax at ${plan.assumptions.heirsTaxRatePct ?? 24}%`);
      cleanup();
    }
  });
});
