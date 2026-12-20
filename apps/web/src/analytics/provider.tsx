// Worker results for the page: one small external cache keyed by (op, plan hash, parameters). Components ask
// for a key with a fetcher; the first ask starts the request, every later ask reads the cached entry.

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { ForecastBand, FourPercentBenchmark, GuardrailExploration, LeversResult, MonteCarloResult, Plan, Sensitivity } from '@planner/engine';
import type { EngineClient, Timed } from '../worker/client.js';
import { hashOf } from '../worker/hash.js';
import type { RunResult } from '../worker/protocol.js';

export type Entry<T> = { status: 'loading' } | { status: 'ready'; value: T; ms: number; cached: boolean } | { status: 'error'; error: string };

export class ResultCache {
  private readonly entries = new Map<string, Entry<unknown>>();
  private readonly listeners = new Set<() => void>();
  private version = 0;

  get<T>(key: string): Entry<T> | undefined {
    return this.entries.get(key) as Entry<T> | undefined;
  }

  getVersion(): number {
    return this.version;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private set(key: string, entry: Entry<unknown>): void {
    this.entries.set(key, entry);
    this.version += 1;
    for (const l of this.listeners) l();
  }

  request<T>(key: string, fetcher: () => Promise<Timed<T>>): void {
    if (this.entries.has(key)) return;
    this.set(key, { status: 'loading' });
    fetcher().then(
      (t) => this.set(key, { status: 'ready', value: t.result, ms: t.ms, cached: t.cached }),
      (error: unknown) => this.set(key, { status: 'error', error: error instanceof Error ? error.message : String(error) }),
    );
  }

  /** Drops a key so the next ask re-requests (after a failed analytics call, for instance). */
  forget(key: string): void {
    if (this.entries.delete(key)) {
      this.version += 1;
      for (const l of this.listeners) l();
    }
  }
}

export interface AnalyticsContextValue {
  client: EngineClient;
  cache: ResultCache;
  startYear: number;
}

export const AnalyticsContext = createContext<AnalyticsContextValue | null>(null);

export function AnalyticsProvider({ client, startYear, cache, children }: { client: EngineClient; startYear: number; cache?: ResultCache; children: ReactNode }) {
  const value = useMemo(() => ({ client, startYear, cache: cache ?? new ResultCache() }), [client, startYear, cache]);
  return <AnalyticsContext.Provider value={value}>{children}</AnalyticsContext.Provider>;
}

export function useAnalytics(): AnalyticsContextValue {
  const v = useContext(AnalyticsContext);
  if (!v) throw new Error('useAnalytics: no AnalyticsProvider above this component');
  return v;
}

export function useEngineResult<T>(key: string | null, fetcher: () => Promise<Timed<T>>): Entry<T> {
  const { cache } = useAnalytics();
  useSyncExternalStore(
    (l) => cache.subscribe(l),
    () => cache.getVersion(),
    () => cache.getVersion(),
  );
  useEffect(() => {
    if (key !== null) cache.request(key, fetcher);
    // fetcher identity changes every render; the key is what matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, cache]);
  if (key === null) return { status: 'loading' };
  return cache.get<T>(key) ?? { status: 'loading' };
}

export function usePlanHash(plan: Plan): string {
  return useMemo(() => hashOf(plan), [plan]);
}

export function useRun(plan: Plan, band: ForecastBand, lean = false): Entry<RunResult> {
  const { client, startYear } = useAnalytics();
  const hash = usePlanHash(plan);
  return useEngineResult(`run:${band}:${lean}:${hash}`, () => client.run(plan, band, startYear, lean));
}

export function useMonteCarlo(plan: Plan, band: ForecastBand): Entry<MonteCarloResult> {
  const { client, startYear } = useAnalytics();
  const hash = usePlanHash(plan);
  const paths = plan.assumptions.monteCarloPaths;
  const seed = plan.assumptions.monteCarloSeed;
  return useEngineResult(`mc:${band}:${paths}:${seed}:${hash}`, () => client.monteCarlo(plan, band, startYear, paths, seed));
}

/** The 4% rule beside the plan (Decision 77): asked for once the plan's own Monte Carlo is ready, on its seed and paths. */
export function useBenchmark(plan: Plan, band: ForecastBand, mc: Entry<MonteCarloResult>): Entry<FourPercentBenchmark | null> {
  const { client, startYear } = useAnalytics();
  const hash = usePlanHash(plan);
  const paths = plan.assumptions.monteCarloPaths;
  const seed = plan.assumptions.monteCarloSeed;
  const rate = mc.status === 'ready' ? mc.value.successRatePct : null;
  return useEngineResult(rate === null ? null : `bench:${band}:${paths}:${seed}:${rate}:${hash}`, () => client.benchmark(plan, band, startYear, paths, seed, rate ?? 0));
}

/** Guardrails set beside the plan (Decision 106): the report's own two runs on the plan's seed and path count. */
export function useGuardrails(plan: Plan, band: ForecastBand): Entry<GuardrailExploration> {
  const { client, startYear } = useAnalytics();
  const hash = usePlanHash(plan);
  const paths = plan.assumptions.monteCarloPaths;
  const seed = plan.assumptions.monteCarloSeed;
  return useEngineResult(`guardrails:${band}:${paths}:${seed}:${hash}`, () => client.exploreGuardrails(plan, band, startYear, paths, seed));
}

export function useSensitivity(plan: Plan, band: ForecastBand): Entry<Sensitivity[]> {
  const { client, startYear } = useAnalytics();
  const hash = usePlanHash(plan);
  return useEngineResult(`sens:${band}:${hash}`, () => client.sensitivity(plan, band, startYear));
}

export function useLevers(plan: Plan, band: ForecastBand): Entry<LeversResult> {
  const { client, startYear } = useAnalytics();
  const hash = usePlanHash(plan);
  return useEngineResult(`levers:${band}:${plan.assumptions.monteCarloSeed}:${hash}`, () => client.levers(plan, band, startYear, plan.assumptions.monteCarloSeed));
}
