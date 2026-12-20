// @vitest-environment jsdom
// Every chart reads out the point under the pointer, a tap, or the arrow keys (issue 111; docs/design.md 4.16, 6.7):
// the four charts that had no readout, and the year charts' title naming every person's age.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { LineChart } from '../src/charts/LineChart.js';
import { MultiLine } from '../src/charts/MultiLine.js';
import { Ribbon } from '../src/charts/Ribbon.js';
import { StackedBars, type StackedBarsProps } from '../src/charts/StackedBars.js';
import { Waterfall } from '../src/charts/Waterfall.js';

afterEach(cleanup);

const YEARS = [2030, 2031, 2032];
const AGES = { label: 'Alex', ages: [66, 67, 68], others: [{ label: 'Sam', ages: [64, 65, 66] }] };

const tip = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="chart-tip"]');
const title = (c: HTMLElement) => tip(c)?.querySelector('strong')?.textContent ?? null;
const lines = (c: HTMLElement) => [...(tip(c)?.querySelectorAll('.chart-tip-line') ?? [])].map((l) => `${l.querySelector('.chart-tip-label')!.textContent} ${l.querySelector('.chart-tip-value')!.textContent}`);
const svgOf = (c: HTMLElement) => c.querySelector<SVGSVGElement>('figure > svg')!;
const key = (el: Element, k: string) => fireEvent.keyDown(el, { key: k });

/** jsdom has no PointerEvent: a mouse event named pointerdown carrying the pointer type React reads. */
function press(el: Element, clientX: number, clientY: number, pointerType: 'touch' | 'pen' | 'mouse' = 'touch'): Event {
  const e = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  act(() => {
    el.dispatchEvent(e);
  });
  return e;
}

// jsdom reports every element at the origin and the charts at their 640 px fallback width: a clientX is a chart x.
describe('LineChart readout', () => {
  const props = {
    title: 'Net worth',
    years: YEARS,
    today: [1_000_000, 1_100_000, 1_200_000],
    future: [1_100_000, 1_250_000, 1_400_000],
    band: { low: [900_000, 950_000, 1_000_000], high: [1_200_000, 1_300_000, 1_400_000], label: '8 of 10 simulated futures fall inside it.' },
    ages: AGES,
  };

  it('reads out the year, both ages and every value by mouse, and closes on leave', () => {
    const { container } = render(<LineChart {...props} />);
    const svg = svgOf(container);
    fireEvent.mouseMove(svg, { clientX: 320, clientY: 100 });
    expect(title(container)).toBe('2031, Alex 67, Sam 65');
    expect(lines(container)).toEqual(["Today's dollars $1.1M", 'Future dollars $1.25M', '8 of 10 futures between $950k and $1.3M']);
    expect(container.querySelector('[data-role="crosshair"]')).not.toBeNull();
    fireEvent.mouseLeave(svg);
    expect(tip(container)).toBeNull();
  });
});

describe('StackedBars readout', () => {
  const props: StackedBarsProps = {
    title: 'Income',
    years: YEARS,
    series: [
      { key: 'pay', label: 'Pay', values: [50_000, 40_000, 0] },
      { key: 'pension', label: 'Pension', values: [0, 10_000, 30_000] },
    ],
    futureTotals: [52_000, 54_000, 33_000],
  };
  // the plot runs from the value axis to the direct labels; the middle of the chart is the second bar
  const MID = 260;

  it('opens on a touch press without blocking the scroll, and a second press on the same year closes it', () => {
    const { container } = render(<StackedBars {...props} />);
    const svg = svgOf(container);
    const e = press(svg, MID, 100);
    expect(e.defaultPrevented).toBe(false);
    expect(title(container)).toBe('2031');
    expect(lines(container)).toEqual(['Pay $40k', 'Pension $10k', 'Total $50k', 'Future dollars $54k']);
    expect(container.querySelector('[data-role="selected"]')).not.toBeNull();
    press(svg, MID, 100);
    expect(tip(container)).toBeNull();
  });

  it('lists only the series a year has', () => {
    const { container } = render(<StackedBars {...props} />);
    const svg = svgOf(container);
    svg.focus();
    key(svg, 'End');
    expect(title(container)).toBe('2032');
    expect(lines(container)).toEqual(['Pension $30k', 'Total $30k', 'Future dollars $33k']);
  });

  it('steps year by year with the keyboard and closes on Escape and on blur', () => {
    const { container } = render(<StackedBars {...props} />);
    const svg = svgOf(container);
    expect(svg.getAttribute('tabindex')).toBe('0');
    expect(svg.getAttribute('aria-label')).toMatch(/Use the arrow keys to read each year\.$/);
    svg.focus();
    key(svg, 'ArrowRight');
    expect(title(container)).toBe('2030');
    key(svg, 'ArrowRight');
    expect(title(container)).toBe('2031');
    key(svg, 'End');
    expect(title(container)).toBe('2032');
    key(svg, 'Home');
    expect(title(container)).toBe('2030');
    key(svg, 'Escape');
    expect(tip(container)).toBeNull();
    key(svg, 'ArrowRight');
    expect(tip(container)).not.toBeNull();
    fireEvent.blur(svg);
    expect(tip(container)).toBeNull();
  });

  it('reads the year alone when the chart has no ages', () => {
    const { container } = render(<StackedBars {...props} />);
    fireEvent.mouseMove(svgOf(container), { clientX: MID, clientY: 100 });
    expect(title(container)).toBe('2031');
  });

  it('names both people when it has ages, and the overlay line', () => {
    const { container } = render(<StackedBars {...props} ages={AGES} overlay={{ label: 'Spending', values: [45_000, 46_000, 47_000], future: [46_000, 48_000, 50_000] }} />);
    fireEvent.mouseMove(svgOf(container), { clientX: MID, clientY: 100 });
    expect(title(container)).toBe('2031, Alex 67, Sam 65');
    expect(lines(container)).toContain('Spending $46k');
  });
});

describe('Ribbon readout', () => {
  const months = Array.from({ length: 12 }, (_, k) => ({ year: 2030, month: k + 1, locationId: k < 6 ? 'us/ca/fremont' : 'us/wa' }));
  const names = { 'us/ca/fremont': 'Fremont', 'us/wa': 'Washington' };

  it('steps month by month across and stays put past the last year', () => {
    const { container } = render(<Ribbon title="Residence calendar" months={months} names={names} />);
    const svg = svgOf(container);
    expect(svg.getAttribute('aria-label')).toMatch(/Use the arrow keys to read each month\.$/);
    svg.focus();
    for (let k = 0; k < 8; k++) key(svg, 'ArrowRight');
    expect(title(container)).toBe('August 2030');
    expect(lines(container)).toEqual(['Place Washington']);
    key(svg, 'ArrowDown');
    expect(title(container)).toBe('August 2030');
    key(svg, 'ArrowLeft');
    expect(title(container)).toBe('July 2030');
  });
});

describe('Waterfall readout', () => {
  it('reads out the exact amount and the running total of a line', () => {
    const { container } = render(<Waterfall title="Attribution" opening={1_000_000} parts={[{ label: 'Growth', value: 300_000 }, { label: 'Spending', value: -412_305 }]} closingToday={700_000} deflationToToday={187_695} />);
    const svg = svgOf(container);
    expect(svg.getAttribute('aria-label')).toMatch(/Use the arrow keys to read each line\.$/);
    svg.focus();
    key(svg, 'ArrowDown');
    key(svg, 'ArrowDown');
    key(svg, 'ArrowDown');
    expect(title(container)).toBe('Spending');
    expect(lines(container)).toEqual(['Amount -$412,305', 'Running total $887,695']);
    key(svg, 'ArrowUp');
    expect(title(container)).toBe('Growth');
  });
});

describe('MultiLine readout title', () => {
  const series = [{ key: 'a', label: 'Savings', values: [1, 2, 3], stroke: '#000' }];
  it('names every person', () => {
    const { container } = render(<MultiLine title="Savings" axisTitle="Savings, today's dollars" years={YEARS} series={series} ages={AGES} />);
    const svg = svgOf(container);
    svg.focus();
    key(svg, 'ArrowRight');
    key(svg, 'ArrowRight');
    expect(title(container)).toBe('2031, Alex 67, Sam 65');
  });
  it('names one person when there is one', () => {
    const { container } = render(<MultiLine title="Savings" axisTitle="Savings, today's dollars" years={YEARS} series={series} ages={{ label: 'Alex', ages: [66, 67, 68] }} />);
    const svg = svgOf(container);
    svg.focus();
    key(svg, 'ArrowRight');
    key(svg, 'ArrowRight');
    expect(title(container)).toBe('2031, Alex 67');
  });
});
