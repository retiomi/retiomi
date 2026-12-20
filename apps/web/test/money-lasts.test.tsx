// @vitest-environment jsdom
// Issue 195: the "Does the money last" panel under the Summary's headline numbers. Net worth by year above income and
// spending by year, on one shared year axis, with each year's gap marked, debt payoffs and ending spending lines
// marked, and one readout per year across both plots.
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { fireEvent, render } from '@testing-library/react';
import { existsSync, readFileSync } from 'node:fs';
import { buildReport, runMonteCarlo, runProjection, toToday, yearSpending, type Plan } from '@planner/engine';
import { fixturePacks } from '../../../packages/engine/test/fixtures/packs.js';
import { exampleHousehold } from '../src/example/household.js';
import { sectionsFor } from '../src/dashboard/Dashboard.js';
import { MoneyLastsChart } from '../src/charts/MoneyLastsChart.js';
import { deflatorOf, moneyLastsMarkers, moneyLastsSummary, moneyLastsView, type DeflatorName } from '../src/dashboard/viewmodel.js';
import { formatMoney } from '../src/format/money.js';

const packs = fixturePacks();
const run = (plan: Plan) => runProjection(plan, packs, { band: 'expected', startYear: 2026 });
const loansOf = (plan: Plan, projection: ReturnType<typeof run>) => buildReport(plan, projection, plan.assumptions.deflator).debts.loans;

describe('the money-lasts panel (issue 195)', () => {
  const plan = exampleHousehold();
  const projection = run(plan);
  const deflator = plan.assumptions.deflator as DeflatorName;
  const view = moneyLastsView(plan, projection, deflator, loansOf(plan, projection));

  it('sits right after the headline numbers on the Summary', () => {
    const order = [...sectionsFor('summary')];
    expect(order[order.indexOf('headlines') + 1]).toBe('money-lasts');
    expect(order.indexOf('money-lasts')).toBeLessThan(order.indexOf('coverage'));
  });

  it('comes before the savings chart in the pinned layout too', () => {
    // layout B renders these two in order under the pin; on a phone the savings chart is visible (bound: source order)
    const file = ['src/plan/PlanPanel.tsx', 'apps/web/src/plan/PlanPanel.tsx'].find((f) => existsSync(f))!;
    const src = readFileSync(file, 'utf8');
    expect(src.indexOf('<MoneyLastsBelowPin plan={plan} />')).toBeGreaterThan(0);
    expect(src.indexOf('<MoneyLastsBelowPin plan={plan} />')).toBeLessThan(src.indexOf('<ChartBelowPin plan={plan} />'));
  });

  it('draws the simulated range for a one-year plan', () => {
    const startYear = projection.years[projection.years.length - 1]!.year;
    const one = runProjection(plan, packs, { band: 'expected', startYear });
    const mc = runMonteCarlo(plan, packs, { band: 'expected', startYear, paths: 10, seed: 42 });
    expect(one.years).toHaveLength(1);
    const b = mc.netWorthBandsByYear;
    const v = moneyLastsView(plan, one, 'general', [], { low: b.map((x) => x.p10), high: b.map((x) => x.p90) });
    const { container } = render(h(MoneyLastsChart, { view: v, ages: undefined }));
    expect(container.querySelector('[data-series="band"]')).not.toBeNull();
  });

  it('puts each year at the same x in the net worth line and the cash-flow bars', () => {
    const { container } = render(h(MoneyLastsChart, { view, ages: undefined }));
    const points = [...container.querySelectorAll('[data-role="net-worth-point"]')];
    const bars = [...container.querySelectorAll('[data-role="cash-year"]')];
    expect(points.length).toBe(view.years.length);
    expect(bars.length).toBe(view.years.length);
    points.forEach((p, i) => {
      expect(p.getAttribute('data-year')).toBe(bars[i]!.getAttribute('data-year'));
      expect(Number(p.getAttribute('cx'))).toBeCloseTo(Number(bars[i]!.getAttribute('data-x')), 6);
    });
  });

  it('reads out income, spending, the gap and net worth for a year, matching the run in today\'s dollars', () => {
    const { container, getByTestId } = render(h(MoneyLastsChart, { view, ages: undefined }));
    fireEvent.keyDown(container.querySelector('svg[role="img"]')!, { key: 'Home' });
    const tip = getByTestId('chart-tip').textContent ?? '';
    const y = projection.years[0]!;
    const d = deflatorOf(y, deflator);
    const income = toToday(y.income, d);
    const spending = toToday(yearSpending(y) + y.debtPayments, d);
    const c = (v: number) => formatMoney(v, { compact: true });
    expect(tip).toContain(`Income${c(income)}`);
    expect(tip).toContain(`Spending${c(spending)}`);
    expect(tip).toContain(income >= spending ? `Surplus${c(income - spending)}` : `Shortfall${c(spending - income)}`);
    expect(tip).toContain(`Net worth at year end${c(toToday(y.netWorthEnd, d))}`);
  });

  it('marks shortfall and surplus years differently', () => {
    const synthetic = { ...view, years: [2027, 2028], income: { today: [100, 300], future: [100, 300] }, spending: { today: [200, 200], future: [200, 200] }, gap: { today: [-100, 100], future: [-100, 100] }, netWorth: { today: [1000, 1100], future: [1000, 1100] }, band: null, markers: [] };
    const { container } = render(h(MoneyLastsChart, { view: synthetic, ages: undefined }));
    const gaps = [...container.querySelectorAll('[data-role="gap"]')].map((g) => [g.getAttribute('data-year'), g.getAttribute('data-gap')]);
    expect(gaps).toEqual([
      ['2027', 'shortfall'],
      ['2028', 'surplus'],
    ]);
  });

  it('marks the year a debt is paid off and the year a spending line ends', () => {
    const withTuition: Plan = {
      ...plan,
      budget: [...plan.budget, { id: 'tuition', category: 'education', label: 'tuition', amount: 44000, frequency: 'yearly', essential: true, deductible: false, start: null, end: { year: 2030, month: 6 }, scope: 'everywhere' } as Plan['budget'][number]],
    };
    const markers = moneyLastsMarkers(withTuition, run(withTuition), [{ label: 'Home', kind: 'mortgage', paidOffYear: 2038 }, { label: 'Car loan', kind: 'auto', paidOffYear: 2029 }]);
    expect(markers).toContainEqual({ year: 2038, label: 'Home mortgage paid off' });
    expect(markers).toContainEqual({ year: 2029, label: 'Car loan paid off' });
    expect(markers).toContainEqual({ year: 2030, label: 'Tuition ends' });
  });

  it('leaves out a payoff or line end outside the plan\'s years', () => {
    const markers = moneyLastsMarkers(plan, projection, [{ label: 'Old loan', kind: 'auto', paidOffYear: 1999 }, { label: 'Open', kind: 'auto', paidOffYear: null }]);
    expect(markers.some((m) => m.label.startsWith('Old loan') || m.label.startsWith('Open'))).toBe(false);
    const late = { ...projection, milestones: [...projection.milestones, { year: 2999, kind: 'retirement', label: 'Far retires' }] } as typeof projection;
    expect(moneyLastsMarkers(plan, late, []).some((m) => m.year === 2999)).toBe(false);
    const synthetic = { ...view, markers: [{ year: 1990, label: 'Before the plan' }] };
    const { container } = render(h(MoneyLastsChart, { view: synthetic, ages: undefined }));
    expect([...container.querySelectorAll('.event-label')].some((t) => t.textContent === 'Before the plan')).toBe(false);
  });

  it('writes the summary sentence from the figures', () => {
    const base = { ...view, years: [2027, 2028, 2029, 2030], netWorth: { today: [1000, 900, 950, 1200], future: [0, 0, 0, 0] }, startNetWorth: 1000 };
    const early = moneyLastsSummary({ ...base, gap: { today: [-50, -10, 20, 30], future: [0, 0, 0, 0] } });
    expect(early).toBe('Spending is more than income until 2029; savings make up the difference. Net worth ends above where it starts.');
    const never = moneyLastsSummary({ ...base, gap: { today: [10, 10, 10, 10], future: [0, 0, 0, 0] } });
    expect(never).toBe('Income covers spending in every year. Net worth ends above where it starts.');
    const always = moneyLastsSummary({ ...base, gap: { today: [-1, -1, -1, -1], future: [0, 0, 0, 0] }, netWorth: { today: [1000, 800, 600, 400], future: [0, 0, 0, 0] } });
    expect(always).toBe('Spending is more than income every year; savings make up the difference. Net worth ends below where it starts.');
    const late = moneyLastsSummary({ ...base, gap: { today: [10, 10, -5, -5], future: [0, 0, 0, 0] } });
    expect(late).toBe('Income covers spending until 2029; from then on savings make up the difference. Net worth ends above where it starts.');
    const scattered = moneyLastsSummary({ ...base, gap: { today: [10, -5, 10, -5], future: [0, 0, 0, 0] } });
    expect(scattered).toBe('Spending is more than income in 2 of 4 years, first in 2028; savings make up the difference. Net worth ends above where it starts.');
  });
});
