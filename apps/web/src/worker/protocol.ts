// Request/response protocol between the page and the engine worker. Every request carries an id; the worker
// answers exactly once per id. A conversion search also sends progress messages under its id before that answer, and
// can be stopped by a cancel request naming it. The worker holds the loaded packs; plans travel with each request because they
// change constantly, and results are cached in the worker by a stable hash of (op, plan JSON, parameters).

import type { ConversionGoal, ConversionLimit, ConversionSearch, ConversionSearchProgress, ClaimingExploration, DownturnExploration, GuardrailExploration, SpendDownExploration, SpendDownTarget, ConversionComparison, FourPercentBenchmark, StrategyComparison, FillToBracketCard, ForecastBand, LeversResult, MonteCarloResult, Plan, Projection, Sensitivity } from '@planner/engine';
import type { Pack } from '@planner/packs';

import type { DualFigure } from '@planner/engine';

export type { DualFigure };

/** The dashboard's headline figures, from the engine's lifetimeFigures (no sum is computed in the app). */
export interface ProjectionSummary {
  netWorth: DualFigure;
  /** Net worth less the heirs' tax on the ending tax-deferred balances (Decision 102). */
  estateAfterTax: DualFigure;
  heirsTaxRatePct: number;
  lifetimeSpending: DualFigure;
  lifetimeTaxes: DualFigure;
  lifetimeHealthcare: DualFigure;
  lifetimeTravel: DualFigure;
  deflatorAtLongevity: number;
  livedDeflatorAtLongevity: number;
  longevityYear: number;
}

export interface RunResult {
  projection: Projection;
  summary: ProjectionSummary;
}

export type EngineRequest =
  | { id: number; op: 'loadPacks'; packs: Record<string, Pack> }
  | { id: number; op: 'run'; plan: Plan; band: ForecastBand; startYear: number; lean: boolean }
  | { id: number; op: 'monteCarlo'; plan: Plan; band: ForecastBand; startYear: number; paths: number; seed: number }
  | { id: number; op: 'sensitivity'; plan: Plan; band: ForecastBand; startYear: number }
  | { id: number; op: 'levers'; plan: Plan; band: ForecastBand; startYear: number; seed: number; mcPaths?: number }
  | { id: number; op: 'fillToBracket'; plan: Plan; band: ForecastBand; startYear: number; fromYear: number; toYear: number; bracketTopPct: number; limit?: ConversionLimit; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }
  | { id: number; op: 'compareConversions'; plan: Plan; band: ForecastBand; startYear: number; fromYear: number; toYear: number; bracketTopPcts?: number[]; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }
  | { id: number; op: 'searchConversions'; plan: Plan; band: ForecastBand; startYear: number; goal: ConversionGoal; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }
  | { id: number; op: 'compareStrategies'; plan: Plan; band: ForecastBand; startYear: number; paths: number; seed: number }
  | { id: number; op: 'benchmark'; plan: Plan; band: ForecastBand; startYear: number; paths: number; seed: number; planSuccessRatePct: number }
  | { id: number; op: 'exploreClaiming'; plan: Plan; band: ForecastBand; startYear: number; paths: number; seed: number }
  | { id: number; op: 'exploreDownturns'; plan: Plan; band: ForecastBand; startYear: number }
  | { id: number; op: 'exploreGuardrails'; plan: Plan; band: ForecastBand; startYear: number; paths: number; seed: number }
  | { id: number; op: 'exploreSpendDown'; plan: Plan; band: ForecastBand; startYear: number; target: SpendDownTarget; paths: number; seed: number }
  | { id: number; op: 'applyLever'; plan: Plan; leverId: string; band: ForecastBand; startYear: number }
  /** Stops the conversion search running under request `target` between two of its steps; it then answers that
   *  request with `cancelled: true` and its results are discarded. Answers itself at once. */
  | { id: number; op: 'cancel'; target: number };

export type EngineOp = EngineRequest['op'];

export interface ResultByOp {
  loadPacks: { count: number };
  run: RunResult;
  monteCarlo: MonteCarloResult;
  sensitivity: Sensitivity[];
  levers: LeversResult;
  fillToBracket: FillToBracketCard;
  compareConversions: ConversionComparison;
  searchConversions: ConversionSearch;
  applyLever: Plan;
  cancel: { cancelled: boolean };
  compareStrategies: StrategyComparison;
  benchmark: FourPercentBenchmark | null;
  exploreClaiming: ClaimingExploration | null;
  exploreDownturns: DownturnExploration | null;
  exploreGuardrails: GuardrailExploration;
  exploreSpendDown: SpendDownExploration | null;
}

export type EngineResponse =
  | { id: number; ok: true; op: EngineOp; result: unknown; cached: boolean; ms: number }
  | { id: number; ok: false; op: EngineOp; error: string; cancelled?: true };

/** A conversion search's progress, sent under its request id before its one answer (Decision 103). */
export interface EngineProgress {
  id: number;
  progress: ConversionSearchProgress;
}

export type EngineMessage = EngineResponse | EngineProgress;

export const isProgress = (m: EngineMessage): m is EngineProgress => 'progress' in m;
