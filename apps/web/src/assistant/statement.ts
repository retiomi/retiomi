// A pasted statement is read by rules on this device, before any model call (Decision 43). The parser and roll-up in
// @planner/estimators propose one card per budget line; the household accepts. The raw lines never go on the wire:
// the stored message carries them for the household's own view and toWire sends a one-line stand-in. Only the lines
// the rules could not place are described in the reply, so the model can resolve them when the household names one.

import { budgetFromText, CATEGORY_LABEL, extractDate, type ProposedLine, type SkippedLine } from '@planner/estimators';
import type { BudgetLine, Plan } from '@planner/engine';
import { formatMoney } from '../format/money.js';
import type { PlanStore } from '../state/store.js';
import type { Part } from './types.js';

/** The chip's opening sentence (ConversationPanel WELCOME_CHIPS "statement"); the lines follow it. */
export const STATEMENT_PREFILL = 'Here is a statement; turn each line into a budget line:';

/** Pasted lines with amounts needed before a message is read as a statement rather than a sentence. */
export const MIN_STATEMENT_LINES = 3;

export const QUOTE_CAP = 500;

/** The parser's reason for a payment, balance or fee line it set aside (budget-from-text shouldIgnore). */
const IGNORED_REASON = 'payment, balance or fee line';

export type StatementDecision = { kind: 'statement'; body: string } | { kind: 'empty-prefill' } | { kind: 'chat' };

function stripPrefill(text: string): { prefilled: boolean; body: string } {
  const t = text.trimStart();
  if (t.startsWith(STATEMENT_PREFILL)) return { prefilled: true, body: t.slice(STATEMENT_PREFILL.length).trim() };
  return { prefilled: false, body: text.trim() };
}

/** A line shaped like a statement row: tab-separated, a CSV row of three or more fields, or a line carrying a date.
 *  Three typed facts on their own lines ("salary $250k", "home $900k", "mortgage $400k") are none of these and go
 *  to the model as conversation. */
export function looksLikeRow(line: string): boolean {
  const t = line.trim();
  if (t === '') return false;
  if (t.includes('\t')) return true;
  if (t.split(',').length >= 3) return true;
  return extractDate(t).date !== undefined;
}

/** Statement: the chip sentence with lines under it, or text the parser reads at least MIN_STATEMENT_LINES amounts
 *  from where at least two thirds of the lines are shaped like statement rows. */
export function classifyStatement(text: string): StatementDecision {
  const { prefilled, body } = stripPrefill(text);
  if (body === '') return prefilled ? { kind: 'empty-prefill' } : { kind: 'chat' };
  if (prefilled) return { kind: 'statement', body };
  const lines = body.split(/\r?\n/).filter((l) => l.trim() !== '');
  const rows = lines.filter(looksLikeRow).length;
  if (rows * 3 < lines.length * 2) return { kind: 'chat' };
  // lines with an amount, counting the payment and balance lines the parser sets aside: a statement of only those
  // is still a statement, answered on this device with no cards
  const parsed = budgetFromText(body);
  const withAmount = parsed.proposed.length + parsed.skipped.filter((s) => s.reason === IGNORED_REASON).length;
  return withAmount >= MIN_STATEMENT_LINES ? { kind: 'statement', body } : { kind: 'chat' };
}

export function looksLikeStatement(text: string): boolean {
  return classifyStatement(text).kind === 'statement';
}

/** What the model sees in place of the pasted lines. */
export function statementStandIn(lines: number): string {
  return `[a pasted statement of ${lines} lines, handled on this device]`;
}

export const EMPTY_PREFILL_REPLY = 'Paste the statement lines under that sentence and send again. They are read on this device and the lines themselves are not sent anywhere.';

export function countLines(body: string): number {
  return body.split(/\r?\n/).filter((l) => l.trim() !== '').length;
}

export interface StatementCard {
  title: string;
  line: BudgetLine;
  quote: string;
}

export interface StatementOutcome {
  /** Non-empty pasted lines. */
  lines: number;
  cards: StatementCard[];
  skipped: SkippedLine[];
  uncategorised: ProposedLine[];
  /** The reply, one paragraph per part. */
  reply: Part[];
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function cardTitle(line: BudgetLine, fed: number): string {
  const per = line.frequency === 'monthly' ? 'a month' : 'a year';
  const name = line.label.endsWith('(one-off spending)') ? line.label : `${line.label} (${CATEGORY_LABEL[line.category].toLowerCase()})`;
  return `${name}: about ${formatMoney(line.amount)} ${per} from ${plural(fed, 'line')}`;
}

function quoteOf(sources: ProposedLine[]): string {
  const joined = sources.map((s) => s.raw.trim()).join('\n');
  return joined.length <= QUOTE_CAP ? joined : `${joined.slice(0, QUOTE_CAP - 1)}…`;
}

/** "1 header, 2 payment, balance or fee lines, 1 with no amount found", largest group first, at most four groups. */
export function describeSkipped(skipped: SkippedLine[]): string {
  const counts = new Map<string, number>();
  for (const s of skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  return groups
    .map(([reason, n]) => {
      if (reason === 'header') return plural(n, 'header');
      if (reason === IGNORED_REASON) return plural(n, IGNORED_REASON);
      if (reason.startsWith('no ')) return `${n} with ${reason}`;
      return `${n} ${reason}`;
    })
    .join(', ');
}

/** Runs the parser and roll-up over the pasted lines and words the reply. Pure: nothing is proposed here. */
export function readStatement(body: string, newId: () => string): StatementOutcome {
  const lines = countLines(body);
  const out = budgetFromText(body);
  const cards: StatementCard[] = out.groups.map((g) => ({ title: cardTitle(g.line, g.sources.length), line: { ...g.line, id: newId() }, quote: quoteOf(g.sources) }));
  const reply: Part[] = [];
  const spending = out.proposed.length;
  const months = out.monthsCovered;
  let first = `I read ${plural(lines, 'line')} on this device; the lines themselves were not sent anywhere.`;
  if (spending === 0) first += ' None of them was spending, so there is nothing to add.';
  else if (cards.length === 0) first += ` ${plural(spending, 'line was', 'lines were')} spending, but I could not place any of them, so there are no cards yet.`;
  else first += ` ${plural(spending, 'line was', 'lines were')} spending over ${plural(months, 'month')}; there ${cards.length === 1 ? 'is 1 card' : `are ${cards.length} cards`} below to look at, each with the lines that fed it.`;
  reply.push({ type: 'text', text: first });
  if (out.skipped.length > 0) reply.push({ type: 'text', text: `${plural(out.skipped.length, 'line was', 'lines were')} skipped: ${describeSkipped(out.skipped)}.` });
  if (out.uncategorised.length > 0) {
    const listed = out.uncategorised.map((l) => `${l.description}, ${formatMoney(l.amount)}`).join('; ');
    reply.push({ type: 'text', text: `I could not place ${plural(out.uncategorised.length, 'line')}: ${listed}. Tell me what these are and I will add them.` });
  }
  return { lines, cards, skipped: out.skipped, uncategorised: out.uncategorised, reply };
}

/** Proposes one card per budget line, appended after the plan's current lines. Returns the card ids in order. */
export function proposeStatementCards(store: PlanStore, plan: Plan, cards: StatementCard[]): string[] {
  const base = plan.budget.length;
  return cards.map((c, i) => {
    const path = `budget[${base + i}]`;
    return store.propose({ planId: plan.id, title: c.title, changes: [{ path, label: 'budget line', old: undefined, new: c.line }], source: { kind: 'estimator', quote: c.quote }, impact: 'low' });
  });
}
