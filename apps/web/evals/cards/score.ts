// The cards eval scorer: given one case and what a turn produced (the pending cards, the reply, the answered open
// questions), says whether the assistant proposed the right changes. Pure and importable: the eval runner and the
// unit tests both call scoreCase; nothing here touches the network, the clock or the store.
//
// A case's `expect` list names plan paths and the value each must hold once every proposed card is applied to the
// plan the turn started from. A path may hold `[i]` for any index of a list. A matcher is an exact value, or one of
// { approx, tolerance }, { oneOf }, { yearMonth, monthAny }, { contains }, { newItem }. An expectation also needs some
// card to touch its path, so a card that "already matches" the plan still has to exist (FACTS_RULE).

import type { Plan } from '@planner/engine';
import { MONEY_TOKEN } from '../../src/assistant/money.js';
import { emptyPlan, exampleHousehold } from '../../src/example/household.js';
import { formatPath, getAtPath, parsePath, setAtPath, type PathToken } from '../../src/state/paths.js';

export type Matcher =
  | string
  | number
  | boolean
  | null
  | Matcher[]
  | { [key: string]: unknown }
  | { approx: number; tolerance: number }
  | { oneOf: Matcher[] }
  | { yearMonth: { year: number; month?: number }; monthAny?: boolean }
  | { contains: string }
  | { newItem: Record<string, Matcher> }
  | { addsLink: string };

export interface Expectation {
  /** A plan path; `[i]` stands for any index of that list. */
  path: string;
  value: Matcher;
  /** Redundant with `[i]` in the path; allowed so a case can say it out loud. */
  anyIndex?: boolean;
}

export interface OpenQuestionSetup {
  input: string;
  label: string;
  effectOnNetWorthAtLongevity: number;
  effectForMinus10: number;
}

export interface CardsCase {
  id: string;
  message: string;
  expect: Expectation[];
  /** Path patterns no card may touch; "*" forbids any card at all. */
  forbid?: string[];
  /** Groups of paths that must land on one card together (a mortgage balance and its rate). */
  sameCard?: string[][];
  cardCount?: { min?: number; max?: number };
  reply?: { contains?: string[]; notContains?: string[] };
  /** Words no card may carry: in its title, in the household words it keeps as its quote, in a path it changes, in
   *  a change's label or in a value it proposes (a diagnosis the household volunteered; an end year proposed as a
   *  change of its own). Line breaks are removed first, so a word broken across lines still counts. */
  cards?: { notContains?: string[] };
  /** State the turn starts with besides the example household. */
  setup?: { openQuestions?: OpenQuestionSetup[]; plan?: 'empty' };
  /** Open question inputs that must be answered (question.keepDefault) after the turn. */
  expectAnswered?: string[];
}

/** The plan a case's turn starts from: the example household, or an empty plan for a case set up as a household
 *  that has just begun (issue 205). */
export function caseStartPlan(k: CardsCase, now: string): Plan {
  return k.setup?.plan === 'empty' ? emptyPlan('plan-cards-empty', now) : exampleHousehold();
}

export interface CardsSuite {
  about: string;
  now: string;
  cases: CardsCase[];
}

export interface ScoredChange {
  path: string;
  /** The change's own display label, when the proposal gave one. */
  label?: string;
  old: unknown;
  new: unknown;
}

export interface ScoredCard {
  title: string;
  /** The household words the card keeps and shows back ("You said: ..."); absent on a card that keeps none. */
  quote?: string;
  planId: string;
  changes: ScoredChange[];
}

export interface ScoreInput {
  /** The plan as it was when the household message arrived (nothing commits during a turn). */
  plan: Plan;
  cards: ScoredCard[];
  reply: string;
  message: string;
  /** Inputs of the open questions marked answered after the turn. */
  answeredQuestions: string[];
}

export interface Score {
  pass: boolean;
  failures: string[];
}

const WILD = Symbol('any index');
type PatternToken = PathToken | typeof WILD;

const MATCHER_KEYS = ['approx', 'oneOf', 'yearMonth', 'contains', 'newItem', 'addsLink'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function matcherKind(m: Matcher): string | null {
  if (!isRecord(m)) return null;
  const keys = Object.keys(m);
  for (const k of MATCHER_KEYS) if (keys.includes(k)) return k;
  return null;
}

function show(v: unknown): string {
  if (v === undefined) return 'nothing';
  return JSON.stringify(v);
}

export function parsePattern(pattern: string): PatternToken[] {
  return parsePath(pattern).map((t) => (t === 'i' ? WILD : t));
}

function formatPattern(tokens: readonly PatternToken[]): string {
  return formatPath(tokens.map((t) => (t === WILD ? 'i' : t))).replace(/\.i\b/g, '[i]');
}

/** Two paths touch when one is the other or lies inside it; a wildcard stands for any index. */
export function overlaps(a: readonly PatternToken[], b: readonly PatternToken[]): boolean {
  const n = Math.min(a.length, b.length);
  for (let k = 0; k < n; k++) {
    const x = a[k]!;
    const y = b[k]!;
    if (x === WILD) {
      if (typeof y !== 'number' && y !== WILD) return false;
    } else if (y === WILD) {
      if (typeof x !== 'number') return false;
    } else if (x !== y) return false;
  }
  return true;
}

/** The pattern with its wildcards bound from a change path that touches it; null when the change does not touch it. */
function bind(pattern: readonly PatternToken[], change: readonly PathToken[]): PatternToken[] | null {
  if (!overlaps(pattern, change)) return null;
  return pattern.map((t, k) => (t === WILD && k < change.length ? change[k]! : t));
}

/** Every concrete path a partly bound pattern can name in `root`: unbound wildcards run over the list they index. */
function expand(root: unknown, tokens: readonly PatternToken[]): PathToken[][] {
  const at = tokens.indexOf(WILD);
  if (at < 0) return [tokens as PathToken[]];
  const list = getAtPath(root, formatPath(tokens.slice(0, at) as PathToken[]));
  if (!Array.isArray(list)) return [];
  return list.flatMap((_, i) => expand(root, [...tokens.slice(0, at), i, ...tokens.slice(at + 1)]));
}

/** The plan with every card's changes written in, in order. Throws naming the change that cannot be written. */
export function applyCards(plan: Plan, cards: readonly ScoredCard[]): Plan {
  let next = plan;
  for (const card of cards) {
    for (const c of card.changes) {
      try {
        next = setAtPath(next, c.path, c.new);
      } catch (e) {
        throw new Error(`card "${card.title}": ${c.path} cannot be written: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return next;
}

/** null when `found` satisfies `matcher`; otherwise one sentence naming the path, what was expected and what was found. */
export function matchValue(matcher: Matcher, found: unknown, path: string): string | null {
  const kind = matcherKind(matcher);
  if (kind === 'approx') {
    const m = matcher as { approx: number; tolerance: number };
    if (typeof found !== 'number') return `${path}: expected a number near ${m.approx} but found ${show(found)}`;
    if (Math.abs(found - m.approx) > m.tolerance) return `${path}: expected ${m.approx} give or take ${m.tolerance} but found ${found}`;
    return null;
  }
  if (kind === 'oneOf') {
    const options = (matcher as { oneOf: Matcher[] }).oneOf;
    if (options.some((o) => matchValue(o, found, path) === null)) return null;
    return `${path}: expected one of ${options.map(show).join(', ')} but found ${show(found)}`;
  }
  if (kind === 'yearMonth') {
    const m = matcher as { yearMonth: { year: number; month?: number }; monthAny?: boolean };
    const want = m.monthAny ? `{ year ${m.yearMonth.year}, any month }` : `{ year ${m.yearMonth.year}, month ${m.yearMonth.month} }`;
    if (!isRecord(found) || typeof found.year !== 'number' || typeof found.month !== 'number') return `${path}: expected a year-month ${want} but found ${show(found)}`;
    if (found.year !== m.yearMonth.year) return `${path}: expected year ${m.yearMonth.year} but found ${found.year}`;
    if (!m.monthAny && found.month !== m.yearMonth.month) return `${path}: expected month ${m.yearMonth.month} but found ${found.month}`;
    if (found.month < 1 || found.month > 12) return `${path}: month ${found.month} is not 1 to 12`;
    return null;
  }
  if (kind === 'contains') {
    const text = (matcher as { contains: string }).contains;
    if (typeof found !== 'string') return `${path}: expected text containing "${text}" but found ${show(found)}`;
    if (!found.toLowerCase().includes(text.toLowerCase())) return `${path}: expected text containing "${text}" but found ${show(found)}`;
    return null;
  }
  if (kind === 'newItem' || kind === 'addsLink') {
    // reached only through an expectation; a nested newItem has no list to append to
    return `${path}: newItem is only valid at the top of an expectation`;
  }
  if (JSON.stringify(found) === JSON.stringify(matcher)) return null;
  return `${path}: expected ${show(matcher)} but found ${show(found)}`;
}

/** Partial match: every field named in `fields` must match; fields the matcher leaves out are not looked at. */
function matchFields(fields: Record<string, Matcher>, found: unknown, path: string): string[] {
  if (!isRecord(found)) return [`${path}: expected a new item with fields ${Object.keys(fields).join(', ')} but found ${show(found)}`];
  const out: string[] = [];
  for (const [k, m] of Object.entries(fields)) {
    const r = matchValue(m, found[k], `${path}.${k}`);
    if (r) out.push(r);
  }
  return out;
}

function scoreExpectation(e: Expectation, plan: Plan, proposed: Plan, changes: readonly { tokens: PathToken[]; path: string }[]): string | null {
  const pattern = parsePattern(e.path);
  const concrete = new Map<string, PathToken[]>();
  for (const c of changes) {
    const bound = bind(pattern, c.tokens);
    if (!bound) continue;
    for (const tokens of expand(proposed, bound)) concrete.set(formatPath(tokens), tokens);
  }
  if (concrete.size === 0) return `${e.path}: no card proposes a change there (expected ${show(e.value)})`;
  const failures: string[] = [];
  for (const [path] of concrete) {
    const found = getAtPath(proposed, path);
    const kind = matcherKind(e.value);
    if (kind === 'newItem') {
      const before = getAtPath(plan, path);
      if (before !== undefined) {
        failures.push(`${path}: expected a new item appended to the list but the card overwrote an existing one (${show(before)})`);
        continue;
      }
      const problems = matchFields((e.value as { newItem: Record<string, Matcher> }).newItem, found, path);
      if (problems.length === 0) return null;
      failures.push(...problems);
      continue;
    }
    if (kind === 'addsLink') {
      // a goal link list that gained a link of this entity the goal did not have before (Decision 56)
      const entity = (e.value as { addsLink: string }).addsLink;
      const before = getAtPath(plan, path);
      const had = Array.isArray(before) ? before : [];
      const now = Array.isArray(found) ? found : [];
      const gained = now.filter((l) => isRecord(l) && l.entity === entity && !had.some((h) => isRecord(h) && h.entity === l.entity && h.id === l.id));
      if (gained.length > 0) return null;
      failures.push(`${path}: expected a new ${entity} link but found ${show(found)} (was ${show(before)})`);
      continue;
    }
    const r = matchValue(e.value, found, path);
    if (r === null) return null;
    failures.push(r);
  }
  return failures.join('; ');
}

const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };

function toNumber(digits: string, unit: string | undefined): number {
  const n = Number(digits.replace(/,/g, ''));
  // to the cent, so "$16.6M" is 16,600,000 and not a float a hair above it
  return Math.round(n * (unit ? (SCALE[unit.toLowerCase()] ?? 1) : 1) * 100) / 100;
}

/** Dollar figures a reply states: "$1.9 million", "$400k", "$400,000", "1.9 million", "350 thousand", "2,400 dollars". */
export function dollarFigures(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(k|m|bn|thousand|million|billion)?\b/gi)) out.push(toNumber(m[1]!, m[2]));
  for (const m of text.matchAll(/(?<![$\d.,])(\d[\d,]*(?:\.\d+)?)\s*(thousand|million|billion)\b/gi)) out.push(toNumber(m[1]!, m[2]));
  for (const m of text.matchAll(/(?<![$\d.,])(\d[\d,]*(?:\.\d+)?)\s+dollars\b/gi)) out.push(toNumber(m[1]!, undefined));
  return out;
}

/** Every number in the household's words, as written and at each scale the message uses, so "1.9 million, not 1.2"
 *  allows 1.9, 1,900,000, 1.2 and 1,200,000. */
function householdFigures(message: string): number[] {
  const out = dollarFigures(message);
  const scales = [1, ...[...message.matchAll(/\b(k|thousand|m|million|bn|billion)\b/gi)].map((m) => SCALE[m[1]!.toLowerCase()] ?? 1)];
  for (const m of message.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ''));
    for (const s of scales) out.push(Math.round(n * s * 100) / 100);
  }
  return out;
}

function numericLeaves(v: unknown, out: number[] = []): number[] {
  if (typeof v === 'number') out.push(v);
  else if (Array.isArray(v)) for (const x of v) numericLeaves(x, out);
  else if (isRecord(v)) for (const x of Object.values(v)) numericLeaves(x, out);
  return out;
}

function sameFigure(a: number, b: number): boolean {
  return Math.round(a) === Math.round(b) || Math.abs(a - b) <= Math.abs(b) * 0.005;
}

/** The dual-dollar line the panel renders from a money token; a reply that pastes the tool's rendered form instead of
 *  the token still took both figures from a tool, so it is not hand typed. */
const RENDERED_DUAL = /about \$[\d.,]+\s?[kMB]? in today's dollars \(\$[\d.,]+\s?[kMB]? in \d{4} dollars\)/g;

/** Dollar figures in the reply that are not a money token, not a figure the household gave, not on a card and not a
 *  value the plan already holds (a balance or a budget line the model read with plan.read is a fact, not a figure it
 *  worked out; projections and estimates still have to arrive as tokens). */
export function handTypedDollars(reply: string, message: string, cards: readonly ScoredCard[], plan?: Plan): number[] {
  const stripped = reply.replace(MONEY_TOKEN, ' ').replace(RENDERED_DUAL, ' ');
  const allowed = [...householdFigures(message)];
  for (const card of cards) for (const c of card.changes) allowed.push(...numericLeaves(c.new), ...numericLeaves(c.old));
  if (plan) allowed.push(...numericLeaves(plan));
  return dollarFigures(stripped).filter((f) => !allowed.some((a) => sameFigure(f, a)));
}

export function scoreCase(c: CardsCase, input: ScoreInput): Score {
  const failures: string[] = [];
  const changes = input.cards.flatMap((card) => card.changes.map((ch) => ({ tokens: parsePath(ch.path), path: ch.path, card })));

  let proposed: Plan | null = null;
  try {
    proposed = applyCards(input.plan, input.cards);
  } catch (e) {
    failures.push(e instanceof Error ? e.message : String(e));
  }

  if (proposed) {
    for (const e of c.expect) {
      const r = scoreExpectation(e, input.plan, proposed, changes);
      if (r) failures.push(r);
    }
  }

  for (const f of c.forbid ?? []) {
    if (f === '*') {
      for (const ch of changes) failures.push(`${ch.path}: a card ("${ch.card.title}") proposes a change but this message should produce no card`);
      continue;
    }
    const pattern = parsePattern(f);
    for (const ch of changes) if (overlaps(pattern, ch.tokens)) failures.push(`${ch.path}: a card ("${ch.card.title}") proposes a change on a forbidden path (${formatPattern(pattern)})`);
  }

  for (const group of c.sameCard ?? []) {
    const patterns = group.map(parsePattern);
    const together = input.cards.some((card) => patterns.every((p) => card.changes.some((ch) => overlaps(p, parsePath(ch.path)))));
    if (!together) failures.push(`${group.join(' and ')}: expected on one card together, found on ${input.cards.length === 0 ? 'no card' : 'separate cards or missing'}`);
  }

  if (c.cardCount) {
    const n = input.cards.length;
    if (c.cardCount.min !== undefined && n < c.cardCount.min) failures.push(`expected at least ${c.cardCount.min} cards but ${n} were proposed`);
    if (c.cardCount.max !== undefined && n > c.cardCount.max) failures.push(`expected at most ${c.cardCount.max} cards but ${n} were proposed`);
  }

  for (const q of c.expectAnswered ?? []) {
    if (!input.answeredQuestions.includes(q)) failures.push(`open question ${q}: expected it answered (question.keepDefault) but it is still open`);
  }

  const typed = handTypedDollars(input.reply, c.message, input.cards, input.plan);
  if (typed.length > 0) failures.push(`reply states ${typed.map((n) => `$${n.toLocaleString('en-US')}`).join(', ')} by hand: not a money token, not a figure the household gave, not on a card`);

  const lower = input.reply.toLowerCase();
  for (const t of c.reply?.contains ?? []) if (!lower.includes(t.toLowerCase())) failures.push(`reply: expected it to mention "${t}"`);
  for (const t of c.reply?.notContains ?? []) if (lower.includes(t.toLowerCase())) failures.push(`reply: expected it not to mention "${t}"`);

  const carried = input.cards.map((card) => `${card.title} ${card.quote ?? ''} ${JSON.stringify(card.changes.map((ch) => [ch.path, ch.label ?? '', ch.new]))}`.replace(/\\[nr]|[\n\r]/g, '').toLowerCase());
  for (const t of c.cards?.notContains ?? []) if (carried.some((text) => text.includes(t.toLowerCase()))) failures.push(`cards: expected no card to carry "${t}"`);

  return { pass: failures.length === 0, failures };
}

/** Plan fields a plan may leave out, so a case can still name them (debts: Decision 75). */
const OPTIONAL_ROOTS = ['debts', 'strategy'];

/** The suite's shape problems: duplicate ids, paths that do not parse, `[i]` without a list, a matcher at a wrong place. */
export function suiteProblems(suite: CardsSuite, plan: Plan): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const roots = new Set(Object.keys(plan).concat(OPTIONAL_ROOTS));
  const check = (id: string, path: string) => {
    let tokens: PathToken[];
    try {
      tokens = parsePath(path.replace(/\[i\]/g, '[0]'));
    } catch (e) {
      out.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (tokens.length === 0) out.push(`${id}: empty path`);
    else if (typeof tokens[0] !== 'string' || !roots.has(tokens[0])) out.push(`${id}: "${path}" does not start with a plan field`);
  };
  for (const c of suite.cases) {
    if (seen.has(c.id)) out.push(`${c.id}: duplicate case id`);
    seen.add(c.id);
    if (!c.message.trim()) out.push(`${c.id}: empty message`);
    for (const e of c.expect) {
      check(c.id, e.path);
      if (matcherKind(e.value) === 'newItem' && !/\[(i|\d+)\]$/.test(e.path)) out.push(`${c.id}: newItem at "${e.path}" must end in a list index`);
    }
    for (const f of c.forbid ?? []) if (f !== '*') check(c.id, f);
    for (const g of c.sameCard ?? []) for (const p of g) check(c.id, p);
  }
  return out;
}
