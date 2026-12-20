// @vitest-environment jsdom
// The charts outside the dashboard name every person's age in their readout too (issue 111, review round 1): the
// downturn and spend-down charts build their ages from the household, the debt paydown slices what it is given.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { Report } from '@planner/engine';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import { Downturns } from '../src/forms/Downturns.js';
import { SpendDown } from '../src/forms/SpendDown.js';
import { DebtPaydown } from '../src/reports/DebtPaydown.js';
import { StoreContext } from '../src/state/hooks.js';
import type { EngineClient } from '../src/worker/client.js';
import { fakeEngine, makeStore, START_YEAR } from './assistant-harness.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

/** Arrow to a year on a chart whose years start at `first`, and return the readout's title. */
function titleAt(chart: HTMLElement, first: number, year: number): string | null {
  const svg = chart.querySelector<SVGSVGElement>(':scope > svg')!;
  svg.focus();
  // the first year whatever the chart does with a first press, then step to the year
  fireEvent.keyDown(svg, { key: 'ArrowLeft' });
  fireEvent.keyDown(svg, { key: 'ArrowLeft' });
  for (let k = 0; k < year - first; k++) fireEvent.keyDown(svg, { key: 'ArrowRight' });
  return chart.querySelector('[data-testid="chart-tip"] strong')?.textContent ?? null;
}

const chartOf = (c: HTMLElement, id: string) =>
  waitFor(
    () => {
      const el = c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      if (!el) throw new Error(`no ${id} yet`);
      return el;
    },
    { timeout: 10_000 },
  );

function renderForm(form: typeof Downturns | typeof SpendDown) {
  const store = makeStore();
  const plan = Object.values(store.getState().plans)[0]!;
  const analytics = { client: fakeEngine() as unknown as EngineClient, cache: new ResultCache(), startYear: START_YEAR };
  return render(h(StoreContext.Provider, { value: store }, h(AnalyticsContext.Provider, { value: analytics }, h(form, { plan }))));
}

// the example household: Person 1 born 1969, Person 2 born 1971
const BOTH_2031 = '2031, Person 1 62, Person 2 60';

describe('every person is named in the readout', () => {
  it('the downturn chart', async () => {
    const { container } = renderForm(Downturns);
    fireEvent.click(container.querySelector('[data-action="explore-downturns"]')!);
    const chart = await chartOf(container, 'downturn-chart');
    expect(titleAt(chart, START_YEAR, 2031)).toBe(BOTH_2031);
  });

  it('the spend-down chart', async () => {
    const { container } = renderForm(SpendDown);
    fireEvent.click(container.querySelector('[data-action="explore-spend-down"]')!);
    const chart = await chartOf(container, 'spend-down-chart');
    expect(titleAt(chart, START_YEAR, 2031)).toBe(BOTH_2031);
  });

  it('the debt paydown', () => {
    const years = [2030, 2031, 2032];
    const report = { years, debts: { loans: [{ id: 'car', label: 'Car loan', kind: 'auto', values: [20_000, 10_000, 0], paidOffYear: 2032, owedNow: 20_000 }], total: [20_000, 10_000, 0], debtFreeYear: 2032, interestTotal: { today: 1_000, future: 1_000 } } } as unknown as Report;
    const ages = { label: 'A', ages: [66, 67, 68], others: [{ label: 'B', ages: [64, 65, 66] }] };
    const { container } = render(h(DebtPaydown, { report, ages }));
    const chart = container.querySelector<HTMLElement>('[data-testid="debt-paydown"]')!;
    expect(titleAt(chart, 2030, 2031)).toBe('2031, A 67, B 65');
  });
});
