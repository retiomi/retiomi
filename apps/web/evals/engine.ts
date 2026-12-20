/**
 * The engine the assistant's tools call in the evals: the worker's engine API run in-process over the given packs, each
 * call timed as the worker times it. One copy for every eval suite, so the suites cannot drift from each other.
 */
import { createResolver } from '@planner/packs';
import type { loadPackDir } from '@planner/packs/node';
import { AssistantClient } from '../src/assistant/client.js';
import type { LoopDeps } from '../src/assistant/loop.js';
import type { ToolEngine } from '../src/assistant/tools.js';
import type { PlanStore } from '../src/state/store.js';
import { engineApi } from '../src/worker/engine-api.js';

type Packs = ReturnType<typeof loadPackDir>['packs'];

export function evalEngine(packs: Packs): ToolEngine {
  const timed = <T>(f: () => T) => {
    const t0 = performance.now();
    const result = f();
    return Promise.resolve({ result, ms: performance.now() - t0, cached: false });
  };
  return {
    run: (plan, band, startYear, lean) => timed(() => engineApi.run(plan, packs, { band, startYear, lean: lean ?? false })),
    monteCarlo: (plan, band, startYear, paths, seed) => timed(() => engineApi.monteCarlo(plan, packs, { band, startYear, paths, seed })),
    levers: (plan, band, startYear, seed, mcPaths) => timed(() => engineApi.levers(plan, packs, { band, startYear, seed, ...(mcPaths !== undefined ? { mcPaths } : {}) })),
    fillToBracket: (plan, band, startYear, o) => timed(() => engineApi.fillToBracket(plan, packs, { band, startYear, ...o })),
    compareConversions: (plan, band, startYear, o) => timed(() => engineApi.compareConversions(plan, packs, { band, startYear, ...o })),
    searchConversions: (plan, band, startYear, o) => timed(() => engineApi.searchConversions(plan, packs, { band, startYear, ...o })),
    compareStrategies: (plan, band, startYear, paths, seed) => timed(() => engineApi.compareStrategies(plan, packs, { band, startYear, paths, seed })),
    benchmark: (plan, band, startYear, paths, seed, planSuccessRatePct) => timed(() => engineApi.benchmark(plan, packs, { band, startYear, paths, seed, planSuccessRatePct })),
    exploreClaiming: (plan, band, startYear, paths, seed) => timed(() => engineApi.exploreClaiming(plan, packs, { band, startYear, paths, seed })),
    exploreDownturns: (plan, band, startYear) => timed(() => engineApi.exploreDownturns(plan, packs, { band, startYear })),
    exploreSpendDown: (plan, band, startYear, target, paths, seed) => timed(() => engineApi.exploreSpendDown(plan, packs, target, { band, startYear, paths, seed })),
  };
}

/** One turn's loop dependencies in the evals: the store, the client, the in-process engine and a fixed clock. `next`
 *  numbers the ids, shared with the store's own, so every id in a run is distinct. */
export function evalDeps(store: PlanStore, client: AssistantClient, packs: Packs, startYear: number, now: Date, next: () => number): LoopDeps {
  return {
    store,
    client,
    tools: { store, activePlanId: () => store.getState().activePlanId, engine: evalEngine(packs), resolver: createResolver(packs), startYear, now: () => now.toISOString(), newId: () => `t-${next()}` },
    topic: () => 'summary',
    now: () => now,
    newId: () => `m-${next()}`,
  };
}

/** A client against the deployment named by the suite, with the household's own key, that notes each model that
 *  answered (the record lists them). Shared by the advice and cards suites. */
export function recordingClient(models: Set<string>, opts: { baseUrl: string; installId: string; key: string; provider: string }): AssistantClient {
  return new AssistantClient({
    fetch: async (input, init) => {
      const res = await globalThis.fetch(input, init);
      const copy = res.clone();
      try {
        const body = (await copy.json()) as { model?: string };
        if (body.model) models.add(body.model);
      } catch {
        // not JSON: the client reports it
      }
      return res;
    },
    baseUrl: opts.baseUrl,
    installId: opts.installId,
    ownKey: () => ({ key: opts.key, provider: opts.provider }),
  });
}
