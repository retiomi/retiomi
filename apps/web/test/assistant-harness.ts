// Shared fixtures for the assistant tests: a store over the example household, the real projection over the
// engine's fixture packs with fakes for the analytics, a scripted fetch that records every request, and the
// tool context and loop deps built from them. No network anywhere.

import { createResolver, type Pack } from '@planner/packs';
import { usPlan, compareConversionSchedules, conversionSearchSteps, fillToBracket, compareStrategies, exploreClaiming, exploreDownturns, exploreSpendDown, fourPercentBenchmark, runProjection, type ConversionSearch, type Plan } from '@planner/engine';
import { fixturePacks } from '../../../packages/engine/test/fixtures/packs.js';
import { play, type FakeRequest, type Step } from '../e2e/fixtures/assistant/fake-provider.js';
import { AssistantClient } from '../src/assistant/client.js';
import type { LoopDeps } from '../src/assistant/loop.js';
import type { ToolContext, ToolEngine } from '../src/assistant/tools.js';
import { exampleHousehold } from '../src/example/household.js';
import { type PlanStore } from '../src/state/store.js';
import { summarise } from '../src/worker/summary.js';

import { NOW, makeStore } from './helpers.js';
export { NOW, makeStore };
export const START_YEAR = 2026;

export function packs(): Record<string, Pack> {
  return fixturePacks();
}

const SEARCHES = new Map<string, ConversionSearch>();

export function fakeEngine(calls: Record<string, number> = {}): ToolEngine {
  const count = (k: string) => (calls[k] = (calls[k] ?? 0) + 1);
  const p = packs();
  return {
    async run(plan, band, startYear, lean = false) {
      count('run');
      const projection = runProjection(plan, p, { band, startYear, lean });
      return { result: { projection, summary: summarise(projection) }, ms: 1, cached: false };
    },
    async monteCarlo(plan, band, _s, paths, seed) {
      count('monteCarlo');
      return { result: { planId: plan.id, band, paths, seed, successRatePct: 99, failing: { count: 10, earliestDepletionYear: 2060, medianDepletionYear: 2064 }, endingWealthPercentiles: { p10: 1_000_000, p50: 5_000_000, p90: 9_000_000 }, netWorthBandsByYear: [] }, ms: 1, cached: false };
    },
    async levers() {
      count('levers');
      return { result: { beliefs: [{ leverId: 'belief.band', group: 'portfolio', label: 'Return band', description: '', kind: 'belief', effectOnNetWorthAtLongevity: 3_000_000, effectSharePct: 30, chanceOfSuccessDelta: null, applicableBecause: 'always' }], choices: [], combinedDoFirst: null, excluded: [] }, ms: 1, cached: false };
    },
    async fillToBracket(plan, band, startYear, o) {
      count('fillToBracket');
      return { result: fillToBracket(plan, p, { band, startYear, ...o }), ms: 1, cached: false };
    },
    async searchConversions(plan, band, startYear, o) {
      count('searchConversions');
      // a search on the example household takes seconds; the same inputs give the same answer, so it runs once per run
      const key = JSON.stringify({ plan, band, startYear, o });
      let result = SEARCHES.get(key);
      if (!result) {
        // stepped with a yield between steps, as the worker handler runs it: one unbroken search outlasted vitest's
        // 60 s worker timer under load (issue 148)
        const steps = conversionSearchSteps(plan, p, { band, startYear, ...o });
        for (let step = steps.next(); ; step = steps.next()) {
          if (step.done) { result = step.value; break; }
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        SEARCHES.set(key, result);
      }
      return { result, ms: 1, cached: false };
    },
    async compareConversions(plan, band, startYear, o) {
      count('compareConversions');
      return { result: compareConversionSchedules(plan, p, { band, startYear, ...o }), ms: 1, cached: false };
    },
    async compareStrategies(plan, band, startYear, paths, seed) {
      count('compareStrategies');
      return { result: compareStrategies(plan, p, { band, startYear, paths: Math.min(paths, 20), seed }), ms: 1, cached: false };
    },
    async benchmark(plan, band, startYear, paths, seed, planSuccessRatePct) {
      count('benchmark');
      const projection = runProjection(plan, p, { band, startYear, lean: true });
      return { result: fourPercentBenchmark(plan, projection, { band, seed, paths: Math.min(paths, 20), planSuccessRatePct }), ms: 1, cached: false };
    },
    async exploreClaiming(plan, band, startYear, paths, seed) {
      count('exploreClaiming');
      return { result: exploreClaiming(plan, p, { band, startYear, paths: Math.min(paths, 10), seed }), ms: 1, cached: false };
    },
    async exploreSpendDown(plan, band, startYear, target, paths, seed) {
      count('exploreSpendDown');
      return { result: exploreSpendDown(plan, p, target, { band, startYear, paths: Math.min(paths, 20), seed }), ms: 1, cached: false };
    },
    async exploreDownturns(plan, band, startYear) {
      count('exploreDownturns');
      return { result: exploreDownturns(plan, p, { band, startYear }), ms: 1, cached: false };
    },
  };
}

export interface Recorded {
  requests: FakeRequest[];
  headers: Record<string, string>[];
  fetch: typeof fetch;
}

/** A fetch that answers /api/assistant from the script in order and /api/config from `config`. Never touches the network. */
export function scriptedFetch(steps: Step[], config: Record<string, unknown> | null = { provider: 'anthropic', assistantAvailable: true, allowances: { daily: 40, monthly: 400 }, themeAvailable: false, providersPassing: ['anthropic', 'openai'], version: 'test' }): Recorded {
  const requests: FakeRequest[] = [];
  const headers: Record<string, string>[] = [];
  const queue = [...steps];
  const impl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/api/config')) {
      if (!config) return new Response('', { status: 404 });
      return new Response(JSON.stringify(config), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (!url.endsWith('/api/assistant')) throw new Error(`unexpected fetch ${url}`);
    const body = JSON.parse(String(init?.body)) as FakeRequest;
    requests.push(body);
    headers.push(Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])));
    const step = queue.shift();
    if (!step) throw new Error(`the script has no step for request ${requests.length} (${body.tier}: ${JSON.stringify(body.messages[body.messages.length - 1]?.content.slice(0, 1))})`);
    const played = play(step, body);
    return new Response(JSON.stringify(played.body), { status: played.status, headers: { 'content-type': 'application/json' } });
  };
  return { requests, headers, fetch: impl };
}

export function toolContext(store: PlanStore, engine: ToolEngine = fakeEngine()): ToolContext {
  let n = 0;
  return { store, activePlanId: () => store.getState().activePlanId, engine, resolver: createResolver(packs()), startYear: START_YEAR, now: () => NOW, newId: () => `t-${++n}` };
}

export function loopDeps(store: PlanStore, recorded: Recorded, options: { ownKey?: { key: string; provider: string } | null; engine?: ToolEngine; onCall?: (tier: 'small' | 'strong') => void } = {}): LoopDeps {
  let n = 0;
  const client = new AssistantClient({ fetch: recorded.fetch, installId: 'install-id-for-tests-0001', ownKey: () => options.ownKey ?? null });
  return {
    store,
    client,
    tools: toolContext(store, options.engine),
    topic: () => 'summary',
    now: () => new Date(NOW),
    newId: () => `m-${++n}`,
    ...(options.onCall ? { onCall: options.onCall } : {}),
  };
}

/** The example household on employer coverage before 65: the fixture zero-tax region has no marketplace table. */
export function employerCovered(plan: Plan = exampleHousehold()): Plan {
  usPlan(plan).coverage.segments = usPlan(plan).coverage.segments.map((s) => (s.coverage === 'marketplace' ? { personId: s.personId, fromAge: s.fromAge, toAge: s.toAge, coverage: 'employer' as const, employerPremiumMonthly: 600, healthBand: s.healthBand ?? 'good' } : s));
  return plan;
}

/** The example household with a 2030 move to the fixture zero-tax region, for the conversion-window tests. */
export function relocatedPlan(): Plan {
  const plan = employerCovered();
  plan.household.relocations = [{ id: 'reloc-nv', when: { year: 2030, month: 1 }, homeLocationId: 'us/nv', taxResidence: 'us-nv', label: 'move to Nevada' }];
  return plan;
}
