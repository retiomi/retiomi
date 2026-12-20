// @vitest-environment jsdom
// Issue 86: the savings table shows each year's income, spending, taxes and withdrawals beside the balances, so the
// change in savings can be read off the row. The chart itself is unchanged.
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { render } from '@testing-library/react';
import { runProjection, toToday, yearSpending } from '@planner/engine';
import { fixturePacks } from '../../../packages/engine/test/fixtures/packs.js';
import { exampleHousehold } from '../src/example/household.js';
import { ProjectionBars } from '../src/plan/ProjectionBars.js';
import { deflatorOf, type DeflatorName } from '../src/dashboard/viewmodel.js';
import { formatMoney } from '../src/format/money.js';

describe('the savings table shows the year\'s money flows (issue 86)', () => {
  const plan = exampleHousehold();
  const projection = runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 });
  const run = { projection, summary: {} } as never;
  const view = () => render(h(ProjectionBars, { plan, run }));

  it('has Income, Spending, Taxes and Withdrawn columns matching the engine\'s year rows in today\'s dollars', () => {
    const { container } = view();
    const table = container.querySelector('[data-testid="projection-bars-chart"] table')!;
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent);
    for (const c of ['Income', 'Spending', 'Taxes', 'Withdrawn']) expect(heads).toContain(`${c} (today's dollars)`);
    const col = (label: string) => heads.indexOf(`${label} (today's dollars)`);
    // the first year that draws on savings, so every column is a real figure
    const i = projection.years.findIndex((y) => y.withdrawals > 0);
    expect(i).toBeGreaterThanOrEqual(0);
    const y = projection.years[i]!;
    const d = deflatorOf(y, plan.assumptions.deflator as DeflatorName);
    const cells = [...table.querySelectorAll('tbody tr')[i]!.querySelectorAll('td, th')].map((c) => c.textContent);
    expect(cells[col('Spending')]).toBe(formatMoney(toToday(yearSpending(y), d)));
    expect(cells[col('Income')]).toBe(formatMoney(toToday(y.income, d)));
    expect(cells[col('Taxes')]).toBe(formatMoney(toToday(y.taxes.total, d)));
    expect(cells[col('Withdrawn')]).toBe(formatMoney(toToday(y.withdrawals, d)));
  });

  it('draws no bar for the table-only columns', () => {
    const { container } = view();
    const keys = new Set([...container.querySelectorAll('rect[data-series]')].map((r) => r.getAttribute('data-series')));
    for (const c of ['Income', 'Spending', 'Taxes', 'Withdrawn']) expect(keys.has(c)).toBe(false);
  });
});
