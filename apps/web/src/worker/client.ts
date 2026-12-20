// Page-side client over the engine worker: ids, promises, de-duplication of identical in-flight requests.

import type { ConversionComparison, ConversionGoal, ConversionLimit, ConversionSearch, ConversionSearchProgress, FillToBracketCard, GuardrailExploration, ForecastBand, LeversResult, MonteCarloResult, Plan, Sensitivity, StrategyComparison, FourPercentBenchmark, ClaimingExploration, DownturnExploration, SpendDownExploration, SpendDownTarget } from '@planner/engine';
import type { Pack } from '@planner/packs';
import { hashOf } from './hash.js';
import { isProgress, type EngineMessage, type EngineRequest, type EngineResponse, type ResultByOp, type RunResult } from './protocol.js';

export interface WorkerLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: EngineMessage }) => void): void;
  terminate(): void;
}

export class EngineError extends Error {
  constructor(
    readonly op: string,
    message: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

/** A conversion search stopped by its caller: nothing it computed is returned. */
export class SearchCancelled extends Error {
  constructor() {
    super('the conversion search was cancelled');
    this.name = 'SearchCancelled';
  }
}

export interface SearchHooks {
  /** Called with each progress message the search sends before its answer. */
  onProgress?: (progress: ConversionSearchProgress) => void;
  /** Aborting it cancels the search; the promise then rejects with SearchCancelled. */
  signal?: AbortSignal;
}

export interface Timed<T> {
  result: T;
  ms: number;
  cached: boolean;
}

export class EngineClient {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (r: EngineResponse) => void; onProgress?: (p: ConversionSearchProgress) => void }>();
  private readonly inFlight = new Map<string, Promise<EngineResponse>>();

  constructor(private readonly worker: WorkerLike) {
    worker.addEventListener('message', (event) => {
      const message = event.data;
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      if (isProgress(message)) {
        waiter.onProgress?.(message.progress);
        return;
      }
      this.pending.delete(message.id);
      waiter.resolve(message);
    });
  }

  private send<Op extends EngineRequest['op']>(body: Omit<Extract<EngineRequest, { op: Op }>, 'id'>): Promise<Timed<ResultByOp[Op]>> {
    const key = hashOf(body);
    let promise = this.inFlight.get(key);
    if (!promise) {
      const id = this.nextId++;
      promise = new Promise<EngineResponse>((resolve) => {
        this.pending.set(id, { resolve });
        this.worker.postMessage({ ...body, id } as unknown as EngineRequest);
      }).finally(() => {
        this.inFlight.delete(key);
      });
      this.inFlight.set(key, promise);
    }
    return promise.then((response) => {
      if (!response.ok) throw new EngineError(response.op, response.error);
      return { result: response.result as ResultByOp[Op], ms: response.ms, cached: response.cached };
    });
  }

  loadPacks(packs: Record<string, Pack>): Promise<Timed<{ count: number }>> {
    return this.send<'loadPacks'>({ op: 'loadPacks', packs });
  }

  run(plan: Plan, band: ForecastBand, startYear: number, lean = false): Promise<Timed<RunResult>> {
    return this.send<'run'>({ op: 'run', plan, band, startYear, lean });
  }

  monteCarlo(plan: Plan, band: ForecastBand, startYear: number, paths: number, seed: number): Promise<Timed<MonteCarloResult>> {
    return this.send<'monteCarlo'>({ op: 'monteCarlo', plan, band, startYear, paths, seed });
  }

  sensitivity(plan: Plan, band: ForecastBand, startYear: number): Promise<Timed<Sensitivity[]>> {
    return this.send<'sensitivity'>({ op: 'sensitivity', plan, band, startYear });
  }

  levers(plan: Plan, band: ForecastBand, startYear: number, seed: number, mcPaths?: number): Promise<Timed<LeversResult>> {
    return this.send<'levers'>({ op: 'levers', plan, band, startYear, seed, ...(mcPaths !== undefined ? { mcPaths } : {}) });
  }

  fillToBracket(plan: Plan, band: ForecastBand, startYear: number, o: { fromYear: number; toYear: number; bracketTopPct: number; limit?: ConversionLimit; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }): Promise<Timed<FillToBracketCard>> {
    return this.send<'fillToBracket'>({ op: 'fillToBracket', plan, band, startYear, ...o });
  }

  exploreClaiming(plan: Plan, band: ForecastBand, startYear: number, paths: number, seed: number): Promise<Timed<ClaimingExploration | null>> {
    return this.send<'exploreClaiming'>({ op: 'exploreClaiming', plan, band, startYear, paths, seed });
  }
  exploreSpendDown(plan: Plan, band: ForecastBand, startYear: number, target: SpendDownTarget, paths: number, seed: number): Promise<Timed<SpendDownExploration | null>> {
    return this.send<'exploreSpendDown'>({ op: 'exploreSpendDown', plan, band, startYear, target, paths, seed });
  }

  exploreDownturns(plan: Plan, band: ForecastBand, startYear: number): Promise<Timed<DownturnExploration | null>> {
    return this.send<'exploreDownturns'>({ op: 'exploreDownturns', plan, band, startYear });
  }

  exploreGuardrails(plan: Plan, band: ForecastBand, startYear: number, paths: number, seed: number): Promise<Timed<GuardrailExploration>> {
    return this.send<'exploreGuardrails'>({ op: 'exploreGuardrails', plan, band, startYear, paths, seed });
  }

  benchmark(plan: Plan, band: ForecastBand, startYear: number, paths: number, seed: number, planSuccessRatePct: number): Promise<Timed<FourPercentBenchmark | null>> {
    return this.send<'benchmark'>({ op: 'benchmark', plan, band, startYear, paths, seed, planSuccessRatePct });
  }

  compareStrategies(plan: Plan, band: ForecastBand, startYear: number, paths: number, seed: number): Promise<Timed<StrategyComparison>> {
    return this.send<'compareStrategies'>({ op: 'compareStrategies', plan, band, startYear, paths, seed });
  }

  compareConversions(plan: Plan, band: ForecastBand, startYear: number, o: { fromYear: number; toYear: number; bracketTopPcts?: number[]; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }): Promise<Timed<ConversionComparison>> {
    return this.send<'compareConversions'>({ op: 'compareConversions', plan, band, startYear, ...o });
  }

  /** Decision 103's conversion search; the section that shows it binds the answer to the inputs it was asked with.
   *  Every call is its own request (never shared with another caller), so its progress and its Cancel are its own. */
  searchConversions(plan: Plan, band: ForecastBand, startYear: number, o: { goal: ConversionGoal; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }, hooks: SearchHooks = {}): Promise<Timed<ConversionSearch>> {
    if (hooks.signal?.aborted) return Promise.reject(new SearchCancelled());
    const id = this.nextId++;
    const signal = hooks.signal;
    let onAbort: (() => void) | null = null;
    return new Promise<EngineResponse>((resolve, reject) => {
      // settled the moment Cancel is pressed: the request is forgotten here, so an answer already on its way is dropped
      onAbort = () => {
        if (!this.pending.delete(id)) return;
        this.worker.postMessage({ id: this.nextId++, op: 'cancel', target: id } satisfies EngineRequest);
        reject(new SearchCancelled());
      };
      this.pending.set(id, { resolve, ...(hooks.onProgress ? { onProgress: hooks.onProgress } : {}) });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.worker.postMessage({ op: 'searchConversions', plan, band, startYear, ...o, id } satisfies EngineRequest);
    }).finally(() => {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
    }).then((response) => {
      if (!response.ok) throw response.cancelled ? new SearchCancelled() : new EngineError(response.op, response.error);
      return { result: response.result as ConversionSearch, ms: response.ms, cached: response.cached };
    });
  }

  applyLever(plan: Plan, leverId: string, band: ForecastBand, startYear: number): Promise<Timed<Plan>> {
    return this.send<'applyLever'>({ op: 'applyLever', plan, leverId, band, startYear });
  }

  terminate(): void {
    this.worker.terminate();
  }
}

export function createEngineWorker(): WorkerLike {
  return new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
}
