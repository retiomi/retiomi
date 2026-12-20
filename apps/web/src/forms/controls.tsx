// The input controls every form shares: a money box with a "$" prefix and thousands separators while typing, a
// percent box with a "%" suffix, a plain number box with an optional unit, a month-and-year pair, a checkbox with
// its label to the right, and a select with a drawn chevron. Each one holds a draft while focused and commits on
// blur or Enter, after the field's own schema has accepted the value; a rejected value shows why and commits nothing.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ZodIssue, ZodTypeAny } from 'zod';
import type { YearMonth } from '@planner/engine';
import { formatMoneyInput, parseMoneyInput, parseNumberInput } from '../format/money.js';
import { MONTH_OPTIONS } from '../format/plan.js';

export function plainIssue(issue: ZodIssue | undefined): string {
  if (!issue) return 'Not a valid value';
  switch (issue.code) {
    case 'too_small':
      return issue.type === 'number' ? `Enter ${String(issue.minimum)} or more` : issue.type === 'string' && issue.minimum === 1 ? 'Enter at least one character' : issue.message;
    case 'too_big':
      return issue.type === 'number' ? `Enter ${String(issue.maximum)} or less` : issue.type === 'string' ? `Use ${String(issue.maximum)} characters or fewer` : issue.message;
    case 'invalid_type':
      return issue.expected === 'integer' ? 'Enter a whole number' : issue.received === 'undefined' ? 'Enter a value' : issue.message;
    default:
      return issue.message;
  }
}

/** Null when `value` passes `schema`; otherwise one plain sentence. An empty optional field passes. */
export function validateValue(schema: ZodTypeAny, value: unknown, optional: boolean): string | null {
  if (value === undefined && optional) return null;
  const r = schema.safeParse(value);
  return r.success ? null : plainIssue(r.error.issues[0]);
}

export interface NumericControlProps {
  id: string;
  /** Accessible name; the visible label lives in the field. */
  label: string;
  value: number | undefined;
  schema: ZodTypeAny;
  optional?: boolean | undefined;
  onCommit: (value: number | undefined) => void;
  /** Shown after the number: "a month", "years". */
  unit?: string | undefined;
  disabled?: boolean | undefined;
  placeholder?: string | undefined;
  /** Narrow box for ages, years and small counts. */
  short?: boolean | undefined;
  /** Id of the field's hint, read with the input (design 3.5). */
  describedBy?: string | undefined;
}

/** The ids an input is described by: its hint, then its error when one shows. */
export function describedByIds(hintId: string | undefined, errorId: string | null): string | undefined {
  const ids = [hintId, errorId].filter((x): x is string => Boolean(x));
  return ids.length ? ids.join(' ') : undefined;
}

function allowsNegative(schema: ZodTypeAny): boolean {
  return schema.safeParse(-1).success;
}

/** Caret position in `text` just after the n-th digit (0 keeps the caret at the start). */
export function caretAfterDigits(text: string, digits: number): number {
  if (digits <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (/\d/.test(text[i]!)) {
      seen++;
      if (seen === digits) return i + 1;
    }
  }
  return text.length;
}

function digitsBefore(text: string, caret: number): number {
  return (text.slice(0, caret).match(/\d/g) ?? []).length;
}

/** Red text with a marker, placed by the field's layout between the hint and the box (design 3.16). */
export function ErrorLine({ id, error }: { id: string; error: string | null }) {
  if (!error) return null;
  return (
    <span id={`${id}-err`} className="error" role="alert">
      <span className="visually-hidden">Error: </span>
      {error}
    </span>
  );
}

/** A number box that keeps "1,500,000" readable while typing and stores 1500000. Pasting "$1,500,000" works too. */
export function MoneyInput({ id, label, value, schema, optional = false, onCommit, unit, disabled, placeholder, short, describedBy }: NumericControlProps) {
  const shown = value === undefined || value === null ? '' : formatMoneyInput(Number.isInteger(value) ? String(value) : value.toFixed(2));
  const [draft, setDraft] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const negative = allowsNegative(schema);
  useEffect(() => {
    setDraft(shown);
  }, [shown]);
  useEffect(() => {
    if (caret.current !== null && ref.current) {
      ref.current.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [draft]);
  const finish = () => {
    if (draft === shown) return;
    const parsed = parseMoneyInput(draft);
    if (Number.isNaN(parsed)) return setError('Enter an amount in dollars, like 85,000');
    if (!negative && parsed !== undefined && parsed < 0) return setError('Enter 0 or more');
    if (parsed === undefined && !optional) return setError('Enter an amount in dollars');
    const problem = validateValue(schema, parsed, optional);
    if (problem) return setError(problem);
    setError(null);
    onCommit(parsed);
  };
  return (
    <>
      <span className={`control money${error ? ' invalid' : ''}${short ? ' short' : ''}`} data-control="money">
        <span className="prefix" aria-hidden="true">
          $
        </span>
        <input
          ref={ref}
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-label={label}
          aria-invalid={error !== null}
          aria-describedby={describedByIds(describedBy, error ? `${id}-err` : null)}
          disabled={disabled}
          placeholder={placeholder ?? '0'}
          value={draft}
          onChange={(e) => {
            const raw = e.target.value;
            const next = /^-?$/.test(raw.trim()) ? raw.trim() : formatMoneyInput(negative ? raw : raw.replace(/-/g, ''));
            caret.current = caretAfterDigits(next, digitsBefore(raw, e.target.selectionStart ?? raw.length));
            setDraft(next);
            if (error) setError(null);
          }}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        {unit && (
          <span className="suffix" aria-hidden="true">
            {unit}
          </span>
        )}
      </span>
      <ErrorLine id={id} error={error} />
    </>
  );
}

/** A number box with a suffix ("%", "years") and right-aligned digits. */
export function NumberInput({ id, label, value, schema, optional = false, onCommit, unit, disabled, placeholder, short, integer, kind = 'number', describedBy }: NumericControlProps & { integer?: boolean | undefined; kind?: 'number' | 'percent' }) {
  const shown = value === undefined || value === null ? '' : String(value);
  const [draft, setDraft] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(shown);
  }, [shown]);
  const finish = () => {
    if (draft === shown) return;
    const parsed = parseNumberInput(draft);
    if (Number.isNaN(parsed)) return setError(integer ? 'Enter a whole number' : 'Enter a number');
    const problem = validateValue(schema, parsed, optional);
    if (problem) return setError(problem);
    setError(null);
    onCommit(parsed);
  };
  const suffix = kind === 'percent' ? '%' : unit;
  return (
    <>
      <span className={`control ${kind}${error ? ' invalid' : ''}${short ? ' short' : ''}`} data-control={kind}>
        <input
          id={id}
          type="text"
          inputMode={integer ? 'numeric' : 'decimal'}
          autoComplete="off"
          aria-label={label}
          aria-invalid={error !== null}
          aria-describedby={describedByIds(describedBy, error ? `${id}-err` : null)}
          disabled={disabled}
          placeholder={placeholder}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError(null);
          }}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        {suffix && (
          <span className="suffix" aria-hidden="true">
            {suffix}
          </span>
        )}
      </span>
      <ErrorLine id={id} error={error} />
    </>
  );
}

export function PercentInput(props: NumericControlProps) {
  return <NumberInput {...props} kind="percent" />;
}

export interface YearMonthInputProps {
  id: string;
  label: string;
  value: YearMonth | null | undefined;
  schema: ZodTypeAny;
  /** May be cleared to null ("open ended"). */
  nullable?: boolean | undefined;
  /** May be cleared to undefined. */
  optional?: boolean | undefined;
  onCommit: (value: YearMonth | null | undefined) => void;
  describedBy?: string | undefined;
}

/** A month select and a four-digit year box on one line: "Mar 2029". Commits once both parts are present. */
export function YearMonthInput({ id, label, value, schema, nullable, optional, onCommit, describedBy }: YearMonthInputProps) {
  const ym = value && typeof value === 'object' ? value : null;
  const [month, setMonth] = useState(ym ? String(ym.month) : '');
  const [year, setYear] = useState(ym ? String(ym.year) : '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setMonth(ym ? String(ym.month) : '');
    setYear(ym ? String(ym.year) : '');
  }, [ym?.year, ym?.month, ym]);
  const clearable = Boolean(nullable || optional);
  const tryCommit = (m: string, y: string) => {
    if (m === '' && y === '') {
      if (!clearable) return setError('Pick a month and a year');
      setError(null);
      if (ym !== null || value === undefined) onCommit(nullable ? null : undefined);
      return;
    }
    if (m === '' || !/^\d{4}$/.test(y)) {
      setError(m === '' ? 'Pick a month' : 'Enter a four digit year');
      return;
    }
    const next = { year: Number(y), month: Number(m) };
    if (ym && next.year === ym.year && next.month === ym.month) return setError(null);
    const problem = validateValue(schema, next, Boolean(optional));
    if (problem) return setError(problem);
    setError(null);
    onCommit(next);
  };
  const clear = () => {
    setMonth('');
    setYear('');
    setError(null);
    onCommit(nullable ? null : undefined);
  };
  const open = clearable && ym === null;
  return (
    <>
      <span className={`control-group yearmonth${error ? ' invalid' : ''}`} data-control="yearmonth">
        <span className="control select">
          <select
            id={`${id}-month`}
            aria-label={`${label} month`}
            aria-describedby={describedByIds(describedBy, error ? `${id}-err` : null)}
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              if (error) setError(null);
              if (/^\d{4}$/.test(year)) tryCommit(e.target.value, year);
            }}
          >
            <option value="">Month</option>
            {MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={String(m.value)}>
                {m.label}
              </option>
            ))}
          </select>
        </span>
        <span className="control year">
          <input
            id={id}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            aria-label={`${label} year`}
            aria-invalid={error !== null}
            aria-describedby={describedByIds(describedBy, error ? `${id}-err` : null)}
            placeholder="Year"
            value={year}
            onChange={(e) => {
              setYear(e.target.value);
              if (error) setError(null);
            }}
            onBlur={() => tryCommit(month, year)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        </span>
        {clearable && ym !== null && (
          <button type="button" className="row-action" onClick={clear} data-action="clear-date" aria-label={`Clear ${label}`}>
            {nullable ? 'Open ended' : 'Clear'}
          </button>
        )}
        {open && (
          <span className="muted small" data-role="open-ended">
            {nullable ? 'open ended' : 'not set'}
          </span>
        )}
      </span>
      <ErrorLine id={id} error={error} />
    </>
  );
}

export interface CheckFieldProps {
  id: string;
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  help?: string | undefined;
  disabled?: boolean | undefined;
}

/** A checkbox with its label to the right on one line; help text sits beneath the label text and is read with it. */
export function CheckField({ id, label, checked, onChange, help, disabled }: CheckFieldProps) {
  return (
    <div className="check-field">
      <label className="check" htmlFor={id}>
        <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-describedby={help ? `${id}-hint` : undefined} />
        <span>{label}</span>
      </label>
      {help && (
        <span id={`${id}-hint`} className="help muted">
          {help}
        </span>
      )}
    </div>
  );
}

export interface SelectControlProps {
  id: string;
  label?: string | undefined;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  /** Text of the first, empty option; omitted when every value is a real choice. */
  blank?: string | undefined;
  disabled?: boolean | undefined;
  testId?: string | undefined;
  describedBy?: string | undefined;
}

export function SelectControl({ id, label, value, onChange, options, blank, disabled, testId, describedBy }: SelectControlProps) {
  const known = options.some((o) => o.value === value) || (blank !== undefined && value === '');
  return (
    <span className="control select">
      <select id={id} aria-label={label} aria-describedby={describedBy} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        {blank !== undefined && <option value="">{blank}</option>}
        {!known && <option value={value}>{value}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}
