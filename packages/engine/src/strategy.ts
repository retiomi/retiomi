// Strategy slots and phases (Decisions 67 to 69): which policy runs in each slot in a given year, the guardrails
// spending state carried from year to year, and each policy's checks read from a finished projection. Pure: no
// clock, no network, no randomness. Absent phases are today's behaviour, unchanged to the cent.

import { monthAtAge } from './time.js';
import type { Id, Person, Plan, PhaseStart, SpendingPolicy, StrategyPhase, WithdrawalPolicy, YearMonth } from './model.js';
import { MAX_CLIMB_MARGIN_PCT } from './model.js';
import type { Projection, YearRow } from './output.js';

export const DEFAULT_WITHDRAWAL: WithdrawalPolicy = { kind: 'order' };
export const DEFAULT_SPENDING: SpendingPolicy = { kind: 'budget' };
/** A spend-down's guardrail defaults: cut when savings are 5% short, by the guardrails policy's step and to its lowest level. */
/** An income ceiling's defaults (Decision 88): just under the 400% cliff, by $2,000 in today's dollars. */
export const DEFAULT_INCOME_CEILING: Readonly<Extract<WithdrawalPolicy, { kind: 'incomeCeiling' }>> = { kind: 'incomeCeiling', fplPct: 400, marginToday: 2_000 };
export const DEFAULT_SPEND_DOWN_GUARDRAIL = { triggerPct: 5, cutPct: 10, maxCutPct: 30 } as const;
export const DEFAULT_GUARDRAILS: Extract<SpendingPolicy, { kind: 'guardrails' }> = {
  kind: 'guardrails',
  upperPct: 20,
  lowerPct: 20,
  cutPct: 10,
  raisePct: 10,
  maxCutPct: 30,
  maxRaisePct: 20,
};

/** The year a phase starts: a start in January begins that year, one later in a year begins the next (Decision 67).
 *  null when the start names a person the plan does not have. */
export function phaseStartYear(start: PhaseStart, people: readonly Person[], firstYear: number): number | null {
  const fromMonth = (ym: YearMonth): number => (ym.month <= 1 ? ym.year : ym.year + 1);
  switch (start.kind) {
    case 'start':
      return firstYear;
    case 'date':
      return fromMonth(start.at);
    case 'age': {
      const p = people.find((x) => x.id === start.personId);
      return p ? fromMonth(monthAtAge(p.birth, start.age)) : null;
    }
    case 'retirement': {
      const p = people.find((x) => x.id === start.personId);
      return p ? fromMonth(p.retirement) : null;
    }
  }
}

/** The December by which a spend-down policy reaches its floor: the year the person reaches the age (Decision 70);
 *  null when the plan does not have the person. */
export function targetYear(policy: Extract<SpendingPolicy, { kind: 'target' }>, people: readonly Person[]): number | null {
  const p = people.find((x) => x.id === policy.personId);
  return p ? p.birth.year + Math.round(policy.age) : null;
}

/**
 * The extra a spend-down year may spend (Decision 83), in the year's dollars: what savings hold above the present
 * value of the floor and of the draws the budget as written still needs up to the target year, spread as one amount
 * rising with general inflation over those years. Draws are taken mid-year and the floor is read at the end of the
 * target year, all discounted at the expected nominal return. Negative when savings cannot fund the budget and the
 * floor. `draws[0]` is this year's draw, `draws[n]` the draw n years on, the last one in the target year.
 */
export function spendDownExtra(savings: number, floorAtTarget: number, draws: readonly number[], returnPct: number, inflationPct: number): number {
  const { need, annuity } = spendDownNeed(floorAtTarget, draws, returnPct, inflationPct);
  return annuity > 0 ? (savings - need) / annuity : 0;
}

/** What savings must hold now to fund the draws and leave the floor (`need`, the present value at the expected
 *  return), and the present value of one dollar a year rising with inflation over the same years (`annuity`). */
export function spendDownNeed(floorAtTarget: number, draws: readonly number[], returnPct: number, inflationPct: number): { need: number; annuity: number } {
  const i = returnPct / 100;
  const g = inflationPct / 100;
  let pvDraws = 0;
  let annuity = 0;
  for (let n = 0; n < draws.length; n++) {
    const d = Math.pow(1 + i, n + 0.5);
    pvDraws += (draws[n] as number) / d;
    annuity += Math.pow(1 + g, n) / d;
  }
  const pvFloor = floorAtTarget / Math.pow(1 + i, draws.length);
  return { need: pvFloor + pvDraws, annuity };
}

/** The phase running in a year: the latest start at or before it, the later-listed winning a tie; null when none. */
export function phaseForYear<P>(phases: readonly StrategyPhase<P>[] | undefined, year: number, people: readonly Person[], firstYear: number): StrategyPhase<P> | null {
  let best: StrategyPhase<P> | null = null;
  let bestYear = -Infinity;
  for (const ph of phases ?? []) {
    const y = phaseStartYear(ph.start, people, firstYear);
    if (y === null || y > year) continue;
    if (y >= bestYear) {
      best = ph;
      bestYear = y;
    }
  }
  return best;
}

/** Guardrails state carried between years (a value: the caller keeps the returned one). */
export interface SpendingState {
  phaseId: Id | null;
  /** The withdrawal rate of the phase's first year that drew on savings; null until then. */
  initialRatePct: number | null;
  /** Percent applied to the optional budget lines this year (100 = as budgeted). */
  factorPct: number;
  /** Set when a year wanted a cut the floor did not allow. */
  hitFloor: boolean;
}

export function initialSpendingState(): SpendingState {
  return { phaseId: null, initialRatePct: null, factorPct: 100, hitFloor: false };
}

/** The state for the coming year when a phase starts: a new phase starts from the budget as written. */
export function enterSpendingPhase(state: SpendingState, phase: StrategyPhase<SpendingPolicy> | null): SpendingState {
  const id = phase?.id ?? null;
  if (id === state.phaseId) return state;
  return { phaseId: id, initialRatePct: null, factorPct: 100, hitFloor: false };
}

/** After a year: the guardrails decision for the next January, read from what savings had to cover that year
 *  (planDraw: spending, taxes and debt payments less income) against the year's opening savings. */
export function nextSpendingState(state: SpendingState, policy: SpendingPolicy, draw: number, liquidStart: number): SpendingState {
  if (policy.kind !== 'guardrails') return state;
  if (draw <= 0 || liquidStart <= 0) return state;
  const rate = (draw / liquidStart) * 100;
  if (state.initialRatePct === null) return { ...state, initialRatePct: rate };
  const floor = 100 - policy.maxCutPct;
  const ceiling = 100 + policy.maxRaisePct;
  if (rate > state.initialRatePct * (1 + policy.upperPct / 100)) {
    const want = state.factorPct * (1 - policy.cutPct / 100);
    return { ...state, factorPct: Math.max(floor, want), hitFloor: state.hitFloor || want < floor };
  }
  if (rate < state.initialRatePct * (1 - policy.lowerPct / 100)) {
    return { ...state, factorPct: Math.min(ceiling, state.factorPct * (1 + policy.raisePct / 100)) };
  }
  return state;
}

export function policyLabel(p: WithdrawalPolicy | SpendingPolicy): string {
  switch (p.kind) {
    case 'order':
      return 'Tax order';
    case 'proportional':
      return 'Proportional';
    case 'bracket':
      return `Fill the ${p.bracketTopPct}% bracket`;
    case 'incomeCeiling':
      return `Income under ${p.fplPct}% of the poverty level on the marketplace`;
    case 'budget':
      return 'Budget as written';
    case 'guardrails':
      return 'Guardrails';
    case 'target':
      return p.guardrail ? `Spend down by age ${p.age}, with guardrails` : `Spend down by age ${p.age}`;
  }
}

export interface StrategyCheck {
  slot: 'withdrawal' | 'spending';
  phaseId: Id;
  /** What the policy needs or promises, in plain words. */
  check: string;
  passed: boolean;
  /** Why it failed, in plain words; empty when it passed. */
  detail: string;
}

/** Each phase's declared checks (Decision 69), read on a finished projection. A failing strategy is shown failing. */
export function strategyChecks(plan: Plan, projection: Projection): StrategyCheck[] {
  const out: StrategyCheck[] = [];
  const s = plan.strategy;
  if (!s) return out;
  const nonCash = plan.accounts.filter((a) => a.taxTreatment !== 'cash').length;
  for (const ph of s.withdrawal ?? []) {
    if (ph.policy.kind === 'bracket') {
      const deferred = plan.accounts.some((a) => a.taxTreatment === 'taxDeferred');
      out.push({ slot: 'withdrawal', phaseId: ph.id, check: 'Needs a tax-deferred account to draw from', passed: deferred, detail: deferred ? '' : 'The plan has none; the tax order runs instead' });
      const rows = projection.years.filter((y) => y.strategy?.withdrawalPhaseId === ph.id && y.strategy.bracket);
      const unsettled = rows.filter((y) => !y.strategy!.bracket!.settled).map((y) => y.year);
      out.push({ slot: 'withdrawal', phaseId: ph.id, check: `Each year's tax-deferred draw is settled at or under the top of the ${ph.policy.bracketTopPct}% bracket`, passed: unsettled.length === 0, detail: unsettled.length ? `Not settled in ${unsettled.length} ${unsettled.length === 1 ? 'year' : 'years'}, first ${unsettled[0]}; those years used the closest try` : '' });
    }
    if (ph.policy.kind === 'incomeCeiling') out.push(...ceilingChecks(projection, ph.id));
    if (ph.policy.kind === 'proportional')
      out.push({ slot: 'withdrawal', phaseId: ph.id, check: 'Needs two or more savings accounts other than cash to spread withdrawals across', passed: nonCash >= 2, detail: nonCash >= 2 ? '' : `The plan has ${nonCash}; proportional is the same as the tax order` });
  }
  for (const ph of s.spending ?? []) {
    if (ph.policy.kind === 'target') {
      out.push(...targetChecks(plan, projection, ph as StrategyPhase<Extract<SpendingPolicy, { kind: 'target' }>>));
      continue;
    }
    if (ph.policy.kind !== 'guardrails') continue;
    const rows = projection.years.filter((y) => y.strategy?.spendingPhaseId === ph.id);
    const floorYears = rows.filter((y) => y.strategy?.hitFloor).map((y) => y.year);
    out.push({ slot: 'spending', phaseId: ph.id, check: `Optional spending is never cut below ${100 - ph.policy.maxCutPct}% of the budget`, passed: floorYears.length === 0, detail: floorYears.length ? `The floor was reached in ${floorYears[0]} and savings kept falling faster than the guardrail allows` : '' });
    const depleted = projection.headline.depletionYear;
    out.push({ slot: 'spending', phaseId: ph.id, check: 'Savings last the whole plan', passed: depleted === null, detail: depleted === null ? '' : `Savings run out in ${depleted}` });
  }
  return out;
}

/** One sentence for each reason the climb did not lift a year (Decision 107), in the order they are said. */
const CLIMB_REASON_WORDS: [NonNullable<NonNullable<NonNullable<YearRow['strategy']>['incomeCeiling']>['climb']>['reason'], string][] = [
  ['notEnoughSavings', 'The tax-deferred savings left were not enough to win the credit'],
  ['overCeiling', 'The credit could only be won with income over the ceiling'],
  ['notSettled', 'The year did not settle with the credit in the trials allowed'],
  ['targetOverCeiling', 'The ceiling is set under the line plus its margin'],
];

/** An income ceiling's checks (Decisions 88 and 92): marketplace years to hold it in, each one held, none over the
 *  credit threshold, none under the line where the credit starts. */
function ceilingChecks(projection: Projection, phaseId: Id): StrategyCheck[] {
  const rows = projection.years.filter((y) => y.strategy?.withdrawalPhaseId === phaseId && y.strategy.incomeCeiling);
  const out: StrategyCheck[] = [];
  out.push({ slot: 'withdrawal', phaseId, check: 'Needs years on the marketplace while it runs', passed: rows.length > 0, detail: rows.length ? '' : 'Nobody buys marketplace cover in those years; the tax order runs instead' });
  if (rows.length === 0) return out;
  const unheld = rows.filter((y) => !y.strategy!.incomeCeiling!.held).map((y) => y.year);
  out.push({
    slot: 'withdrawal',
    phaseId,
    check: 'Income stays at or under the ceiling in every marketplace year',
    passed: unheld.length === 0,
    detail: unheld.length ? `Not possible in ${unheld.length} ${unheld.length === 1 ? 'year' : 'years'}, first ${unheld[0]}: other income or conversions are already over it, or only tax-deferred savings are left` : '',
  });
  const over = rows.filter((y) => y.magi > y.strategy!.incomeCeiling!.threshold);
  const first = over[0];
  out.push({
    slot: 'withdrawal',
    phaseId,
    check: 'Income stays under the level where the premium credit is lost',
    passed: !first,
    // no dollar figure in words: the assistant repeats a check's detail, and every amount it states must be a token
    detail: first ? `Over in ${over.length} ${over.length === 1 ? 'year' : 'years'}, first ${first.year}; the credit is lost in those years` : '',
  });
  // Decision 92: a year under the line where the credit starts, or priced as Medicaid, is not a year on the credit
  // read against the income the committed year ended with
  const held = new Map(rows.map((y) => [y.year, y.magi]));
  const under = [...new Set(projection.healthcare.filter((h) => held.has(h.year) && h.cliff && (h.medicaid === true || (h.cliff.floorIncome !== undefined && (held.get(h.year) as number) < h.cliff.floorIncome))).map((h) => h.year))].sort((a, b) => a - b);
  // Decision 107: what the climb did, counted from the trace, so an unsettled year that ends over the line with no
  // credit is named too. No dollar figure in words.
  const climbs = rows.filter((y) => y.strategy!.incomeCeiling!.climb);
  const lifted = climbs.filter((y) => y.strategy!.incomeCeiling!.climb!.reached).map((y) => y.year);
  const notLifted = climbs.filter((y) => !y.strategy!.incomeCeiling!.climb!.reached);
  const count = (n: number): string => `${n} ${n === 1 ? 'year' : 'years'}`;
  const parts: string[] = [];
  if (lifted.length) parts.push(`Lifted over the line in ${count(lifted.length)}, first ${lifted[0]}`);
  if (under.length) parts.push(`Under in ${count(under.length)}, first ${under[0]}; there is no credit in those years`);
  if (notLifted.length) {
    parts.push(`Not lifted in ${count(notLifted.length)}, first ${notLifted[0]!.year}`);
    const reasons = new Set(notLifted.map((y) => y.strategy!.incomeCeiling!.climb!.reason));
    for (const [reason, words] of CLIMB_REASON_WORDS) if (reasons.has(reason)) parts.push(words);
  }
  out.push({
    slot: 'withdrawal',
    phaseId,
    check: 'Income stays over the line where the premium credit starts or Medicaid ends',
    passed: under.length === 0,
    detail: parts.join('. '),
  });
  return out;
}

/** Dollars (today's) either side of the floor that count as reaching it, at least; or 1% of the floor when larger. */
export const SPEND_DOWN_TOLERANCE_TODAY = 2_000;

function targetChecks(plan: Plan, projection: Projection, ph: StrategyPhase<Extract<SpendingPolicy, { kind: 'target' }>>): StrategyCheck[] {
  const out: StrategyCheck[] = [];
  const pol = ph.policy;
  const people = plan.household.people;
  const person = people.find((x) => x.id === pol.personId);
  const optional = plan.budget.some((l) => !l.essential);
  out.push({ slot: 'spending', phaseId: ph.id, check: 'Needs an optional budget line to raise', passed: optional, detail: optional ? '' : 'Every budget line is essential; the budget runs as written' });
  const T = targetYear(pol, people);
  const first = projection.years[0]?.year ?? 0;
  const last = projection.years[projection.years.length - 1]?.year ?? 0;
  const startY = phaseStartYear(ph.start, people, first);
  const inPlan = T !== null && startY !== null && T >= Math.max(startY, first) && T <= last;
  const who = person ? person.label : 'someone not in the plan';
  out.push({ slot: 'spending', phaseId: ph.id, check: `The target, ${who}'s age ${pol.age}, falls inside the plan after the phase starts`, passed: inPlan, detail: inPlan ? '' : T === null ? 'The person is not in the plan' : T > last ? `${T} is after the plan ends in ${last}` : `${T} is before the phase starts` });
  if (!inPlan || T === null) return out;
  const row = projection.years.find((y) => y.year === T)!;
  const at = row.liquidEnd / row.deflator;
  const tol = Math.max(SPEND_DOWN_TOLERANCE_TODAY, pol.floorToday * 0.01);
  const near = Math.abs(at - pol.floorToday) <= tol;
  const round = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`;
  out.push({
    slot: 'spending',
    phaseId: ph.id,
    check: `Savings are at the floor of ${round(pol.floorToday)} (today's dollars) at the end of ${T}`,
    passed: near,
    detail: near ? '' : at < pol.floorToday ? `They are ${round(at)}: the budget as written already draws savings below the floor` : `They are ${round(at)}`,
  });
  if (pol.guardrail) {
    const floorYears = projection.years.filter((y) => y.strategy?.spendingPhaseId === ph.id && y.strategy.hitFloor).map((y) => y.year);
    out.push({ slot: 'spending', phaseId: ph.id, check: `Optional spending is never cut below ${100 - pol.guardrail.maxCutPct}% of the budget`, passed: floorYears.length === 0, detail: floorYears.length ? `The lowest level was reached in ${floorYears[0]} and savings were still short of the budget and the floor` : '' });
  }
  const dep = projection.headline.depletionYear;
  // reaching a floor of zero in the target year is the policy doing its job, so only an earlier year counts
  const before = dep !== null && dep < T;
  out.push({ slot: 'spending', phaseId: ph.id, check: 'Savings last until then', passed: !before, detail: before ? `Savings run out in ${dep}` : '' });
  return out;
}

/** Brackets a bracket fill may name: every national rate with a top (the highest has none). */
export const BRACKET_FILL_RATES = [10, 12, 22, 24, 32, 35] as const;

/** One thing wrong with a strategy, at its place in the timeline, in plain words. */
export interface StrategyProblem {
  slot: 'withdrawal' | 'spending';
  /** Index of the phase in its slot. */
  index: number;
  /** The field at fault, relative to the phase ("start.age", "policy.floorToday"), or "" for the phase as a whole. */
  field: string;
  message: string;
}

const KEYS = {
  phase: ['id', 'start', 'policy'],
  start: { start: ['kind'], date: ['kind', 'at'], age: ['kind', 'personId', 'age'], retirement: ['kind', 'personId'] },
  withdrawal: { order: ['kind'], proportional: ['kind'], bracket: ['kind', 'bracketTopPct'], incomeCeiling: ['kind', 'fplPct', 'marginToday', 'climb', 'climbMarginPct'] },
  spending: {
    budget: ['kind'],
    guardrails: ['kind', 'upperPct', 'lowerPct', 'cutPct', 'raisePct', 'maxCutPct', 'maxRaisePct'],
    target: ['kind', 'personId', 'age', 'floorToday', 'guardrail'],
  },
  guardrail: ['triggerPct', 'cutPct', 'maxCutPct'],
} as const;

/**
 * A strategy edited by hand or proposed by the assistant, checked before it reaches the plan: a closed shape, known
 * policies, starts that name people the plan has, and every number inside the range its policy can use. Empty
 * when it is sound. Distinct from strategyChecks, which read a finished projection.
 */
export function strategyProblems(strategy: unknown, plan: Plan): StrategyProblem[] {
  const out: StrategyProblem[] = [];
  if (strategy === undefined) return out;
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!obj(strategy)) return [{ slot: 'withdrawal', index: -1, field: '', message: 'A strategy is a withdrawal and a spending timeline' }];
  for (const k of Object.keys(strategy)) if (k !== 'withdrawal' && k !== 'spending') out.push({ slot: 'withdrawal', index: -1, field: k, message: `Unknown part "${k}"` });
  const people = new Set(plan.household.people.map((p) => p.id));
  const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  for (const slot of ['withdrawal', 'spending'] as const) {
    const phases = strategy[slot];
    if (phases === undefined) continue;
    if (!Array.isArray(phases)) {
      out.push({ slot, index: -1, field: '', message: 'Must be a list of phases' });
      continue;
    }
    const ids = new Set<string>();
    phases.forEach((ph: unknown, index) => {
      const bad = (field: string, message: string) => out.push({ slot, index, field, message });
      const closed = (v: Record<string, unknown>, allowed: readonly string[], at: string) => {
        for (const k of Object.keys(v)) if (!allowed.includes(k)) bad(at ? `${at}.${k}` : k, `Unknown field "${k}"`);
      };
      if (!obj(ph)) return bad('', 'A phase has an id, a start and a policy');
      closed(ph, KEYS.phase, '');
      if (typeof ph['id'] !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(ph['id'])) bad('id', 'Needs an id of letters, digits, - or _');
      else if (ids.has(ph['id'])) bad('id', `The id "${ph['id']}" is used twice`);
      else ids.add(ph['id']);
      const st = ph['start'];
      if (!obj(st) || !(typeof st['kind'] === 'string' && st['kind'] in KEYS.start)) bad('start', 'Starts from the start, a date, an age or a retirement');
      else {
        const kind = st['kind'] as keyof typeof KEYS.start;
        closed(st, KEYS.start[kind], 'start');
        if (kind === 'date') {
          const at = st['at'];
          if (!obj(at) || !num(at['year'], 1900, 2200) || !Number.isInteger(at['year']) || !num(at['month'], 1, 12) || !Number.isInteger(at['month'])) bad('start.at', 'Needs a year and a month');
        }
        if (kind === 'age' || kind === 'retirement') {
          if (typeof st['personId'] !== 'string' || !people.has(st['personId'])) bad('start.personId', 'Names someone the plan does not have');
        }
        if (kind === 'age' && !num(st['age'], 0, 120)) bad('start.age', 'Needs an age from 0 to 120');
      }
      const pol = ph['policy'];
      const kinds = slot === 'withdrawal' ? KEYS.withdrawal : KEYS.spending;
      if (!obj(pol) || !(typeof pol['kind'] === 'string' && pol['kind'] in kinds)) return bad('policy', slot === 'withdrawal' ? 'Withdrawals follow the tax order, proportional, a bracket fill or an income ceiling' : 'Spending follows the budget, guardrails or a spend-down');
      const kind = pol['kind'] as string;
      closed(pol, (kinds as Record<string, readonly string[]>)[kind]!, 'policy');
      if (kind === 'bracket' && !(BRACKET_FILL_RATES as readonly number[]).includes(pol['bracketTopPct'] as number)) bad('policy.bracketTopPct', `Names a bracket: ${BRACKET_FILL_RATES.join(', ')}%`);
      if (kind === 'incomeCeiling') {
        if (!num(pol['fplPct'], 100, 1000)) bad('policy.fplPct', 'The ceiling is from 100% to 1000% of the poverty level');
        if (!num(pol['marginToday'], 0, 100_000)) bad('policy.marginToday', 'The safety margin is from $0 to $100,000');
        // Decision 107: both optional; a ceiling under the line plus its margin is allowed, and its years are not climbed
        if (pol['climb'] !== undefined && typeof pol['climb'] !== 'boolean') bad('policy.climb', 'Lifting income over the line where the credit starts is on or off');
        if (pol['climbMarginPct'] !== undefined && !num(pol['climbMarginPct'], 0, MAX_CLIMB_MARGIN_PCT)) bad('policy.climbMarginPct', `The margin over the line is from 0% to ${MAX_CLIMB_MARGIN_PCT}% of it`);
      }
      if (kind === 'guardrails') {
        const ranges: [string, number, number, string][] = [
          ['upperPct', 1, 100, 'The rate rise that cuts spending'],
          ['lowerPct', 1, 100, 'The rate fall that raises spending'],
          ['cutPct', 1, 50, 'A cut'],
          ['raisePct', 1, 50, 'A raise'],
          ['maxCutPct', 0, 90, 'The deepest cut'],
          ['maxRaisePct', 0, 200, 'The largest raise'],
        ];
        for (const [k, lo, hi, what] of ranges) if (!num(pol[k], lo, hi)) bad(`policy.${k}`, `${what} is from ${lo}% to ${hi}%`);
      }
      if (kind === 'target') {
        if (typeof pol['personId'] !== 'string' || !people.has(pol['personId'])) bad('policy.personId', 'Names someone the plan does not have');
        if (!num(pol['age'], 50, 110) || !Number.isInteger(pol['age'])) bad('policy.age', 'Needs a whole age from 50 to 110');
        if (!num(pol['floorToday'], 0, 1e10)) bad('policy.floorToday', 'What to leave is $0 or more');
        const g = pol['guardrail'];
        if (g !== undefined) {
          if (!obj(g)) bad('policy.guardrail', 'A guardrail has a trigger, a cut and a deepest cut');
          else {
            closed(g, KEYS.guardrail, 'policy.guardrail');
            if (!num(g['triggerPct'], 0, 50)) bad('policy.guardrail.triggerPct', 'How short savings may fall is from 0% to 50%');
            if (!num(g['cutPct'], 1, 50)) bad('policy.guardrail.cutPct', 'A cut is from 1% to 50%');
            if (!num(g['maxCutPct'], 0, 90)) bad('policy.guardrail.maxCutPct', 'The deepest cut is from 0% to 90%');
          }
        }
      }
    });
  }
  return out;
}
