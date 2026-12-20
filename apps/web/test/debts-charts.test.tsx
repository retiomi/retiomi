// @vitest-environment jsdom
// Decision 75 beyond the Debts section: the bar chart stacks a negative part below zero instead of over the parts
// above it, and the stacked area keeps a band that falls to zero where it was instead of dropping it to the baseline.
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { render } from '@testing-library/react';
import { stack, stackOrderNone } from 'd3-shape';
import { StackedBars } from '../src/charts/StackedBars.js';
import { offsetDiverging } from '../src/charts/StackedArea.js';

describe('charts with a negative part', () => {
  it('stacks bars both ways from zero', () => {
    const { container } = render(h(StackedBars, { title: 't', years: [2026], series: [{ key: 'a', label: 'A', values: [100] }, { key: 'd', label: 'Owed', values: [-40] }, { key: 'b', label: 'B', values: [50] }], futureTotals: [110] }));
    const rect = (k: string) => container.querySelector(`[data-series="${k}"]`)!;
    const top = (k: string) => Number(rect(k).getAttribute('y'));
    const bottom = (k: string) => top(k) + Number(rect(k).getAttribute('height'));
    // B sits on A, and the negative part hangs below A's base (zero) rather than over A
    expect(bottom('b')).toBeCloseTo(top('a'), 6);
    expect(top('d')).toBeCloseTo(bottom('a'), 6);
  });

  it('keeps a band that falls to zero on the bands below it, and sends negatives below zero', () => {
    const rows = [{ home: 300, card: 20, owed: -10 }, { home: 280, card: 0, owed: 0 }, { home: 260, card: 0.2, owed: -5 }];
    const s = stack<Record<string, number>>().keys(['home', 'card', 'owed']).order(stackOrderNone).offset(offsetDiverging)(rows);
    const [home, card, owed] = s;
    expect([card![0]![0], card![0]![1]]).toEqual([300, 320]);
    // paid off: a zero-height band on top of the home, not at the baseline
    expect([card![1]![0], card![1]![1]]).toEqual([280, 280]);
    // under half a dollar counts as nothing
    expect([card![2]![0], card![2]![1]]).toEqual([260, 260]);
    expect([owed![0]![0], owed![0]![1]]).toEqual([-10, 0]);
    expect([home![0]![0], home![0]![1]]).toEqual([0, 300]);
  });
});

