// @vitest-environment jsdom
// Issue 223: a field's save on blur waits for the mouse press that took the focus, so the page does not move under
// the pointer and the click lands; without a press it saves at once, and no way a press can end loses the save.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { z } from 'zod';
import { InflationTable } from '../src/forms/AssumptionTables.js';
import { MoneyInput, YearMonthInput } from '../src/forms/controls.js';
import type { FieldDef } from '../src/forms/registry.js';
import { StoreContext, useActivePlan } from '../src/state/hooks.js';
import { makeStore } from './helpers.js';

let log: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  log = [];
});
afterEach(() => {
  fireEvent.click(document.body); // ends any press a test left open
  cleanup();
  vi.useRealTimers();
});

function setup() {
  const view = render(
    h(
      'div',
      null,
      h(MoneyInput, { id: 'm', label: 'Amount', value: 1, schema: z.number().min(0), onCommit: (v) => log.push(`saved ${v}`) }),
      h('button', { type: 'button', onClick: () => log.push('clicked') }, 'Open'),
      h('select', { 'aria-label': 'Kind' }, h('option', null, 'one')),
    ),
  );
  const input = view.getByLabelText('Amount');
  fireEvent.change(input, { target: { value: '250' } });
  return { view, input, button: view.getByText('Open'), select: view.getByLabelText('Kind') };
}

describe('saving a field a press leaves', () => {
  it('saves at once when no press took the focus', () => {
    const { input } = setup();
    fireEvent.blur(input);
    expect(log).toEqual(['saved 250']);
  });

  it('waits for the click, and saves once, before the click handler', () => {
    const { input, button } = setup();
    fireEvent.mouseDown(button);
    fireEvent.blur(input);
    expect(log).toEqual([]);
    fireEvent.mouseUp(button);
    expect(log).toEqual([]);
    fireEvent.click(button);
    expect(log).toEqual(['saved 250', 'clicked']);
    vi.runAllTimers();
    expect(log).toEqual(['saved 250', 'clicked']);
  });

  it('saves when the press ends off the button, with no click', () => {
    const { input, button } = setup();
    fireEvent.mouseDown(button);
    fireEvent.blur(input);
    fireEvent.mouseUp(document.body);
    vi.runAllTimers();
    expect(log).toEqual(['saved 250']);
  });

  it.each([
    ['a drag', () => fireEvent.dragStart(document.body)],
    ['a context menu', () => fireEvent.contextMenu(document.body)],
    ['the window losing focus', () => fireEvent.blur(window)],
    ['the next press', () => fireEvent.mouseDown(document.body)],
  ])('saves when %s swallows the end of the press', (_name, end) => {
    const { input, button } = setup();
    fireEvent.mouseDown(button);
    fireEvent.blur(input);
    expect(log).toEqual([]);
    end();
    expect(log).toEqual(['saved 250']);
  });

  it('saves at once when the press opens a select or uses another mouse button', () => {
    const first = setup();
    fireEvent.mouseDown(first.select);
    fireEvent.blur(first.input);
    expect(log).toEqual(['saved 250']);
    cleanup();
    const second = setup();
    fireEvent.mouseDown(second.button, { button: 2 });
    fireEvent.blur(second.input);
    expect(log).toEqual(['saved 250', 'saved 250']);
  });

  it('keeps waiting while the left button is held, whatever another button does', () => {
    const { input, button } = setup();
    fireEvent.mouseDown(document.body, { button: 1 });
    fireEvent.mouseDown(button);
    fireEvent.blur(input);
    fireEvent.mouseUp(button, { button: 1 });
    vi.runAllTimers();
    fireEvent.mouseDown(button, { button: 1 });
    expect(log).toEqual([]);
    fireEvent.mouseUp(button);
    fireEvent.click(button);
    expect(log).toEqual(['saved 250', 'clicked']);
  });

  it('keeps both edits when a second field is changed and left before the button comes up', () => {
    const store = makeStore();
    const Rates = () => h(InflationTable, { plan: useActivePlan(), id: 'rates', field: { label: 'Inflation' } as FieldDef });
    const view = render(h(StoreContext.Provider, { value: store }, h(Rates)));
    const housing = view.getByLabelText('Housing inflation');
    const general = view.getByLabelText('General inflation');
    housing.focus();
    fireEvent.change(housing, { target: { value: '4.5' } });
    fireEvent.mouseDown(general);
    act(() => general.focus());
    fireEvent.change(general, { target: { value: '6' } });
    fireEvent.keyDown(general, { key: 'Tab' });
    act(() => general.blur());
    fireEvent.mouseUp(general);
    fireEvent.click(general);
    expect(store.getState().plans['plan-a']!.assumptions.inflationProfile.ratesPct).toMatchObject({ general: 6, housing: 4.5 });
  });

  it('holds an error line back too, which would also move the page', () => {
    const { view, input, button } = setup();
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.mouseDown(button);
    fireEvent.blur(input);
    expect(view.queryByRole('alert')).toBeNull();
    fireEvent.click(button);
    expect(view.getByRole('alert').textContent).toContain('Enter an amount in dollars');
  });

  it('covers the year box of a date', () => {
    const view = render(h(YearMonthInput, { id: 'd', label: 'Start', value: { year: 2030, month: 5 }, schema: z.any(), onCommit: (v) => log.push(`saved ${v?.year}`) }));
    const year = view.getByLabelText('Start year');
    fireEvent.change(year, { target: { value: '2031' } });
    fireEvent.mouseDown(document.body);
    fireEvent.blur(year);
    expect(log).toEqual([]);
    fireEvent.click(document.body);
    expect(log).toEqual(['saved 2031']);
  });
});
