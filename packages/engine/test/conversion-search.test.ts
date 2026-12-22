// Criteria 62 and 63 (Decision 103): the conversion search. The household is the conversion-window contract household
// changed so its window is long enough (stop work at the end of 2029, claim at 70, no typed conversions), plus small
// variants of it with a three-year window for the checks that price every candidate by hand.

import { beforeAll, describe, expect, it } from 'vitest';
import { createResolver, type HealthcareFile } from '@planner/packs';
import {
  boundedFederalBrackets,
  contractHousehold,
  conversionOutcomeOf,
  conversionSearchSteps,
  fillToBracket,
  percentile,
  runMonteCarloDetailed,
  runProjection,
  searchConversions,
  usPlan,
  type ConversionLimit,
  type ConversionSearch,
  type ConversionSearchOption,
  type Plan,
  type Projection,
  type Transfer,
} from '../src/index.js';
import { shippedPacks } from './fixtures/shipped.js';
import { withTypedCare } from './fixtures/household.js';
import { ciMs } from '../../../test/ci-scale.js';

const packs = shippedPacks('2026-11-12');
const START = 2026;
const LIMITS: ConversionLimit[] = ['none', 'medicare', 'marketplace'];

// Issue 146: a vitest worker's 60 s timer for each update it sends fires on the worker's own event loop, before a reply
// already waiting is read, so a test that computes for a minute without yielding fails the run under load. The searches
// here step the search's generator and yield between steps, as the app's worker handler does.
let longestStretchMs = 0;
// the clock restarts inside the yield's own callback, so a helper that stopped yielding stops restarting it too
let since = 0;
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(() => { since = performance.now(); resolve(); }));
async function searchYielding(plan: Plan, options: Parameters<typeof searchConversions>[2]): Promise<ConversionSearch> {
  const steps = conversionSearchSteps(plan, packs, options);
  since = performance.now();
  for (;;) {
    const step = steps.next();
    longestStretchMs = Math.max(longestStretchMs, performance.now() - since);
    if (step.done) return step.value;
    await tick();
  }
}

/** The contract household, stopping work at the end of `stop`, claiming at `claim`, with no typed conversions. */
function household(stop: number, claim: number): Plan {
  const p = withTypedCare(contractHousehold('conversion-window') as Plan);
  p.household.people = p.household.people.map((x) => ({ ...x, retirement: { year: stop, month: 12 } }));
  p.income = p.income.map((i) => ({ ...i, to: { year: stop, month: 12 } }));
  p.accounts = p.accounts.map((a) => ({ ...a, contributions: a.contributions.map((c) => ({ ...c, to: { year: stop, month: 12 } })) }));
  usPlan(p).benefits = usPlan(p).benefits.map((b) => ({ ...b, claimAge: claim }));
  p.transfers = [];
  return p;
}
/** Window 2030-2040 (11 years): the first 10 are searched. */
const tenYear = (): Plan => household(2029, 70);
/** Window 2026-2040 (15 years). */
const fifteenYear = (): Plan => household(2025, 70);
/** Window 2030-2032 (benefits from 62), with 100 Monte Carlo paths so its searches are quick. */
function threeYear(): Plan {
  const p = household(2029, 62);
  p.assumptions = { ...p.assumptions, monteCarloPaths: 100 };
  return p;
}

const project = (plan: Plan, transfers: Transfer[], band = plan.assumptions.forecastMode, lean = true): Projection =>
  runProjection({ ...plan, transfers }, packs, { band, startYear: START, lean });
const scheduleKey = (ts: Transfer[]) => ts.map((t) => `${t.when.year}:${t.fromAccountId}:${t.amount.toFixed(2)}`).join('|');
const gridIndex = (r: ConversionSearch, o: ConversionSearchOption): number => {
  const b = r.brackets.indexOf(o.bracketTopPct);
  let i = 0;
  for (let bi = 0; bi < r.brackets.length; bi++)
    for (let s = r.searchedFromYear; s <= r.searchedToYear; s++)
      for (let e = s; e <= r.searchedToYear; e++)
        for (const l of LIMITS) {
          if (bi === b && s === o.fromYear && e === o.toYear && l === o.limit) return i;
          i++;
        }
  throw new Error('not in the grid');
};

/** The Medicare limit's line by hand from the pack: the first surcharge threshold, indexed, less $2,000 deflated. */
function medicareLine(plan: Plan, row: Projection['years'][number]): number {
  const med = createResolver(packs).resolve<NonNullable<HealthcareFile['medicare']>>(plan.household.homeLocationId, 'healthcare.medicare')!.value;
  const f = row.filingStatus === 'marriedJoint' ? 'marriedJoint' : 'single';
  const rows = med.irmaa.filter((b) => b.year <= row.year && b.filing === f);
  const ty = Math.max(...rows.map((b) => b.year));
  const first = Math.min(...rows.filter((b) => b.year === ty && b.magiUpTo !== null).map((b) => b.magiUpTo as number));
  // the row's deflator is general inflation compounded from the start year, the index the table is carried by
  return first * (row.deflator / deflatorAt(plan, ty)) - 2_000 * row.deflator;
}
const deflators = new Map<string, Map<number, number>>();
function deflatorAt(plan: Plan, year: number): number {
  let m = deflators.get(plan.id + plan.assumptions.forecastMode);
  if (!m) {
    m = new Map(project(plan, []).years.map((y) => [y.year, y.deflator]));
    deflators.set(plan.id + plan.assumptions.forecastMode, m);
  }
  if (year < START) {
    // before the start year the index runs backwards at the same rate
    const r = (m.get(START + 1) as number) / (m.get(START) as number);
    return (m.get(START) as number) / Math.pow(r, START - year);
  }
  return m.get(year) as number;
}

describe('conversion search on a 10-year window (criterion 62)', () => {
  let plan: Plan;
  let r: ConversionSearch;
  beforeAll(async () => {
    plan = tenYear();
    r = await searchYielding(plan, { goal: 'estate', startYear: START });
  }, ciMs(120_000));

  it('(a) tries every bracket x start-and-end pair x limit, and every one is priced, left out or merged', () => {
    expect(r.window.toYear - r.window.fromYear + 1).toBeGreaterThanOrEqual(10);
    expect(r.searchedToYear - r.searchedFromYear + 1).toBe(10);
    expect(r.brackets).toEqual(boundedFederalBrackets(plan, packs, r.searchedFromYear));
    expect(r.counts.tried).toBe(r.brackets.length * 55 * 3);
    expect(r.counts.tried).toBe(r.counts.priced + r.counts.leftOut + r.counts.merged);
    expect(r.options).toHaveLength(5);
  });

  it('(b) every option figure equals a full projection of the plan with exactly its schedule', () => {
    for (const o of r.options) {
      const p = project(plan, o.generatedTransfers, plan.assumptions.forecastMode, false);
      expect(o.outcome).toEqual(conversionOutcomeOf(p));
      expect(o.estateAfterTax.today).toBe(p.headline.estateAfterTaxToday);
      expect(o.estateAfterTax.future).toBe(p.headline.estateAfterTaxFuture);
      expect(o.estateAfterTax.changeToday).toBeCloseTo(p.headline.estateAfterTaxToday - r.baseline.estateAfterTax.today, 6);
      expect(o.lifetimeTaxes.today).toBe(o.outcome.lifetimeTaxesToday);
      expect(o.lifetimeSurcharges.today).toBe(o.outcome.lifetimeSurchargesToday);
      expect(o.totalConverted.future).toBeCloseTo(o.conversions.reduce((s, c) => s + c.amount, 0), 6);
      expect(o.conversions).toEqual(o.generatedTransfers.map((t) => ({ year: t.when.year, fromAccountId: t.fromAccountId, amount: t.amount })));
      for (const t of o.generatedTransfers) expect(t.generatedBy).toEqual(o.limit === 'none' ? { helper: 'fill-to-bracket', bracketTopPct: o.bracketTopPct } : { helper: 'fill-to-bracket', bracketTopPct: o.bracketTopPct, limit: o.limit });
      expect(o.sentence).toMatch(new RegExp(`^Fills the ${o.bracketTopPct}% bracket (from ${o.fromYear} to ${o.toYear}|in ${o.fromYear})`));
      expect(o.sentence).not.toMatch(/best|recommended|optimal/i);
    }
  });

  it('(c) options are in the goal order: estate in whole dollars, then total converted, then grid order; equal schedules are one', () => {
    const os = r.options;
    for (let i = 1; i < os.length; i++) {
      const a = os[i - 1]!;
      const b = os[i]!;
      expect(a.goalToday).toBe(Math.round(a.estateAfterTax.today));
      if (a.goalToday !== b.goalToday) expect(a.goalToday).toBeGreaterThan(b.goalToday);
      else if (Math.round(a.totalConverted.today) !== Math.round(b.totalConverted.today)) expect(Math.round(a.totalConverted.today)).toBeLessThan(Math.round(b.totalConverted.today));
      else expect(gridIndex(r, a)).toBeLessThan(gridIndex(r, b));
    }
    expect(new Set(os.map((o) => scheduleKey(o.generatedTransfers))).size).toBe(os.length);
    expect(r.counts.merged).toBeGreaterThan(0);
  });

  it('(g) the baseline is the plan without helper conversions', () => {
    expect(r.baseline.outcome).toEqual(conversionOutcomeOf(project(plan, [])));
    expect(r.baseline.estateAfterTax.changeToday).toBe(0);
  });

  it('criterion 63: the first three options and the baseline carry Monte Carlo figures equal to a run of that schedule', async () => {
    const paths = Math.min(plan.assumptions.monteCarloPaths, 1_000);
    const check = (transfers: Transfer[], mc: ConversionSearchOption['monteCarlo']) => {
      const d = runMonteCarloDetailed({ ...plan, transfers }, packs, { band: plan.assumptions.forecastMode, paths, seed: plan.assumptions.monteCarloSeed, startYear: START });
      const sorted = d.estateAfterTaxToday.slice().sort();
      expect(mc).toEqual({ paths, seed: plan.assumptions.monteCarloSeed, successRatePct: d.result.successRatePct, estateAfterTaxP10Today: percentile(sorted, 10), estateAfterTaxP90Today: percentile(sorted, 90) });
    };
    expect(plan.assumptions.monteCarloPaths).toBe(1_000);
    check([], r.baseline.monteCarlo);
    for (const o of r.options.slice(0, 3)) {
      await tick();
      check(o.generatedTransfers, o.monteCarlo);
    }
    for (const o of r.options.slice(3)) expect(o.monteCarlo).toBeUndefined();
  }, ciMs(120_000));
});

describe('conversion search on a 15-year window (criteria 62(i) and 63)', () => {
  it('(i) finishes within 30 seconds with Monte Carlo, tries start years in the first 10 only, and runs Monte Carlo at 1,000 paths for a plan set to 10,000', async () => {
    const plan = fifteenYear();
    plan.assumptions = { ...plan.assumptions, monteCarloPaths: 10_000 };
    const t0 = performance.now();
    const r = await searchYielding(plan, { goal: 'taxes', startYear: START });
    const ms = performance.now() - t0;
    console.log(`conversion search, ${r.window.toYear - r.window.fromYear + 1}-year window: ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(ciMs(30_000));
    expect(r.window.toYear - r.window.fromYear + 1).toBe(15);
    expect([r.searchedFromYear, r.searchedToYear]).toEqual([r.window.fromYear, r.window.fromYear + 9]);
    for (const o of r.options) expect(o.toYear).toBeLessThanOrEqual(r.searchedToYear);
    expect(r.counts.tried).toBe(r.brackets.length * 55 * 3);
    for (const o of r.options.slice(0, 3)) expect(o.monteCarlo?.paths).toBe(1_000);
    expect(r.baseline.monteCarlo?.paths).toBe(1_000);
    // lowest lifetime taxes plus surcharges first
    for (let i = 1; i < r.options.length; i++) expect(r.options[i - 1]!.goalToday).toBeLessThanOrEqual(r.options[i]!.goalToday);
    expect(r.options[0]!.goalToday).toBe(Math.round(r.options[0]!.outcome.lifetimeTaxesToday + r.options[0]!.outcome.lifetimeSurchargesToday));
  }, ciMs(120_000));
});

describe('conversion search on a three-year window', () => {
  it('(d) pricing every candidate by brute force finds none better on either goal than the first option', async () => {
    const plan = threeYear();
    const base = project(plan, []);
    const w = base.conversions.window!;
    expect([w.fromYear, w.toYear]).toEqual([2030, 2032]);
    const brackets = boundedFederalBrackets(plan, packs, w.fromYear);
    const all: { estate: number; taxes: number; converted: number }[] = [];
    for (const b of brackets)
      for (let s = w.fromYear; s <= w.toYear; s++)
        for (let e = s; e <= w.toYear; e++)
          for (const limit of LIMITS) {
            const card = fillToBracket(plan, packs, { fromYear: s, toYear: e, bracketTopPct: b, band: 'expected', startYear: START, limit });
            if (card.generatedTransfers.length === 0) continue;
            const p = project(plan, card.generatedTransfers);
            const d = p.headline.depletionYear;
            if (d !== null && (base.headline.depletionYear === null || d < base.headline.depletionYear)) continue;
            const o = conversionOutcomeOf(p);
            all.push({ estate: Math.round(o.estateAfterTaxToday), taxes: Math.round(o.lifetimeTaxesToday + o.lifetimeSurchargesToday), converted: Math.round(o.totalConvertedToday) });
          }
    expect(all.length).toBeGreaterThan(10);
    const estate = await searchYielding(plan, { goal: 'estate', startYear: START });
    const taxes = await searchYielding(plan, { goal: 'taxes', startYear: START });
    expect(estate.options[0]!.goalToday).toBe(Math.max(...all.map((a) => a.estate)));
    expect(taxes.options[0]!.goalToday).toBe(Math.min(...all.map((a) => a.taxes)));
    expect(estate.counts.tried).toBe(brackets.length * 6 * 3);
  }, ciMs(120_000));

  it('criterion 63: two searches on the same plan return the same figures, one stepped with yields and one not (issue 146)', async () => {
    const plan = threeYear();
    const a = searchConversions(plan, packs, { goal: 'estate', startYear: START });
    const b = await searchYielding(plan, { goal: 'estate', startYear: START });
    expect(b).toEqual(a);
    expect(a.baseline.monteCarlo?.paths).toBe(100);
  }, ciMs(60_000));

  it('(g) a typed conversion stays in every candidate, and helper-made conversions on the plan are not', async () => {
    const plan = threeYear();
    const typed: Transfer = { id: 'typed-2031', kind: 'conversion', fromAccountId: 'ira-2', toAccountId: 'roth-1', amount: 20_000, when: { year: 2031, month: 1 } };
    const old: Transfer = { id: 'old-2030', kind: 'conversion', fromAccountId: 'ira-1', toAccountId: 'roth-1', amount: 90_000, when: { year: 2030, month: 1 }, generatedBy: { helper: 'fill-to-bracket', bracketTopPct: 24 } };
    plan.transfers = [typed, old];
    const r = await searchYielding(plan, { goal: 'estate', startYear: START });
    expect(r.baseline.outcome).toEqual(conversionOutcomeOf(project(plan, [typed])));
    for (const o of r.options) {
      expect(o.generatedTransfers.some((t) => t.id === 'old-2030' || t.id === 'typed-2031')).toBe(false);
      expect(o.outcome).toEqual(conversionOutcomeOf(project(plan, [typed, ...o.generatedTransfers])));
    }
  }, ciMs(60_000));

  it('(k) on a plan set to the pessimistic band every figure equals a projection on that band', async () => {
    const plan = threeYear();
    plan.assumptions = { ...plan.assumptions, forecastMode: 'pessimistic' };
    const r = await searchYielding(plan, { goal: 'estate', startYear: START });
    expect(r.band).toBe('pessimistic');
    expect(r.baseline.outcome).toEqual(conversionOutcomeOf(project(plan, [], 'pessimistic')));
    expect(r.baseline.outcome).not.toEqual(conversionOutcomeOf(project(plan, [], 'expected')));
    for (const o of r.options) expect(o.outcome).toEqual(conversionOutcomeOf(project(plan, o.generatedTransfers, 'pessimistic')));
  }, ciMs(60_000));

  it('(j) with two tax-deferred accounts an option drawing on both carries each account, and applying it writes exactly those', async () => {
    const plan = threeYear();
    plan.accounts = plan.accounts.map((a) => (a.id === 'ira-1' ? { ...a, balance: 60_000, contributions: [] } : a.id === 'ira-2' ? { ...a, balance: 150_000 } : a));
    const r = await searchYielding(plan, { goal: 'estate', startYear: START });
    const both = r.options.find((o) => new Set(o.conversions.map((c) => c.fromAccountId)).size === 2);
    expect(both).toBeDefined();
    const p = project(plan, both!.generatedTransfers);
    for (const c of both!.conversions) {
      const t = both!.generatedTransfers.find((x) => x.when.year === c.year && x.fromAccountId === c.fromAccountId)!;
      expect(t.amount).toBe(c.amount);
    }
    const byYear = new Map<number, number>();
    for (const c of both!.conversions) byYear.set(c.year, (byYear.get(c.year) ?? 0) + c.amount);
    for (const [year, amount] of byYear) expect(p.years.find((y) => y.year === year)!.taxes.recognised.conversions).toBeCloseTo(amount, 6);
  }, ciMs(60_000));

  it('(f) a candidate that runs out earlier than the baseline is left out; when the baseline already runs out, those running out no earlier are priced', async () => {
    const short = threeYear();
    short.budget = short.budget.map((b) => ({ ...b, amount: b.amount * 1.6 }));
    const base = project(short, []);
    expect(base.headline.depletionYear).not.toBeNull();
    const r = await searchYielding(short, { goal: 'estate', startYear: START });
    expect(r.counts.leftOut).toBeGreaterThan(0);
    expect(r.leftOutReasons[0]!.reason).toMatch(/runs out of money earlier/);
    expect(r.counts.priced).toBeGreaterThan(0);
    for (const o of r.options) expect(o.outcome.depletionYear).toBeGreaterThanOrEqual(base.headline.depletionYear as number);
  }, ciMs(60_000));

  it('(c) a household whose other income already fills every bracket gets no option and the reason', async () => {
    const rich = threeYear();
    rich.income = [...rich.income, { id: 'big-pension', label: 'Pension', ownerId: 'person-1', kind: 'pension', amountPerYear: 2_000_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'general', taxable: true, survivorPct: 100 }];
    const r = await searchYielding(rich, { goal: 'estate', startYear: START });
    expect(r.options).toEqual([]);
    expect(r.counts.convertNothing).toBe(r.counts.tried);
    expect(r.noOptionReason).toBe('Every schedule converts nothing: other income already fills each bracket in those years.');
  }, ciMs(60_000));

  it('reports its progress and can be stopped between steps', () => {
    const steps = conversionSearchSteps(threeYear(), packs, { goal: 'estate', startYear: START });
    const first = steps.next();
    expect(first.done).toBe(false);
    expect(first.value).toMatchObject({ phase: 'pricing' });
    expect((first.value as { total: number }).total).toBeGreaterThan(0);
    expect(steps.return(undefined as never).done).toBe(true);
  });

  it('refuses a plan with no conversion window, no tax-free account, or no tax-deferred balance, naming which', () => {
    const noFree = threeYear();
    noFree.accounts = noFree.accounts.filter((a) => a.taxTreatment !== 'taxFree');
    expect(() => searchConversions(noFree, packs, { goal: 'estate', startYear: START })).toThrow(/no tax-free account/);
    const empty = threeYear();
    empty.accounts = empty.accounts.map((a) => (a.taxTreatment === 'taxDeferred' ? { ...a, balance: 0, contributions: [] } : a));
    expect(() => searchConversions(empty, packs, { goal: 'estate', startYear: START })).toThrow(/holds a balance/);
    const working = household(2045, 70);
    expect(() => searchConversions(working, packs, { goal: 'estate', startYear: START })).toThrow(/no conversion window/);
  });
});

describe('the helper with a limit (criteria 62(e) and 62(h))', () => {
  /** Converting 2032-2040 while benefits start at 62, so the Medicare years also draw benefits. */
  function drawing(): Plan {
    return household(2029, 62);
  }

  it('(e) Medicare: each year a person is 63+ and the helper converts keeps the Medicare income test under the line; the two income tests differ; other years fill the bracket', () => {
    const plan = drawing();
    for (const b of [22, 24]) {
      const card = fillToBracket(plan, packs, { fromYear: 2030, toYear: 2040, bracketTopPct: b, band: 'expected', startYear: START, limit: 'medicare' });
      const fill = fillToBracket(plan, packs, { fromYear: 2030, toYear: 2040, bracketTopPct: b, band: 'expected', startYear: START });
      const p = project(plan, card.generatedTransfers);
      let limited = 0;
      for (const y of card.years) {
        const row = p.years.find((r) => r.year === y.year)!;
        const sixtyThree = plan.household.people.some((x) => y.year - x.birth.year >= 63);
        if (sixtyThree) {
          expect(row.taxes.magiMedicare).toBeLessThanOrEqual(medicareLine(plan, row) + 1e-6);
          if (row.benefits > 0) expect(row.magi).not.toBeCloseTo(row.taxes.magiMedicare, 0);
          if (row.taxes.taxableIncome < y.bracketTop - 1) limited++;
        } else {
          // before the limit first applies the years are the bracket fill itself (here every later year is 63+)
          expect(y.amount).toBe(fill.years.find((f) => f.year === y.year)!.amount);
        }
      }
      expect(limited).toBeGreaterThan(0);
    }
  }, ciMs(60_000));

  it('(e) marketplace: each marketplace year the helper converts keeps the credit income test under 400% less the margin, with and without an income-ceiling policy', () => {
    for (const ceiling of [false, true]) {
      const plan = drawing();
      if (ceiling) plan.strategy = { withdrawal: [{ id: 'ceiling', start: { kind: 'start' }, policy: { kind: 'incomeCeiling', fplPct: 400, marginToday: 2_000 } }] };
      const card = fillToBracket(plan, packs, { fromYear: 2030, toYear: 2036, bracketTopPct: 22, band: 'expected', startYear: START, limit: 'marketplace' });
      const p = project(plan, card.generatedTransfers);
      let marketplaceYears = 0;
      for (const y of card.years) {
        const row = p.years.find((r) => r.year === y.year)!;
        if (!row.marketplaceIncomeTest) continue;
        marketplaceYears++;
        expect(row.magi).toBeLessThanOrEqual(row.marketplaceIncomeTest.povertyLevel * 4 - 2_000 * row.deflator + 1e-6);
      }
      expect(marketplaceYears).toBeGreaterThan(0);
    }
  }, ciMs(60_000));

  /** A spend-down target: later conversions change earlier years' spending, so a year settled alone can be lifted later. */
  function spendingDown(plan: Plan): Plan {
    plan.strategy = { spending: [{ id: 'target', start: { kind: 'start' }, policy: { kind: 'target', personId: 'person-1', age: 85, floorToday: 100_000 } }] };
    return plan;
  }
  /** Every year the schedule converts that its limit applies to is under the limit's line, on the projection with the whole schedule. */
  function expectLimitHeld(plan: Plan, limit: ConversionLimit, transfers: Transfer[]): number {
    const p = project(plan, transfers);
    let checked = 0;
    for (const year of new Set(transfers.map((t) => t.when.year))) {
      const row = p.years.find((r) => r.year === year)!;
      if (limit === 'marketplace' && row.marketplaceIncomeTest) {
        checked++;
        expect(row.magi, `${year}`).toBeLessThanOrEqual(row.marketplaceIncomeTest.povertyLevel * 4 - 2_000 * row.deflator + 1e-6);
      }
      if (limit === 'medicare' && plan.household.people.some((x) => year - x.birth.year >= 63)) {
        checked++;
        expect(row.taxes.magiMedicare, `${year}`).toBeLessThanOrEqual(medicareLine(plan, row) + 1e-6);
      }
    }
    return checked;
  }

  /** A limited card, or the helper's refusal naming the year whose whole schedule breaks; never a breaking card. */
  function cardOrRefusal(plan: Plan, o: Parameters<typeof fillToBracket>[2]): ReturnType<typeof fillToBracket> | null {
    try {
      return fillToBracket(plan, packs, o);
    } catch (error) {
      expect(String(error)).toMatch(/fillToBracket: 20\d\d (is lifted over the (medicare|marketplace) limit|cannot convert its amount) once the later conversions are applied/);
      return null;
    }
  }
  /** Each year the schedule converts, its whole-schedule projection converts exactly the listed amount (typed conversions aside). */
  function expectConverted(plan: Plan, transfers: Transfer[]): void {
    const typed = project(plan, []);
    const p = project(plan, transfers);
    for (const year of new Set(transfers.map((t) => t.when.year))) {
      const listed = transfers.filter((t) => t.when.year === year).reduce((s, t) => s + t.amount, 0);
      const made = p.years.find((r) => r.year === year)!.conversions - typed.years.find((r) => r.year === year)!.conversions;
      expect(made, `${year}`).toBeCloseTo(listed, 2);
    }
  }

  it('(e) with a spend-down target, a limited card keeps each converting year under its line on the whole schedule, or is refused naming the year', () => {
    const plan = spendingDown(withTypedCare(contractHousehold('conversion-window') as Plan));
    plan.transfers = [];
    let refused = 0;
    const c = cardOrRefusal(plan, { fromYear: 2030, toYear: 2036, bracketTopPct: 24, band: 'expected', startYear: START, limit: 'marketplace' });
    if (c) expectLimitHeld(plan, 'marketplace', c.generatedTransfers);
    else refused++;
    const med = spendingDown(drawing());
    for (const b of [22, 24]) {
      const m = cardOrRefusal(med, { fromYear: 2030, toYear: 2040, bracketTopPct: b, band: 'expected', startYear: START, limit: 'medicare' });
      if (m) expectLimitHeld(med, 'medicare', m.generatedTransfers);
      else refused++;
    }
    // the reviewer's case lifts 2031 over the marketplace line, so it is refused rather than returned; the others return
    expect(refused).toBeGreaterThan(0);
    expect(refused).toBeLessThan(3);
  }, ciMs(120_000));

  it('(h) with a spend-down target, a limited schedule built to a later year and cut equals the one built to the cut, or the later one is refused', () => {
    const plan = spendingDown(drawing());
    let compared = 0;
    for (const limit of ['marketplace', 'medicare'] as const) {
      for (const b of [22, 24]) {
        const o = { fromYear: 2030, bracketTopPct: b, band: 'expected' as const, startYear: START, limit };
        const part = cardOrRefusal(plan, { ...o, toYear: 2031 });
        const full = cardOrRefusal(plan, { ...o, toYear: 2032 });
        if (part && full) {
          compared++;
          expect(scheduleKey(full.generatedTransfers.filter((t) => t.when.year <= 2031))).toBe(scheduleKey(part.generatedTransfers));
        }
      }
    }
    expect(compared).toBeGreaterThan(0);
  }, ciMs(120_000));

  it('(e) and (j) with a spend-down target, every option the search returns keeps its limit and converts exactly its listed amounts on the whole schedule, and the search counts those it leaves out', async () => {
    // the three-year plan on both goals: the conversion-window sample's search added about 18 s and no failing
    // mutation (issue 155, test audit); that sample is still searched by the timed test (i) below
    const plan = spendingDown(threeYear());
    const reasons = new Set<string>();
    for (const goal of ['estate', 'taxes'] as const) {
      const r = await searchYielding(plan, { goal, startYear: START });
      for (const o of r.options) {
        await tick();
        if (o.limit !== 'none') expectLimitHeld(plan, o.limit, o.generatedTransfers);
        expectConverted(plan, o.generatedTransfers);
        // issue 142: the build is an estimate, but what the search returns is the exact projection's, and its
        // schedule is the one the helper builds for the card (criterion 65), to the cent
        expect(o.outcome).toEqual(conversionOutcomeOf(project(plan, o.generatedTransfers)));
        const card = fillToBracket(plan, packs, { fromYear: o.fromYear, toYear: o.toYear, bracketTopPct: o.bracketTopPct, band: r.band, startYear: START, limit: o.limit });
        expect(card.generatedTransfers.map((t) => [t.when.year, t.fromAccountId, t.amount])).toEqual(o.generatedTransfers.map((t) => [t.when.year, t.fromAccountId, t.amount]));
      }
      expect(r.counts.tried).toBe(r.counts.priced + r.counts.leftOut + r.counts.merged);
      for (const x of r.leftOutReasons) reasons.add(x.reason);
    }
    expect([...reasons].some((x) => x.includes('over its limit'))).toBe(true);
    // issue 142: built on one forecast, a later conversion no longer shifts an earlier year's spending, so no
    // schedule is left out as listing more than an account can convert; each option's amounts are checked above
  }, ciMs(120_000));

  it('(i) with a spend-down target, the search on the conversion-window sample finishes within 45 seconds (issue 142)', async () => {
    const plan = spendingDown(withTypedCare(contractHousehold('conversion-window') as Plan));
    plan.transfers = [];
    const t0 = performance.now();
    const r = await searchYielding(plan, { goal: 'taxes', startYear: START });
    const ms = performance.now() - t0;
    console.log(`conversion search with a spend-down target: ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(ciMs(45_000));
    expect(r.options.length).toBeGreaterThan(0);
  }, ciMs(120_000));

  it('(e) typed conversions are never changed', () => {
    const plan = drawing();
    const typed: Transfer = { id: 'typed', kind: 'conversion', fromAccountId: 'ira-2', toAccountId: 'roth-1', amount: 15_000, when: { year: 2033, month: 1 } };
    plan.transfers = [typed];
    const card = fillToBracket(plan, packs, { fromYear: 2030, toYear: 2036, bracketTopPct: 22, band: 'expected', startYear: START, limit: 'medicare' });
    expect(card.generatedTransfers.some((t) => t.id === 'typed')).toBe(false);
    expect(card.replaces).toEqual([]);
    expect(plan.transfers).toEqual([typed]);
  }, ciMs(60_000));

  it('(h) the schedule built to the window end and cut at a year equals the schedule built to that year, for every bracket and limit', () => {
    const plan = threeYear();
    for (const b of boundedFederalBrackets(plan, packs, 2030))
      for (const limit of LIMITS) {
        const full = fillToBracket(plan, packs, { fromYear: 2030, toYear: 2032, bracketTopPct: b, band: 'expected', startYear: START, limit });
        for (const cut of [2030, 2031]) {
          const part = fillToBracket(plan, packs, { fromYear: 2030, toYear: cut, bracketTopPct: b, band: 'expected', startYear: START, limit });
          expect(part.generatedTransfers).toEqual(full.generatedTransfers.filter((t) => t.when.year <= cut));
        }
      }
    // and on the long window for one bracket and limit
    const long = tenYear();
    const full = fillToBracket(long, packs, { fromYear: 2030, toYear: 2039, bracketTopPct: 22, band: 'expected', startYear: START, limit: 'medicare' });
    const part = fillToBracket(long, packs, { fromYear: 2030, toYear: 2035, bracketTopPct: 22, band: 'expected', startYear: START, limit: 'medicare' });
    expect(part.generatedTransfers).toEqual(full.generatedTransfers.filter((t) => t.when.year <= 2035));
  }, ciMs(120_000));
});

describe('the tests yield (issue 146)', () => {
  // Times only the searches stepped by searchYielding; the file's other synchronous work (the brute-force loop in (d),
  // the one direct search kept for comparison) measured under 30 s with every core busy.
  it('no search stepped by searchYielding ran more than 20 seconds between two yields', () => {
    expect(longestStretchMs).toBeGreaterThan(0);
    console.log(`longest stretch without a yield: ${Math.round(longestStretchMs)} ms`);
    expect(longestStretchMs).toBeLessThan(ciMs(20_000));
  });
});
