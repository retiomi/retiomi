// Strategy presets compared (Decisions 67 and 69): each preset is data naming a phase per slot, run through the same
// projection and the same Monte Carlo draws as the plan, with its declared checks and whether it passes. The engine
// computes; nothing here picks, scores or ranks a preset for the household.

import type { Pack } from '@planner/packs';
import { planModules } from './country.js';
import { COUNTRY_MODULES } from './modules/index.js';
import { lastRetirementStart } from './time.js';
import { lifetimeFigures, type DualFigure } from './lifetime.js';
import type { ForecastBand, Plan, Strategy } from './model.js';
import { runMonteCarlo } from './monte-carlo.js';
import { runProjection } from './projection.js';
import { DEFAULT_GUARDRAILS, DEFAULT_INCOME_CEILING, strategyChecks, type StrategyCheck } from './strategy.js';

export interface StrategyPreset {
  id: string;
  label: string;
  /** One sentence on what the preset does, in plain words. */
  summary: string;
  strategy: Strategy;
}

/** Share of Monte Carlo paths on which savings last that a preset needs to pass (Decision 69), by default. */
export const DEFAULT_PASS_MARK_PCT = 80;

/** The presets offered for a plan. Guardrails start at the later retirement, when spending starts to draw on savings. */
export function strategyPresets(plan: Plan): StrategyPreset[] {
  const atRetirement = lastRetirementStart(plan);
  // the income ceiling (Decision 88) is offered only to a household that buys marketplace cover
  const marketplace = planModules(COUNTRY_MODULES, plan).some((m) => m.plan.incomeTestedCover(plan));
  const ceiling: StrategyPreset[] = marketplace
    ? [{ id: 'income-ceiling', label: 'Income under the premium-credit limit, budget as written', summary: `While on the marketplace, tax-deferred savings pay for spending only until income reaches ${DEFAULT_INCOME_CEILING.fplPct}% of the poverty level less $${DEFAULT_INCOME_CEILING.marginToday.toLocaleString('en-US')}; cash, taxable and tax-free savings pay the rest. A year whose income would be too low for the credit is lifted over the line where the credit starts by moving tax-deferred savings in December. Other years follow the tax order.`, strategy: { withdrawal: [{ id: 'income-ceiling', start: { kind: 'start' }, policy: { ...DEFAULT_INCOME_CEILING } }] } }]
    : [];
  return [
    { id: 'tax-order', label: 'Tax order, budget as written', summary: 'Cash, then taxable, then tax-deferred, then tax-free; spending follows the budget.', strategy: {} },
    { id: 'proportional', label: 'Proportional, budget as written', summary: 'Every savings account gives in proportion to its balance; spending follows the budget.', strategy: { withdrawal: [{ id: 'proportional', start: { kind: 'start' }, policy: { kind: 'proportional' } }] } },
    { id: 'bracket-12', label: 'Fill the 12% bracket, budget as written', summary: 'Each year tax-deferred savings pay for spending first, up to the top of the 12% federal bracket; then the tax order.', strategy: { withdrawal: [{ id: 'bracket-12', start: { kind: 'start' }, policy: { kind: 'bracket', bracketTopPct: 12 } }] } },
    { id: 'bracket-22', label: 'Fill the 22% bracket, budget as written', summary: 'Each year tax-deferred savings pay for spending first, up to the top of the 22% federal bracket; then the tax order.', strategy: { withdrawal: [{ id: 'bracket-22', start: { kind: 'start' }, policy: { kind: 'bracket', bracketTopPct: 22 } }] } },
    ...ceiling,
    { id: 'guardrails', label: 'Tax order, guardrails', summary: 'Optional spending is cut 10% after a year that draws savings down fast and raised 10% after one that does not, from retirement.', strategy: { spending: [{ id: 'guardrails', start: atRetirement, policy: DEFAULT_GUARDRAILS }] } },
    { id: 'proportional-guardrails', label: 'Proportional, guardrails', summary: 'Both: proportional withdrawals and guardrails on optional spending from retirement.', strategy: { withdrawal: [{ id: 'proportional', start: { kind: 'start' }, policy: { kind: 'proportional' } }], spending: [{ id: 'guardrails', start: atRetirement, policy: DEFAULT_GUARDRAILS }] } },
  ];
}

export interface StrategyResult {
  id: string;
  label: string;
  summary: string;
  strategy: Strategy;
  netWorth: DualFigure;
  spending: DualFigure;
  taxes: DualFigure;
  depletionYear: number | null;
  /** Years whose optional spending ran below the budget, and the lowest share it reached. */
  yearsCut: number;
  lowestOptionalPct: number;
  /** Share of Monte Carlo paths on which savings last. */
  successRatePct: number;
  checks: StrategyCheck[];
  /** Every deterministic check holds and the Monte Carlo share reaches the pass mark. */
  passes: boolean;
}

export interface StrategyComparison {
  passMarkPct: number;
  paths: number;
  /** The plan's own strategy first when it is not one of the presets, then the presets. */
  results: StrategyResult[];
  /** Id of the result matching the plan's current strategy. */
  currentId: string;
}

const same = (a: Strategy | undefined, b: Strategy): boolean => JSON.stringify(normal(a)) === JSON.stringify(normal(b));
function normal(s: Strategy | undefined): Strategy {
  const out: Strategy = {};
  if (s?.withdrawal?.length) out.withdrawal = s.withdrawal;
  if (s?.spending?.length) out.spending = s.spending;
  return out;
}

export function compareStrategies(
  plan: Plan,
  packs: Record<string, Pack>,
  o: { band: ForecastBand; startYear: number; paths: number; seed: number; passMarkPct?: number },
): StrategyComparison {
  const passMarkPct = o.passMarkPct ?? DEFAULT_PASS_MARK_PCT;
  const presets = strategyPresets(plan);
  let currentId = presets.find((p) => same(plan.strategy, p.strategy))?.id;
  const list: StrategyPreset[] = [...presets];
  if (!currentId) {
    currentId = 'yours';
    list.unshift({ id: 'yours', label: 'Your strategy', summary: 'The phases set in your plan.', strategy: plan.strategy ?? {} });
  }
  const results = list.map((p): StrategyResult => {
    const variant: Plan = { ...plan, strategy: p.strategy };
    const proj = runProjection(variant, packs, { band: o.band, startYear: o.startYear, lean: true });
    const figures = lifetimeFigures(proj);
    const mc = runMonteCarlo(variant, packs, { band: o.band, paths: o.paths, seed: o.seed, startYear: o.startYear });
    const checks = strategyChecks(variant, proj);
    checks.push({ slot: 'spending', phaseId: p.id, check: `Savings last on at least ${passMarkPct}% of market paths`, passed: mc.successRatePct >= passMarkPct, detail: mc.successRatePct >= passMarkPct ? '' : `Savings last on ${Math.round(mc.successRatePct)}% of paths` });
    const pcts = proj.years.map((y) => y.strategy?.optionalSpendingPct ?? 100);
    return {
      id: p.id,
      label: p.label,
      summary: p.summary,
      strategy: p.strategy,
      netWorth: figures.netWorth,
      spending: figures.spending,
      taxes: figures.taxes,
      depletionYear: proj.headline.depletionYear,
      yearsCut: pcts.filter((x) => x < 100).length,
      lowestOptionalPct: Math.min(100, ...pcts),
      successRatePct: mc.successRatePct,
      checks,
      passes: checks.every((c) => c.passed),
    };
  });
  return { passMarkPct, paths: o.paths, results, currentId };
}
