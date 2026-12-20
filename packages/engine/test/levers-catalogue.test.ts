// Criterion 32a (engine half): every catalogue file is registered and has its own pricing test against a fixture;
// applicability follows the plan's entities (no pension, mortgage or owned home: no election, payoff or downsizing
// rows; adding a pension makes the election row appear).

import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Pack } from '@planner/packs';
import { CATALOGUE, createLeverContext, priceLevers, runProjection, type LeverContext, type LeverEntry, type Plan, usPlan, benefitFor } from '../src/index.js';
import { fixtureHousehold, noHealthcare } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';
import { shippedPacks } from './fixtures/shipped.js';

const packs = fixturePacks();
const opts = { band: 'expected' as const, startYear: 2026 };
const CATALOGUE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'levers', 'catalogue');

interface Priced {
  entry: LeverEntry;
  ctx: LeverContext;
  applied: Plan;
  effect: number;
  after: ReturnType<typeof runProjection>;
}

/** Price one entry of a catalogue file against a plan: applies must be non-null, the move is a paired lean run. */
function price(file: string, plan: Plan, pick: (e: LeverEntry) => boolean = () => true): Priced {
  const ctx = createLeverContext(plan, packs, opts);
  const module = CATALOGUE[file];
  if (!module) throw new Error(`${file} is not registered`);
  const entries = module.entries(plan, ctx).filter(pick);
  expect(entries.length).toBeGreaterThan(0);
  const entry = entries[0]!;
  expect(entry.applies(plan, ctx)).not.toBeNull();
  const applied = entry.apply(plan, ctx);
  const hook = entry.rates ? entry.rates(plan, ctx) : undefined;
  const after = runProjection(applied, packs, hook ? { ...opts, lean: true, yearlyReturnPct: (id, y) => hook(id, y).nominalMeanPct } : { ...opts, lean: true });
  return { entry, ctx, applied, effect: after.headline.netWorthAtLongevityToday - ctx.baseline.headline.netWorthAtLongevityToday, after };
}

function entries(file: string, plan: Plan): LeverEntry[] {
  return CATALOGUE[file]!.entries(plan, createLeverContext(plan, packs, opts));
}

function withoutLtc(p: Pack): Pack {
  const out = { ...p };
  delete out.ltc;
  return out;
}

/** One test per catalogue file, keyed by "<group>/<file>". The registry test below checks the keys match the files. */
const TESTS: Record<string, () => void> = {
  'time-and-work/retire-later': () => {
    const p = price('time-and-work/retire-later', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.household.people.every((x) => x.retirement.year === 2031 && x.retirement.month === 6)).toBe(true);
    expect(p.applied.income.every((s) => s.to!.year === 2031 && s.to!.month === 5)).toBe(true);
    expect(p.after.years.find((y) => y.year === 2031)!.wages).toBeGreaterThan(0);
    expect(p.after.years.find((y) => y.year === 2032)!.wages).toBe(0);
  },
  'time-and-work/retire-earlier': () => {
    const p = price('time-and-work/retire-earlier', fixtureHousehold());
    expect(p.effect).toBeLessThan(0);
    expect(p.applied.household.people[0]!.retirement).toEqual({ year: 2027, month: 6 });
    // already retired: not applicable
    const retired = fixtureHousehold();
    retired.income = [];
    expect(entries('time-and-work/retire-earlier', retired)[0]!.applies(retired, createLeverContext(retired, packs, opts))).toBeNull();
  },
  'time-and-work/part-time': () => {
    const p = price('time-and-work/part-time', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    const added = p.applied.income.filter((s) => s.id.startsWith('part-time:'));
    expect(added.length).toBe(2);
    expect(added.find((s) => s.ownerId === 'person-1')).toMatchObject({ amountPerYear: 62_500, from: { year: 2029, month: 7 }, to: { year: 2032, month: 6 }, taxable: true });
  },
  'time-and-work/second-earner-date': () => {
    const p = price('time-and-work/second-earner-date', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.household.people.find((x) => x.id === 'person-2')!.retirement).toEqual({ year: 2031, month: 6 });
    expect(p.applied.household.people.find((x) => x.id === 'person-1')!.retirement).toEqual({ year: 2029, month: 6 });
    expect(p.applied.income.find((s) => s.id === 'work-2')!.to).toEqual({ year: 2031, month: 5 });
    expect(p.applied.income.find((s) => s.id === 'work-1')!.to).toEqual({ year: 2029, month: 5 });
  },
  'portfolio/equity-up': () => {
    const p = price('portfolio/equity-up', fixtureHousehold());
    expect(p.entry.monteCarlo).toBe(true);
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.assumptions.returnProfile.equitySharePct!['equity']).toBe(100);
    expect(p.applied.assumptions.returnProfile.equitySharePct!['cash']).toBe(0);
    expect(p.applied.assumptions.returnProfile.perAccount['equity']!.expected).toEqual({ nominalMeanPct: 8.3, deviationPct: 15.5 });
    expect(p.applied.assumptions.returnProfile.perAccount['equity']!.pessimistic.nominalMeanPct).toBeCloseTo(5.5 + 0.8, 10);
    expect(p.applied.assumptions.returnProfile.perAccount['cash']).toEqual(fixtureHousehold().assumptions.returnProfile.perAccount['cash']);
  },
  'portfolio/equity-down': () => {
    const p = price('portfolio/equity-down', fixtureHousehold());
    expect(p.effect).toBeLessThan(0);
    expect(p.applied.assumptions.returnProfile.equitySharePct!['equity']).toBe(60);
    // interpolated between the cash (0) and 80% presets: 3 + 60/80 * 4.5 = 6.375 mean, 0.5 + 60/80 * 11.5 = 9.125 deviation
    expect(p.applied.assumptions.returnProfile.perAccount['equity']!.expected.nominalMeanPct).toBeCloseTo(6.375, 10);
    expect(p.applied.assumptions.returnProfile.perAccount['equity']!.expected.deviationPct).toBeCloseTo(9.125, 10);
  },
  'portfolio/fees': () => {
    const p = price('portfolio/fees', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(1_000_000);
    for (const b of ['pessimistic', 'expected', 'optimistic'] as const) {
      expect(p.applied.assumptions.returnProfile.perAccount['equity']![b].nominalMeanPct).toBeCloseTo(fixtureHousehold().assumptions.returnProfile.perAccount['equity']![b].nominalMeanPct + 0.5, 10);
    }
    expect(p.applied.assumptions.returnProfile.perAccount['cash']).toEqual(fixtureHousehold().assumptions.returnProfile.perAccount['cash']);
  },
  'portfolio/cash-buffer': () => {
    // the fixture already holds two years of spending in cash
    const full = fixtureHousehold();
    expect(entries('portfolio/cash-buffer', full)[0]!.applies(full, createLeverContext(full, packs, opts))).toBeNull();
    const thin = fixtureHousehold();
    thin.accounts.find((a) => a.id === 'cash')!.balance = 20_000;
    const p = price('portfolio/cash-buffer', thin);
    expect(p.effect).toBeLessThan(0); // drag on the expected path
    const t = p.applied.transfers.find((x) => x.id === 'lever:cash-buffer')!;
    expect(t).toMatchObject({ kind: 'transfer', fromAccountId: 'brokerage', toAccountId: 'cash', when: { year: 2026, month: 1 } });
    expect(t.amount).toBeCloseTo(2 * 5_120 * 12 - 20_000, 6);
  },
  'portfolio/glide-path': () => {
    const p = price('portfolio/glide-path', fixtureHousehold());
    expect(p.effect).toBeLessThan(0);
    const rates = p.entry.rates!(fixtureHousehold(), p.ctx);
    expect(rates('brokerage', 2026)).toEqual({ nominalMeanPct: 7.5, deviationPct: 12 });
    expect(rates('brokerage', 2036).nominalMeanPct).toBeCloseTo(7.5 - (10 / 80) * 4.5, 10);
    expect(rates('brokerage', 2060)).toEqual(rates('brokerage', 2056)); // floor 30 points below
    expect(rates('cash', 2040)).toEqual({ nominalMeanPct: 3, deviationPct: 0.5 });
  },
  'spending/cut-10': () => {
    const p = price('spending/cut-10', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.budget.find((l) => l.id === 'dining')!.amount).toBeCloseTo(810, 10);
    expect(p.applied.budget.find((l) => l.id === 'groceries')!.amount).toBe(1_400);
    expect(p.entry.binding).toEqual({ kind: 'spending-cut' });
  },
  'spending/cut-20': () => {
    const p10 = price('spending/cut-10', fixtureHousehold());
    const p = price('spending/cut-20', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(p10.effect);
    expect(p.applied.budget.find((l) => l.id === 'leisure')!.amount).toBeCloseTo(640, 10);
    expect(p.applied.budget.find((l) => l.id === 'utilities')!.amount).toBe(450);
  },
  'spending/shape': () => {
    const p = price('spending/shape', fixtureHousehold());
    expect(p.effect).not.toBe(0);
    const pieces = p.applied.budget.filter((l) => l.id.startsWith('dining:'));
    expect(pieces.map((l) => [l.id, l.start, l.end])).toEqual([
      ['dining:early', null, { year: 2044, month: 2 }],
      ['dining:middle', { year: 2044, month: 3 }, { year: 2054, month: 2 }],
      ['dining:late', { year: 2054, month: 3 }, null],
    ]);
    expect(pieces.map((l) => l.amount)).toEqual([expect.closeTo(990, 8), expect.closeTo(810, 8), expect.closeTo(945, 8)]);
    expect(p.applied.budget.length).toBe(fixtureHousehold().budget.length * 3);
  },
  'spending/guardrails': () => {
    // expected path never has a negative year for the fixture: the row prices at zero
    const flat = price('spending/guardrails', fixtureHousehold());
    expect(flat.effect).toBe(0);
    // a plan whose expected path loses money every year gets the cut in every following year
    const losing = fixtureHousehold();
    losing.assumptions.returnProfile.perAccount['equity']!.expected.nominalMeanPct = -3;
    const p = price('spending/guardrails', losing);
    expect(p.effect).toBeGreaterThan(0);
    const cuts = p.applied.budget.filter((l) => l.id.includes(':guardrail:'));
    expect(cuts.length).toBeGreaterThan(0);
    expect(cuts.every((l) => l.amount < 0 && l.start!.year === l.end!.year)).toBe(true);
    expect(cuts.some((l) => l.id.startsWith('groceries:'))).toBe(false); // essentials are never cut
  },
  'spending/one-time-defer': () => {
    const plan = fixtureHousehold();
    expect(entries('spending/one-time-defer', plan)).toEqual([]);
    plan.oneTime.push({ id: 'boat', label: 'boat', amount: 80_000, when: { year: 2031, month: 6 }, category: 'leisure' }, { id: 'small', label: 'small', amount: 2_000, when: { year: 2031, month: 6 }, category: 'other' });
    const p = price('spending/one-time-defer', plan);
    expect(entries('spending/one-time-defer', plan).map((e) => e.id)).toEqual(['spending.one-time-defer:boat']);
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.oneTime.find((o) => o.id === 'boat')!.when).toEqual({ year: 2034, month: 6 });
    expect(p.entry.binding).toEqual({ kind: 'one-time', entityIds: ['boat'] });
  },
  'spending/one-time-drop': () => {
    const plan = fixtureHousehold();
    plan.oneTime.push({ id: 'boat', label: 'boat', amount: 80_000, when: { year: 2031, month: 6 }, category: 'leisure' });
    const p = price('spending/one-time-drop', plan);
    const deferred = price('spending/one-time-defer', plan);
    expect(p.effect).toBeGreaterThan(deferred.effect);
    expect(p.applied.oneTime).toEqual([]);
    expect(p.entry.reversibility).toBe('one-time');
  },
  'housing/downsize': () => {
    const p = price('housing/downsize', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.realEstate.length).toBe(2);
    expect(p.applied.realEstate[0]!.plannedSale).toEqual({ when: { year: 2026, month: 1 }, proceedsToAccountId: 'brokerage', sellingCostPct: 6 });
    expect(p.applied.realEstate[1]).toMatchObject({ value: 960_000, isPrimaryHome: true, insuranceAnnual: 1_440, maintenancePctOfValue: 1 });
    expect(p.applied.oneTime[0]).toMatchObject({ amount: 960_000, fromAccountId: 'brokerage', when: { year: 2026, month: 1 } });
    expect(p.after.years[p.after.years.length - 1]!.homeEquityEnd).toBeCloseTo(p.ctx.baseline.years[p.ctx.baseline.years.length - 1]!.homeEquityEnd * 0.6, 0);
    const renter = fixtureHousehold();
    renter.realEstate = [];
    expect(entries('housing/downsize', renter)[0]!.applies(renter, createLeverContext(renter, packs, opts))).toBeNull();
  },
  'housing/sell-and-rent': () => {
    const p = price('housing/sell-and-rent', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.budget.find((l) => l.id === 'lever:rent')).toMatchObject({ amount: 3_200, category: 'housing', scope: 'home', essential: true });
    expect(p.after.years[p.after.years.length - 1]!.homeEquityEnd).toBe(0);
    expect(p.after.years[0]!.expensesByCategory.housing).toBeGreaterThan(3_200 * 11);
  },
  'housing/pay-off-mortgage': () => {
    const p = price('housing/pay-off-mortgage', fixtureHousehold());
    expect(p.effect).toBeLessThan(0); // 3% debt against a 7.5% return
    expect(p.applied.realEstate[0]!.mortgage).toBeUndefined();
    expect(p.applied.oneTime[0]).toMatchObject({ amount: 400_000, fromAccountId: 'brokerage' });
    const noMortgage = fixtureHousehold();
    delete noMortgage.realEstate[0]!.mortgage;
    expect(entries('housing/pay-off-mortgage', noMortgage)[0]!.applies(noMortgage, createLeverContext(noMortgage, packs, opts))).toBeNull();
  },
  'spending/pay-off-debts': () => {
    const plan = fixtureHousehold();
    plan.debts = [{ id: 'card', label: 'Credit card', kind: 'creditCard', balance: 30_000, ratePct: 24, paymentMonthly: 700 }];
    const p = price('spending/pay-off-debts', plan);
    expect(p.effect).toBeGreaterThan(0); // a 24% card costs more than savings earn, even after the tax on the sale
    expect(p.applied.debts).toEqual([]);
    expect(p.applied.oneTime.find((o) => o.id === 'lever:pay-off-debts')).toMatchObject({ amount: 30_000, fromAccountId: 'brokerage' });
    expect(entries('spending/pay-off-debts', plan)[0]!.applies(plan, createLeverContext(plan, packs, opts))).toBe('"Credit card" is owed, 30,000 in all, the costliest at 24%');
    // a cheap loan against a 7.5% return costs more to clear than to carry
    const cheap = fixtureHousehold();
    cheap.debts = [{ id: 'car', label: 'Car loan', kind: 'auto', balance: 25_000, ratePct: 3, paymentMonthly: 600 }];
    expect(price('spending/pay-off-debts', cheap).effect).toBeLessThan(0);
    const none = fixtureHousehold();
    expect(entries('spending/pay-off-debts', none)[0]!.applies(none, createLeverContext(none, packs, opts))).toBeNull();
  },
  'housing/reverse-mortgage': () => {
    const p = price('housing/reverse-mortgage', fixtureHousehold());
    expect(p.effect).toBeLessThan(0); // 6.5% loan against a 7.5% return, repaid with interest from the estate
    const advance = p.applied.income.find((s) => s.id === 'lever:reverse-mortgage')!;
    expect(advance).toMatchObject({ kind: 'windfall', taxable: false, toAccountId: 'cash', from: { year: 2044, month: 1 } });
    const equity2044 = p.ctx.baseline.years.find((y) => y.year === 2044)!;
    expect(advance.amountPerYear * equity2044.deflator).toBeCloseTo(equity2044.homeEquityEnd * 0.3, 4);
    const repay = p.applied.oneTime.find((o) => o.id === 'lever:reverse-mortgage:repay')!;
    expect(repay.when).toEqual({ year: 2066, month: 12 });
    expect(p.after.years.find((y) => y.year === 2044)!.liquidEnd).toBeGreaterThan(equity2044.liquidEnd);
  },
  'housing/relocation': () => {
    const plan = noHealthcare(fixtureHousehold());
    expect(entries('housing/relocation', plan)).toEqual([]);
    plan.household.relocations = [{ id: 'move', when: { year: 2032, month: 1 }, homeLocationId: 'us/nv', taxResidence: 'us-nv' }];
    const p = price('housing/relocation', plan);
    expect(p.entry.id).toBe('housing.relocation:move');
    expect(p.entry.binding).toEqual({ kind: 'relocation', entityIds: ['move'] });
    expect(p.applied.household.relocations).toEqual([]);
    expect(p.effect).toBeLessThan(0); // staying in the taxed state costs money
  },
  'housing/no-income-tax-probe': () => {
    const p = price('housing/no-income-tax-probe', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    expect(p.entry.binding).toEqual({ kind: 'no-income-tax-probe' });
    expect(p.applied.household.relocations).toEqual([{ id: 'lever:no-income-tax-probe', when: { year: 2030, month: 1 }, homeLocationId: 'us/nv', taxResidence: 'us-nv', label: 'probe: us/nv' }]);
    // the fixture zero-tax pack has no marketplace table, so the marketplace segments stay priced at home; the 65+
    // program is national and follows the household
    expect(usPlan(p.applied).coverage.segments.filter((s) => s.coverage === 'marketplace').every((s) => s.locationId === 'us/ca/fremont')).toBe(true);
    expect(usPlan(p.applied).coverage.segments.filter((s) => s.coverage === 'medicare').every((s) => s.locationId === undefined)).toBe(true);
    expect(p.after.years.find((y) => y.year === 2031)!.taxes.stateTax).toBe(0);
    // no such pack loaded: no row
    const only = Object.fromEntries(Object.entries(packs).filter(([id]) => id !== 'us/nv'));
    const plan = fixtureHousehold();
    const ctx = { ...createLeverContext(plan, only, opts), packs: only };
    expect(CATALOGUE['housing/no-income-tax-probe']!.entries(plan, ctx)).toEqual([]);
  },
  'taxes/turnover': () => {
    const p = price('taxes/turnover', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.accounts.find((a) => a.id === 'brokerage')!.taxable!.turnoverPct).toBe(2);
    const extras = p.entry.extras!(p.ctx.baseline, p.after, fixtureHousehold(), p.applied);
    expect(extras['carriedUnrealisedGain']).toBeGreaterThan(0);
    const realised = (x: typeof p.after) => x.years.reduce((s, y) => s + y.taxes.recognised.realisedGains, 0);
    expect(extras['carriedUnrealisedGain']).toBeCloseTo(realised(p.ctx.baseline) - realised(p.after), 6);
  },
  'taxes/asset-location': () => {
    const p = price('taxes/asset-location', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.accounts.find((a) => a.id === 'brokerage')!.taxable!.dividendYieldPct).toBe(0.5);
    // total return unchanged: first-year growth of the account equals the baseline's
    expect(p.after.years[0]!.growth['brokerage']).toBeCloseTo(p.ctx.baseline.years[0]!.growth['brokerage']!, 6);
    expect(p.after.years[0]!.taxes.recognised.dividends).toBeLessThan(p.ctx.baseline.years[0]!.taxes.recognised.dividends);
  },
  'taxes/withdrawal-order': () => {
    const p = price('taxes/withdrawal-order', fixtureHousehold());
    expect(p.applied.withdrawal.order).toEqual(['cash', 'taxDeferred', 'taxable', 'taxFree']);
    expect(p.effect).not.toBe(0);
    const same = fixtureHousehold();
    same.withdrawal.order = ['cash', 'taxDeferred', 'taxable', 'taxFree'];
    expect(entries('taxes/withdrawal-order', same)[0]!.applies(same, createLeverContext(same, packs, opts))).toBeNull();
  },
  'taxes/conversion-schedule': () => {
    const p = price('taxes/conversion-schedule', fixtureHousehold());
    expect(p.effect).toBeGreaterThan(0);
    expect(p.entry.reversibility).toBe('irreversible');
    const conv = p.applied.transfers.filter((t) => t.kind === 'conversion');
    expect(conv.length).toBeGreaterThan(0);
    expect(conv.every((t) => t.generatedBy?.helper === 'fill-to-bracket' && t.generatedBy.bracketTopPct === 24)).toBe(true);
    expect(Math.min(...conv.map((t) => t.when.year))).toBe(p.ctx.baseline.conversions.window!.fromYear);
    const noRoth = fixtureHousehold();
    noRoth.accounts = noRoth.accounts.filter((a) => a.taxTreatment !== 'taxFree');
    expect(entries('taxes/conversion-schedule', noRoth)[0]!.applies(noRoth, createLeverContext(noRoth, packs, opts))).toBeNull();
  },
  'taxes/contribution-type': () => {
    const plan = fixtureHousehold();
    expect(entries('taxes/contribution-type', plan)[0]!.applies(plan, createLeverContext(plan, packs, opts))).toBeNull();
    plan.accounts.find((a) => a.id === 'ira-1')!.contributions.push({ from: { year: 2026, month: 1 }, to: { year: 2029, month: 5 }, amountPerYear: 23_000, inflates: false });
    const p = price('taxes/contribution-type', plan);
    expect(p.effect).not.toBe(0);
    expect(p.applied.accounts.find((a) => a.id === 'ira-1')!.contributions).toEqual([]);
    expect(p.applied.accounts.find((a) => a.id === 'roth-1')!.contributions.length).toBe(1);
    expect(p.after.years[0]!.taxes.taxableIncome).toBeGreaterThan(p.ctx.baseline.years[0]!.taxes.taxableIncome);
  },
  'taxes/solo-401k': () => {
    // the fixture tables with the shipped 2026 self-employment and plan-limit sections, so only this test reads them
    const sePacks = structuredClone(packs);
    const shipped2026 = shippedPacks('2026-11-23')['us']!.taxes!.years.find((y) => y.year === 2026)!;
    const fed = sePacks['us']!.taxes!.years[0]!;
    fed.selfEmploymentTax = shipped2026.selfEmploymentTax!;
    fed.additionalMedicareTax = shipped2026.additionalMedicareTax!;
    fed.retirementPlanLimits = shipped2026.retirementPlanLimits!;
    // a married California couple: person-1 (51 at the end of 2026) has $110,000 of business profit, person-2 wages
    const plan = fixtureHousehold();
    plan.household.people[0] = { ...plan.household.people[0]!, birth: { year: 1975, month: 3 } };
    plan.income[0] = { ...plan.income[0]!, id: 'business', kind: 'selfEmployment', amountPerYear: 110_000 };
    const ctx = createLeverContext(plan, sePacks, opts);
    const entry = CATALOGUE['taxes/solo-401k']!.entries(plan, ctx)[0]!;
    expect(entry.applies(plan, ctx)).not.toBeNull();
    const applied = entry.apply(plan, ctx);
    expect(usPlan(applied).soloPlans).toEqual([{ id: 'solo-401k:business', incomeId: 'business', accountId: 'ira-1', deferral: 'max', employer: 'max' }]);
    const after = runProjection(applied, sePacks, { ...opts, lean: true });
    const tax2026 = (p: ReturnType<typeof runProjection>) => p.years.find((y) => y.year === 2026)!.taxes.total;
    expect(tax2026(after)).toBeLessThan(tax2026(ctx.baseline));
    // no tax-deferred account of the owner's: a new empty one is opened for it
    const noIra = structuredClone(plan);
    noIra.accounts = noIra.accounts.filter((a) => a.id !== 'ira-1');
    const opened = entry.apply(noIra, createLeverContext(noIra, sePacks, opts));
    const account = opened.accounts.find((a) => a.id === usPlan(opened).soloPlans![0]!.accountId)!;
    expect(account).toMatchObject({ label: 'Solo 401(k) (person-1)', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 0, contributions: [] });
    expect(() => runProjection(opened, sePacks, { ...opts, lean: true })).not.toThrow();
    // no self-employment, or a solo plan already there: no row
    const salaried = fixtureHousehold();
    expect(CATALOGUE['taxes/solo-401k']!.entries(salaried, createLeverContext(salaried, packs, opts)).filter((e) => e.applies(salaried, createLeverContext(salaried, packs, opts)) !== null)).toEqual([]);
    const ctxApplied = createLeverContext(applied, sePacks, opts);
    expect(CATALOGUE['taxes/solo-401k']!.entries(applied, ctxApplied).filter((e) => e.applies(applied, ctxApplied) !== null)).toEqual([]);
    // a second business of the same owner: the owner has a plan already (one per person), so no row, and pricing runs
    const second = structuredClone(applied);
    second.income.push({ id: 'business-2', label: 'side business', ownerId: 'person-1', kind: 'selfEmployment', amountPerYear: 30_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true });
    const ctxSecond = createLeverContext(second, sePacks, opts);
    expect(entry.applies(second, ctxSecond)).toBeNull();
    expect(() => priceLevers(second, sePacks, { ...opts, mcPaths: 0 })).not.toThrow();
    // two uncovered businesses of one owner: one plan only, on the larger profit
    const two = structuredClone(plan);
    two.income.push({ id: 'aaa-small', label: 'small business', ownerId: 'person-1', kind: 'selfEmployment', amountPerYear: 30_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true });
    const proposed = entry.apply(two, createLeverContext(two, sePacks, opts));
    expect(usPlan(proposed).soloPlans!.map((s) => s.incomeId)).toEqual(['business']);
    expect(entry.applies(proposed, createLeverContext(proposed, sePacks, opts))).toBeNull();
    // two self-employed people with no plan: the one move adds a plan for each (review round 2)
    const both = structuredClone(plan);
    both.income.push({ id: 'business-p2', label: 'second business', ownerId: 'person-2', kind: 'selfEmployment', amountPerYear: 60_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true });
    const ctxBoth = createLeverContext(both, sePacks, opts);
    expect(entry.applies(both, ctxBoth)).toMatch(/, second business$|^[^,]*second business, /);
    const movedBoth = entry.apply(both, ctxBoth);
    expect(usPlan(movedBoth).soloPlans!.map((s) => s.incomeId).sort()).toEqual(['business', 'business-p2']);
    expect(entry.applies(movedBoth, createLeverContext(movedBoth, sePacks, opts))).toBeNull();
    expect(() => runProjection(movedBoth, sePacks, { ...opts, lean: true })).not.toThrow();
  },
  'taxes/charitable-from-deferred': () => {
    const plan = fixtureHousehold();
    const ctx = createLeverContext(plan, packs, opts);
    const entry = entries('taxes/charitable-from-deferred', plan)[0]!;
    expect(entry.applies(plan, ctx)).not.toBeNull();
    expect(entry.unpriced).toMatch(/untaxed/);
    expect(entry.apply(plan, ctx)).toEqual(plan);
    const r = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    expect(r.choices.some((c) => c.leverId === entry.id)).toBe(false);
    expect(r.unpriced).toEqual([{ leverId: entry.id, reason: entry.unpriced }]);
  },
  'taxes/gifts-early': () => {
    const p = price('taxes/gifts-early', fixtureHousehold());
    expect(p.effect).toBeLessThan(-100_000);
    expect(p.applied.oneTime[0]).toMatchObject({ amount: 100_000, when: { year: 2030, month: 1 }, category: 'gifts', fromAccountId: 'brokerage' });
    expect(p.entry.reversibility).toBe('irreversible');
  },
  'income-and-insurance/claim-age': () => {
    const plan = fixtureHousehold();
    const ids = entries('income-and-insurance/claim-age', plan).map((e) => e.id);
    expect(ids).toEqual(['income.claim-age:person-1:62', 'income.claim-age:person-1:67', 'income.claim-age:person-2:62', 'income.claim-age:person-2:70', 'income.claim-ages-joint:62', 'income.claim-ages-joint:67', 'income.claim-ages-joint:70']);
    const p = price('income-and-insurance/claim-age', plan, (e) => e.id === 'income.claim-age:person-1:62');
    expect(benefitFor(p.applied, 'person-1')!.claimAge).toBe(62);
    expect(benefitFor(p.applied, 'person-2')!.claimAge).toBe(67);
    expect(p.after.years.find((y) => y.year === 2031)!.benefits).toBeGreaterThan(0);
    expect(p.ctx.baseline.years.find((y) => y.year === 2031)!.benefits).toBe(0);
    const joint = price('income-and-insurance/claim-age', plan, (e) => e.id === 'income.claim-ages-joint:70');
    expect(usPlan(joint.applied).benefits.every((x) => x.claimAge === 70)).toBe(true);
    expect(joint.effect).not.toBe(0);
    const none = fixtureHousehold();
    usPlan(none).benefits = [];
    expect(entries('income-and-insurance/claim-age', none)).toEqual([]);
  },
  'income-and-insurance/pension-election': () => {
    const plan = fixtureHousehold();
    expect(entries('income-and-insurance/pension-election', plan)).toEqual([]);
    plan.income.push({ id: 'pension-1', label: 'pension', ownerId: 'person-1', kind: 'pension', amountPerYear: 30_000, from: { year: 2030, month: 1 }, to: null, colaCategory: 'none', taxable: true, survivorPct: 50 });
    const p = price('income-and-insurance/pension-election', plan);
    expect(p.entry.id).toBe('income.pension-election:pension-1');
    expect(p.applied.income.some((s) => s.id === 'pension-1')).toBe(false);
    expect(p.applied.income.find((s) => s.id === 'pension-1:lump-sum')).toMatchObject({ kind: 'windfall', amountPerYear: 500_000, taxable: false, toAccountId: 'ira-1', from: { year: 2030, month: 1 }, to: { year: 2030, month: 1 } });
    expect(p.effect).not.toBe(0);
  },
  'income-and-insurance/annuity': () => {
    const p = price('income-and-insurance/annuity', fixtureHousehold());
    expect(p.effect).toBeLessThan(0); // a fixed 7% payout against a 7.5% return over 27 years
    const premium = p.applied.oneTime.find((o) => o.id === 'lever:annuity-premium')!;
    const income = p.applied.income.find((s) => s.id === 'lever:annuity-income')!;
    expect(premium.when).toEqual({ year: 2039, month: 1 });
    const before = p.ctx.baseline.years.find((y) => y.year === 2038)!;
    // the premium is today's dollars deflated by the purchase year's own factor; the payout is nominal and flat (Decision 91)
    const buying = p.ctx.baseline.years.find((y) => y.year === 2039)!;
    expect(premium.amount * buying.deflator).toBeCloseTo(before.liquidEnd * 0.2, 4);
    expect(income.amountPerYear).toBeCloseTo(before.liquidEnd * 0.2 * 0.07, 6);
    expect(income).toMatchObject({ kind: 'annuity', taxable: true, survivorPct: 100, to: null, colaCategory: 'none' });
  },
  'income-and-insurance/drop-life-insurance': () => {
    const plan = fixtureHousehold();
    expect(entries('income-and-insurance/drop-life-insurance', plan)[0]!.applies(plan, createLeverContext(plan, packs, opts))).toBeNull();
    plan.budget.push({ id: 'life', category: 'insurance', label: 'term life insurance', amount: 200, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'everywhere' });
    const p = price('income-and-insurance/drop-life-insurance', plan);
    expect(p.effect).toBeGreaterThan(0);
    expect(p.applied.budget.find((l) => l.id === 'life')!.end).toEqual({ year: 2030, month: 1 });
    expect(p.applied.budget.find((l) => l.id === 'insurance')!.end).toBeNull();
  },
  'healthcare-and-care/income-under-credit': () => {
    const p = price('healthcare-and-care/income-under-credit', fixtureHousehold());
    expect(p.applied.strategy?.withdrawal?.[0]?.policy.kind).toBe('incomeCeiling');
    // Decision 107: the lever applies the policy at its defaults, so it climbs, and its words say so
    expect(p.applied.strategy?.withdrawal?.[0]?.policy).toEqual({ kind: 'incomeCeiling', fplPct: 400, marginToday: 2_000 });
    expect(p.entry.description).toContain('lifted over the line where the credit starts');
    expect(Number.isFinite(p.effect)).toBe(true);
    const retired = noHealthcare(fixtureHousehold());
    expect(entries('healthcare-and-care/income-under-credit', retired)[0]!.applies(retired, createLeverContext(retired, packs, opts))).toBeNull();
  },
  'healthcare-and-care/plan-tier': () => {
    const plan = fixtureHousehold();
    expect(entries('healthcare-and-care/plan-tier', plan).map((e) => e.id)).toEqual(['health.tier:bronze', 'health.tier:gold']);
    const bronze = price('healthcare-and-care/plan-tier', plan, (e) => e.id === 'health.tier:bronze');
    const gold = price('healthcare-and-care/plan-tier', plan, (e) => e.id === 'health.tier:gold');
    expect(bronze.effect).toBeGreaterThan(0);
    expect(gold.effect).toBeLessThan(0);
    expect(usPlan(bronze.applied).coverage.segments.filter((s) => s.coverage === 'marketplace').every((s) => s.tier === 'bronze')).toBe(true);
    expect(usPlan(bronze.applied).coverage.segments.filter((s) => s.coverage === 'medicare').every((s) => s.tier === undefined)).toBe(true);
    expect(bronze.entry.binding).toEqual({ kind: 'healthcare-tier' });
    expect(entries('healthcare-and-care/plan-tier', noHealthcare(plan))).toEqual([]);
  },
  'healthcare-and-care/supplemental': () => {
    const plan = fixtureHousehold();
    expect(entries('healthcare-and-care/supplemental', plan).map((e) => e.id)).toEqual(['health.supplemental:N', 'health.supplemental:none']);
    const n = price('healthcare-and-care/supplemental', plan, (e) => e.id === 'health.supplemental:N');
    const none = price('healthcare-and-care/supplemental', plan, (e) => e.id === 'health.supplemental:none');
    expect(n.effect).toBeGreaterThan(0);
    expect(none.effect).toBeGreaterThan(n.effect);
    expect(usPlan(n.applied).coverage.segments.filter((s) => s.coverage === 'medicare').every((s) => s.medigapLetter === 'N')).toBe(true);
    expect(usPlan(none.applied).coverage.segments.filter((s) => s.coverage === 'medicare').every((s) => s.medigapLetter === undefined)).toBe(true);
    expect(n.entry.binding).toEqual({ kind: 'supplemental' });
  },
  'healthcare-and-care/ltc': () => {
    const plan = fixtureHousehold();
    expect(entries('healthcare-and-care/ltc', plan).map((e) => e.id)).toEqual(['health.ltc:insured', 'health.ltc:public-safety-net']);
    const insured = price('healthcare-and-care/ltc', plan, (e) => e.id === 'health.ltc:insured');
    expect(insured.effect).toBeLessThan(0);
    expect(insured.applied.ltc).toEqual({ approach: 'insured', insurancePremiumAnnual: 396_000 * 0.025 });
    expect(insured.applied.budget.find((l) => l.id === 'lever:ltc-premium')).toMatchObject({ amount: 9_900, frequency: 'yearly', end: { year: 2054, month: 12 } });
    expect(insured.entry.extras!(insured.ctx.baseline, insured.after, plan, insured.applied)).toEqual({ reserveTodayDollars: 396_000 });
    const safety = price('healthcare-and-care/ltc', plan, (e) => e.id === 'health.ltc:public-safety-net');
    expect(safety.effect).toBe(0);
    expect(safety.entry.extras!(safety.ctx.baseline, safety.after, plan, safety.applied)).toEqual({ reserveTodayDollars: 0 });
    // from an insured plan, the self-fund row spends the reserve at 85
    const insuredPlan = fixtureHousehold();
    insuredPlan.ltc = { approach: 'insured' };
    const self = price('healthcare-and-care/ltc', insuredPlan, (e) => e.id === 'health.ltc:self-fund');
    expect(self.applied.oneTime[0]).toMatchObject({ amount: 396_000, when: { year: 2054, month: 1 }, category: 'healthcare' });
    expect(self.effect).toBeLessThan(0);
    // no nursing median in the pack: no rows
    const bare = Object.fromEntries(Object.entries(packs).map(([id, p]) => [id, id === 'us' ? withoutLtc(p) : p]));
    const ctx = { ...createLeverContext(plan, bare, opts), packs: bare };
    expect(CATALOGUE['healthcare-and-care/ltc']!.entries(plan, ctx)).toEqual([]);
  },
};

describe('lever catalogue registry (criterion 32a)', () => {
  it('every catalogue file is registered and has a pricing test, and every registered or tested id is a file', () => {
    const files: string[] = [];
    for (const group of readdirSync(CATALOGUE_DIR)) {
      const dir = join(CATALOGUE_DIR, group);
      if (!statSync(dir).isDirectory()) continue;
      for (const f of readdirSync(dir)) if (f.endsWith('.ts')) files.push(`${group}/${f.replace(/\.ts$/, '')}`);
    }
    files.sort();
    expect(files.length).toBeGreaterThanOrEqual(36);
    expect(Object.keys(CATALOGUE).sort()).toEqual(files);
    expect(Object.keys(TESTS).sort()).toEqual(files);
  });

  it('rows follow the plan\'s entities: a renter with no pension or mortgage sees no election, payoff or downsizing rows; a pension adds the election row', () => {
    const plan = fixtureHousehold();
    plan.realEstate = [];
    const ids = priceLevers(plan, packs, { ...opts, mcPaths: 0 }).choices.map((c) => c.leverId);
    expect(ids.some((id) => id.startsWith('income.pension-election:'))).toBe(false);
    expect(ids).not.toContain('housing.pay-off-mortgage');
    expect(ids).not.toContain('housing.downsize');
    expect(ids).not.toContain('housing.sell-and-rent');
    expect(ids).not.toContain('housing.reverse-mortgage');
    plan.income.push({ id: 'pension-1', label: 'pension', ownerId: 'person-1', kind: 'pension', amountPerYear: 30_000, from: { year: 2030, month: 1 }, to: null, colaCategory: 'none', taxable: true });
    const more = priceLevers(plan, packs, { ...opts, mcPaths: 0 }).choices.map((c) => c.leverId);
    expect(more).toContain('income.pension-election:pension-1');
  });
});

describe('each catalogue entry priced against a fixture', () => {
  for (const [file, test] of Object.entries(TESTS)) it(file, test);
});
