// @vitest-environment jsdom
// The shared input controls: a money box formats while typing and stores a plain number, refuses what the schema
// refuses; the percent box carries its suffix; the year-month pair commits once both parts are set.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { z } from 'zod';
import { caretAfterDigits, MoneyInput, NumberInput, PercentInput, plainIssue, validateValue, YearMonthInput } from '../src/forms/controls.js';
import { formatMoneyInput, parseMoneyInput, parseNumberInput } from '../src/format/money.js';

afterEach(cleanup);

const nonNeg = z.number().min(0);

function typeInto(input: HTMLInputElement, text: string) {
  for (let i = 1; i <= text.length; i++) fireEvent.change(input, { target: { value: text.slice(0, i) } });
}

describe('money text helpers', () => {
  it('groups thousands while typing and keeps up to two decimals', () => {
    expect(formatMoneyInput('1500000')).toBe('1,500,000');
    expect(formatMoneyInput('$1,500,000')).toBe('1,500,000');
    expect(formatMoneyInput('-2500.5')).toBe('-2,500.5');
    expect(formatMoneyInput('12.345')).toBe('12.34');
    expect(formatMoneyInput('0012')).toBe('12');
    expect(formatMoneyInput('')).toBe('');
  });
  it('parses what a user pastes', () => {
    expect(parseMoneyInput('$1,500,000')).toBe(1_500_000);
    expect(parseMoneyInput(' 2,400 ')).toBe(2400);
    expect(parseMoneyInput('2.5k')).toBe(2500);
    expect(parseMoneyInput('1.2M')).toBe(1_200_000);
    expect(parseMoneyInput('')).toBeUndefined();
    expect(parseMoneyInput('abc')).toBeNaN();
    expect(parseNumberInput('12.5%')).toBe(12.5);
    expect(parseNumberInput('x')).toBeNaN();
  });
  it('places the caret after the same number of digits once commas move', () => {
    expect(caretAfterDigits('1,500,000', 4)).toBe(5);
    expect(caretAfterDigits('1,500,000', 0)).toBe(0);
    expect(caretAfterDigits('1,500,000', 99)).toBe(9);
  });
  it('turns schema issues into plain sentences', () => {
    expect(validateValue(nonNeg, -1, false)).toBe('Enter 0 or more');
    expect(validateValue(z.number().max(100), 101, false)).toBe('Enter 100 or less');
    expect(validateValue(z.number().int(), 1.5, false)).toBe('Enter a whole number');
    expect(validateValue(nonNeg, undefined, true)).toBeNull();
    expect(validateValue(nonNeg, undefined, false)).toBe('Enter a value');
    expect(plainIssue(undefined)).toBe('Not a valid value');
  });
});

describe('MoneyInput', () => {
  it('shows a "$" prefix, formats 1500000 as 1,500,000 while typing and stores 1500000 on Enter', () => {
    const onCommit = vi.fn();
    const { container } = render(h(MoneyInput, { id: 'm', label: 'Balance', value: undefined, schema: nonNeg, onCommit, unit: 'a month' }));
    expect(container.querySelector('.prefix')!.textContent).toBe('$');
    expect(container.querySelector('.suffix')!.textContent).toBe('a month');
    const input = container.querySelector('input')!;
    typeInto(input, '1500000');
    expect(input.value).toBe('1,500,000');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(1_500_000);
  });
  it('accepts a pasted "$2,400,000.50" and shows the stored value formatted', () => {
    const onCommit = vi.fn();
    const { container, rerender } = render(h(MoneyInput, { id: 'm', label: 'Balance', value: 100, schema: nonNeg, onCommit }));
    const input = container.querySelector('input')!;
    expect(input.value).toBe('100');
    fireEvent.change(input, { target: { value: '$2,400,000.50' } });
    expect(input.value).toBe('2,400,000.50');
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(2_400_000.5);
    rerender(h(MoneyInput, { id: 'm', label: 'Balance', value: 2_400_000.5, schema: nonNeg, onCommit }));
    expect(input.value).toBe('2,400,000.50');
  });
  it('refuses a negative where the schema says so, says why, and commits nothing', () => {
    const onCommit = vi.fn();
    const { container } = render(h(MoneyInput, { id: 'm', label: 'Balance', value: 50, schema: nonNeg, onCommit }));
    const input = container.querySelector('input')!;
    // a typed minus is dropped outright for a non-negative field
    fireEvent.change(input, { target: { value: '-5' } });
    expect(input.value).toBe('5');
    fireEvent.change(input, { target: { value: '-' } });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    expect(container.querySelector('.error')!.textContent).toBe('Error: Enter an amount in dollars'); // "-" alone is an empty draft on a required field
    // letters never reach the draft; what is left is empty, so a required field says so
    fireEvent.change(input, { target: { value: 'abc' } });
    expect(input.value).toBe('');
    fireEvent.blur(input);
    expect(container.querySelector('.error')!.textContent).toBe('Error: Enter an amount in dollars');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(onCommit).not.toHaveBeenCalled();
  });
  it('keeps a minus where the schema allows one', () => {
    const onCommit = vi.fn();
    const { container } = render(h(MoneyInput, { id: 'm', label: 'Balance', value: undefined, schema: z.number(), onCommit }));
    const input = container.querySelector('input')!;
    fireEvent.change(input, { target: { value: '-1200' } });
    expect(input.value).toBe('-1,200');
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(-1200);
  });
  it('an empty box clears an optional field and is refused on a required one', () => {
    const onCommit = vi.fn();
    const { container, rerender } = render(h(MoneyInput, { id: 'm', label: 'Balance', value: 10, schema: nonNeg.optional(), optional: true, onCommit }));
    const input = container.querySelector('input')!;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(undefined);
    onCommit.mockClear();
    rerender(h(MoneyInput, { id: 'r', label: 'Balance', value: 10, schema: nonNeg, onCommit }));
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    expect(container.querySelector('.error')!.textContent).toBe('Error: Enter an amount in dollars');
  });
});

describe('PercentInput and NumberInput', () => {
  it('shows a "%" suffix, right-aligned, and commits the number', () => {
    const onCommit = vi.fn();
    const { container } = render(h(PercentInput, { id: 'p', label: 'Rate', value: 3, schema: z.number().min(0).max(100), onCommit }));
    expect(container.querySelector('.suffix')!.textContent).toBe('%');
    const input = container.querySelector('input')!;
    fireEvent.change(input, { target: { value: '4.5' } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(4.5);
    fireEvent.change(input, { target: { value: '140' } });
    fireEvent.blur(input);
    expect(container.querySelector('.error')!.textContent).toBe('Error: Enter 100 or less');
  });
  it('an integer box refuses a fraction with a plain message and shows its unit', () => {
    const onCommit = vi.fn();
    const { container } = render(h(NumberInput, { id: 'n', label: 'Nights', value: 7, schema: z.number().int().min(0), onCommit, integer: true, unit: 'nights' }));
    expect(container.querySelector('.suffix')!.textContent).toBe('nights');
    const input = container.querySelector('input')!;
    fireEvent.change(input, { target: { value: '7.5' } });
    fireEvent.blur(input);
    expect(container.querySelector('.error')!.textContent).toBe('Error: Enter a whole number');
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('YearMonthInput', () => {
  const ym = z.object({ year: z.number().int().min(1900).max(2200), month: z.number().int().min(1).max(12) }).strict();
  it('renders a month select and a year box and commits once both are set', () => {
    const onCommit = vi.fn();
    const { container } = render(h(YearMonthInput, { id: 'd', label: 'Born', value: { year: 1969, month: 3 }, schema: ym, onCommit }));
    const select = container.querySelector('select')!;
    const year = container.querySelector('input')!;
    expect(select.value).toBe('3');
    expect(select.options[select.selectedIndex]!.textContent).toBe('Mar');
    expect(year.value).toBe('1969');
    fireEvent.change(select, { target: { value: '5' } });
    expect(onCommit).toHaveBeenCalledWith({ year: 1969, month: 5 });
    fireEvent.change(year, { target: { value: '197' } });
    fireEvent.blur(year);
    expect(container.querySelector('.error')!.textContent).toBe('Error: Enter a four digit year');
    fireEvent.change(year, { target: { value: '1970' } });
    fireEvent.blur(year);
    expect(onCommit).toHaveBeenLastCalledWith({ year: 1970, month: 5 });
  });
  it('a nullable date offers "Open ended" and says so when null', () => {
    const onCommit = vi.fn();
    const { container, getByText, rerender } = render(h(YearMonthInput, { id: 'd', label: 'To', value: { year: 2029, month: 5 }, schema: ym.nullable(), nullable: true, onCommit }));
    fireEvent.click(getByText('Open ended'));
    expect(onCommit).toHaveBeenCalledWith(null);
    rerender(h(YearMonthInput, { id: 'd', label: 'To', value: null, schema: ym.nullable(), nullable: true, onCommit }));
    expect(container.querySelector('[data-role="open-ended"]')!.textContent).toBe('open ended');
    expect(container.querySelector('select')!.value).toBe('');
    expect(container.querySelector('input')!.value).toBe('');
  });
  it('a required date refuses to be cleared', () => {
    const onCommit = vi.fn();
    const { container } = render(h(YearMonthInput, { id: 'd', label: 'Born', value: { year: 1969, month: 3 }, schema: ym, onCommit }));
    const year = container.querySelector('input')!;
    fireEvent.change(container.querySelector('select')!, { target: { value: '' } });
    fireEvent.change(year, { target: { value: '' } });
    fireEvent.blur(year);
    expect(onCommit).not.toHaveBeenCalled();
    expect(container.querySelector('.error')!.textContent).toBe('Error: Pick a month and a year');
  });
});
