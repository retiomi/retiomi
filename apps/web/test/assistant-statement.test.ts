// A pasted statement is read by rules on this device (Decision 43): the parser and roll-up propose the cards, no
// provider call is made, and the raw lines never reach the wire. The model only sees a one-line stand-in and the
// lines the rules could not place, so a follow-up naming one of them goes to the model as usual.
import type { BudgetLine } from '@planner/engine';
import { describe, expect, it } from 'vitest';
import type { FakeResponseBody } from '../e2e/fixtures/assistant/fake-provider.js';
import { readConversation, type StoredMessage } from '../src/assistant/conversation.js';
import { runTurn, toWire } from '../src/assistant/loop.js';
import { classifyStatement, looksLikeStatement, STATEMENT_PREFILL, statementStandIn } from '../src/assistant/statement.js';
import { WELCOME_CHIPS } from '../src/conversation/ConversationPanel.js';
import { planCoverage } from '../src/state/coverage.js';
import { repairPlan, shapeProblems } from '../src/state/repair.js';
import { loopDeps, makeStore, NOW, scriptedFetch } from './assistant-harness.js';

const CSV = `Date,Description,Amount
2026-01-03,CORNER MARKET #112,-84.20
2026-01-09,BLUE CAFE,-12.50
2026-01-15,RIVER ELECTRIC CO,-140.00
2026-01-20,PAYMENT - THANK YOU,1200.00
2026-02-02,CORNER MARKET #112,-91.10
2026-02-11,RIVER ELECTRIC CO,-135.00
2026-02-18,MYSTERY SHOP,-40.00
2026-03-04,CORNER MARKET #112,-78.00
2026-03-12,RIVER ELECTRIC CO,-150.00
2026-03-25,HARBOR HOTEL,-420.00
just a stray note with no figure
`;

const TSV = `01/05/2026\tCorner Market 112\t(84.20)\n01/22/2026\tTown Pharmacy\t(31.00)\n02/06/2026\tCorner Market 112\t(91.10)\n`;
const FREE = `Jan 4 2026 Corner Market 112 $84.20\nJan 10 2026 Blue Cafe $9.75\nFeb 3 2026 Corner Market 112 $91.10\n`;
const IGNORED_ONLY = `2026-01-20,PAYMENT - THANK YOU,1200.00\n2026-01-31,NEW BALANCE,650.00\n2026-02-20,AUTOPAY,700.00\n`;

const say = (text: string): FakeResponseBody => ({ message: { role: 'assistant', content: [{ type: 'text', text }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'fixture' });

describe('looksLikeStatement', () => {
  it('is true for a CSV paste, a tab paste and free text with dates and amounts', () => {
    expect(looksLikeStatement(CSV)).toBe(true);
    expect(looksLikeStatement(TSV)).toBe(true);
    expect(looksLikeStatement(FREE)).toBe(true);
  });

  it('is false for typed facts on separate lines, which are conversation for the model', () => {
    expect(looksLikeStatement('salary $250k\nhome $900k\nmortgage $400k')).toBe(false);
    expect(looksLikeStatement('We earn 180k.\nThe house is worth 900k.\nThe brokerage holds 1.2 million.\nRent is 2,400 a month.')).toBe(false);
  });

  it('is false for a sentence with one dollar figure and for a two-line paste', () => {
    expect(looksLikeStatement('We have $400k left on the mortgage at 3%.')).toBe(false);
    expect(looksLikeStatement('2026-01-03,CORNER MARKET,-84.20\n2026-02-02,CORNER MARKET,-91.10\n')).toBe(false);
    expect(looksLikeStatement('')).toBe(false);
  });

  it('is true when the text starts with the chip sentence and has lines under it', () => {
    expect(looksLikeStatement(`${STATEMENT_PREFILL}\n2026-01-03,CORNER MARKET,-84.20\n`)).toBe(true);
    expect(classifyStatement(`${STATEMENT_PREFILL}\n2026-01-03,CORNER MARKET,-84.20\n`)).toEqual({ kind: 'statement', body: '2026-01-03,CORNER MARKET,-84.20' });
  });

  it('is false for the chip sentence alone, which is answered on this device by asking for the lines', () => {
    expect(looksLikeStatement(STATEMENT_PREFILL)).toBe(false);
    expect(looksLikeStatement(`${STATEMENT_PREFILL}\n  \n`)).toBe(false);
    expect(classifyStatement(STATEMENT_PREFILL)).toEqual({ kind: 'empty-prefill' });
    expect(classifyStatement('hello')).toEqual({ kind: 'chat' });
  });

  it('matches the chip the panel offers', () => {
    const chip = WELCOME_CHIPS.find((c) => c.id === 'statement');
    expect(chip?.prefill?.trim()).toBe(STATEMENT_PREFILL);
  });
});

describe('toWire keeps a pasted statement off the wire', () => {
  it('replaces the statement text with the one-line stand-in and leaves other messages alone', () => {
    const messages: StoredMessage[] = [
      { id: 'u1', role: 'user', kind: 'chat', at: NOW, content: [{ type: 'text', text: CSV }], statement: { lines: 11 } },
      { id: 'a1', role: 'assistant', kind: 'chat', at: NOW, content: [{ type: 'text', text: 'I read 11 lines.' }], rules: true },
      { id: 'u2', role: 'user', kind: 'chat', at: NOW, content: [{ type: 'text', text: 'the mystery shop is groceries' }] },
    ];
    const wire = toWire(messages);
    expect(wire).toHaveLength(3);
    expect(wire[0]!.content).toEqual([{ type: 'text', text: statementStandIn(11) }]);
    expect(statementStandIn(11)).toBe('[a pasted statement of 11 lines, handled on this device]');
    expect(JSON.stringify(wire)).not.toContain('CORNER MARKET');
    expect(JSON.stringify(wire)).not.toContain('84.20');
    expect(wire[2]!.content).toEqual([{ type: 'text', text: 'the mystery shop is groceries' }]);
  });
});

describe('a pasted statement is handled by rules, not the model', () => {
  it('a CSV statement produces one card per rolled-up line, no provider call, and a plain summary', async () => {
    const store = makeStore();
    const rec = scriptedFetch([]); // any request would throw "no step"
    const calls: string[] = [];
    const deps = loopDeps(store, rec, { onCall: (t) => calls.push(t) });
    const before = store.getState().plans['plan-a']!.budget.length;

    const result = await runTurn(deps, { text: `${STATEMENT_PREFILL}\n${CSV}`, kind: 'chat' });
    expect(result.failure).toBeNull();
    expect(result.tiers).toEqual([]);
    expect(result.rounds).toBe(0);
    expect(result.interview).toBeNull();
    expect(rec.requests).toHaveLength(0);
    expect(calls).toEqual([]);

    // two merchants seen in three months are monthly lines; the rest roll into yearly lines by category
    const cards = store.getState().pendingCards;
    expect(result.cardIds).toEqual(cards.map((c) => c.id));
    expect(cards).toHaveLength(4);
    expect(cards.map((c) => c.title)).toEqual([
      'Corner Market (groceries): about $84 a month from 3 lines',
      'River Electric Co (utilities): about $142 a month from 3 lines',
      'Dining out (one-off spending): about $50 a year from 1 line',
      'Travel (one-off spending): about $1,680 a year from 1 line',
    ]);
    for (const [i, card] of cards.entries()) {
      expect(card.source.kind).toBe('estimator');
      expect(card.source.quote).toBeDefined();
      expect(card.source.quote!.length).toBeLessThanOrEqual(500);
      expect(card.impact).toBe('low');
      expect(card.changes).toHaveLength(1);
      expect(card.changes[0]!.path).toBe(`budget[${before + i}]`);
      expect(card.changes[0]!.old).toBeUndefined();
      const line = card.changes[0]!.new as BudgetLine;
      expect(line.id).toMatch(/^m-/);
      expect(line.deductible).toBe(false);
      expect(line.start).toBeNull();
      expect(line.end).toBeNull();
    }
    expect(cards[0]!.source.quote).toContain('2026-01-03,CORNER MARKET #112,-84.20');
    expect(cards[0]!.source.quote).not.toContain('RIVER ELECTRIC');
    const market = cards[0]!.changes[0]!.new as BudgetLine;
    expect(market).toMatchObject({ category: 'groceries', frequency: 'monthly', essential: true, scope: 'follows-me', label: 'Corner Market' });
    expect(market.amount).toBeCloseTo((84.2 + 91.1 + 78) / 3, 6);

    // the plan is unchanged before Accept
    expect(store.getState().plans['plan-a']!.budget).toHaveLength(before);

    // the summary: lines read, cards, skipped lines grouped by reason, the unplaced line listed
    expect(result.text).toContain('I read 12 lines on this device');
    expect(result.text).toContain('4 cards');
    expect(result.text).toContain('3 lines were skipped: 1 header, 1 payment, balance or fee line, 1 with no amount found');
    expect(result.text).toContain('MYSTERY SHOP, $40');
    expect(result.text).toContain('Tell me what these are and I will add them.');

    // the transcript holds the household's own message in full, flagged, and the rules reply
    const conv = readConversation(store);
    expect(conv.messages.map((m) => [m.role, m.kind])).toEqual([
      ['user', 'chat'],
      ['assistant', 'chat'],
    ]);
    expect(conv.messages[0]!.statement).toEqual({ lines: 12 });
    expect(conv.messages[0]!.content).toEqual([{ type: 'text', text: `${STATEMENT_PREFILL}\n${CSV}` }]);
    expect(conv.messages[1]!.rules).toBe(true);
    expect(conv.messages[1]!.cardIds).toEqual(result.cardIds);
    const wire = toWire(conv.messages);
    expect(wire[0]!.content).toEqual([{ type: 'text', text: statementStandIn(12) }]);
  });

  it('every card is a complete budget line: committing them leaves nothing required-empty and covers the category', async () => {
    const store = makeStore();
    const deps = loopDeps(store, scriptedFetch([]));
    const plan = store.getState().plans['plan-a']!;
    // the example household already has groceries; drop every budget line so the coverage change is visible
    store.replace({ ...store.getState(), plans: { ...store.getState().plans, 'plan-a': { ...plan, budget: [] } } });
    const todayYm = { year: 2026, month: 11 };
    const fact = (p: typeof plan, key: string) => planCoverage(p, todayYm).topics.flatMap((t) => t.facts).find((f) => f.key === key)?.state;
    expect(fact(store.getState().plans['plan-a']!, 'expenses:groceries')).toBe('missing');

    const result = await runTurn(deps, { text: CSV, kind: 'chat' });
    expect(result.cardIds).toHaveLength(4);
    const already = new Set(shapeProblems(store.getState().plans['plan-a']!));
    for (const id of result.cardIds) store.commit(id);
    const after = store.getState().plans['plan-a']!;
    expect(after.budget).toHaveLength(4);
    expect(shapeProblems(repairPlan(after)).filter((p) => !already.has(p))).toEqual([]);
    expect(store.getState().history.every((c) => c.status === 'committed' && c.source.kind === 'estimator')).toBe(true);
    expect(fact(after, 'expenses:groceries')).toBe('given');
    expect(fact(after, 'expenses:utilities')).toBe('given');
  });

  it('a statement of only payments and balances produces no cards and says so', async () => {
    const store = makeStore();
    const rec = scriptedFetch([]);
    const result = await runTurn(loopDeps(store, rec), { text: IGNORED_ONLY, kind: 'chat' });
    expect(result.failure).toBeNull();
    expect(rec.requests).toHaveLength(0);
    expect(result.cardIds).toEqual([]);
    expect(store.getState().pendingCards).toHaveLength(0);
    expect(result.text).toContain('I read 3 lines on this device');
    expect(result.text).toContain('None of them was spending, so there is nothing to add.');
    expect(result.text).toContain('3 lines were skipped: 3 payment, balance or fee lines');
    expect(result.text).not.toContain('Tell me what these are');
  });

  it('the chip sentence with nothing under it asks for the lines without a call', async () => {
    const store = makeStore();
    const rec = scriptedFetch([]);
    const result = await runTurn(loopDeps(store, rec), { text: STATEMENT_PREFILL, kind: 'chat' });
    expect(result.failure).toBeNull();
    expect(rec.requests).toHaveLength(0);
    expect(result.cardIds).toEqual([]);
    expect(result.text).toContain('Paste the statement lines under that sentence');
    const conv = readConversation(store);
    expect(conv.messages).toHaveLength(2);
    expect(conv.messages[0]!.statement).toBeUndefined();
  });

  it('a follow-up naming an unplaced line goes to the model as usual, with the stand-in in place of the statement', async () => {
    const store = makeStore();
    const rec = scriptedFetch([say('Noted: the mystery shop is groceries. I will put that in a card next.')]);
    const deps = loopDeps(store, rec);
    await runTurn(deps, { text: CSV, kind: 'chat' });
    expect(rec.requests).toHaveLength(0);

    const next = await runTurn(deps, { text: 'the 40.00 at the mystery shop is groceries', kind: 'chat' });
    expect(next.failure).toBeNull();
    expect(next.tiers).toEqual(['small']);
    expect(rec.requests).toHaveLength(1);
    const sent = rec.requests[0]!.messages;
    expect(sent.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(sent[0]!.content).toEqual([{ type: 'text', text: statementStandIn(12) }]);
    const body = JSON.stringify(rec.requests[0]);
    expect(body).not.toContain('CORNER MARKET');
    expect(body).not.toContain('RIVER ELECTRIC');
    expect(body).not.toContain('84.20');
    // the rules reply, with the unplaced line the household is now naming, is what the model reads
    expect(sent[1]!.content.map((p) => p.text).join('\n')).toContain('MYSTERY SHOP, $40');
    expect(sent[2]!.content).toEqual([{ type: 'text', text: 'the 40.00 at the mystery shop is groceries' }]);
  });
});
