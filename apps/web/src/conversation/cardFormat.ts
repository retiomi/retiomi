// Human words for a fact card: the registry says what kind of field a dotted path is, and the shared label helpers
// (format/plan.ts, format/money.ts) say how that kind reads, so a card shows "Mar 1969", "$400,000" and a pack name
// where the model sent { year, month }, 400000 and a pack id. Display only.

import type { CareCost, ForecastBand, Plan } from '@planner/engine';
import type { Pack } from '@planner/packs';
import { REGISTRY, type EntityDef, type FieldDef, type NestedDef } from '../forms/registry.js';
import { bandWord, formatMoney } from '../format/money.js';
import { careCostSummary, formatByKind, frequencyWord, jurisdictionName, ownerLabel, personLabel, tidyLabel } from '../format/plan.js';
import { formatValue } from '../state/store.js';
import type { FactChange } from '../state/types.js';
import { formatPath, parsePath, type PathToken } from '../state/paths.js';

export interface ResolvedField {
  entity: EntityDef;
  /** Index into the entity's collection, when it has one. */
  index: number | null;
  nested: NestedDef | null;
  /** Null for a whole-entity path ("decisions[0]"). */
  field: FieldDef | null;
}

function startsWith(tokens: PathToken[], prefix: PathToken[]): boolean {
  return prefix.length <= tokens.length && prefix.every((t, i) => tokens[i] === t);
}

function findField(fields: FieldDef[], rest: PathToken[]): FieldDef | null {
  const joined = formatPath(rest);
  const exact = fields.find((f) => f.path === joined);
  if (exact) return exact;
  // a leaf under a compound field: birth.year under the yearMonth "birth", conditions[0] under a string list
  return fields.find((f) => joined.startsWith(`${f.path}.`) || joined.startsWith(`${f.path}[`)) ?? null;
}

/** Where a dotted plan path lands in the registry: the entity, its index, a nested list and the field. */
export function fieldForPath(path: string): ResolvedField | null {
  const tokens = parsePath(path);
  let best: { entity: EntityDef; prefixLength: number; index: number | null } | null = null;
  for (const entity of REGISTRY) {
    if (entity.collection !== null) {
      const prefix = parsePath(entity.collection);
      if (startsWith(tokens, prefix) && typeof tokens[prefix.length] === 'number') {
        if (!best || prefix.length + 1 > best.prefixLength) best = { entity, prefixLength: prefix.length + 1, index: tokens[prefix.length] as number };
      }
    } else {
      // a singular section claims a path only when one of its fields is under it (the plan's base is empty)
      const prefix = entity.base ? parsePath(entity.base) : [];
      const rest = tokens.slice(prefix.length);
      if (startsWith(tokens, prefix) && rest.length > 0 && findField(entity.fields, rest) && (!best || prefix.length > best.prefixLength)) best = { entity, prefixLength: prefix.length, index: null };
    }
  }
  if (!best) return null;
  const rest = tokens.slice(best.prefixLength);
  if (rest.length === 0) return { entity: best.entity, index: best.index, nested: null, field: null };
  for (const n of best.entity.nested ?? []) {
    const prefix = parsePath(n.path);
    if (startsWith(rest, prefix) && typeof rest[prefix.length] === 'number') {
      const inner = rest.slice(prefix.length + 1);
      return { entity: best.entity, index: best.index, nested: n, field: inner.length === 0 ? null : findField(n.fields, inner) };
    }
  }
  return { entity: best.entity, index: best.index, nested: null, field: findField(best.entity.fields, rest) };
}

function optionLabel(field: FieldDef, value: unknown): string {
  const o = field.options?.find((x) => x.value === value);
  return o ? o.label : String(value);
}

/** A whole entity in one phrase: a decision's statement, a person's name, an account's tidied label. */
function describeEntity(entity: EntityDef, value: unknown, index: number | null): string {
  if (!value || typeof value !== 'object') return formatValue(value);
  const e = value as Record<string, unknown>;
  if (entity.key === 'people') return personLabel(e as never, index ?? 0);
  if (typeof e['statement'] === 'string') return e['statement'];
  if (typeof e['label'] === 'string') return tidyLabel(e['label']);
  return `${tidyLabel(entity.singular)}${index === null ? '' : ` ${index + 1}`}`;
}

/** An entry of a whole list: its phrase, then its first amount ("Brokerage, $250,000"; "School, $30,000 a year"). */
function describeEntry(entity: EntityDef, value: unknown, index: number): string {
  const name = describeEntity(entity, value, index);
  if (!value || typeof value !== 'object') return name;
  const e = value as Record<string, unknown>;
  const money = entity.fields.find((f) => f.kind === 'money' && !f.path.includes('.') && typeof e[f.path] === 'number');
  if (!money) return name;
  const freq = e['frequency'] === 'monthly' || e['frequency'] === 'yearly' ? ` ${frequencyWord(e['frequency'])}` : '';
  return `${name}, ${formatMoney(e[money.path] as number)}${freq}`;
}

/** Any other structured value as labelled parts ("a: 1; b: x"), so a card never shows JSON (issue 34). */
function describeStructured(value: unknown): string {
  if (Array.isArray(value)) return value.length === 0 ? 'none' : value.map(describeStructured).join('; ');
  if (value && typeof value === 'object') {
    const parts = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    return parts.length === 0 ? 'none' : parts.map(([k, v]) => `${k}: ${describeStructured(v)}`).join('; ');
  }
  return formatValue(value);
}

// the forms' band order; the names are bandWord's, so a card and the assumptions table say the same thing
const BANDS: readonly ForecastBand[] = ['pessimistic', 'expected', 'optimistic'];
/** The two figures of a band that read as percents. */
const MEAN = 'nominalMeanPct';
const DEV = 'deviationPct';

/** A percent as the assumptions table's inputs show it: whole numbers bare, fractions with only the digits they have
 *  ("6%", "6.5%"), the brief's example for issue 134. */
function pctWords(v: unknown): string {
  // never rounded: the card shows the figure Accept stores (Codex round 1, 6.125 read as 6.13%)
  return typeof v === 'number' && Number.isFinite(v) ? `${String(v)}%` : 'not set';
}

/** One band: "6% (deviation 12%)". */
function bandWords(b: unknown, full = true): string | null {
  if (!b || typeof b !== 'object') return null;
  const r = b as Record<string, unknown>;
  if (r[MEAN] === undefined && r[DEV] === undefined) return null;
  const dev = r[DEV] === undefined ? '' : ` (${full ? 'deviation ' : ''}${pctWords(r[DEV])})`;
  // any other field in the band is shown too, so the card holds everything Accept writes
  const rest = Object.entries(r).filter(([k, v]) => k !== MEAN && k !== DEV && v !== undefined);
  const extra = rest.length === 0 ? '' : `; ${describeStructured(Object.fromEntries(rest))}`;
  return `${pctWords(r[MEAN])}${dev}${extra}`;
}

/** One return row: "Pessimistic 4% (deviation 12%), expected 6% (12%), optimistic 8% (12%)" (issue 134). A key that is
 *  not a band is still shown, by its own name, so the card never hides what Accept would write. */
function rowWords(row: unknown): string {
  if (!row || typeof row !== 'object') return 'not set';
  const r = row as Record<string, unknown>;
  const keys = [...BANDS.filter((k) => k in r), ...Object.keys(r).filter((k) => !(BANDS as readonly string[]).includes(k))];
  const parts: string[] = [];
  for (const key of keys) {
    const word = (BANDS as readonly string[]).includes(key) ? bandWord(key) : tidyLabel(key);
    const text = bandWords(r[key], parts.length === 0) ?? describeStructured(r[key]);
    parts.push(`${parts.length === 0 ? word : word.toLowerCase()} ${text}`);
  }
  return parts.length === 0 ? 'not set' : parts.join(', ');
}

/** The account a return key names, by label, else the key tidied. */
function rowName(key: string, plan: Plan | null | undefined): string {
  const a = plan?.accounts.find((x) => x.id === key);
  return a ? tidyLabel(a.label) : tidyLabel(key);
}

/** The return rows by band (kind perAccountBands) at any depth: the whole map, one row, one band or one figure. */
function perAccountBandsWords(path: string, fieldPath: string, value: unknown, plan: Plan | null | undefined): string {
  const depth = parsePath(path).length - parsePath(fieldPath).length;
  if (depth >= 3) {
    // one figure: a percent only when it is one of the two percent fields and a number; anything else as it is
    const leaf = parsePath(path).at(-1);
    return (leaf === MEAN || leaf === DEV) && typeof value === 'number' ? pctWords(value) : describeStructured(value);
  }
  // a band with neither figure still shows what it holds (Codex round 2)
  if (depth === 2) return bandWords(value) ?? describeStructured(value);
  if (depth === 1) return rowWords(value);
  if (!value || typeof value !== 'object') return 'not set';
  const rows = Object.entries(value as Record<string, unknown>);
  return rows.length === 0 ? 'none' : rows.map(([k, row]) => `${rowName(k, plan)}: ${rowWords(row)}`).join('; ');
}

/** A whole ongoing care cost in the form's own summary (who, label, amount a year, years), alone or as one entry
 *  of the whole list: a yearly amount the household accepts is never shown as its label alone (issue 236).
 *  Undefined for any other entity, and for an entry too part-formed to summarise. */
function careCostWords(entity: EntityDef, value: unknown, plan: Plan | null | undefined): string | undefined {
  if (entity.key !== 'careCosts' || !value || typeof value !== 'object') return undefined;
  const e = value as Partial<CareCost>;
  if (typeof e.amountAnnual !== 'number' || typeof e.fromYear !== 'number' || typeof e.label !== 'string' || typeof e.personId !== 'string') return undefined;
  return careCostSummary(e as CareCost, plan);
}

/** The value at `path` in the words the forms use. Unknown paths fall back to the store's plain formatting. */
export function formatPathValue(path: string, value: unknown, plan: Plan | null | undefined, packs: Record<string, Pack> | null | undefined): string {
  // A whole list in one change, as the model writes it on an empty plan: each entry in words (issue 34).
  const list = REGISTRY.find((e) => e.collection !== null && e.collection === path);
  if (list && Array.isArray(value)) return value.length === 0 ? 'none' : value.map((v, i) => careCostWords(list, v, plan) ?? describeEntry(list, v, i)).join('; ');
  const resolved = fieldForPath(path);
  if (!resolved) return describeStructured(value);
  if (!resolved.field) return careCostWords(resolved.entity, value, plan) ?? describeEntity(resolved.entity, value, resolved.index);
  if (value === null || value === undefined || value === '') return 'not set';
  const f = resolved.field;
  if (f.kind === 'perAccountBands' && resolved.index === null && !resolved.nested) {
    const base = resolved.entity.base ? `${resolved.entity.base}.` : '';
    return perAccountBandsWords(path, `${base}${f.path}`, value, plan);
  }
  const leaf = formatPath(parsePath(path).slice(-1));
  // a leaf of a year-month ("birth.year") is a plain integer, not a date
  if (f.kind === 'yearMonth' && (leaf === 'year' || leaf === 'month')) return String(value);
  switch (f.kind) {
    case 'select':
      return optionLabel(f, value);
    case 'ownerRef':
    case 'personRef':
      return ownerLabel(plan, String(value));
    case 'taxJurisdiction':
      return jurisdictionName(packs, String(value));
    case 'integer':
    case 'number':
      return typeof value === 'number' ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(value);
    case 'text':
    case 'readonly':
      return String(value);
    case 'stringList':
      return Array.isArray(value) ? value.map(String).join(', ') : String(value);
    default: {
      const text = formatByKind(f.kind, value, packs);
      return value !== null && typeof value === 'object' && /^[{[]/.test(text) ? describeStructured(value) : text;
    }
  }
}

/** "Person 1" for household.people[0], "Home" for realEstate[0] when the entity is labelled home, else the singular. */
export function entityName(resolved: ResolvedField, plan: Plan | null | undefined): string {
  if (resolved.index === null || !resolved.entity.collection || !plan) return resolved.entity.label;
  const list = getCollection(plan, resolved.entity.collection);
  const item = list?.[resolved.index];
  if (!item || typeof item !== 'object') return `${tidyLabel(resolved.entity.singular)} ${resolved.index + 1}`;
  return describeEntity(resolved.entity, item, resolved.index);
}

function getCollection(plan: Plan, collection: string): unknown[] | null {
  let cur: unknown = plan;
  for (const t of parsePath(collection)) {
    if (!cur || typeof cur !== 'object') return null;
    cur = (cur as Record<string, unknown>)[String(t)];
  }
  return Array.isArray(cur) ? cur : null;
}

export interface ChangeText {
  label: string;
  oldText: string;
  newText: string;
}

function lowerFirst(s: string): string {
  return s.length > 1 && s[1] === s[1]!.toLowerCase() ? s[0]!.toLowerCase() + s.slice(1) : s;
}

/** One line of a card: "Person 1 born", "Mar 1969", "Jan 1970". */
export function describeChange(change: FactChange, plan: Plan | null | undefined, packs: Record<string, Pack> | null | undefined): ChangeText {
  const resolved = fieldForPath(change.path);
  let label: string;
  if (!resolved) label = tidyLabel(change.label);
  else if (!resolved.field) label = resolved.index === null ? resolved.entity.label : `${tidyLabel(resolved.entity.singular)} ${resolved.index + 1}`;
  else if (resolved.index === null) label = resolved.field.label;
  else {
    // "Home mortgage balance owed": the entity, the nested list or field group, then the field
    const group = resolved.nested ? resolved.nested.singular : resolved.field.group;
    label = `${entityName(resolved, plan)} ${group ? `${lowerFirst(group)} ` : ''}${lowerFirst(resolved.field.label)}`;
  }
  return { label, oldText: formatPathValue(change.path, change.old, plan, packs), newText: formatPathValue(change.path, change.new, plan, packs) };
}
