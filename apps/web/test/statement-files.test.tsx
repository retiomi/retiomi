// @vitest-environment jsdom
// Decision 93 (criterion 57): the statement upload sheet. CSV and OFX files are read on this device with no request;
// a PDF is not sent before the household confirms a button naming the model, and a changed model asks again; a range
// that fails twice leaves the file incomplete with its cards marked; names the rules cannot place go to the small
// model alone; a card matching an existing budget line changes that line.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Plan } from '@planner/engine';
import { poolStatements } from '@planner/estimators';
import { readConversation, readSettings, writeSettings } from '../src/assistant/conversation.js';
import { checkFiles, consentNeeded, proposeUploadCards, readPdf, statementApi, uploadCards, type Destination, type RangeAnswer, type RangeOutcome, type StatementApi } from '../src/assistant/statement-files.js';
import { StatementUpload } from '../src/conversation/StatementUpload.js';
import type { PlanStore } from '../src/state/store.js';
import { makeStore, NOW } from './helpers.js';

afterEach(cleanup);

const DEST: Destination = { provider: 'anthropic', model: 'model-a' };
const d = (m: number, day: number) => `2026-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const csvFile = (name: string, rows: string[]) => new File([['Date,Description,Amount', ...rows].join('\n')], name, { type: 'text/csv' });
const pdfFile = (name: string) => new File(['%PDF-1.7 fake'], name, { type: 'application/pdf' });
const GROCER_YEAR = Array.from({ length: 12 }, (_, i) => `${d(i + 1, 3)},CORNER GROCER,-100.00`);

const answer = (over: Partial<RangeAnswer> = {}): RangeAnswer => ({ rows: [{ date: d(3, 2), description: 'CORNER GROCER', amount: 2310.55, kind: 'purchase' }], account: { lastFour: '4242' }, period: null, printedTotals: null, pages: 3, range: { from: 1, to: 3 }, complete: true, ...over });

interface Rig {
  store: PlanStore;
  plan: () => Plan;
  api: StatementApi & { calls: { range: number; expected: Destination }[] };
  client: { beginTurn: ReturnType<typeof vi.fn>; complete: ReturnType<typeof vi.fn> };
  closed: ReturnType<typeof vi.fn>;
}

function rig(outcomes: RangeOutcome[] = [], options: { destination?: Destination | null; categories?: Record<string, string>; store?: PlanStore } = {}): Rig {
  const store = options.store ?? makeStore();
  const plan = () => store.getState().plans[store.getState().activePlanId] as Plan;
  const calls: { range: number; expected: Destination }[] = [];
  const queue = [...outcomes];
  const api = {
    calls,
    async readRange(_pdf: string, range: number, expected: Destination): Promise<RangeOutcome> {
      calls.push({ range, expected });
      const next = queue.shift();
      if (!next) throw new Error(`no scripted outcome for range ${range}`);
      return next;
    },
  };
  const client = {
    beginTurn: vi.fn(() => 'turn'),
    complete: vi.fn(async () => ({ message: { role: 'assistant' as const, content: [{ type: 'text' as const, text: JSON.stringify(options.categories ?? {}) }] }, stopReason: 'end' as const, usage: { inputTokens: 1, outputTokens: 1 }, model: 'small' })),
  };
  const closed = vi.fn();
  let n = 0;
  render(h(StatementUpload, { store, plan: plan(), client, api, destination: options.destination === undefined ? DEST : options.destination, providerLabel: (p: string) => (p === 'anthropic' ? 'The Provider' : `Provider ${p}`), canCategorise: true, now: () => new Date(NOW), newId: () => `u-${++n}`, onClose: closed }));
  return { store, plan, api, client, closed };
}

const choose = (...files: File[]) => fireEvent.change(screen.getByTestId('statement-input'), { target: { files } });
const press = (action: string) => fireEvent.click(document.querySelector(`[data-action="${action}"]`) as HTMLElement);
const review = () => waitFor(() => screen.getByTestId('statement-review'));
const lines = () => screen.queryAllByTestId('statement-line').map((el) => el.textContent ?? '');
const states = () => [...screen.getByTestId('statement-file-list').querySelectorAll('li')].map((li) => li.textContent ?? '');

describe('files read on this device', () => {
  it('a CSV becomes cards with no request to the statement route or the model', async () => {
    const r = rig();
    choose(csvFile('card.csv', GROCER_YEAR));
    press('statement-read');
    await review();
    expect(lines()).toEqual([expect.stringMatching(/^Corner Grocer \(groceries\): about \$100 a month from 12 rows/)]);
    expect(r.api.calls).toEqual([]);
    expect(r.client.complete).not.toHaveBeenCalled();
    press('statement-propose');
    const pending = r.store.getState().pendingCards;
    expect(pending).toHaveLength(1);
    expect(pending[0]!.changes[0]).toMatchObject({ path: `budget[${r.plan().budget.length}]`, new: { label: 'Corner Grocer', amount: 100, frequency: 'monthly', category: 'groceries' } });
    // nothing is written until a card is accepted, and the reply carries counts only
    const messages = readConversation(r.store).messages;
    expect(messages.at(-1)).toMatchObject({ rules: true, cardIds: [pending[0]!.id] });
    expect(JSON.stringify(messages)).not.toMatch(/GROCER/i);
    expect(r.closed).toHaveBeenCalled();
  });

  it('a sixth file, an 11 MB file and a file of another type are refused before any reading', () => {
    const big = csvFile('big.csv', GROCER_YEAR);
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    const five = [1, 2, 3, 4, 5].map((i) => csvFile(`f${i}.csv`, GROCER_YEAR));
    rig();
    choose(big, new File(['x'], 'notes.txt'), ...five, csvFile('sixth.csv', GROCER_YEAR));
    const s = states();
    expect(s.filter((x) => x.includes('Waiting'))).toHaveLength(5);
    expect(s).toContain('sixth.csv Not read: not read: at most 5 files at once');
    expect(s).toContain('big.csv Not read: larger than 10 MB');
    expect(s).toContain('notes.txt Not read: not a CSV, OFX, QFX or PDF file');
    expect(checkFiles([{ name: 'a.QFX', size: 1 }, { name: 'b.pdf', size: 1 }]).accepted.map((a) => a.kind)).toEqual(['ofx', 'pdf']);
  });

  it('a file with no header is refused with the reason and the others go on', async () => {
    rig();
    choose(new File(['2026-03-02,GROCER,84.10'], 'bare.csv'), csvFile('card.csv', GROCER_YEAR));
    press('statement-read');
    await review();
    expect(screen.getByTestId('statement-review').textContent).toContain('bare.csv Not read: no header row');
    expect(lines()).toHaveLength(1);
  });

  it('a one-amount-column file says which sign it read as spending, and Read it the other way flips it', async () => {
    rig();
    choose(csvFile('mixed.csv', [`${d(3, 2)},SHOE SHOP,100.00`, `${d(3, 3)},SHOE SHOP,-20.00`, `${d(3, 4)},SHOE SHOP,-20.00`]));
    press('statement-read');
    await review();
    expect(screen.getByTestId('statement-sign').textContent).toMatch(/The negative amounts were read as spending/);
    expect(lines()).toEqual([]);
    press('read-other-way');
    await waitFor(() => expect(lines()).toHaveLength(1));
    // $100 less two $20 refunds, over one month, as a yearly category line
    expect(lines()[0]).toMatch(/\$720 a year/);
    expect(screen.getByTestId('statement-sign').textContent).toMatch(/The positive amounts were read as spending/);
  });

  it('two files judged one account by their rows say so, and Count them separately restores the charges', async () => {
    rig();
    choose(csvFile('a.csv', GROCER_YEAR), csvFile('b.csv', GROCER_YEAR));
    press('statement-read');
    await review();
    expect(screen.getByTestId('statement-judgement').textContent).toMatch(/a\.csv and b\.csv share 12 equal rows/);
    expect(lines()[0]).toMatch(/\$100 a month/);
    press('count-separately');
    await waitFor(() => expect(lines()[0]).toMatch(/\$200 a month/));
  });

  it('a card matching an existing budget line changes that line in its own frequency and adds none', async () => {
    const store = makeStore();
    const plan = store.getState().plans[store.getState().activePlanId] as Plan;
    const budget = [...plan.budget, { ...plan.budget[0]!, id: 'own-grocer', category: 'groceries' as const, label: 'Corner grocer', amount: 900, frequency: 'yearly' as const }];
    store.replace({ ...store.getState(), plans: { ...store.getState().plans, [plan.id]: { ...plan, budget } } });
    const r = rig([], { store });
    choose(csvFile('card.csv', GROCER_YEAR));
    press('statement-read');
    await review();
    expect(lines()[0]).toMatch(/^Corner grocer: \$900 to \$1,200 a year from 12 rows; the statements show \$100 a month/);
    press('statement-propose');
    expect(r.store.getState().pendingCards[0]!.changes).toEqual([{ path: `budget[${budget.length - 1}].amount`, label: 'Corner grocer amount', old: 900, new: 1200, entryId: budget[budget.length - 1]!.id }]);
  });
});

describe('names the rules cannot place', () => {
  it('go to the small model in one call that holds the names and no digits from the rows', async () => {
    const rows = [`${d(3, 2)},ZORBLAT 4471,-41.17`, `${d(3, 3)},QUIXEL 88,-12.34`, `${d(3, 4)},CORNER GROCER,-10.00`];
    const r = rig([], { categories: { zorblat: 'leisure', quixel: 'nonsense' } });
    choose(csvFile('card.csv', rows));
    press('statement-read');
    await review();
    expect(r.client.complete).toHaveBeenCalledTimes(1);
    const request = r.client.complete.mock.calls[0]![0] as { tier: string; messages: { content: { text: string }[] }[] };
    expect(request.tier).toBe('small');
    expect(JSON.parse(request.messages[0]!.content[0]!.text)).toEqual(['quixel', 'zorblat']);
    expect(JSON.stringify(request.messages)).not.toMatch(/\d/);
    // a category outside the closed list leaves the name in Other; the household can change any card's category
    expect(lines().some((l) => l.startsWith('Leisure (one-off spending)'))).toBe(true);
    expect(lines().some((l) => l.startsWith('Other (one-off spending)'))).toBe(true);
    const select = screen.getAllByTestId('statement-category').find((s) => (s as HTMLSelectElement).value === 'other') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'gifts' } });
    await waitFor(() => expect(lines().some((l) => l.startsWith('Gifts (one-off spending)'))).toBe(true));
  });
});

describe('a PDF and the household consent', () => {
  it('nothing is sent before the button naming the provider and model is pressed; the consent is stored with them', async () => {
    const r = rig([{ kind: 'read', answer: answer({ pages: 3 }) }]);
    expect(screen.getByTestId('statement-disclosure').textContent).toContain('The Provider, model model-a');
    choose(pdfFile('march.pdf'));
    expect((document.querySelector('[data-action="statement-read"]') as HTMLElement).textContent).toBe('Send the PDF to model-a and read');
    expect(r.api.calls).toEqual([]);
    expect(consentNeeded(readSettings(r.store), DEST)).toBe(true);
    press('statement-read');
    await review();
    expect(r.api.calls).toEqual([{ range: 0, expected: DEST }]);
    expect(readSettings(r.store).statementConsent).toEqual(DEST);
  });

  it('a later upload shows the sentence without the extra step; a changed model asks again', () => {
    const store = makeStore();
    writeSettings(store, { statementConsent: DEST });
    rig([], { store });
    choose(pdfFile('march.pdf'));
    expect(screen.getByTestId('statement-disclosure').textContent).toContain('model-a');
    expect((document.querySelector('[data-action="statement-read"]') as HTMLElement).textContent).toBe('Read the file');
    cleanup();
    rig([], { store, destination: { provider: 'anthropic', model: 'model-b' } });
    choose(pdfFile('march.pdf'));
    expect((document.querySelector('[data-action="statement-read"]') as HTMLElement).textContent).toBe('Send the PDF to model-b and read');
  });

  it('the proxy saying the destination changed stops the PDFs, shows the new model and asks again', async () => {
    const store = makeStore();
    writeSettings(store, { statementConsent: DEST });
    const r = rig([{ kind: 'destination-changed', destination: { provider: 'anthropic', model: 'model-b' } }, { kind: 'read', answer: answer({ pages: 2 }) }, { kind: 'read', answer: answer({ pages: 2 }) }], { store });
    choose(pdfFile('march.pdf'), pdfFile('april.pdf'));
    press('statement-read');
    await waitFor(() => screen.getByTestId('statement-destination-changed'));
    expect(r.api.calls).toHaveLength(1);
    expect(readSettings(store).statementConsent).toBeUndefined();
    expect((document.querySelector('[data-action="statement-read"]') as HTMLElement).textContent).toBe('Send the PDFs to model-b and read');
    press('statement-read');
    await waitFor(() => expect(r.api.calls.length).toBeGreaterThan(1));
    expect(r.api.calls[1]!.expected).toEqual({ provider: 'anthropic', model: 'model-b' });
  });

  it('a deployment that cannot read PDFs refuses them in the sheet and offers CSV or OFX', () => {
    rig([], { destination: null });
    choose(pdfFile('march.pdf'));
    expect(states()).toEqual(['march.pdf Not read: this provider cannot read PDFs; add a CSV or OFX file']);
  });

  it('a range that fails twice leaves the file incomplete: the other ranges are used, the cards name the pages, the total is not checked', async () => {
    const part = (from: number, to: number, description: string): RangeOutcome => ({ kind: 'read', answer: answer({ pages: 23, range: { from, to }, rows: [{ date: d(3, from), description, amount: 50, kind: 'purchase' }], printedTotals: { purchases: 9999, payments: 0 } }) });
    const r = rig([part(1, 10, 'CORNER GROCER'), { kind: 'failed-range', pages: 23 }, { kind: 'failed-range', pages: 23 }, part(21, 23, 'HILL CAFE')]);
    choose(pdfFile('march.pdf'));
    press('statement-read');
    await review();
    expect(r.api.calls.map((c) => c.range)).toEqual([0, 1, 1, 2]);
    expect(screen.getByTestId('statement-review').textContent).toContain('march.pdf Incomplete: pages 11 to 20 were not read');
    expect(lines()).toHaveLength(2);
    expect(screen.getAllByTestId('statement-note').map((n) => n.textContent)).toEqual(Array(2).fill('Pages 11 to 20 of march.pdf were not read, so this may be too low.'));
    press('statement-propose');
    for (const c of r.store.getState().pendingCards) expect(c.title).toMatch(/Pages 11 to 20 of march\.pdf were not read/);
  });

  it('a range answered complete: false is asked once more and then leaves the file incomplete', async () => {
    const api: StatementApi = { readRange: vi.fn(async () => ({ kind: 'read', answer: answer({ pages: 4, complete: false }) }) as RangeOutcome) };
    const out = await readPdf(api, 'march.pdf', 'AAAA', DEST);
    expect(api.readRange).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ kind: 'read', file: { pagesNotRead: '1 to 4' } });
  });

  it('a completely read PDF whose rows miss its printed total by more than $1 marks its cards; within $1 does not', async () => {
    rig([{ kind: 'read', answer: answer({ printedTotals: { purchases: 2410.55, payments: 0 } }) }]);
    choose(pdfFile('march.pdf'));
    press('statement-read');
    await review();
    expect(screen.getByTestId('statement-note').textContent).toBe('The rows read from march.pdf add up to $100.00 less than the total purchases it prints.');
    cleanup();
    rig([{ kind: 'read', answer: answer({ printedTotals: { purchases: 2311.05, payments: 0 } }) }]);
    choose(pdfFile('march.pdf'));
    press('statement-read');
    await review();
    expect(screen.queryByTestId('statement-note')).toBeNull();
  });

  it('a refused file and a spent allowance each say so while the other files go on', async () => {
    rig([{ kind: 'refused', reason: 'it is password-protected; save an unprotected copy and add that' }, { kind: 'stopped', reason: 'the allowance for today is spent' }]);
    choose(pdfFile('locked.pdf'), pdfFile('april.pdf'), pdfFile('may.pdf'), csvFile('card.csv', GROCER_YEAR));
    press('statement-read');
    await review();
    const text = screen.getByTestId('statement-review').textContent ?? '';
    expect(text).toContain('locked.pdf Not read: it is password-protected');
    expect(text).toContain('april.pdf Not read: the allowance for today is spent');
    expect(text).toContain('may.pdf Not read: the allowance for today is spent');
    expect(text).toContain('card.csv Read, 12 rows');
    expect(lines()).toHaveLength(1);
  });
});

describe('statementApi', () => {
  const call = async (status: number, body: unknown) => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
    const out = await statementApi({ fetch: fetchImpl as unknown as typeof fetch, installId: 'install-id-for-tests-0001', ownKey: () => null }).readRange('AAAA', 1, DEST);
    return { out, fetchImpl };
  };

  it('posts the file, the range and the destination the household was shown, and nothing else', async () => {
    const { out, fetchImpl } = await call(200, answer());
    expect(out.kind).toBe('read');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/statement');
    expect(JSON.parse(String(init.body))).toEqual({ file: { mediaType: 'application/pdf', data: 'AAAA' }, range: 1, expected: DEST });
  });

  it('maps each answer of the route', async () => {
    expect((await call(409, { error: 'destination-changed', provider: 'anthropic', model: 'model-b' })).out).toEqual({ kind: 'destination-changed', destination: { provider: 'anthropic', model: 'model-b' } });
    for (const code of ['range-cut-off', 'range-schema', 'range-refused']) expect((await call(502, { error: code, pages: 23 })).out).toEqual({ kind: 'failed-range', pages: 23 });
    expect((await call(504, { error: 'range-timeout' })).out).toEqual({ kind: 'failed-range' });
    expect((await call(422, { error: 'pdf-protected' })).out).toMatchObject({ kind: 'refused', reason: expect.stringContaining('password-protected') });
    expect((await call(413, { error: 'too-many-pages', pages: 51 })).out).toMatchObject({ kind: 'refused', reason: 'it has more than 50 pages' });
    expect((await call(422, { error: 'not-a-pdf' })).out).toMatchObject({ kind: 'refused' });
    expect((await call(429, { error: 'budget', resetsAt: 'x' })).out).toEqual({ kind: 'stopped', reason: 'the allowance for today is spent' });
    expect((await call(429, { error: 'statement-files' })).out).toMatchObject({ kind: 'stopped' });
    expect((await call(429, { error: 'statement-calls' })).out).toMatchObject({ kind: 'refused' });
    expect((await call(503, { error: 'not-configured' })).out).toMatchObject({ kind: 'stopped' });
  });
});

describe('review round 1', () => {
  const planOf = (store: PlanStore) => store.getState().plans[store.getState().activePlanId] as Plan;
  const pooled = (rows: [string, number][]) => poolStatements([{ name: 'a.csv', source: 'csv', rows: rows.map(([description, amount], i) => ({ date: d(3, i + 1), description, amount })) }]);

  it('a destination changed to another provider is named by that provider before the household confirms again', async () => {
    rig([{ kind: 'destination-changed', destination: { provider: 'openai', model: 'model-b' } }]);
    choose(pdfFile('march.pdf'));
    press('statement-read');
    await waitFor(() => screen.getByTestId('statement-destination-changed'));
    expect(screen.getByTestId('statement-disclosure').textContent).toContain('Provider openai, model model-b');
    expect(screen.getByTestId('statement-disclosure').textContent).not.toContain('The Provider');
  });

  it('cards that add a line wait on the earlier ones (Decision 96), a dismissal frees them, and two uploads proposed before either is accepted both land', () => {
    const store = makeStore();
    const before = planOf(store).budget.length;
    let n = 0;
    const ids = proposeUploadCards(store, planOf(store), uploadCards(pooled([['ROOF REPAIR CO', 2400], ['DENTAL STUDIO', 1500]]), planOf(store).budget, {}, () => `n-${++n}`));
    const more = proposeUploadCards(store, planOf(store), uploadCards(pooled([['HILL CAFE', 1100]]), planOf(store).budget, {}, () => `n-${++n}`));
    expect(ids).toHaveLength(2);
    expect(() => store.commit(ids[1]!)).toThrow(/waits for/);
    store.reject(ids[0]!);
    store.commit(ids[1]!);
    store.commit(more[0]!);
    const budget = planOf(store).budget;
    expect(budget).toHaveLength(before + 2);
    expect(budget.slice(before).map((b) => b.label)).toEqual(['Dental Studio', 'Hill Cafe']);
  });

  it('two files with one name are both read and both proposed', async () => {
    const r = rig();
    choose(csvFile('a.csv', GROCER_YEAR), csvFile('a.csv', Array.from({ length: 12 }, (_, i) => `${d(i + 1, 9)},HILL CAFE,-30.00`)));
    expect(states().map((x) => x.split(' Waiting')[0])).toEqual(['a.csv', 'a.csv (2)']);
    press('statement-read');
    await review();
    press('statement-propose');
    const quotes = r.store.getState().pendingCards.map((c) => (c.source as { quote?: string }).quote ?? '').join(' ');
    expect(quotes).toContain('GROCER');
    expect(quotes).toContain('CAFE');
  });

  it('rows from an incomplete first answer are kept when the retry fails', async () => {
    const outcomes: RangeOutcome[] = [{ kind: 'read', answer: answer({ pages: 1, complete: false }) }, { kind: 'failed-range', pages: 1 }];
    const out = await readPdf({ readRange: async () => outcomes.shift() as RangeOutcome }, 'a.pdf', 'x', DEST);
    expect(out).toMatchObject({ kind: 'read', file: { pagesNotRead: '1' } });
    expect(out.kind === 'read' && out.file.rows).toHaveLength(1);
  });

  it('each printed total is taken from the first range that prints it', async () => {
    const outcomes: RangeOutcome[] = [{ kind: 'read', answer: answer({ pages: 11, printedTotals: { purchases: null, payments: 500 } }) }, { kind: 'read', answer: answer({ pages: 11, range: { from: 11, to: 11 }, printedTotals: { purchases: 2410.55, payments: null } }) }];
    const out = await readPdf({ readRange: async () => outcomes.shift() as RangeOutcome }, 'a.pdf', 'x', DEST);
    expect(out).toMatchObject({ kind: 'read', file: { printedPurchases: 2410.55, printedPayments: 500 } });
  });

  it('two charges matching one existing line become one card that changes it to their sum', () => {
    const store = makeStore();
    const plan = planOf(store);
    const budget = [...plan.budget, { ...plan.budget[0]!, id: 'own-works', category: 'other' as const, label: 'Zorblat Works', amount: 500, frequency: 'yearly' as const }];
    store.replace({ ...store.getState(), plans: { ...store.getState().plans, [plan.id]: { ...plan, budget } } });
    let n = 0;
    const cards = uploadCards(pooled([['ZORBLAT WORKS', 1000], ['ZORBLAT WORKS', 2400]]), budget, {}, () => `n-${++n}`);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.existing).toMatchObject({ oldAmount: 500, newAmount: 3400 });
    expect(cards[0]!.quote).toMatch(/1,000[\s\S]*2,400/);
    for (const id of proposeUploadCards(store, planOf(store), cards)) store.commit(id);
    expect(planOf(store).budget.at(-1)).toMatchObject({ label: 'Zorblat Works', amount: 3400 });
  });
});
