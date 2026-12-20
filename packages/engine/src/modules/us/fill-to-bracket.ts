// Fill-to-bracket helper (Decision 34, criterion 29a): for each chosen year, convert the amount that brings the
// year's taxable income to the top of the named federal bracket after all other income, sequentially (each year's
// run includes the earlier years' generated conversions), and report the federal and state tax of each year with
// the state of that year's tax residence. One rule, not a search. Because the tax is paid from a chosen account
// whose sale may itself realise gain (and the marketplace credit sees the income), the amount is settled by a few
// corrective passes until taxable income sits within a cent of the bracket top.
// Conversions are dated January; the cap is the source accounts' balance at the start of that year. Ownership is
// not checked: a household converting a partner's account into the other's tax-free account should name both.
// A year an income ceiling holds (Decision 88) converts no more than the room left under that ceiling.
// A limit (Decision 103) holds each year's amount lower still: under the Medicare surcharge in a year a person is 63
// or older at its end, or under the marketplace credit in a year the household buys marketplace cover. A limit never
// raises an amount, and a year it leaves no room converts nothing.
// Each year is settled from the years before it only, so the schedule built to a later year and cut at an earlier
// one is the schedule built to that earlier year (the conversion search prices end years that way).

import { createResolver, type FilingStatus, type HealthcareFile, type Pack } from '@planner/packs';
import { taxResidenceForYear } from '../../calendar.js';
import { compound, generalDeflator, resolveInflation } from '../../inflation.js';
import type { ForecastBand, Plan, Transfer } from '../../model.js';
import type { ConversionLimit, FillToBracketCard, Projection, YearRow } from '../../output.js';
import { PlanError } from '../../errors.js';
import { runProjection } from '../../projection.js';
import { selectTaxYear } from '@planner/tax';

export interface FillToBracketOptions {
  fromYear: number;
  toYear: number;
  /** The federal bracket named by its rate, e.g. 24. */
  bracketTopPct: number;
  band: ForecastBand;
  startYear: number;
  /** Source tax-deferred account; default: every tax-deferred account, largest first. */
  fromAccountId?: string;
  /** Destination tax-free account; default: the first tax-free account. */
  toAccountId?: string;
  /** Account that pays the tax; default: the engine's default (first taxable account, else cash). */
  taxFromAccountId?: string;
  /** Decision 103; default none. */
  limit?: ConversionLimit;
}

export const FILL_TO_BRACKET_TOLERANCE = 0.01;
const MAX_PASSES = 12;
const CENT = 0.005;
/** The margin under a limit's line, in today's dollars (Decision 103). */
export const LIMIT_MARGIN_TODAY = 2_000;
/** The age at the end of a year from which a conversion that year is read by the Medicare surcharge (Decision 103). */
export const MEDICARE_LIMIT_AGE = 63;
/** The marketplace limit's line: 400% of the poverty guideline (Decision 88's default ceiling). */
export const MARKETPLACE_LIMIT_FPL_PCT = 400;

/** The three account choices a conversion helper takes, keeping only those given (absent means the helper's default). */
export function accountChoices(o: { fromAccountId?: string | undefined; toAccountId?: string | undefined; taxFromAccountId?: string | undefined }): { fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string } {
  const out: { fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string } = {};
  if (o.fromAccountId !== undefined) out.fromAccountId = o.fromAccountId;
  if (o.toAccountId !== undefined) out.toAccountId = o.toAccountId;
  if (o.taxFromAccountId !== undefined) out.taxFromAccountId = o.taxFromAccountId;
  return out;
}

export function isFillToBracketTransfer(t: Transfer): boolean {
  return t.generatedBy?.helper === 'fill-to-bracket';
}

/** What every run of the helper on one plan shares: the accounts, the tables, and the plan without helper schedules. */
export interface FillSetup {
  plan: Plan;
  packs: Record<string, Pack>;
  band: ForecastBand;
  startYear: number;
  /** The plan's transfers without any helper-made conversion: every candidate starts from these. */
  baseTransfers: Transfer[];
  sources: Plan['accounts'];
  toAccountId: string;
  taxFromAccountId?: string;
  bracketTopFor(bracketTopPct: number, year: number, filing: FilingStatus): number;
  /** The Medicare limit's line for a year: the first surcharge threshold for the filing status, in the year's
   *  dollars, less the margin. */
  medicareLine(year: number, filing: FilingStatus): number;
  /** The marketplace limit's line for a year priced on the marketplace, in the year's dollars, less the margin. */
  marketplaceLine(year: number, row: YearRow): number | null;
  medicareApplies(year: number): boolean;
  run(transfers: Transfer[]): Projection;
}

export function prepareFill(plan: Plan, packs: Record<string, Pack>, options: Omit<FillToBracketOptions, 'fromYear' | 'toYear' | 'bracketTopPct' | 'limit'>): FillSetup {
  const { band, startYear } = options;
  // Source accounts: the named one, or every tax-deferred account largest first (a year's fill spills from one to
  // the next when a balance runs out). Destination: the named tax-free account or the first one.
  const sources = options.fromAccountId !== undefined ? plan.accounts.filter((a) => a.id === options.fromAccountId) : plan.accounts.filter((a) => a.taxTreatment === 'taxDeferred').sort((a, b) => b.balance - a.balance);
  if (sources.length === 0) throw new PlanError(`fillToBracket: no tax-deferred account to convert from${options.fromAccountId !== undefined ? ` ("${options.fromAccountId}" is not an account)` : ''}`);
  for (const a of sources) if (a.taxTreatment !== 'taxDeferred') throw new PlanError(`fillToBracket: fromAccountId "${a.id}" is ${a.taxTreatment}, not taxDeferred`);
  const to = options.toAccountId !== undefined ? plan.accounts.find((a) => a.id === options.toAccountId) : plan.accounts.find((a) => a.taxTreatment === 'taxFree');
  if (!to) throw new PlanError(`fillToBracket: no tax-free account to convert into${options.toAccountId !== undefined ? ` ("${options.toAccountId}" is not an account)` : ''}`);
  if (to.taxTreatment !== 'taxFree') throw new PlanError(`fillToBracket: toAccountId "${to.id}" is ${to.taxTreatment}, not taxFree`);
  if (options.taxFromAccountId !== undefined && !plan.accounts.some((a) => a.id === options.taxFromAccountId)) {
    throw new PlanError(`fillToBracket: taxFromAccountId "${options.taxFromAccountId}" is not an account`);
  }

  // Federal table and its indexing, as the projection does it.
  const resolver = createResolver(packs, plan.packOverrides);
  const home = plan.household.homeLocationId;
  const national = resolver.nationalTaxJurisdiction(home);
  if (!national) throw new PlanError(`fillToBracket: no national tax jurisdiction in the chain of "${home}"`);
  const federal = resolver.taxes(national);
  if (!federal) throw new PlanError(`fillToBracket: taxes for national jurisdiction "${national}" missing`);
  const inflation = resolveInflation(plan.assumptions.inflationProfile, resolver, home);
  const general = inflation.ratesPct.general;
  const marginIn = (year: number): number => LIMIT_MARGIN_TODAY * generalDeflator(inflation, startYear, year);

  const bracketTopFor = (bracketTopPct: number, year: number, filing: FilingStatus): number => {
    const sel = selectTaxYear(federal.value, year, general);
    const brackets = sel.table.brackets[filing];
    const b = brackets.find((x) => x.rate === bracketTopPct);
    if (!b) throw new PlanError(`fillToBracket: the ${sel.table.year} federal table (${filing}) has no ${bracketTopPct}% bracket; rates are ${brackets.map((x) => x.rate).join(', ')}`);
    if (b.upTo === null) throw new PlanError(`fillToBracket: the ${bracketTopPct}% bracket is the top bracket and has no upper bound`);
    return b.upTo * sel.index;
  };

  // The surcharge's first threshold as the healthcare module reads it: the latest table at or before the year, its
  // lowest bracket's income line indexed by general inflation from the table's year.
  let medicare: HealthcareFile['medicare'] | undefined;
  const medicareLine = (year: number, filing: FilingStatus): number => {
    medicare ??= resolver.resolve<NonNullable<HealthcareFile['medicare']>>(home, 'healthcare.medicare')?.value;
    if (!medicare) throw new PlanError(`fillToBracket: no Medicare table for "${home}", so the Medicare limit cannot be read`);
    const f = filing === 'marriedJoint' ? 'marriedJoint' : 'single';
    const rows = medicare.irmaa.filter((b) => b.year <= year && b.filing === f);
    if (rows.length === 0) throw new PlanError(`fillToBracket: no ${f} Medicare surcharge brackets at or before ${year}`);
    const tableYear = Math.max(...rows.map((b) => b.year));
    const first = rows.filter((b) => b.year === tableYear && b.magiUpTo !== null).sort((a, b) => (a.magiUpTo as number) - (b.magiUpTo as number))[0];
    if (!first) throw new PlanError(`fillToBracket: the ${tableYear} ${f} Medicare surcharge table has no threshold`);
    return (first.magiUpTo as number) * compound(general, year - tableYear) - marginIn(year);
  };
  const marketplaceLine = (year: number, row: YearRow): number | null => (row.marketplaceIncomeTest ? (row.marketplaceIncomeTest.povertyLevel * MARKETPLACE_LIMIT_FPL_PCT) / 100 - marginIn(year) : null);
  const medicareApplies = (year: number): boolean => plan.household.people.some((p) => year - p.birth.year >= MEDICARE_LIMIT_AGE);

  // Start from the plan without any earlier fill-to-bracket schedule: re-running the helper replaces it.
  const baseTransfers = plan.transfers.filter((t) => !isFillToBracketTransfer(t));
  return {
    plan,
    packs,
    band,
    startYear,
    baseTransfers,
    sources,
    toAccountId: to.id,
    ...(options.taxFromAccountId !== undefined ? { taxFromAccountId: options.taxFromAccountId } : {}),
    bracketTopFor,
    medicareLine,
    marketplaceLine,
    medicareApplies,
    run: (transfers) => runProjection({ ...plan, transfers: [...baseTransfers, ...transfers] }, packs, { band, startYear, lean: true }),
  };
}

/** One schedule: the conversions accepted in each year, and the projection with the schedule through each year. */
export interface FillRun {
  bracketTopPct: number;
  limit: ConversionLimit;
  fromYear: number;
  toYear: number;
  byYear: Map<number, Transfer[]>;
  /** The projection of the plan with this schedule's conversions through the keyed year and none after. */
  through: Map<number, Projection>;
}

/** The limit's lines that apply in a year, read from that year's row; empty when the limit does not apply. */
function limitLines(setup: FillSetup, limit: ConversionLimit, year: number, row: YearRow): { medicare: number | null; marketplace: number | null } {
  if (limit === 'medicare') return { medicare: setup.medicareApplies(year) ? setup.medicareLine(year, row.filingStatus) : null, marketplace: null };
  if (limit === 'marketplace') return { medicare: null, marketplace: setup.marketplaceLine(year, row) };
  return { medicare: null, marketplace: null };
}

function rowOf(p: Projection, year: number): YearRow {
  const row = p.years.find((y) => y.year === year);
  if (!row) throw new PlanError(`fillToBracket: ${year} is outside the projection horizon ${p.startYear}..${p.endYear}`);
  return row;
}

/**
 * Build one schedule. With `reuse` (the unlimited schedule for the same bracket and years), a limited schedule takes
 * the unlimited year's conversions unchanged for as long as its own earlier years equal the unlimited ones and the
 * limit does not hold that year below the fill, so only the years from the first one the limit binds are settled
 * again. That gives the same schedule as settling every year, because each year depends only on the years before.
 */
export function fillRun(setup: FillSetup, bracketTopPct: number, fromYear: number, toYear: number, limit: ConversionLimit, reuse?: FillRun): FillRun {
  if (toYear < fromYear) throw new PlanError(`fillToBracket: toYear ${toYear} is before fromYear ${fromYear}`);
  if (fromYear < setup.startYear) throw new PlanError(`fillToBracket: fromYear ${fromYear} is before the start year ${setup.startYear}`);
  const generated: Transfer[] = [];
  const byYear = new Map<number, Transfer[]>();
  const through = new Map<number, Projection>();
  const limited = limit !== 'none';
  const makeTransfer = (year: number, fromId: string, amount: number): Transfer => {
    const t: Transfer = {
      id: limited ? `fill-${bracketTopPct}-${limit}-${year}-${fromId}` : `fill-${bracketTopPct}-${year}-${fromId}`,
      kind: 'conversion',
      fromAccountId: fromId,
      toAccountId: setup.toAccountId,
      amount,
      when: { year, month: 1 },
      label: limit === 'medicare' ? `fill to the ${bracketTopPct}% bracket under the Medicare surcharge` : limit === 'marketplace' ? `fill to the ${bracketTopPct}% bracket under the marketplace credit` : `fill to the ${bracketTopPct}% bracket`,
      generatedBy: limit === 'none' ? { helper: 'fill-to-bracket', bracketTopPct } : { helper: 'fill-to-bracket', bracketTopPct, limit },
    };
    if (setup.taxFromAccountId !== undefined) t.taxFromAccountId = setup.taxFromAccountId;
    return t;
  };
  /** Split a year's amount across the sources largest-available first, within each one's start-of-year balance. */
  const split = (year: number, amount: number, available: Map<string, number>): Transfer[] => {
    const out: Transfer[] = [];
    let left = amount;
    for (const a of setup.sources) {
      if (left <= 0) break;
      const take = Math.min(left, available.get(a.id) ?? 0);
      if (take <= 0) continue;
      out.push(makeTransfer(year, a.id, take));
      left -= take;
    }
    return out;
  };
  const accept = (year: number, ts: Transfer[]) => {
    if (ts.length > 0) {
      generated.push(...ts);
      byYear.set(year, ts);
    }
  };

  // The projection with the schedule through the year before the one being settled; null until needed.
  let before: Projection | null = null;
  let same = reuse !== undefined && reuse.bracketTopPct === bracketTopPct && reuse.fromYear === fromYear && reuse.toYear >= toYear && reuse.limit === 'none';
  for (let year = fromYear; year <= toYear; year++) {
    if (same && reuse) {
      const theirs = reuse.byYear.get(year) ?? [];
      const after = reuse.through.get(year) as Projection;
      const lines = limitLines(setup, limit, year, rowOf(after, year));
      const r = rowOf(after, year);
      const binds = theirs.length > 0 && ((lines.medicare !== null && r.taxes.magiMedicare > lines.medicare) || (lines.marketplace !== null && r.magi > lines.marketplace));
      if (!binds) {
        // the same conversions as the unlimited schedule, so the same projection through this year
        accept(year, theirs.map((t) => makeTransfer(year, t.fromAccountId, t.amount)));
        through.set(year, after);
        continue;
      }
      same = false;
      before = year === fromYear ? null : (reuse.through.get(year - 1) as Projection);
    }
    let proj: Projection = before ?? setup.run(generated);
    const row = rowOf(proj, year);
    const top = setup.bracketTopFor(bracketTopPct, year, row.filingStatus);
    const prior = proj.years.find((y) => y.year === year - 1);
    const available = new Map<string, number>();
    for (const a of setup.sources) available.set(a.id, Math.max(0, prior ? (prior.balancesEnd[a.id] ?? 0) : a.balance));
    const cap = [...available.values()].reduce((s, v) => s + v, 0);
    // an income-ceiling year that holds its ceiling converts only into the room left under it (Decision 88)
    const ic = row.strategy?.incomeCeiling;
    const ceiling = ic?.held ? ic.ceiling : null;
    // a year whose baseline climbs converts no more than the room that year left under the ceiling, although the
    // conversion displaces the climb and so leaves the year under it (Decision 107)
    const climbed = ic?.climb ? ic.climb.converted + ic.climb.withdrawn > 0 : false;
    const room = ceiling !== null && climbed ? Math.max(0, ceiling - row.magi) : Infinity;
    // a limit's line, aimed a cent under so a settled year never lands over it (Decision 103)
    const lines = limitLines(setup, limit, year, row);
    const med = lines.medicare === null ? null : lines.medicare - FILL_TO_BRACKET_TOLERANCE;
    const mkt = lines.marketplace === null ? null : lines.marketplace - FILL_TO_BRACKET_TOLERANCE;
    const fill = Math.max(0, Math.min(top - row.taxes.taxableIncome, cap, ceiling === null ? Infinity : ceiling - row.magi));
    let amount = Math.max(0, Math.min(fill, med === null ? Infinity : med - row.taxes.magiMedicare, mkt === null ? Infinity : mkt - row.magi));
    if (amount <= 0) {
      through.set(year, proj);
      before = proj;
      continue;
    }
    const overAt = (r: YearRow): { over: number; lineOver: number } => {
      const lineOver = Math.max(ceiling === null ? -Infinity : r.magi - ceiling, med === null ? -Infinity : r.taxes.magiMedicare - med, mkt === null ? -Infinity : r.magi - mkt);
      return { over: Math.max(r.taxes.taxableIncome - top, lineOver), lineOver };
    };
    // Settle: the tax paid for the conversion may realise gain and raise taxable income beyond the top.
    const start = amount;
    let settled = false;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      proj = setup.run([...generated, ...split(year, amount, available)]);
      const { over } = overAt(rowOf(proj, year));
      if (Math.abs(over) <= FILL_TO_BRACKET_TOLERANCE) {
        settled = true;
        break;
      }
      // a limited year at its cap stops only once it is under every line; an unlimited one as before
      if (amount >= cap && (!limited || over <= 0)) {
        settled = true;
        break;
      }
      if (amount >= room && over <= 0) {
        settled = true;
        break;
      }
      amount = Math.min(cap, room, amount - over);
      if (amount <= 0) {
        amount = 0;
        settled = true;
        break;
      }
    }
    if (limited && !settled) amount = largestUnder(setup, generated, split, year, available, start, top, overAt);
    if (amount > 0) accept(year, split(year, amount, available));
    before = setup.run(generated);
    through.set(year, before);
  }
  return { bracketTopPct, limit, fromYear, toYear, byYear, through };
}

/**
 * A limited year whose corrective passes did not settle: income can jump past a line when the conversion crosses an
 * income-tested cliff (the marketplace credit's price changes, so the tax account sells more and realises gain). The
 * year then takes the largest amount, found by halving between none and the first amount tried, that keeps every
 * line and the bracket top. A limit never raises an amount, so the answer is never above the first amount tried.
 */
function largestUnder(
  setup: FillSetup,
  generated: Transfer[],
  split: (year: number, amount: number, available: Map<string, number>) => Transfer[],
  year: number,
  available: Map<string, number>,
  hi: number,
  top: number,
  overAt: (r: YearRow) => { over: number; lineOver: number },
): number {
  let lo = 0;
  for (let i = 0; i < 30 && hi - lo > FILL_TO_BRACKET_TOLERANCE; i++) {
    const mid = (lo + hi) / 2;
    const r = rowOf(setup.run([...generated, ...split(year, mid, available)]), year);
    const { lineOver } = overAt(r);
    if (lineOver <= 0 && r.taxes.taxableIncome - top <= FILL_TO_BRACKET_TOLERANCE) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function fillToBracket(plan: Plan, packs: Record<string, Pack>, options: FillToBracketOptions): FillToBracketCard {
  const { fromYear, toYear, bracketTopPct } = options;
  const limit = options.limit ?? 'none';
  if (toYear < fromYear) throw new PlanError(`fillToBracket: toYear ${toYear} is before fromYear ${fromYear}`);
  if (fromYear < options.startYear) throw new PlanError(`fillToBracket: fromYear ${fromYear} is before the start year ${options.startYear}`);
  const setup = prepareFill(plan, packs, options);
  // A limited schedule is built from the unlimited one exactly as the conversion search builds it, so a card the
  // household asks for directly carries the same conversions as the search's option, to the cent.
  const unlimited = fillRun(setup, bracketTopPct, fromYear, toYear, 'none');
  if (limit === 'none') return cardOf(setup, unlimited, toYear);
  const fr = fillRun(setup, bracketTopPct, fromYear, toYear, limit, unlimited);
  // Each year is settled with the conversions through it only. A later conversion can still change an earlier year
  // (a spend-down target spends against the whole schedule); a limited schedule that then breaks is refused.
  const b = scheduleBreak(setup, fr, toYear);
  if (b) throw new PlanError(`fillToBracket: ${b.year} ${b.kind === 'limit' ? `is lifted over the ${limit} limit` : 'cannot convert its amount'} once the later conversions are applied`);
  return cardOf(setup, fr, toYear);
}

/** What a year converted for the plan's own conversions: the row's conversions less the income ceiling's climb
 *  (Decision 107), which is the policy's movement and no part of any schedule. */
export function planConversions(row: YearRow): number {
  return row.conversions - (row.strategy?.incomeCeiling?.climb?.converted ?? 0);
}

const typedByYear = new WeakMap<FillSetup, Map<number, number>>();
/** The plan's typed conversions in a year, as the projection without any helper conversion makes them. */
function typedConversions(setup: FillSetup, year: number): number {
  let m = typedByYear.get(setup);
  if (!m) {
    m = new Map(setup.run([]).years.map((y) => [y.year, planConversions(y)]));
    typedByYear.set(setup, m);
  }
  return m.get(year) ?? 0;
}

/**
 * The first year the schedule cut at `toYear` converts in that the projection with that whole schedule changes from
 * how the year was settled: it converts less than the schedule lists (`short`, which a year can also be when settled, if the year's own spending draws the account first), or its limit applies and the year is
 * over the limit's line (`limit`). Null when the whole schedule holds every year as settled.
 */
export function scheduleBreak(setup: FillSetup, fr: FillRun, toYear: number): { year: number; kind: 'short' | 'limit' } | null {
  const whole = fr.through.get(toYear) as Projection;
  for (const [year, ts] of [...fr.byYear.entries()].sort(([a], [b]) => a - b)) {
    if (year > toYear) break;
    const row = rowOf(whole, year);
    // what the projection converts beyond the plan's typed conversions, against what the schedule lists
    const listed = ts.reduce((s, t) => s + t.amount, 0);
    if (listed - (planConversions(row) - typedConversions(setup, year)) > CENT) return { year, kind: 'short' };
    const lines = limitLines(setup, fr.limit, year, row);
    if ((lines.medicare !== null && row.taxes.magiMedicare > lines.medicare) || (lines.marketplace !== null && row.magi > lines.marketplace)) return { year, kind: 'limit' };
  }
  return null;
}

/** The card for a schedule cut at `toYear`: each year's amount, income and tax from the projection through it. */
export function cardOf(setup: FillSetup, fr: FillRun, toYear: number): FillToBracketCard {
  const { plan } = setup;
  const generated = [...fr.byYear.entries()].filter(([y]) => y <= toYear).sort(([a], [b]) => a - b).flatMap(([, ts]) => ts);
  // The projection with the whole schedule gives every year's income and tax.
  const final = fr.through.get(toYear) as Projection;
  const years: FillToBracketCard['years'] = [];
  const byYear = new Map<number, number>();
  for (const t of generated) byYear.set(t.when.year, (byYear.get(t.when.year) ?? 0) + t.amount);
  for (const [year, amount] of byYear) {
    const row = rowOf(final, year);
    // a card's tax is the plan's conversions' share of the year's conversion tax, not the policy's (Decision 107)
    const reports = final.conversions.years.filter((c) => c.year === year && !c.byPolicy);
    if (reports.length === 0) throw new PlanError(`fillToBracket: the projection recorded no conversion in ${year}`);
    const residence = taxResidenceForYear(plan.household, year);
    for (const r of reports) if (r.stateJurisdiction !== residence) throw new PlanError(`fillToBracket: ${year} tax residence mismatch (${r.stateJurisdiction} vs ${residence})`);
    years.push({
      year,
      amount,
      taxableIncomeAfter: row.taxes.taxableIncome,
      bracketTop: setup.bracketTopFor(fr.bracketTopPct, year, row.filingStatus),
      federalTax: reports.reduce((s, r) => s + r.federalTax, 0),
      stateTax: reports.reduce((s, r) => s + r.stateTax, 0),
      stateJurisdiction: residence,
    });
  }
  return {
    years,
    bracketTopPct: fr.bracketTopPct,
    totalConverted: generated.reduce((s, t) => s + t.amount, 0),
    transfers: years.map((y) => ({ when: { year: y.year, month: 1 }, amount: y.amount })),
    generatedTransfers: generated,
    ...(fr.limit !== 'none' ? { limit: fr.limit } : {}),
    replaces: plan.transfers.filter(isFillToBracketTransfer).map((t) => ({ id: t.id, when: t.when, fromAccountId: t.fromAccountId, amount: t.amount })),
  };
}
