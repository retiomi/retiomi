// The generic form: renders any entity from its FieldDefs and writes every change through propose + commit.
// One column (design 3.2): label, hint, error, then a box sized to the answer (3.1, 3.3, 3.5, 3.16); only paired
// fields share a row. Grouped fields sit under a sentence-case heading (3.6); rare ones fold under "More options" (3.20).
import { useState, type ReactNode } from 'react';
import type { GoalBacking, Plan } from '@planner/engine';
import type { Pack } from '@planner/packs';
import { z } from 'zod';
import { formatByKind, jurisdictionName, MONTH_OPTIONS, ownerLabel, personLabel, tidyLabel, wordLabel } from '../format/plan.js';
import { LocationPicker } from '../packs/LocationPicker.js';
import { usePacks } from '../packs/context.js';
import { useStore } from '../state/hooks.js';
import { backingEntry } from '../state/goals.js';
import { getAtPath } from '../state/paths.js';
import { InflationTable, ReturnTable } from './AssumptionTables.js';
import { GoalChips } from './GoalChips.js';
import { CheckField, describedByIds, ErrorLine, MoneyInput, NumberInput, PercentInput, SelectControl, validateValue, YearMonthInput } from './controls.js';
import { pathTouches, useOpenTarget } from './navigation.js';
import { BUDGET_CATEGORIES, TAX_TREATMENTS, type FieldDef } from './registry.js';

export interface FormProps {
  plan: Plan;
  /** Absolute path of the entity in the plan ("accounts[0]", "assumptions", "" for the plan itself). */
  basePath: string;
  entityLabel: string;
  fields: FieldDef[];
  /** Intercepts a change; return true when handled (presets compose multi-change cards). */
  onChange?: (field: FieldDef, value: unknown) => boolean;
  children?: ReactNode;
  /** Render the field grid only, no advanced disclosure (callers that lay the page out themselves). */
  flat?: boolean;
  /** Leave out the goal links (a part of an item edited away from it, such as a mortgage in Debts). */
  noGoals?: boolean;
}

export function absPath(basePath: string, path: string): string {
  return basePath === '' ? path : `${basePath}.${path}`;
}

export function fieldDomId(basePath: string, path: string): string {
  return `${basePath}.${path}`.replace(/[^a-zA-Z0-9_-]/g, '-');
}

export interface FieldSection {
  /** Sub-heading; undefined for the ungrouped fields at the top. */
  name?: string;
  /** Rows of one field, or two when the fields share a pair key (design 3.2). */
  rows: FieldDef[][];
}

/** Adjacent fields with the same pair key share a row; every other field has a row to itself. */
export function pairRows(fields: FieldDef[]): FieldDef[][] {
  const rows: FieldDef[][] = [];
  for (const f of fields) {
    const last = rows[rows.length - 1];
    if (f.pair && last && last.length === 1 && last[0]!.pair === f.pair) last.push(f);
    else rows.push([f]);
  }
  return rows;
}

function sections(fields: FieldDef[]): FieldSection[] {
  const out: FieldSection[] = [];
  const loose = fields.filter((f) => !f.group);
  if (loose.length) out.push({ rows: pairRows(loose) });
  const names: string[] = [];
  for (const f of fields) if (f.group && !names.includes(f.group)) names.push(f.group);
  for (const name of names) out.push({ name, rows: pairRows(fields.filter((f) => f.group === name)) });
  return out;
}

/** Visible fields as sections: the main ones (ungrouped first, then named groups in first-seen order) and the ones under "More options". */
export function layoutFields(fields: FieldDef[], entity: Record<string, unknown>): { main: FieldSection[]; more: FieldSection[] } {
  const visible = fields.filter((f) => !f.hidden && (!f.showWhen || f.showWhen(entity)));
  return { main: sections(visible.filter((f) => !f.advanced)), more: sections(visible.filter((f) => f.advanced)) };
}

/** The width class for a field's box: matched to the answer it expects (design 3.3). */
export function widthClass(field: FieldDef): string {
  switch (field.kind) {
    case 'money':
      return field.unit ? 'w-money w-unit' : 'w-money';
    case 'percent':
      return 'w-percent';
    case 'number':
    case 'integer':
      return field.short ? 'w-short' : 'w-number';
    case 'text':
    case 'stringList':
    case 'yearList':
    case 'refList':
      return 'w-text';
    case 'select':
    case 'month':
    case 'location':
    case 'taxJurisdiction':
    case 'returnKeyRef':
    case 'accountRef':
    case 'incomeRef':
    case 'personRef':
    case 'ownerRef':
    case 'itineraryRef':
    case 'decisionRef':
      return 'w-select';
    case 'maxOrMoney':
      return 'w-money';
    default:
      return '';
  }
}

/** The group a field belongs to when the group has a date field `<group>.when` (a planned purchase or sale, a lump sum). */
const datedGroup = (fields: readonly FieldDef[], path: string): string | null => {
  const group = path.split('.')[0]!;
  return group !== path && fields.some((f) => f.path === `${group}.when`) ? group : null;
};

/** A dated group is never written without its date (issue 112): the label of the date a field waits for while its
 *  group's date is not in the plan, else undefined. Nothing is held in the form, so nothing can replay later. */
export function waitsForDate(entity: Record<string, unknown>, fields: readonly FieldDef[], field: FieldDef): string | undefined {
  const group = datedGroup(fields, field.path);
  if (group === null || field.path === `${group}.when` || getAtPath(entity, `${group}.when`) !== undefined) return undefined;
  return fields.find((f) => f.path === `${group}.when`)?.label;
}

/** Where a form change is written, relative to the entity: clearing a group's date removes the whole group. */
export function formWritePath(fields: readonly FieldDef[], field: FieldDef, value: unknown): string {
  const group = datedGroup(fields, field.path);
  return group !== null && field.path === `${group}.when` && value === undefined ? group : field.path;
}

/** A field as it stands inside its entry: its entry rule folded into its own check, so a refused value shows the
 *  field's error and is never committed, and the sentence the plan and the packs add to its help. */
export function inEntry(f: FieldDef, entity: Record<string, unknown>, plan: Plan, packs: Record<string, Pack>): FieldDef {
  const check = f.entryCheck;
  const extra = f.helpFrom?.({ plan, entity, packs });
  if (!check && extra === undefined) return f;
  return {
    ...f,
    ...(check
      ? {
          schema: f.schema.superRefine((v, ctx) => {
            const message = check(entity, v);
            if (message !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
          }),
        }
      : {}),
    ...(extra !== undefined ? { help: f.help ? `${f.help} ${extra}` : extra } : {}),
  };
}

export function Form({ plan, basePath, entityLabel, fields, onChange, children, flat, noGoals }: FormProps) {
  const store = useStore();
  const { packs } = usePacks();
  const target = useOpenTarget();
  const entity = (basePath === '' ? plan : getAtPath(plan, basePath)) as Record<string, unknown> | undefined;
  if (!entity) return <p className="error">Nothing at {basePath}.</p>;
  const commit = (field: FieldDef, value: unknown) => {
    if (onChange?.(field, value)) return;
    if (waitsForDate(entity, fields, field) !== undefined) return;
    store.edit(plan.id, `${entityLabel}: ${field.label}`, [store.changeFor(plan.id, absPath(basePath, formWritePath(fields, field, value)), field.label, value)]);
  };
  const { main, more } = layoutFields(fields, entity);
  // a value the app works out from other fields is shown, never typed, while those fields drive it (issue 42)
  const shown = (f: FieldDef): FieldDef => (f.readOnlyWhen?.(entity) ? { ...f, kind: 'readonly', display: f.kind, ...(f.readOnlyHelp !== undefined ? { help: f.readOnlyHelp } : {}) } : f);
  const field = (g: FieldDef) => {
    const wait = waitsForDate(entity, fields, g);
    const f = wait !== undefined ? { ...shown(g), help: `Give ${wait} first.` } : inEntry(shown(g), entity, plan, packs);
    return (
    <Field key={f.path} plan={plan} field={f} disabled={wait !== undefined} value={getAtPath(plan, absPath(basePath, f.path))} onCommit={(v) => commit(f, v)} id={fieldDomId(basePath, f.path)} flash={target !== null && pathTouches(absPath(basePath, f.path), target.path)} />
    );
  };
  const section = (s: FieldSection, key: string) => {
    const rows = s.rows.map((r) =>
      r.length === 1 ? (
        field(r[0]!)
      ) : (
        <div key={r.map((f) => f.path).join('+')} className={`field-pair${r.every((f) => widthClass(f) === 'w-short') ? ' short-pair' : ''}`}>
          {r.map(field)}
        </div>
      ),
    );
    if (s.name === undefined) {
      return (
        <div key={key} className="field-stack">
          {rows}
        </div>
      );
    }
    return (
      <fieldset key={key} className="field-group">
        <legend>{s.name}</legend>
        <div className="field-stack">{rows}</div>
      </fieldset>
    );
  };
  const moreCount = more.reduce((n, s) => n + s.rows.flat().length, 0);
  return (
    <div className="form" data-testid={`form-${basePath || 'plan'}`}>
      {main.map((s, i) => section(s, `main-${s.name ?? i}`))}
      {moreCount > 0 && !flat && (
        <details className="advanced more-options">
          <summary>More options</summary>
          <div className="more-body">{more.map((s, i) => section(s, `more-${s.name ?? i}`))}</div>
        </details>
      )}
      {moreCount > 0 && flat && more.map((s, i) => section(s, `more-${s.name ?? i}`))}
      {!noGoals && <GoalChips plan={plan} basePath={basePath} entityLabel={entityLabel} />}
      {children}
    </div>
  );
}

interface FieldProps {
  plan: Plan;
  field: FieldDef;
  value: unknown;
  onCommit: (value: unknown) => void;
  id: string;
  flash?: boolean;
  /** Id of the hint above the box, when the field has one. */
  describedBy?: string | undefined;
  /** A dated group's field while its date is not in the plan (issue 112). */
  disabled?: boolean | undefined;
}

/** True when the field may be left empty: marked "(optional)" beside its label (design 3.7). */
export function isOptional(field: FieldDef): boolean {
  return field.kind !== 'boolean' && field.kind !== 'readonly' && Boolean(field.optional || field.nullable);
}

function Field(props: FieldProps) {
  const { field, id, flash } = props;
  const cls = `field kind-${field.kind} ${widthClass(field)}${field.short ? ' short' : ''}${flash ? ' flash' : ''}`;
  if (field.kind === 'boolean') {
    return (
      <div className={cls} data-field={field.path}>
        <CheckField id={id} label={field.label} checked={Boolean(props.value)} onChange={(v) => props.onCommit(v)} help={field.help} />
      </div>
    );
  }
  const hintId = field.help ? `${id}-hint` : undefined;
  // a month-and-year pair has two boxes; the visible label points at the first
  const labelFor = field.kind === 'yearMonth' ? `${id}-month` : id;
  return (
    <div className={cls} data-field={field.path}>
      <label htmlFor={labelFor}>
        {field.label}
        {isOptional(field) && <span className="optional"> (optional)</span>}
      </label>
      {field.help && (
        <span id={hintId} className="help muted">
          {field.help}
        </span>
      )}
      <FieldInput {...props} describedBy={hintId} />
    </div>
  );
}

function FieldInput(props: FieldProps) {
  const { plan, field, value, onCommit, id, describedBy, disabled } = props;
  const { packs } = usePacks();
  const optional = Boolean(field.optional);
  switch (field.kind) {
    case 'text':
      return <TextInput {...props} parse={(s) => (s === '' ? undefined : s)} />;
    case 'money':
      return <MoneyInput id={id} label={field.label} value={typeof value === 'number' ? value : undefined} schema={field.schema} optional={optional} onCommit={onCommit} unit={field.unit} short={field.short} disabled={disabled} describedBy={describedBy} />;
    case 'percent':
      return <PercentInput id={id} label={field.label} value={typeof value === 'number' ? value : undefined} schema={field.schema} optional={optional} onCommit={onCommit} short={field.short} disabled={disabled} describedBy={describedBy} />;
    case 'number':
    case 'integer':
      return <NumberInput id={id} label={field.label} value={typeof value === 'number' ? value : undefined} schema={field.schema} optional={optional || Boolean(field.nullable)} onCommit={(v) => onCommit(v === undefined && field.nullable ? null : v)} unit={field.unit} short={field.short} integer={field.kind === 'integer'} disabled={disabled} describedBy={describedBy} />;
    case 'boolean':
      return <CheckField id={id} label={field.label} checked={Boolean(value)} onChange={(v) => onCommit(v)} />;
    case 'month':
      return <SelectControl id={id} label={field.label} value={typeof value === 'number' ? String(value) : ''} onChange={(v) => onCommit(v === '' ? undefined : Number(v))} options={MONTH_OPTIONS.map((m) => ({ value: String(m.value), label: m.label }))} blank={optional ? 'Not set' : undefined} describedBy={describedBy} />;
    case 'select':
      return <SelectControl id={id} label={field.label} value={value === undefined ? '' : String(value)} onChange={(v) => onCommit(v === '' ? undefined : v)} options={field.options ?? []} blank={optional ? 'Not set' : undefined} describedBy={describedBy} />;
    case 'yearMonth':
      return <YearMonthInput id={id} label={field.label} value={value as { year: number; month: number } | null | undefined} schema={field.schema} nullable={field.nullable} optional={field.optional} onCommit={onCommit} describedBy={describedBy} />;
    case 'location':
      return (
        <span className="control select">
          <LocationPicker id={id} value={typeof value === 'string' ? value : ''} onChange={(v) => onCommit(v)} label={field.label} describedBy={describedBy} />
        </span>
      );
    case 'taxJurisdiction': {
      const jurisdictions = [...new Set(Object.values(packs).map((p) => p.meta.taxJurisdiction).filter((j): j is string => typeof j === 'string'))];
      return <SelectControl id={id} label={field.label} value={typeof value === 'string' ? value : ''} onChange={(v) => onCommit(v)} options={jurisdictions.map((j) => ({ value: j, label: jurisdictionName(packs, j) }))} describedBy={describedBy} />;
    }
    case 'returnKeyRef': {
      const keys = Object.keys(plan.assumptions.returnProfile.perAccount);
      return <SelectControl id={id} label={field.label} value={typeof value === 'string' ? value : ''} onChange={(v) => onCommit(v === '' ? undefined : v)} options={keys.map((k) => ({ value: k, label: tidyLabel(k) }))} blank="Not set" describedBy={describedBy} />;
    }
    case 'maxOrMoney':
      // "max", or a yearly amount (a Solo 401(k) deferral, Decision 99)
      return <TextInput {...props} display={(v) => (v === 'max' ? 'max' : typeof v === 'number' ? String(v) : '')} parse={(s) => (s.trim() === '' || /^max$/i.test(s.trim()) ? 'max' : Number(s.replace(/[$,\s]/g, '')))} />;
    case 'accountRef':
    case 'incomeRef':
    case 'personRef':
    case 'ownerRef':
    case 'itineraryRef':
    case 'decisionRef': {
      const options: { value: string; label: string }[] =
        field.kind === 'accountRef'
          ? plan.accounts.map((a) => ({ value: a.id, label: tidyLabel(a.label) }))
          : field.kind === 'incomeRef'
            ? plan.income.filter((s) => s.kind === 'selfEmployment').map((s) => ({ value: s.id, label: tidyLabel(s.label) }))
          : field.kind === 'itineraryRef'
            ? plan.itineraries.map((i) => ({ value: i.id, label: tidyLabel(i.label) }))
            : field.kind === 'decisionRef'
              ? plan.decisions.map((d) => ({ value: d.id, label: d.statement }))
              : [...(field.kind === 'ownerRef' ? [{ value: 'joint', label: ownerLabel(plan, 'joint') }] : []), ...plan.household.people.map((p, i) => ({ value: p.id, label: personLabel(p, i) }))];
      const current = value === undefined ? '' : String(value);
      // a required reference offers a blank row only while nothing is chosen yet
      return <SelectControl id={id} label={field.label} value={current} onChange={(v) => onCommit(v === '' ? undefined : v)} options={options} blank={optional ? 'Not set' : current === '' ? 'Choose' : undefined} disabled={disabled} describedBy={describedBy} />;
    }
    case 'stringList':
      return <TextInput {...props} display={(v) => (Array.isArray(v) ? v.join(', ') : '')} parse={(s) => (s.trim() === '' ? undefined : s.split(',').map((x) => x.trim()).filter(Boolean))} />;
    case 'yearList':
      return <TextInput {...props} display={(v) => (Array.isArray(v) ? v.join(', ') : '')} parse={(s) => (s.trim() === '' ? undefined : [...new Set([...s.matchAll(/\d{4}/g)].map((m) => Number(m[0])))].sort((a, b) => a - b))} />;
    case 'ratesByCategory':
      return <InflationTable plan={plan} id={id} field={field} value={value} onCommit={onCommit} />;
    case 'numberByKey':
    case 'perAccountBands':
      return <ReturnTable plan={plan} id={id} />;
    case 'spendByCategory':
      return <SpendByCategory {...props} />;
    case 'orderList':
      return <OrderList {...props} />;
    case 'backingList':
      return <BackingList {...props} />;
    case 'refList':
      return (
        <TextInput
          {...props}
          display={(v) => (Array.isArray(v) ? (v as { entity: string; id: string }[]).map((r) => `${r.entity}:${r.id}`).join(', ') : '')}
          parse={(s) =>
            s
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean)
              .map((x) => {
                const [entity, idPart] = x.split(':');
                return { entity: entity ?? '', id: idPart ?? '' };
              })
          }
        />
      );
    case 'readonly':
      return (
        <output id={id} className="muted">
          {formatByKind(field.display ?? field.kind, value, packs)}
        </output>
      );
  }
}

function TextInput({ field, value, onCommit, id, parse, display, describedBy }: FieldProps & { parse: (s: string) => unknown; display?: (v: unknown) => string }) {
  const shown = display ? display(value) : value === undefined || value === null ? '' : String(value);
  const [draft, setDraft] = useState(shown);
  const [last, setLast] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  if (shown !== last) {
    setLast(shown);
    setDraft(shown);
  }
  const finish = () => {
    if (draft === shown) return;
    const parsed = parse(draft);
    const problem = validateValue(field.schema, parsed, Boolean(field.optional));
    if (problem) {
      setError(parsed === undefined || problem === 'Enter at least one character' ? `Enter ${field.label.toLowerCase()}` : problem);
      return;
    }
    setError(null);
    onCommit(parsed);
  };
  return (
    <>
      <span className={`control text${error ? ' invalid' : ''}`}>
        <input
          id={id}
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          aria-invalid={error !== null}
          aria-describedby={describedByIds(describedBy, error ? `${id}-err` : null)}
        />
      </span>
      <ErrorLine id={id} error={error} />
    </>
  );
}

/** Money per budget category for an itinerary leg: a compact grid, empty means no spend in that category. */
function SpendByCategory({ field, value, onCommit, id }: FieldProps) {
  const record = (value && typeof value === 'object' ? value : {}) as Record<string, number>;
  const commitKey = (key: string, n: number | undefined) => {
    const next = { ...record };
    if (n === undefined) delete next[key];
    else next[key] = n;
    if (validateValue(field.schema, next, false)) return;
    onCommit(next);
  };
  const perDay = (field.schema as { element?: FieldDef['schema'] }).element ?? field.schema;
  return (
    <div className="field-row compact" id={id}>
      {BUDGET_CATEGORIES.map((k) => (
        <div key={k} className="field">
          <label htmlFor={`${id}-${k}`}>{wordLabel(k)}</label>
          <MoneyInput id={`${id}-${k}`} label={`${field.label}: ${wordLabel(k)}`} value={record[k]} schema={perDay} optional onCommit={(n) => commitKey(k, n)} unit="a day" />
        </div>
      ))}
    </div>
  );
}

/** Every plan entry a goal may be backed by, as "entity:id" options grouped by list, with the ones already linked left out. */
export function backingOptions(plan: Plan, linked: readonly GoalBacking[]): { group: string; options: { value: string; label: string }[] }[] {
  const taken = new Set(linked.map((l) => `${l.entity}:${l.id}`));
  const group = (name: string, entity: GoalBacking['entity'], ids: string[]) => ({
    group: name,
    options: ids
      .filter((id) => !taken.has(`${entity}:${id}`))
      .map((id) => {
        const e = backingEntry(plan, { entity, id })!;
        return { value: `${entity}:${id}`, label: `${e.label}, ${e.summary}` };
      }),
  });
  return [
    group('Spending lines', 'budget', plan.budget.map((b) => b.id)),
    group('One-time costs', 'oneTime', plan.oneTime.map((o) => o.id)),
    group('Trips', 'itineraries', plan.itineraries.map((i) => i.id)),
    group('Transfers', 'transfers', plan.transfers.map((t) => t.id)),
    group('Income', 'income', plan.income.map((s) => s.id)),
    group('Property', 'realEstate', plan.realEstate.map((r) => r.id)),
    group('Moves', 'relocations', plan.household.relocations.map((r) => r.id)),
    group('Retirement dates', 'retirement', plan.household.people.map((p) => p.id)),
  ].filter((g) => g.options.length > 0);
}

/** Splits "budget:groceries" back into a link; null for a value that is not one. */
export function parseBackingValue(value: string): GoalBacking | null {
  const at = value.indexOf(':');
  if (at <= 0 || at === value.length - 1) return null;
  return { entity: value.slice(0, at) as GoalBacking['entity'], id: value.slice(at + 1) };
}

/** A goal's links: each with its entry's label and a Remove button, and one select that adds a link on choice. */
function BackingList({ plan, field, value, onCommit, id, describedBy }: FieldProps) {
  const links = Array.isArray(value) ? (value as GoalBacking[]) : [];
  const groups = backingOptions(plan, links);
  const add = (v: string) => {
    const link = parseBackingValue(v);
    if (!link) return;
    onCommit([...links, link]);
  };
  const remove = (i: number) => onCommit(links.filter((_, j) => j !== i));
  return (
    <div className="backing-list" data-testid="backing-list">
      {links.length > 0 && (
        <ul className="backing-links">
          {links.map((l, i) => {
            const e = backingEntry(plan, l);
            return (
              <li key={`${l.entity}:${l.id}`} data-entity={l.entity} data-id={l.id} data-dangling={e ? undefined : 'true'}>
                <span className="backing-label">{e ? `${e.label}, ${e.summary}` : `${l.entity} ${l.id} (no longer in the plan)`}</span>
                <button type="button" className="btn quiet" onClick={() => remove(i)} data-action="remove-backing" aria-label={`Remove ${e ? e.label : l.id} from ${field.label.toLowerCase()}`} title="Unlink">
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <span className="control select">
        <select id={id} aria-label={links.length > 0 ? `Add to ${field.label.toLowerCase()}` : field.label} aria-describedby={describedBy} value="" onChange={(e) => add(e.target.value)} disabled={groups.length === 0} data-action="add-backing">
          <option value="">{groups.length === 0 ? 'Nothing left in the plan to link' : links.length > 0 ? 'Add another entry' : 'Choose an entry in the plan'}</option>
          {groups.map((g) => (
            <optgroup key={g.group} label={g.group}>
              {g.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </span>
    </div>
  );
}

const TREATMENT_WORD: Record<string, string> = { taxable: 'Taxable', taxDeferred: 'Tax deferred', taxFree: 'Tax free', cash: 'Cash' };

function OrderList({ value, onCommit, id }: FieldProps) {
  const order = Array.isArray(value) ? (value as string[]) : [...TAX_TREATMENTS];
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onCommit(next);
  };
  return (
    <ol id={id} className="order-list">
      {order.map((t, i) => (
        <li key={t}>
          <span className="order-rank muted">{i + 1}</span>
          <span className="order-label">{TREATMENT_WORD[t] ?? wordLabel(t)}</span>
          <button type="button" className="btn secondary icon-btn" aria-label={`Move ${TREATMENT_WORD[t] ?? t} earlier`} title="Move up" onClick={() => move(i, -1)} disabled={i === 0}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button type="button" className="btn secondary icon-btn" aria-label={`Move ${TREATMENT_WORD[t] ?? t} later`} title="Move down" onClick={() => move(i, 1)} disabled={i === order.length - 1}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="M8 3v10M3.5 8.5 8 13l4.5-4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </li>
      ))}
    </ol>
  );
}
