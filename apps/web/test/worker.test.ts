import { describe, expect, it } from 'vitest';
import { runProjection, toToday, type ConversionComparison, type ConversionGoal, type ConversionOutcome, type ConversionSearch, type ConversionSearchProgress, type ForecastBand, type Plan } from '@planner/engine';
import { fixturePacks } from '../../../packages/engine/test/fixtures/packs.js';
import { exampleHousehold } from '../src/example/household.js';
import { EngineClient, SearchCancelled, type WorkerLike } from '../src/worker/client.js';
import { summarise } from '../src/worker/summary.js';
import { engineApi, type EngineApi } from '../src/worker/engine-api.js';
import { createWorkerHandler, createWorkerLoop } from '../src/worker/handler.js';
import { hashOf, stableStringify } from '../src/worker/hash.js';
import type { EngineMessage, EngineRequest, EngineResponse } from '../src/worker/protocol.js';

const fig = () => ({ today: 0, future: 0, changeToday: 0, changeFuture: 0 });
function zeroOutcome(): ConversionOutcome {
  return { totalConverted: 0, totalConvertedToday: 0, years: 0, lifetimeTaxes: 0, lifetimeTaxesToday: 0, lifetimeRmd: 0, lifetimeRmdToday: 0, lifetimeSurcharges: 0, lifetimeSurchargesToday: 0, netWorthAtLongevityToday: 0, netWorthAtLongevityFuture: 0, estateAfterTaxToday: 0, estateAfterTaxFuture: 0, federalTaxOnConversions: 0, stateTaxOnConversions: 0, premiumEffect: 0, depletionYear: null };
}

function fakeSearch(goal: ConversionGoal, band: ForecastBand): ConversionSearch {
  return { goal: goal, band: band, window: { fromYear: 2030, toYear: 2035 }, searchedFromYear: 2030, searchedToYear: 2035, brackets: [], longevityYear: 2069, heirsTaxRatePct: 24, baseline: { totalConverted: fig(), lifetimeTaxes: fig(), lifetimeSurcharges: fig(), estateAfterTax: fig(), goalToday: 0, outcome: zeroOutcome() }, options: [], counts: { tried: 0, priced: 0, merged: 0, convertNothing: 0, leftOut: 0 }, leftOutReasons: [], noOptionReason: 'fake' };
}

// The real projection plus counting fakes for the analytics the engine-analytics agent ships separately.
function fakeApi(calls: Record<string, number>): EngineApi {
  const count = (k: string) => (calls[k] = (calls[k] ?? 0) + 1);
  return {
    run(plan, packs, o) {
      count('run');
      const projection = runProjection(plan, packs, { band: o.band, startYear: o.startYear, lean: o.lean });
      return { projection, summary: summarise(projection) };
    },
    monteCarlo(plan, _p, o) {
      count('monteCarlo');
      return { planId: plan.id, band: o.band, paths: o.paths, seed: o.seed, successRatePct: 99, failing: { count: 10, earliestDepletionYear: 2060, medianDepletionYear: 2064 }, endingWealthPercentiles: { p10: 1, p50: 2, p90: 3 }, netWorthBandsByYear: [] };
    },
    sensitivity() {
      count('sensitivity');
      return [];
    },
    levers() {
      count('levers');
      return { beliefs: [], choices: [], combinedDoFirst: null, excluded: [] };
    },
    fillToBracket() {
      count('fillToBracket');
      return { years: [], bracketTopPct: 24, totalConverted: 0, transfers: [], generatedTransfers: [], replaces: [] };
    },
    compareConversions(_plan, _packs, o) {
      count('compareConversions');
      return { band: o.band, fromYear: o.fromYear, toYear: o.toYear, longevityYear: 2069, heirsTaxRatePct: 24, baseline: zeroOutcome(), rows: (o.bracketTopPcts ?? [24]).map((b) => ({ bracketTopPct: b, priced: false as const, reason: 'fake' })), rankedByEstate: [], rankedByLifetimeTaxes: [] };
    },
    searchConversions(plan, packs, o) {
      count('searchConversions');
      return fakeSearch(o.goal, o.band);
    },
    *searchConversionSteps(_plan, _packs, o) {
      count('searchConversionSteps');
      for (let i = 1; i <= 3; i++) {
        count('searchStep');
        yield { phase: 'pricing' as const, priced: i * 10, total: 30 };
      }
      return fakeSearch(o.goal, o.band);
    },
    exploreGuardrails(_plan, _packs, o) {
      count('exploreGuardrails');
      return { reason: 'noOptionalSpending', counterpart: null, retirementYear: 2030, endYear: 2069, paths: o.paths, seed: o.seed, chances: null, plan: null, other: null, lifetimeDifferenceToday: null };
    },
    exploreClaiming() {
      count('exploreClaiming');
      return null;
    },
    exploreDownturns() {
      count('exploreDownturns');
      return null;
    },
    exploreSpendDown() {
      count('exploreSpendDown');
      return null;
    },
    benchmark() {
      count('benchmark');
      return null;
    },
    compareStrategies(_plan, _packs, o) {
      count('compareStrategies');
      return { passMarkPct: 80, paths: o.paths, results: [], currentId: 'tax-order' };
    },
    applyLever(plan) {
      count('applyLever');
      return plan;
    },
  };
}

/** A WorkerLike that runs the handler synchronously on a microtask, like a worker would asynchronously. */
function fakeWorker(handle: (r: EngineRequest) => EngineResponse): WorkerLike {
  const listeners: ((e: { data: EngineResponse }) => void)[] = [];
  return {
    postMessage(message) {
      const response = handle(message as EngineRequest);
      queueMicrotask(() => listeners.forEach((l) => l({ data: response })));
    },
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
    terminate() {},
  };
}

/** A WorkerLike over the worker's whole message loop: progress, cancel and the answers, each on a microtask. */
function loopWorker(api: EngineApi): WorkerLike {
  const listeners: ((e: { data: EngineMessage }) => void)[] = [];
  const loop = createWorkerLoop(api, (message) => queueMicrotask(() => listeners.forEach((l) => l({ data: message }))));
  return {
    postMessage(message) {
      loop(message as EngineRequest);
    },
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
    terminate() {},
  };
}

describe('stable hash', () => {
  it('ignores key order and undefined values', () => {
    expect(stableStringify({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe('{"a":[2,{"d":1}],"b":1}');
    expect(hashOf({ a: 1, b: 2 })).toBe(hashOf({ b: 2, a: 1 }));
    expect(hashOf({ a: 1 })).not.toBe(hashOf({ a: 2 }));
    expect(hashOf('x')).toHaveLength(16);
  });
});

describe('worker handler', () => {
  it('refuses any run before packs are loaded, naming the op', () => {
    const handle = createWorkerHandler(fakeApi({}));
    const r = handle({ id: 1, op: 'run', plan: exampleHousehold(), band: 'expected', startYear: 2026, lean: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/"run" requested before packs were loaded/);
  });

  it('runs the projection, caches by (op, plan, params) and reports cache hits', () => {
    const calls: Record<string, number> = {};
    const handle = createWorkerHandler(fakeApi(calls));
    expect(handle({ id: 1, op: 'loadPacks', packs: fixturePacks() }).ok).toBe(true);
    const plan = exampleHousehold();
    const a = handle({ id: 2, op: 'run', plan, band: 'expected', startYear: 2026, lean: false });
    const b = handle({ id: 3, op: 'run', plan: JSON.parse(JSON.stringify(plan)) as Plan, band: 'expected', startYear: 2026, lean: false });
    const c = handle({ id: 4, op: 'run', plan, band: 'pessimistic', startYear: 2026, lean: false });
    expect(a.ok && !a.cached).toBe(true);
    expect(b.ok && b.cached).toBe(true);
    expect(c.ok && !c.cached).toBe(true);
    expect(calls['run']).toBe(2);
    if (a.ok) {
      const run = a.result as { projection: { years: unknown[] }; summary: { netWorth: { today: number; future: number }; deflatorAtLongevity: number } };
      expect(run.projection.years).toHaveLength(41);
      expect(run.summary.netWorth.today).toBeCloseTo(run.summary.netWorth.future / run.summary.deflatorAtLongevity, 6);
    }
  });

  it('reloading packs clears the cache', () => {
    const calls: Record<string, number> = {};
    const handle = createWorkerHandler(fakeApi(calls));
    handle({ id: 1, op: 'loadPacks', packs: fixturePacks() });
    const plan = exampleHousehold();
    handle({ id: 2, op: 'sensitivity', plan, band: 'expected', startYear: 2026 });
    handle({ id: 3, op: 'loadPacks', packs: fixturePacks() });
    handle({ id: 4, op: 'sensitivity', plan, band: 'expected', startYear: 2026 });
    expect(calls['sensitivity']).toBe(2);
  });

  it('turns an engine error into an error response naming the op and the failing field', () => {
    const handle = createWorkerHandler(fakeApi({}));
    handle({ id: 1, op: 'loadPacks', packs: fixturePacks() });
    const plan = exampleHousehold();
    plan.accounts[0]!.returnKey = 'missing-key';
    const r = handle({ id: 2, op: 'run', plan, band: 'expected', startYear: 2026, lean: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/missing-key/);
  });
});

describe('summarise', () => {
  it('deflates lifetime sums year by year with the engine deflators', () => {
    const projection = runProjection(exampleHousehold(), fixturePacks(), { band: 'expected', startYear: 2026 });
    const s = summarise(projection);
    const expectedTaxesToday = projection.years.reduce((acc, y) => acc + toToday(y.taxes.total, y.deflator), 0);
    expect(s.lifetimeTaxes.today).toBeCloseTo(expectedTaxesToday, 6);
    expect(s.lifetimeTaxes.future).toBeCloseTo(projection.headline.lifetimeTaxes, 6);
    expect(s.lifetimeSpending.future).toBeCloseTo(projection.headline.lifetimeSpending, 6);
    expect(s.netWorth.today).toBe(projection.headline.netWorthAtLongevityToday);
    expect(s.longevityYear).toBe(projection.endYear);
  });
});

describe('engine client', () => {
  it('resolves by id, de-duplicates identical in-flight requests and rejects with EngineError', async () => {
    const calls: Record<string, number> = {};
    const handle = createWorkerHandler(fakeApi(calls));
    let posted = 0;
    const worker = fakeWorker((r) => {
      posted++;
      return handle(r);
    });
    const client = new EngineClient(worker);
    await client.loadPacks(fixturePacks());
    const plan = exampleHousehold();
    const [a, b] = await Promise.all([client.run(plan, 'expected', 2026), client.run(plan, 'expected', 2026)]);
    expect(posted).toBe(2); // loadPacks + one run
    expect(a.result.projection.endYear).toBe(b.result.projection.endYear);
    const mc = await client.monteCarlo(plan, 'expected', 2026, 1000, 42);
    expect(mc.result.failing.count).toBe(10);
    plan.accounts[0]!.returnKey = 'nope';
    await expect(client.run(plan, 'expected', 2026)).rejects.toMatchObject({ name: 'EngineError', op: 'run' });
  });

  it('routes compareConversions through the handler with its options, caching a repeat', async () => {
    const calls: Record<string, number> = {};
    const handle = createWorkerHandler(fakeApi(calls));
    const client = new EngineClient(fakeWorker(handle));
    await client.loadPacks(fixturePacks());
    const plan = exampleHousehold();
    const o = { fromYear: 2028, toYear: 2036, bracketTopPcts: [22, 24], fromAccountId: 'ira-1', toAccountId: 'roth-1', taxFromAccountId: 'brokerage' };
    const a = await client.compareConversions(plan, 'expected', 2026, o);
    expect(calls['compareConversions']).toBe(1);
    expect(a.cached).toBe(false);
    expect(a.result.rows.map((r) => r.bracketTopPct)).toEqual([22, 24]);
    expect(a.result.fromYear).toBe(2028);
    const b = await client.compareConversions(plan, 'expected', 2026, o);
    expect(b.cached).toBe(true);
    expect(calls['compareConversions']).toBe(1);
    // the real api on the example household: a baseline and one row per bounded bracket
    const real = createWorkerHandler(engineApi);
    real({ id: 1, op: 'loadPacks', packs: fixturePacks() });
    const r = real({ id: 2, op: 'compareConversions', plan: exampleHousehold(), band: 'expected', startYear: 2026, fromYear: 2030, toYear: 2032, bracketTopPcts: [24] });
    expect(r.ok).toBe(true);
    const c = (r as { result: ConversionComparison }).result;
    expect(c.baseline.totalConverted).toBe(0);
    expect(c.rows).toHaveLength(1);
    expect(c.rows[0]!.priced).toBe(true);
    const bad = real({ id: 3, op: 'compareConversions', plan: exampleHousehold(), band: 'expected', startYear: 2026, fromYear: 2032, toYear: 2030 });
    expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/before fromYear/) });
  });

  it('routes searchConversions through the handler with the goal and accounts, caching a repeat; the real api refuses a plan with no tax-free account', async () => {
    const calls: Record<string, number> = {};
    const client = new EngineClient(loopWorker(fakeApi(calls)));
    await client.loadPacks(fixturePacks());
    const plan = exampleHousehold();
    const o = { goal: 'taxes' as const, fromAccountId: 'ira-1', toAccountId: 'roth-1', taxFromAccountId: 'brokerage' };
    const seen: ConversionSearchProgress[] = [];
    const a = await client.searchConversions(plan, 'expected', 2026, o, { onProgress: (p) => seen.push(p) });
    expect(calls['searchConversionSteps']).toBe(1);
    expect(a.result.goal).toBe('taxes');
    // every step's progress arrives before the answer, under the request's id
    expect(seen.map((p) => p.priced)).toEqual([10, 20, 30]);
    const b = await client.searchConversions(plan, 'expected', 2026, o);
    expect(b.cached).toBe(true);
    expect(calls['searchConversionSteps']).toBe(1);
    const real = createWorkerHandler(engineApi);
    real({ id: 1, op: 'loadPacks', packs: fixturePacks() });
    const noFree = exampleHousehold();
    noFree.accounts = noFree.accounts.filter((x) => x.taxTreatment !== 'taxFree');
    const bad = real({ id: 2, op: 'searchConversions', plan: noFree, band: 'expected', startYear: 2026, goal: 'estate' });
    expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/no tax-free account/) });
  });

  it('Cancel stops the search between two steps: the promise rejects with SearchCancelled, later steps never run, and nothing is cached', async () => {
    const calls: Record<string, number> = {};
    const client = new EngineClient(loopWorker(fakeApi(calls)));
    await client.loadPacks(fixturePacks());
    const controller = new AbortController();
    const seen: number[] = [];
    const p = client.searchConversions(exampleHousehold(), 'expected', 2026, { goal: 'estate' }, {
      signal: controller.signal,
      onProgress: (x) => {
        seen.push(x.priced);
        controller.abort();
      },
    });
    await expect(p).rejects.toBeInstanceOf(SearchCancelled);
    expect(seen).toEqual([10]);
    expect(calls['searchStep']).toBe(1);
    // a search for the same inputs runs again from the start: the cancelled one left nothing behind
    const again = await client.searchConversions(exampleHousehold(), 'expected', 2026, { goal: 'estate' });
    expect(again.cached).toBe(false);
    expect(calls['searchConversionSteps']).toBe(2);
    // an already-aborted signal never reaches the worker
    const done = new AbortController();
    done.abort();
    await expect(client.searchConversions(exampleHousehold(), 'expected', 2026, { goal: 'taxes' }, { signal: done.signal })).rejects.toBeInstanceOf(SearchCancelled);
    expect(calls['searchConversionSteps']).toBe(2);
  });

  it('other requests are answered while a search runs, between its steps', async () => {
    const calls: Record<string, number> = {};
    const client = new EngineClient(loopWorker(fakeApi(calls)));
    await client.loadPacks(fixturePacks());
    const order: string[] = [];
    let ran: Promise<unknown> | null = null;
    const search = client.searchConversions(exampleHousehold(), 'expected', 2026, { goal: 'estate' }, {
      onProgress: (x) => {
        order.push(`step ${x.priced}`);
        if (x.priced === 10) ran = client.run(exampleHousehold(), 'expected', 2026, true).then(() => order.push('run'));
      },
    });
    await search;
    await ran;
    expect(order.indexOf('run')).toBeGreaterThan(0);
    expect(order.indexOf('run')).toBeLessThan(order.length - 1);
  });

  it('Cancel settles the search at once: an answer already on its way is dropped, and the worker is told to stop', async () => {
    let receive: ((e: { data: EngineMessage }) => void) | null = null;
    const sent: EngineRequest[] = [];
    const client = new EngineClient({
      addEventListener(_t, l) {
        receive = l as typeof receive;
      },
      postMessage(m) {
        sent.push(m as EngineRequest);
      },
      terminate() {},
    });
    const c = new AbortController();
    const p = client.searchConversions(exampleHousehold(), 'expected', 2026, { goal: 'estate' }, { signal: c.signal });
    const request = sent.find((m) => m.op === 'searchConversions')!;
    c.abort();
    receive!({ data: { id: request.id, op: 'searchConversions', ok: true, result: fakeSearch('estate', 'expected'), cached: false, ms: 1 } });
    await expect(p).rejects.toBeInstanceOf(SearchCancelled);
    expect(sent.some((m) => m.op === 'cancel' && m.target === request.id)).toBe(true);
  });
});

