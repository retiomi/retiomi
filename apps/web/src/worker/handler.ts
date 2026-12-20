// The worker's message loop, as a pure function over an EngineApi so tests can drive it without a Worker.
// Holds the packs after loadPacks and a result cache keyed by a stable hash of the request minus its id.

import { accountChoices } from '@planner/engine';
import type { Pack } from '@planner/packs';
import type { EngineApi } from './engine-api.js';
import { hashOf } from './hash.js';
import type { ConversionSearch } from '@planner/engine';
import type { EngineMessage, EngineRequest, EngineResponse } from './protocol.js';

export interface HandlerOptions {
  now?: () => number;
  /** Max cached results per op. */
  cacheSize?: number;
}

export function createWorkerHandler(api: EngineApi, options: HandlerOptions = {}): (request: EngineRequest) => EngineResponse {
  const now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const cacheSize = options.cacheSize ?? 32;
  let packs: Record<string, Pack> | null = null;
  const caches = new Map<string, Map<string, unknown>>();

  const cacheFor = (op: string): Map<string, unknown> => {
    let c = caches.get(op);
    if (!c) {
      c = new Map();
      caches.set(op, c);
    }
    return c;
  };

  const remember = (op: string, key: string, value: unknown): void => {
    const c = cacheFor(op);
    if (c.size >= cacheSize) {
      const first = c.keys().next().value;
      if (first !== undefined) c.delete(first);
    }
    c.set(key, value);
  };

  return (request) => {
    const t0 = now();
    try {
      if (request.op === 'loadPacks') {
        packs = request.packs;
        for (const c of caches.values()) c.clear();
        return { id: request.id, ok: true, op: request.op, result: { count: Object.keys(packs).length }, cached: false, ms: now() - t0 };
      }
      if (!packs) throw new Error(`engine worker: "${request.op}" requested before packs were loaded`);
      const { id: _id, ...rest } = request;
      void _id;
      const key = hashOf(rest);
      const cached = cacheFor(request.op).get(key);
      if (cached !== undefined) return { id: request.id, ok: true, op: request.op, result: cached, cached: true, ms: now() - t0 };
      let result: unknown;
      switch (request.op) {
        case 'run':
          result = api.run(request.plan, packs, { band: request.band, startYear: request.startYear, lean: request.lean });
          break;
        case 'monteCarlo':
          result = api.monteCarlo(request.plan, packs, { band: request.band, startYear: request.startYear, paths: request.paths, seed: request.seed });
          break;
        case 'sensitivity':
          result = api.sensitivity(request.plan, packs, { band: request.band, startYear: request.startYear });
          break;
        case 'levers':
          result = api.levers(request.plan, packs, { band: request.band, startYear: request.startYear, seed: request.seed, ...(request.mcPaths !== undefined ? { mcPaths: request.mcPaths } : {}) });
          break;
        case 'fillToBracket':
          result = api.fillToBracket(request.plan, packs, {
            band: request.band,
            startYear: request.startYear,
            fromYear: request.fromYear,
            toYear: request.toYear,
            bracketTopPct: request.bracketTopPct,
            ...(request.limit !== undefined ? { limit: request.limit } : {}),
            ...accountChoices(request),
          });
          break;
        case 'compareConversions':
          result = api.compareConversions(request.plan, packs, {
            band: request.band,
            startYear: request.startYear,
            fromYear: request.fromYear,
            toYear: request.toYear,
            ...(request.bracketTopPcts !== undefined ? { bracketTopPcts: request.bracketTopPcts } : {}),
            ...accountChoices(request),
          });
          break;
        case 'searchConversions':
          result = api.searchConversions(request.plan, packs, {
            band: request.band,
            startYear: request.startYear,
            goal: request.goal,
            ...accountChoices(request),
          });
          break;
        case 'exploreClaiming':
          result = api.exploreClaiming(request.plan, packs, { band: request.band, startYear: request.startYear, paths: request.paths, seed: request.seed });
          break;
        case 'exploreSpendDown':
          result = api.exploreSpendDown(request.plan, packs, request.target, { band: request.band, startYear: request.startYear, paths: request.paths, seed: request.seed });
          break;
        case 'exploreDownturns':
          result = api.exploreDownturns(request.plan, packs, { band: request.band, startYear: request.startYear });
          break;
        case 'exploreGuardrails':
          result = api.exploreGuardrails(request.plan, packs, { band: request.band, startYear: request.startYear, paths: request.paths, seed: request.seed });
          break;
        case 'benchmark':
          result = api.benchmark(request.plan, packs, { band: request.band, startYear: request.startYear, paths: request.paths, seed: request.seed, planSuccessRatePct: request.planSuccessRatePct });
          break;
        case 'compareStrategies':
          result = api.compareStrategies(request.plan, packs, { band: request.band, startYear: request.startYear, paths: request.paths, seed: request.seed });
          break;
        case 'cancel':
          // a cancel is only meaningful to the worker's search runner (createWorkerLoop); here nothing is running
          return { id: request.id, ok: true, op: request.op, result: { cancelled: false }, cached: false, ms: now() - t0 };
        case 'applyLever':
          result = api.applyLever(request.plan, packs, { leverId: request.leverId, band: request.band, startYear: request.startYear });
          break;
      }
      remember(request.op, key, result);
      return { id: request.id, ok: true, op: request.op, result, cached: false, ms: now() - t0 };
    } catch (error) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      return { id: request.id, ok: false, op: request.op, error: message };
    }
  };
}

export interface WorkerLoopOptions extends HandlerOptions {
  /** Lets queued messages (a cancel) in between two steps of a search; default: a zero-delay timer. */
  yieldNow?: () => Promise<void>;
}

/**
 * The worker's whole message loop: every request but the conversion search is answered at once by the handler above.
 * The search (Decision 103) runs step by step: after each step it posts its progress under the request's id and
 * yields, so a cancel naming that id stops it before the next step; a cancelled search answers once with
 * `cancelled: true`, and nothing it computed is kept. A finished search is cached like any other answer.
 */
export function createWorkerLoop(api: EngineApi, post: (message: EngineMessage) => void, options: WorkerLoopOptions = {}): (request: EngineRequest) => void {
  const handle = createWorkerHandler(api, options);
  const yieldNow = options.yieldNow ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  let packs: Record<string, Pack> | null = null;
  const running = new Set<number>();
  const cancelled = new Set<number>();
  const done = new Map<string, ConversionSearch>();

  const search = async (request: Extract<EngineRequest, { op: 'searchConversions' }>): Promise<void> => {
    const t0 = now();
    const { id, ...rest } = request;
    const key = hashOf(rest);
    const hit = done.get(key);
    if (hit) {
      post({ id, ok: true, op: request.op, result: hit, cached: true, ms: now() - t0 });
      return;
    }
    running.add(id);
    try {
      if (!packs) throw new Error(`engine worker: "${request.op}" requested before packs were loaded`);
      const steps = api.searchConversionSteps(request.plan, packs, { band: request.band, startYear: request.startYear, goal: request.goal, ...accountChoices(request) });
      for (;;) {
        if (cancelled.has(id)) {
          post({ id, ok: false, op: request.op, error: 'cancelled', cancelled: true });
          return;
        }
        const step = steps.next();
        if (step.done) {
          if (done.size >= 4) {
            const first = done.keys().next().value;
            if (first !== undefined) done.delete(first);
          }
          done.set(key, step.value);
          post({ id, ok: true, op: request.op, result: step.value, cached: false, ms: now() - t0 });
          return;
        }
        post({ id, progress: step.value });
        await yieldNow();
      }
    } catch (error) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      post({ id, ok: false, op: request.op, error: message });
    } finally {
      running.delete(id);
      cancelled.delete(id);
    }
  };

  return (request) => {
    if (request.op === 'searchConversions') {
      void search(request);
      return;
    }
    if (request.op === 'cancel') {
      const live = running.has(request.target);
      if (live) cancelled.add(request.target);
      post({ id: request.id, ok: true, op: request.op, result: { cancelled: live }, cached: false, ms: 0 });
      return;
    }
    if (request.op === 'loadPacks') {
      packs = request.packs;
      done.clear();
    }
    post(handle(request));
  };
}
