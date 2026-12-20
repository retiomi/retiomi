// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { render } from '@testing-library/react';
import { LineChart } from '../src/charts/LineChart.js';
import { Ribbon } from '../src/charts/Ribbon.js';
import { StackedBars } from '../src/charts/StackedBars.js';
import { Waterfall } from '../src/charts/Waterfall.js';
import { extent, linePath, linearScale, niceTicks, runsOf, waterfallSteps } from '../src/charts/scale.js';
import { mergeMarkers, placeMarkers } from '../src/charts/LineChart.js';
import { spreadLabels } from '../src/charts/StackedBars.js';
import { tickIndexes } from '../src/charts/useWidth.js';
import { ageAxis } from '../src/dashboard/viewmodel.js';
import type { Plan, Projection } from '@planner/engine';

describe('chart label layout', () => {
  it('thins ticks so labels never collide and keeps the last one', () => {
    expect(tickIndexes(41, 400, 44)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40]);
    // the last tick would sit one step from the previous: the previous goes
    const idx = tickIndexes(42, 400, 44);
    expect(idx[idx.length - 1]).toBe(41);
    expect(idx[idx.length - 2]).toBe(35);
  });

  it('spreads end labels at least one line apart, inside the plot', () => {
    expect(spreadLabels([100, 105, 200], 18, 0, 300)).toEqual([100, 118, 200]);
    expect(spreadLabels([295, 298], 18, 0, 300)).toEqual([282, 300]);
  });

  it('joins same-year events and places labels in at most two rows', () => {
    expect(mergeMarkers([{ year: 2030, label: 'A retires' }, { year: 2030, label: 'B retires' }, { year: 2028, label: 'Move' }])).toEqual([
      { year: 2028, label: 'Move' },
      { year: 2030, label: 'A retires; B retires' },
    ]);
    const placed = placeMarkers([{ x: 10, label: 'aaaaaaaaaa' }, { x: 20, label: 'bbbbbbbbbb' }, { x: 30, label: 'cccccccccc' }], 0, 600);
    expect(placed.map((p) => p.row)).toEqual([0, 1]);
  });
});

describe('chart scales', () => {
  it('nice ticks cover the extent with round steps and always include zero', () => {
    expect(niceTicks(0, 93, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(-120, 480, 5)).toEqual([-200, 0, 200, 400, 600]);
    expect(extent([5, 9, 3])).toEqual([0, 9]);
    expect(extent([-5, -9])).toEqual([-9, 0]);
  });

  it('maps a domain to a range and builds a path, skipping non-finite points', () => {
    const s = linearScale([2026, 2036], [0, 100]);
    expect(s(2031)).toBe(50);
    expect(linePath([0, 10, 20], [1, Number.NaN, 3])).toBe('M0.0 1.0L20.0 3.0');
  });

  it('collapses months into runs and builds waterfall steps that chain', () => {
    expect(runsOf(['a', 'a', 'b', 'a'])).toEqual([
      { value: 'a', from: 0, to: 1 },
      { value: 'b', from: 2, to: 2 },
      { value: 'a', from: 3, to: 3 },
    ]);
    const steps = waterfallSteps(100, [
      { label: 'Growth', value: 50 },
      { label: 'Spending', value: -30 },
    ]);
    expect(steps.map((s) => s.end)).toEqual([100, 150, 120, 120]);
    expect(steps[steps.length - 1]!.label).toBe('Closing');
  });
});

describe('chart components', () => {
  it('the line chart draws both series, names the mode on the axis, labels each line at its end, and carries a table', () => {
    const { container } = render(h(LineChart, { title: 'Net worth', axisTitle: "Net worth, today's dollars", years: [2026, 2027], today: [100, 110], future: [100, 113], ages: { label: 'Alex', ages: [60, 61] } }));
    expect(container.querySelector('[data-series="today"]')).not.toBeNull();
    expect(container.querySelector('[data-series="future"]')).not.toBeNull();
    expect(container.querySelector('.axis-label')!.textContent).toBe("Net worth, today's dollars");
    // direct labels, no legend (docs/design.md 4.10); ages on the time axis with the year beneath (4.11)
    expect(container.querySelector('[data-label="today"]')!.textContent).toBe("Today's dollars");
    expect(container.querySelector('[data-label="future"]')!.textContent).toBe('Future dollars');
    expect(container.querySelector('.legend')).toBeNull();
    expect(container.querySelector('.axis-title')!.textContent).toMatch(/Alex's age/);
    // every chart label is drawn at the 14 px floor
    for (const t of container.querySelectorAll('svg text')) expect(Number(t.getAttribute('font-size'))).toBeGreaterThanOrEqual(14);
    const table = container.querySelector('table')!;
    expect(table.parentElement?.className).toContain('visually-hidden');
    expect(table.textContent).toContain('$113');
    expect(container.querySelector('[role="switch"], input[type="checkbox"]')).toBeNull();
  });

  it('stacked bars draw one rect per series per year and put the future total in the table', () => {
    const { container } = render(
      h(StackedBars, {
        title: 'Expenses',
        years: [2026, 2027],
        series: [
          { key: 'living', label: 'Living', values: [10, 12] },
          { key: 'travel', label: 'Travel', values: [5, 0] },
        ],
        futureTotals: [15, 12.4],
      }),
    );
    expect(container.querySelectorAll('rect[data-series="living"]')).toHaveLength(2);
    // two series: named at the bar ends, no legend
    expect(container.querySelector('[data-label="Living"]')).not.toBeNull();
    expect(container.querySelector('[data-role="legend"]')).toBeNull();
    expect(container.querySelector('table')!.textContent).toContain('Total (future dollars)');
    expect(container.querySelector('table')!.textContent).toContain('$12');
  });

  it('a chart too short to stack its labels a line apart uses a legend instead of overlapping names', () => {
    const series = ['Pre-tax', 'Roth', 'Taxable', 'Cash'].map((label, k) => ({ key: `s${k}`, label, values: [10, 12] }));
    const { container } = render(h(StackedBars, { title: 'Savings', years: [2026, 2027], series, futureTotals: [40, 50], height: 90 }));
    expect(container.querySelector('[data-role="legend"]')).not.toBeNull();
    expect(container.querySelector('[data-label="Cash"]')).toBeNull();
  });

  // issue 63: a NaN series broke the scale and a 9,000px bar painted over the plan panel
  it('a series of values that are not numbers draws no bar, and every bar fits inside the chart', () => {
    const years = [2030, 2031, 2032, 2033, 2034];
    const series = [
      { key: 'education', label: 'Education', values: years.map(() => 44_000) },
      { key: 'broken', label: 'Broken', values: years.map(() => Number.NaN) },
    ];
    const { container } = render(h(StackedBars, { title: 'Spending', years, series, futureTotals: years.map(() => 50_000), height: 280 }));
    const bars = [...container.querySelectorAll('rect[data-series]')];
    expect(bars.filter((r) => r.getAttribute('data-series') === 'broken')).toHaveLength(0);
    expect(bars.filter((r) => r.getAttribute('data-series') === 'education')).toHaveLength(5);
    for (const r of bars) {
      for (const a of ['x', 'y', 'width', 'height']) expect(r.getAttribute(a)).not.toMatch(/NaN|Infinity/);
      const top = Number(r.getAttribute('y'));
      const bottom = top + Number(r.getAttribute('height'));
      expect(top).toBeGreaterThanOrEqual(0);
      expect(bottom).toBeLessThanOrEqual(280);
    }
  });

  it('the bars are clipped to the plot area', () => {
    const series = [{ key: 'a', label: 'A', values: [10, 12] }];
    const { container } = render(h(StackedBars, { title: 'Savings', years: [2026, 2027], series, futureTotals: [10, 12], height: 280 }));
    const group = container.querySelector('g[data-role="bars"]')!;
    const id = /url\(#(.+)\)/.exec(group.getAttribute('clip-path') ?? '')?.[1];
    expect(id).toBeTruthy();
    const clip = container.querySelector(`clipPath[id="${id}"] rect`)!;
    expect(Number(clip.getAttribute('height'))).toBeGreaterThan(0);
    expect(Number(clip.getAttribute('y')) + Number(clip.getAttribute('height'))).toBeLessThanOrEqual(280);
    expect(group.querySelectorAll('rect[data-series="a"]')).toHaveLength(2);
  });

  it('the ribbon colours runs per location and lists each month in its table', () => {
    const months = [1, 2, 3, 4].map((m) => ({ year: 2030, month: m, locationId: m <= 2 ? 'us/ca/fremont' : 'us/ca/san-jose' }));
    const { container } = render(h(Ribbon, { title: 'Where you live', months, names: { 'us/ca/fremont': 'Fremont', 'us/ca/san-jose': 'San Jose' } }));
    const rects = container.querySelectorAll('rect[data-location]');
    expect(rects).toHaveLength(2);
    expect(rects[0]!.getAttribute('data-months')).toBe('2');
    expect(rects[1]!.getAttribute('data-location')).toBe('us/ca/san-jose');
    expect(container.querySelector('[data-testid="ribbon-table"]')!.textContent).toContain('San Jose');
  });

  it('the waterfall ends with the deflation line and today\'s closing', () => {
    const { container } = render(h(Waterfall, { title: 'Why', opening: 100, parts: [{ label: 'Growth', value: 50 }], closingToday: 100, deflationToToday: 50 }));
    const text = container.querySelector('[data-testid="waterfall-table"]')!.textContent!;
    expect(text).toContain('Deflation to today');
    expect(text).toContain("Closing, today's dollars");
  });
});

describe('ageAxis', () => {
  const projection = { years: [2030, 2031].map((year, i) => ({ year, ages: { a: 66 + i, s: 64 + i } })) } as unknown as Projection;
  const plan = (people: { id: string; label: string }[]) => ({ household: { people } }) as unknown as Plan;

  it('carries every further person as others (issue 111)', () => {
    expect(ageAxis(plan([{ id: 'a', label: 'Alex' }, { id: 's', label: 'Sam' }]), projection)).toEqual({ label: 'Alex', ages: [66, 67], others: [{ label: 'Sam', ages: [64, 65] }] });
  });

  it('has no others for one person', () => {
    expect(ageAxis(plan([{ id: 'a', label: 'Alex' }]), projection)).toEqual({ label: 'Alex', ages: [66, 67] });
  });
});
