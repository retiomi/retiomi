// @vitest-environment jsdom
// Conversion options (Decision 103, criterion 64) inside the fill-to-bracket helper: the goal, the heirs' rate, the
// three accounts and Find options; while the search runs only the section is greyed out and inert under a spinning
// indicator with the progress and Cancel; the results in the goal's order beside the baseline; results bound to the
// inputs they came from; Use this schedule through the helper's own card; and Accept leaving the plan holding exactly
// that schedule (per account) plus every conversion the household typed. The engine is faked; the shape it answers
// with is the engine's own.
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement as h } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { findAdvice } from '@planner/advice';
import { isFillToBracketTransfer, runProjection, type ConversionLimit, type ConversionSearch, type ConversionSearchFigures, type ConversionSearchOption, type ConversionOutcome, type FillToBracketCard, type Plan, type Transfer } from '@planner/engine';
import { fixturePacks } from '../../../packages/engine/test/fixtures/packs.js';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import { GOAL_HEADING, OPTIONS_NOTE, STALE_SEARCH } from '../src/forms/ConversionOptions.js';
import { FillToBracket } from '../src/forms/FillToBracket.js';
import { StoreContext, useStoreState } from '../src/state/hooks.js';
import { type PlanStore } from '../src/state/store.js';
import { SearchCancelled, type EngineClient, type SearchHooks } from '../src/worker/client.js';
import { summarise } from '../src/worker/summary.js';
import { makeStore } from './helpers.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

const packs = fixturePacks();

function outcome(over: Partial<ConversionOutcome> = {}): ConversionOutcome {
  return { totalConverted: 0, totalConvertedToday: 0, years: 0, lifetimeTaxes: 5_000_000, lifetimeTaxesToday: 3_000_000, lifetimeRmd: 0, lifetimeRmdToday: 0, lifetimeSurcharges: 500_000, lifetimeSurchargesToday: 250_000, netWorthAtLongevityToday: 16_000_000, netWorthAtLongevityFuture: 50_000_000, estateAfterTaxToday: 14_000_000, estateAfterTaxFuture: 44_000_000, federalTaxOnConversions: 0, stateTaxOnConversions: 0, premiumEffect: 0, depletionYear: null, ...over };
}

const fig = (today: number, base: number) => ({ today, future: today * 3, changeToday: today - base, changeFuture: (today - base) * 3 });

function figures(estate: number, taxes: number, converted: number, mc: boolean): ConversionSearchFigures {
  return {
    totalConverted: fig(converted, 0),
    lifetimeTaxes: fig(taxes, 3_000_000),
    lifetimeSurcharges: fig(250_000, 250_000),
    estateAfterTax: fig(estate, 14_000_000),
    goalToday: estate,
    outcome: outcome({ estateAfterTaxToday: estate, lifetimeTaxesToday: taxes, totalConvertedToday: converted }),
    ...(mc ? { monteCarlo: { paths: 1000, seed: 7, successRatePct: 91.4, estateAfterTaxP10Today: estate / 2, estateAfterTaxP90Today: estate * 2 } } : {}),
  };
}

/** A helper schedule over two tax-deferred accounts, so Accept must keep each account's amounts. */
function schedule(bracket: number, from: number, to: number, limit: ConversionLimit): Transfer[] {
  const out: Transfer[] = [];
  for (let y = from; y <= to; y++) {
    for (const [acct, share] of [['ira-1', 0.6], ['ira-2', 0.4]] as const) {
      out.push({ id: `fill-${bracket}-${y}-${acct}${limit === 'none' ? '' : `-${limit}`}`, kind: 'conversion', fromAccountId: acct, toAccountId: 'roth-1', amount: Math.round(bracket * 1000 * share * 100 + y) / 100, when: { year: y, month: 1 }, label: `fill to the ${bracket}% bracket`, generatedBy: { helper: 'fill-to-bracket', bracketTopPct: bracket, ...(limit === 'none' ? {} : { limit }) } });
    }
  }
  return out;
}

const SPECS: [number, number, number, ConversionLimit][] = [
  [22, 2030, 2035, 'none'],
  [24, 2030, 2033, 'medicare'],
  [22, 2031, 2035, 'none'],
  [12, 2030, 2037, 'marketplace'],
  [24, 2032, 2034, 'none'],
];

function search(goal: 'estate' | 'taxes'): ConversionSearch {
  const options: ConversionSearchOption[] = SPECS.map(([b, f, t, l], i) => {
    const transfers = schedule(b, f, t, l);
    return {
      ...figures(15_000_000 - i * 100_000, 2_900_000 + i * 10_000, 800_000 - i * 50_000, i < 3),
      bracketTopPct: b,
      fromYear: f,
      toYear: t,
      limit: l,
      limitFromYear: l === 'none' ? null : f + 1,
      sentence: `Fills the ${b}% bracket from ${f} to ${t}${l === 'medicare' ? `, staying under the Medicare surcharge from ${f + 1}` : l === 'marketplace' ? `, staying under the marketplace credit's income limit from ${f + 1}` : ''}.`,
      conversions: transfers.map((x) => ({ year: x.when.year, fromAccountId: x.fromAccountId, amount: x.amount })),
      generatedTransfers: transfers,
      delta: {} as ConversionSearchOption['delta'],
    };
  });
  return { goal, band: 'expected', window: { fromYear: 2030, toYear: 2037 }, searchedFromYear: 2030, searchedToYear: 2037, brackets: [10, 12, 22, 24, 32, 35], longevityYear: 2069, heirsTaxRatePct: 24, baseline: figures(14_000_000, 3_000_000, 0, true), options, counts: { tried: 648, priced: 208, merged: 440, convertNothing: 258, leftOut: 0 }, leftOutReasons: [], noOptionReason: null };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

interface Calls {
  searches: { o: { goal: string }; hooks: SearchHooks; answer: Deferred<ConversionSearch> }[];
  fills: { o: { bracketTopPct: number; fromYear: number; toYear: number; limit?: ConversionLimit }; answer: Deferred<FillToBracketCard> | null }[];
  holdFill: boolean;
  window: boolean;
  /** While set, a lean run (the balances chart) waits for this promise before answering. */
  holdRun?: Promise<void> | null;
}

function fakeClient(calls: Calls) {
  return {
    async run(plan: Plan, band: 'expected', startYear: number, lean = false) {
      if (lean && calls.holdRun) await calls.holdRun;
      const projection = runProjection(plan, packs, { band, startYear, lean });
      if (!calls.window) projection.conversions.window = null;
      return { result: { projection, summary: summarise(projection) }, ms: 1, cached: false };
    },
    searchConversions(_plan: Plan, _band: unknown, _start: unknown, o: { goal: 'estate' | 'taxes' }, hooks: SearchHooks = {}) {
      const answer = deferred<ConversionSearch>();
      calls.searches.push({ o, hooks, answer });
      hooks.signal?.addEventListener('abort', () => answer.reject(new SearchCancelled()));
      return answer.promise.then((result) => ({ result, ms: 1, cached: false }));
    },
    fillToBracket(plan: Plan, _band: unknown, _start: unknown, o: { bracketTopPct: number; fromYear: number; toYear: number; limit?: ConversionLimit }) {
      const transfers = schedule(o.bracketTopPct, o.fromYear, o.toYear, o.limit ?? 'none');
      const card: FillToBracketCard = {
        years: [...new Set(transfers.map((t) => t.when.year))].map((year) => ({ year, amount: transfers.filter((t) => t.when.year === year).reduce((s, t) => s + t.amount, 0), taxableIncomeAfter: 200_000, bracketTop: 200_000, federalTax: 20_000, stateTax: 0, stateJurisdiction: 'us-nv' })),
        bracketTopPct: o.bracketTopPct,
        totalConverted: transfers.reduce((s, t) => s + t.amount, 0),
        transfers: [],
        generatedTransfers: transfers,
        ...(o.limit && o.limit !== 'none' ? { limit: o.limit } : {}),
        replaces: plan.transfers.filter(isFillToBracketTransfer).map((t) => ({ id: t.id, when: t.when, fromAccountId: t.fromAccountId, amount: t.amount })),
      };
      const answer = calls.holdFill ? deferred<FillToBracketCard>() : null;
      calls.fills.push({ o, answer });
      return (answer ? answer.promise.then(() => card) : Promise.resolve(card)).then((result) => ({ result, ms: 1, cached: false }));
    },
  } as unknown as EngineClient;
}

function newCalls(over: Partial<Calls> = {}): Calls {
  return { searches: [], fills: [], holdFill: false, window: true, ...over };
}

function Helper() {
  const plan = useStoreState((s) => s.plans['plan-a']!);
  // a stand-in for the rest of the app: the chat composer and the plan panel sit outside the section
  return h('div', null, h('input', { id: 'chat-input', 'aria-label': 'Message' }), h('button', { id: 'plan-panel' }, 'Plan'), h(FillToBracket, { plan }));
}

function renderHelper(store: PlanStore, calls: Calls) {
  const analytics = { client: fakeClient(calls), cache: new ResultCache(), startYear: 2026 };
  return render(h(StoreContext.Provider, { value: store }, h(AnalyticsContext.Provider, { value: analytics }, h(Helper))));
}

const section = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="conversion-options"]')!;
const q = <T extends Element = HTMLElement>(c: HTMLElement, sel: string) => c.querySelector<T>(sel);

async function searched(store: PlanStore, calls: Calls, goal: 'estate' | 'taxes' = 'estate') {
  const r = renderHelper(store, calls);
  const { container } = r;
  await waitFor(() => expect(q(container, '[data-role="find-why"]')!.textContent).toMatch(/Pick what to order/));
  fireEvent.click(q(container, `[data-field="goal-${goal}"]`)!);
  await act(async () => {
    fireEvent.click(q(container, '[data-action="find-options"]')!);
  });
  await act(async () => {
    calls.searches.at(-1)!.answer.resolve(search(goal));
  });
  await waitFor(() => expect(q(container, '[data-testid="conversion-options-results"]')).not.toBeNull());
  return r;
}

function helperTransfers(store: PlanStore): Transfer[] {
  return store.getState().plans['plan-a']!.transfers;
}

describe('Conversion options', () => {
  it('shows the goal, the heirs\' rate, the three accounts and Find options, which waits for a goal', async () => {
    const { container } = renderHelper(makeStore(), newCalls());
    const s = section(container);
    expect(s.textContent).toContain('Conversion options');
    expect(s.textContent).toContain(OPTIONS_NOTE);
    expect(q<HTMLInputElement>(container, '#co-heirs')!.value).toBe('24');
    for (const id of ['#co-from', '#co-to', '#co-tax']) expect(q(container, id)).not.toBeNull();
    expect(q<HTMLSelectElement>(container, '#co-from')!.value).toBe('');
    expect(q<HTMLSelectElement>(container, '#co-from')!.textContent).toContain('Every tax-deferred account, largest first');
    const find = q<HTMLButtonElement>(container, '[data-action="find-options"]')!;
    expect(find.disabled).toBe(true);
    fireEvent.click(q(container, '[data-field="goal-taxes"]')!);
    await waitFor(() => expect(find.disabled).toBe(false));
    // the comparison table it replaces is gone
    expect(q(container, '[data-testid="conversion-compare"]')).toBeNull();
  });

  it('while the search runs, only the section is greyed out and inert under a spinner, the progress advances, and the rest stays usable', async () => {
    const calls = newCalls();
    const { container } = renderHelper(makeStore(), calls);
    fireEvent.click(q(container, '[data-field="goal-estate"]')!);
    await waitFor(() => expect(q<HTMLButtonElement>(container, '[data-action="find-options"]')!.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(q(container, '[data-action="find-options"]')!);
    });
    const s = section(container);
    expect(s.getAttribute('aria-busy')).toBe('true');
    expect(s.classList.contains('is-running')).toBe(true);
    expect(q(container, '.co-body')!.hasAttribute('inert')).toBe(true);
    expect(q(container, '[data-testid="conversion-options-running"] .spinner')).not.toBeNull();
    const progress = q(container, '[data-role="progress"]')!;
    expect(progress.getAttribute('role')).toBe('status');
    const first = progress.textContent;
    await act(async () => calls.searches[0]!.hooks.onProgress!({ phase: 'pricing', priced: 6, total: 648 }));
    expect(progress.textContent).toBe('Priced 6 of 648 schedules');
    await act(async () => calls.searches[0]!.hooks.onProgress!({ phase: 'pricing', priced: 48, total: 648 }));
    expect(progress.textContent).toBe('Priced 48 of 648 schedules');
    expect(progress.textContent).not.toBe(first);
    // Cancel sits outside the inert part; the chat input and the plan panel are not in the section and not inert
    const cancel = q(container, '[data-action="cancel-search"]')!;
    expect(cancel.closest('[inert]')).toBeNull();
    for (const id of ['#chat-input', '#plan-panel']) {
      const el = q(container, id)!;
      expect(el.closest('[inert]')).toBeNull();
      expect(s.contains(el)).toBe(false);
    }
  });

  it('Cancel stops the search, returns the section to how it was before, and writes nothing', async () => {
    const calls = newCalls();
    const store = makeStore();
    const before = JSON.stringify(store.getState().plans['plan-a']);
    const { container } = renderHelper(store, calls);
    fireEvent.click(q(container, '[data-field="goal-estate"]')!);
    await waitFor(() => expect(q<HTMLButtonElement>(container, '[data-action="find-options"]')!.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(q(container, '[data-action="find-options"]')!);
    });
    await act(async () => {
      fireEvent.click(q(container, '[data-action="cancel-search"]')!);
    });
    expect(calls.searches[0]!.hooks.signal!.aborted).toBe(true);
    const s = section(container);
    expect(s.getAttribute('aria-busy')).toBe('false');
    expect(q(container, '.co-body')!.hasAttribute('inert')).toBe(false);
    expect(q(container, '[data-testid="conversion-options-running"]')).toBeNull();
    expect(q(container, '[data-testid="conversion-options-results"]')).toBeNull();
    expect(q(container, '[data-role="search-error"]')).toBeNull();
    expect(q<HTMLButtonElement>(container, '[data-action="find-options"]')!.disabled).toBe(false);
    expect(JSON.stringify(store.getState().plans['plan-a'])).toBe(before);
  });

  it('lists the options under the goal\'s heading beside the baseline, each with its sentence and Use this schedule, with nothing that reads as advice', async () => {
    const { container } = await searched(makeStore(), newCalls(), 'taxes');
    const results = q(container, '[data-testid="conversion-options-results"]')!;
    expect(q(results, '[data-role="heading"]')!.textContent).toBe(GOAL_HEADING.taxes);
    const items = [...results.querySelectorAll('li[data-option]')];
    expect(items.map((x) => x.getAttribute('data-option'))).toEqual(['baseline', '0', '1', '2', '3', '4']);
    expect(items[0]!.textContent).toContain('No new conversions.');
    expect(items[0]!.querySelector('[data-action="use-option"]')).toBeNull();
    for (const [i, li] of items.slice(1).entries()) {
      expect(li.querySelector('[data-role="sentence"]')!.textContent).toContain(search('taxes').options[i]!.sentence);
      expect(li.querySelector('[data-action="use-option"]')!.textContent).toBe('Use this schedule');
    }
    // figures in today's dollars with the change against the baseline; the estate labelled with the heirs' rate
    expect(items[1]!.textContent).toContain("Estate after the heirs' tax at 24%");
    expect(items[1]!.querySelector('[data-field="estateAfterTax"]')!.getAttribute('data-value')).toBe('15000000');
    expect(items[1]!.querySelector('[data-field="estateAfterTax"] [data-role="delta"]')!.textContent).toContain('+$1,000,000 against no new conversions');
    expect(items[1]!.querySelector('[data-field="monteCarlo"]')!.textContent).toContain('91% of paths');
    expect(items[4]!.querySelector('[data-field="monteCarlo"]')).toBeNull();
    const text = section(container).textContent!;
    expect(text).not.toMatch(/\bbest\b|recommend|optimal/i);
    expect(findAdvice(text)).toEqual([]);
  });

  it('choosing an option draws its balances by tax treatment', async () => {
    const { container } = await searched(makeStore(), newCalls());
    await act(async () => {
      fireEvent.click(q(container, 'li[data-option="1"] [data-action="show-balances"]')!);
    });
    await waitFor(() => expect(q(container, '[data-testid="conversion-options-chart"]')).not.toBeNull());
    const chart = q(container, '[data-testid="conversion-options-chart"]')!;
    for (const label of ['Taxable and cash', 'Tax deferred', 'Tax free']) expect(chart.textContent).toContain(label);
    expect(q(container, 'li[data-option="1"]')!.classList.contains('is-chosen')).toBe(true);
  });

  it('an edit to the plan replaces the results with the request to search again, and a schedule from before the edit is refused', async () => {
    const calls = newCalls({ holdFill: true });
    const store = makeStore();
    const { container } = await searched(store, calls);
    // Use this schedule is pressed; while its card is computed, the plan changes
    await act(async () => {
      fireEvent.click(q(container, 'li[data-option="0"] [data-action="use-option"]')!);
    });
    await act(async () => {
      store.edit('plan-a', 'cash', [store.changeFor('plan-a', 'accounts[4].balance', 'cash', 151_000)]);
    });
    expect(q(container, '[data-testid="conversion-options-results"]')).toBeNull();
    expect(q(container, '[data-role="stale"]')!.textContent).toBe(STALE_SEARCH);
    await act(async () => {
      calls.fills[0]!.answer!.resolve({} as FillToBracketCard);
    });
    expect(q(container, '[data-testid="fill-to-bracket-card"]')).toBeNull();
    expect(container.textContent).toContain(STALE_SEARCH);
    expect(helperTransfers(store).some(isFillToBracketTransfer)).toBe(false);
  });

  it('an answer that arrives after the plan changed is dropped', async () => {
    const calls = newCalls();
    const store = makeStore();
    const { container } = renderHelper(store, calls);
    fireEvent.click(q(container, '[data-field="goal-estate"]')!);
    await waitFor(() => expect(q<HTMLButtonElement>(container, '[data-action="find-options"]')!.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(q(container, '[data-action="find-options"]')!);
    });
    await act(async () => {
      store.edit('plan-a', 'cash', [store.changeFor('plan-a', 'accounts[4].balance', 'cash', 152_000)]);
    });
    await act(async () => {
      calls.searches[0]!.answer.resolve(search('estate'));
    });
    expect(q(container, '[data-testid="conversion-options-results"]')).toBeNull();
    expect(q(container, '[data-role="search-error"]')!.textContent).toBe(STALE_SEARCH);
  });

  it('Use this schedule shows the helper card; Accept leaves exactly that schedule, per account, plus every typed conversion; a second option replaces the first', async () => {
    const calls = newCalls();
    const store = makeStore();
    const typed: Transfer = { id: 'typed', kind: 'conversion', fromAccountId: 'ira-2', toAccountId: 'roth-1', amount: 9_999, when: { year: 2031, month: 6 } };
    store.edit('plan-a', 'typed', [store.changeFor('plan-a', 'transfers[0]', 'conversion', typed)]);
    const { container } = await searched(store, calls);
    const useAndAccept = async (i: number) => {
      await act(async () => {
        fireEvent.click(q(container, `li[data-option="${i}"] [data-action="use-option"]`)!);
      });
      await waitFor(() => expect(q(container, '[data-testid="fill-to-bracket-card"] [data-action="accept"]')).not.toBeNull());
      await act(async () => {
        fireEvent.click(q(container, '[data-testid="fill-to-bracket-card"] [data-action="accept"]')!);
      });
    };
    const option = (i: number) => search('estate').options[i]!;
    await useAndAccept(1);
    expect(calls.fills[0]!.o).toMatchObject({ bracketTopPct: 24, fromYear: 2030, toYear: 2033, limit: 'medicare' });
    expect(helperTransfers(store)).toEqual([typed, ...option(1).generatedTransfers]);
    // the plan changed, so the search is stale: search again, then use another option
    await act(async () => {
      fireEvent.click(q(container, '[data-action="find-options"]')!);
    });
    await act(async () => {
      calls.searches.at(-1)!.answer.resolve(search('estate'));
    });
    await waitFor(() => expect(q(container, '[data-testid="conversion-options-results"]')).not.toBeNull());
    await useAndAccept(3);
    expect(helperTransfers(store)).toEqual([typed, ...option(3).generatedTransfers]);
    expect(new Set(helperTransfers(store).map((t) => t.fromAccountId))).toEqual(new Set(['ira-2', 'ira-1']));
  });

  it('Find options is disabled with the reason when there is no tax-free account, no tax-deferred balance, or no conversion window', async () => {
    const noFree = makeStore();
    const plan = noFree.getState().plans['plan-a']!;
    const i = plan.accounts.findIndex((a) => a.taxTreatment === 'taxFree');
    noFree.edit('plan-a', 'drop roth', [noFree.changeFor('plan-a', `accounts[${i}]`, 'account', undefined)]);
    const a = renderHelper(noFree, newCalls());
    fireEvent.click(q(a.container, '[data-field="goal-estate"]')!);
    expect(q<HTMLButtonElement>(a.container, '[data-action="find-options"]')!.disabled).toBe(true);
    expect(q(a.container, '[data-role="find-why"]')!.textContent).toBe('Needs a tax-free account to convert into.');
    cleanup();

    const empty = makeStore();
    for (const id of ['ira-1', 'ira-2']) {
      const k = empty.getState().plans['plan-a']!.accounts.findIndex((x) => x.id === id);
      empty.edit('plan-a', 'empty', [empty.changeFor('plan-a', `accounts[${k}].balance`, 'balance', 0)]);
    }
    const b = renderHelper(empty, newCalls());
    expect(q(b.container, '[data-role="find-why"]')!.textContent).toBe('Needs a tax-deferred account holding a balance to convert from.');
    cleanup();

    const c = renderHelper(makeStore(), newCalls({ window: false }));
    await waitFor(() => expect(q(c.container, '[data-role="find-why"]')!.textContent).toMatch(/no conversion window/));
    fireEvent.click(q(c.container, '[data-field="goal-estate"]')!);
    expect(q<HTMLButtonElement>(c.container, '[data-action="find-options"]')!.disabled).toBe(true);
  });

  it('the heirs\' rate is edited beside the goal: a rate from 0 to 50 is written to the plan, anything else is refused', async () => {
    const store = makeStore();
    const { container } = renderHelper(store, newCalls());
    await waitFor(() => expect(q(container, '[data-role="find-why"]')!.textContent).toMatch(/Pick what to order/));
    const input = q<HTMLInputElement>(container, '#co-heirs')!;
    fireEvent.change(input, { target: { value: '51' } });
    fireEvent.blur(input);
    expect(container.textContent).toContain("Enter the heirs' tax rate as a percent from 0 to 50.");
    expect(store.getState().plans['plan-a']!.assumptions.heirsTaxRatePct).toBeUndefined();
    fireEvent.change(input, { target: { value: '32' } });
    fireEvent.blur(input);
    expect(store.getState().plans['plan-a']!.assumptions.heirsTaxRatePct).toBe(32);
    expect(input.getAttribute('aria-invalid')).toBe('false');
  });

  it('is operable by keyboard and every control has a name: labelled fields, named buttons, no tab order of its own, a live progress line', async () => {
    const { container } = await searched(makeStore(), newCalls());
    const s = section(container);
    for (const el of s.querySelectorAll<HTMLElement>('input, select')) {
      const id = el.getAttribute('id');
      const named = (id !== null && s.querySelector(`label[for="${id}"]`) !== null) || el.closest('label') !== null || el.hasAttribute('aria-label');
      expect(named, el.outerHTML).toBe(true);
    }
    for (const b of s.querySelectorAll('button')) expect(b.textContent!.trim().length, b.outerHTML).toBeGreaterThan(0);
    for (const el of s.querySelectorAll('[tabindex]')) expect(Number(el.getAttribute('tabindex'))).toBeLessThanOrEqual(0);
    // every action is a native button, so Enter and Space work on each without handlers of its own
    expect(s.querySelectorAll('[onclick], div[role="button"], span[role="button"]')).toHaveLength(0);
    expect(s.getAttribute('aria-labelledby')).toBe('co-title');
  });

  it('Cancel leaves the results and the drawn balances as they were', async () => {
    const calls = newCalls();
    const { container } = await searched(makeStore(), calls);
    await act(async () => {
      fireEvent.click(q(container, 'li[data-option="0"] [data-action="show-balances"]')!);
    });
    await waitFor(() => expect(q(container, '[data-testid="conversion-options-chart"]')).not.toBeNull());
    await act(async () => {
      fireEvent.click(q(container, '[data-action="find-options"]')!);
    });
    await act(async () => {
      fireEvent.click(q(container, '[data-action="cancel-search"]')!);
    });
    expect(q(container, '[data-testid="conversion-options-results"]')).not.toBeNull();
    expect(q(container, '[data-testid="conversion-options-chart"]')).not.toBeNull();
    expect(q(container, 'li[data-option="0"]')!.classList.contains('is-chosen')).toBe(true);
  });

  it('a balances chart that answers after a newer search started is never drawn beside the new results', async () => {
    const calls = newCalls();
    const store = makeStore();
    const r = renderHelper(store, calls);
    const { container } = r;
    await waitFor(() => expect(q(container, '[data-role="find-why"]')!.textContent).toMatch(/Pick what to order/));
    fireEvent.click(q(container, '[data-field="goal-estate"]')!);
    await act(async () => {
      fireEvent.click(q(container, '[data-action="find-options"]')!);
    });
    await act(async () => calls.searches[0]!.answer.resolve(search('estate')));
    await waitFor(() => expect(q(container, '[data-testid="conversion-options-results"]')).not.toBeNull());
    // hold the next lean run (the chart's projection) until a new search is under way
    let release!: () => void;
    const held = new Promise<void>((res) => (release = res));
    calls.holdRun = held;
    await act(async () => {
      fireEvent.click(q(container, 'li[data-option="0"] [data-action="show-balances"]')!);
    });
    fireEvent.click(q(container, '[data-field="goal-taxes"]')!);
    await act(async () => {
      fireEvent.click(q(container, '[data-action="find-options"]')!);
    });
    calls.holdRun = null;
    await act(async () => {
      release();
      await held;
    });
    const reversed = search('taxes');
    reversed.options.reverse();
    await act(async () => calls.searches[1]!.answer.resolve(reversed));
    await waitFor(() => expect(q(container, '[data-testid="conversion-options-results"] [data-role="heading"]')!.textContent).toBe(GOAL_HEADING.taxes));
    expect(q(container, '[data-testid="conversion-options-chart"]')).toBeNull();
    expect(q(container, 'li.is-chosen')).toBeNull();
  });
});

