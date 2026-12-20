// Review faults in the levers and the United States module (Decision 91, criterion 55): each test here failed before
// its fix. Panel failures first (a home with a typed property tax, a home not bought yet, a spouse with no benefit of
// their own, a pack gap only the combined run hits), then the rows that priced the wrong money.

import type { Pack } from '@planner/packs';
import { describe, expect, it } from 'vitest';
import { CATALOGUE, createLeverContext, priceLevers, runProjection, type CatalogueModule, type LeverContext, type LeverEntry, type Plan, usPlan } from '../src/index.js';
import { primaryHome } from '../src/levers/catalogue/housing/downsize.js';
import { benefitsForMonth, claimAdjustmentFactor, entitlement } from '../src/modules/us/benefits.js';
import { creditMonthlyAt, lawInForce } from '../src/modules/us/healthcare.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';
import { shippedPacks } from './fixtures/shipped.js';

const opts = { band: 'expected' as const, startYear: 2026 };

function context(plan: Plan, packs: Record<string, Pack> = fixturePacks()): LeverContext {
  return createLeverContext(plan, packs, opts);
}

function entriesOf(file: string, plan: Plan, ctx: LeverContext): LeverEntry[] {
  const module = CATALOGUE[file];
  if (!module) throw new Error(`${file} is not registered`);
  return module.entries(plan, ctx);
}

function entryOf(file: string, plan: Plan, ctx: LeverContext, id?: string): LeverEntry {
  const found = entriesOf(file, plan, ctx).find((e) => id === undefined || e.id === id);
  if (!found) throw new Error(`${file} has no entry ${id ?? ''} for this plan`);
  return found;
}

function ids(r: { choices: { leverId: string }[]; unpriced: { leverId: string }[] }): string[] {
  return [...r.choices.map((c) => c.leverId), ...r.unpriced.map((u) => u.leverId)];
}

/** Registers a catalogue module for one test and removes it after, whatever happens. */
function withModule<T>(key: string, module: CatalogueModule, fn: () => T): T {
  if (CATALOGUE[key]) throw new Error(`${key} is already registered`);
  CATALOGUE[key] = module;
  try {
    return fn();
  } finally {
    delete CATALOGUE[key];
  }
}

describe('housing levers', () => {
  it('downsize keeps the typed property tax', () => {
    // a location whose packs carry no property tax rule: the household's typed figure is the only source
    const packs = fixturePacks();
    delete packs['us/nv']!.housing!.propertyTax;
    const plan = fixtureHousehold();
    const home = plan.realEstate[0]!;
    home.locationId = 'us/nv';
    home.value = 800_000;
    home.propertyTaxAnnual = 8_000;
    const ctx = context(plan, packs);
    const entry = entryOf('housing/downsize', plan, ctx);
    const applied = entry.apply(plan, ctx);
    const smaller = applied.realEstate.find((r) => r.id === 'home:downsized')!;
    expect(smaller.propertyTaxAnnual).toBe(4_800);
    const after = runProjection(applied, packs, { ...opts, lean: true });
    expect(Number.isFinite(after.headline.netWorthAtLongevityToday)).toBe(true);
  });

  it('downsize adds no property tax when none was typed', () => {
    const plan = fixtureHousehold();
    const ctx = context(plan);
    const applied = entryOf('housing/downsize', plan, ctx).apply(plan, ctx);
    expect('propertyTaxAnnual' in applied.realEstate.find((r) => r.id === 'home:downsized')!).toBe(false);
  });

  it('housing levers skip a home not bought yet', () => {
    const plan = fixtureHousehold();
    plan.realEstate = [
      { id: 'next', label: 'next', locationId: 'us/ca/fremont', value: 900_000, purchasePrice: 900_000, isPrimaryHome: true, insuranceAnnual: 2_000, maintenancePctOfValue: 1, plannedPurchase: { when: { year: 2030, month: 1 }, fromAccountId: 'brokerage' } },
    ];
    expect(primaryHome(plan)).toBeUndefined();
    const r = priceLevers(plan, fixturePacks(), { ...opts, mcPaths: 0 });
    const seen = ids(r);
    for (const id of ['housing.downsize', 'housing.sell-and-rent', 'housing.reverse-mortgage']) expect(seen).not.toContain(id);
    expect(r.choices.length).toBeGreaterThan(10);
  }, 60_000);

  it('housing levers skip a household already moving', () => {
    const plan = fixtureHousehold();
    plan.realEstate[0]!.plannedSale = { when: { year: 2028, month: 6 }, proceedsToAccountId: 'brokerage', sellingCostPct: 6 };
    plan.realEstate.push({ id: 'next', label: 'next', locationId: 'us/ca/fremont', value: 900_000, purchasePrice: 900_000, isPrimaryHome: true, plannedPurchase: { when: { year: 2028, month: 6 }, fromAccountId: 'brokerage' } });
    expect(primaryHome(plan)).toBeUndefined();
  });
});

describe('spousal top-up', () => {
  it('spousal top-up with a zero own benefit', () => {
    const rules = fixturePacks()['us']!.socialInsurance!;
    const a = { id: 'a', label: 'a', birth: { year: 1959, month: 1 }, retirement: { year: 2025, month: 1 }, longevityAge: 95 };
    const b = { ...a, id: 'b', label: 'b' };
    const out = benefitsForMonth({ entitlements: [entitlement(a, { id: 'a', personId: 'a', piaMonthly: 3_000, claimAge: 67 }, rules), entitlement(b, { id: 'b', personId: 'b', piaMonthly: 0, claimAge: 67 }, rules)], alive: [true, true], deathMonth: [null, null], ym: { year: 2027, month: 1 }, rules });
    const factor = Math.min(1, claimAdjustmentFactor(rules, 1959, 67));
    expect(out[1]).toBeCloseTo((rules.spousalMaxPctOfPrimary / 100) * 3_000 * factor, 6);
    expect(out[1]).toBeGreaterThan(0);

    const plan = fixtureHousehold();
    plan.household.people[0] = { ...plan.household.people[0]!, birth: { year: 1959, month: 1 } };
    plan.household.people[1] = { ...plan.household.people[1]!, birth: { year: 1959, month: 1 } };
    usPlan(plan).benefits = [{ id: 'b1', personId: 'person-1', piaMonthly: 3_000, claimAge: 67 }, { id: 'b2', personId: 'person-2', piaMonthly: 0, claimAge: 67 }];
    const p = runProjection(plan, fixturePacks(), { ...opts, lean: true });
    for (const y of p.years) {
      expect(Number.isFinite(y.netWorthEnd)).toBe(true);
      expect(Number.isFinite(y.benefits)).toBe(true);
    }
  });
});

describe('combined do-first run', () => {
  it('combined run survives a pack gap', () => {
    // two rows that each price alone; applied together, whichever comes second asks the pack for a gold plan it does not carry
    const packs = fixturePacks();
    const marketplace = packs['us/ca']!.healthcare!.marketplace!;
    marketplace.plans = marketplace.plans.filter((p) => p.metal === 'silver');
    const base = { group: 'spending' as const, description: 'test', reversibility: 'reversible' as const, effort: 'one-decision' as const, applies: () => 'always' };
    /** Drops one budget line; when the other row's line is already gone it also asks for a gold plan. */
    const drops = (mine: string, theirs: string) => (p: Plan) => {
      const out = structuredClone(p);
      out.budget = out.budget.filter((l) => l.id !== mine);
      if (!p.budget.some((l) => l.id === theirs)) for (const s of usPlan(out).coverage.segments) if (s.coverage === 'marketplace') s.tier = 'gold';
      return out;
    };
    const module: CatalogueModule = {
      entries: () => [
        { ...base, id: 'test.drops-gifts', label: 'drops gifts', apply: drops('gifts', 'dining') },
        { ...base, id: 'test.drops-dining', label: 'drops dining', apply: drops('dining', 'gifts') },
      ],
    };
    const r = withModule('test/combined-gap', module, () => priceLevers(fixtureHousehold(), packs, { ...opts, mcPaths: 0 }));
    const rows = r.choices.filter((c) => c.leverId.startsWith('test.'));
    expect(rows.map((c) => c.tier)).toEqual(['do-first', 'do-first']);
    expect(r.combinedDoFirst).toBeNull();
    expect(r.unpriced).toContainEqual({ leverId: 'combined-do-first', reason: expect.stringMatching(/no gold plan/) });
  }, 60_000);
});

describe('contribution type', () => {
  const contribution = { from: { year: 2026, month: 1 }, to: { year: 2029, month: 5 }, inflates: false };

  it('contribution type leaves the match behind', () => {
    const plan = fixtureHousehold();
    plan.accounts.find((a) => a.id === 'ira-1')!.contributions = [{ ...contribution, amountPerYear: 23_000, employerMatchPerYear: 6_000 }];
    const ctx = context(plan);
    const applied = entryOf('taxes/contribution-type', plan, ctx).apply(plan, ctx);
    expect(applied.accounts.find((a) => a.id === 'roth-1')!.contributions).toEqual([{ ...contribution, amountPerYear: 23_000 }]);
    expect(applied.accounts.find((a) => a.id === 'ira-1')!.contributions).toEqual([{ ...contribution, amountPerYear: 0, employerMatchPerYear: 6_000 }]);
    const after = runProjection(applied, fixturePacks(), { ...opts, lean: true });
    const y = after.years.find((r) => r.year === 2027)!;
    expect(y.contributionsOwn).toBeCloseTo(23_000, 0);
    expect(y.contributions - y.contributionsOwn).toBeCloseTo(6_000, 0);
  });

  it('contribution type moves an unmatched contribution', () => {
    const plan = fixtureHousehold();
    plan.accounts.find((a) => a.id === 'ira-1')!.contributions = [{ ...contribution, amountPerYear: 7_000 }];
    const ctx = context(plan);
    const applied = entryOf('taxes/contribution-type', plan, ctx).apply(plan, ctx);
    expect(applied.accounts.find((a) => a.id === 'ira-1')!.contributions).toEqual([]);
    expect(applied.accounts.find((a) => a.id === 'roth-1')!.contributions).toEqual([{ ...contribution, amountPerYear: 7_000 }]);
  });
});

describe('annuity', () => {
  it('annuity pays the stated rate on the stated premium', () => {
    const plan = fixtureHousehold();
    const ctx = context(plan);
    const applied = entryOf('income-and-insurance/annuity', plan, ctx).apply(plan, ctx);
    const premium = ctx.baseline.years.find((y) => y.year === 2038)!.liquidEnd * 0.2;
    const after = runProjection(applied, fixturePacks(), { ...opts, lean: true });
    expect(Math.abs(after.years.find((y) => y.year === 2039)!.oneTime - premium)).toBeLessThan(1);
    for (const year of [2039, 2040, 2050]) expect(Math.abs(after.years.find((y) => y.year === year)!.incomeBySource.annuity - premium * 0.07)).toBeLessThan(1);
  });
});

describe('claim age', () => {
  it('claim age offers only ages ahead', () => {
    const plan = fixtureHousehold();
    plan.household.people[0] = { ...plan.household.people[0]!, birth: { year: 1958, month: 1 } };
    const seen = entriesOf('income-and-insurance/claim-age', plan, context(plan)).map((e) => e.id);
    expect(seen).not.toContain('income.claim-age:person-1:62');
    expect(seen).not.toContain('income.claim-age:person-1:67');
    expect(seen).not.toContain('income.claim-ages-joint:62');
    expect(seen).not.toContain('income.claim-ages-joint:67');
    expect(seen).toContain('income.claim-age:person-2:62');
    expect(seen).toContain('income.claim-ages-joint:70');
  });

  it('claim age keeps every age for a younger person', () => {
    const plan = fixtureHousehold();
    const seen = entriesOf('income-and-insurance/claim-age', plan, context(plan)).map((e) => e.id);
    expect(seen).toEqual(expect.arrayContaining(['income.claim-age:person-1:62', 'income.claim-age:person-1:67', 'income.claim-ages-joint:62', 'income.claim-ages-joint:67']));
  });
});

describe('time and work', () => {
  /** Person 1 has a job that ended before the start year beside the running one; person 2 retired in 2024. */
  function withFinishedWork(): Plan {
    const plan = fixtureHousehold();
    plan.income.push({ id: 'old-1', label: 'old-1', ownerId: 'person-1', kind: 'work', amountPerYear: 100_000, from: { year: 2020, month: 1 }, to: { year: 2025, month: 12 }, colaCategory: 'general', taxable: true });
    plan.household.people[1] = { ...plan.household.people[1]!, retirement: { year: 2024, month: 6 } };
    const work2 = plan.income.find((s) => s.id === 'work-2')!;
    work2.from = { year: 2015, month: 1 };
    work2.to = { year: 2024, month: 5 };
    return plan;
  }

  it('retirement shifts skip finished work', () => {
    const plan = withFinishedWork();
    const ctx = context(plan);
    for (const file of ['time-and-work/retire-later', 'time-and-work/retire-earlier']) {
      const applied = entryOf(file, plan, ctx).apply(plan, ctx);
      expect(applied.income.find((s) => s.id === 'old-1')!.to).toEqual({ year: 2025, month: 12 });
      expect(applied.income.find((s) => s.id === 'work-2')!.to).toEqual({ year: 2024, month: 5 });
      expect(applied.household.people[1]!.retirement).toEqual({ year: 2024, month: 6 });
    }
    const later = entryOf('time-and-work/retire-later', plan, ctx).apply(plan, ctx);
    expect(later.income.find((s) => s.id === 'work-1')!.to).toEqual({ year: 2031, month: 5 });
    expect(later.household.people[0]!.retirement).toEqual({ year: 2031, month: 6 });
    const wages = (p: Plan) => runProjection(p, fixturePacks(), { ...opts, lean: true }).years.find((y) => y.year === 2026)!.wages;
    expect(wages(later)).toBeCloseTo(wages(plan), 6);

    // the second-earner lever shares the helper: a finished job of the second earner stays finished
    const both = fixtureHousehold();
    both.income.push({ id: 'old-2', label: 'old-2', ownerId: 'person-2', kind: 'work', amountPerYear: 50_000, from: { year: 2018, month: 1 }, to: { year: 2023, month: 12 }, colaCategory: 'general', taxable: true });
    const bothCtx = context(both);
    const second = entryOf('time-and-work/second-earner-date', both, bothCtx).apply(both, bothCtx);
    expect(second.income.find((s) => s.id === 'old-2')!.to).toEqual({ year: 2023, month: 12 });
    expect(second.income.find((s) => s.id === 'work-2')!.to).toEqual({ year: 2031, month: 5 });
  });

  it('a retired person still holding a work stream is left alone', () => {
    // the retirement date has passed but the plan still carries the income: neither is the lever's to move
    const plan = fixtureHousehold();
    plan.household.people[1] = { ...plan.household.people[1]!, retirement: { year: 2025, month: 12 } };
    const ctx = context(plan);
    for (const file of ['time-and-work/retire-later', 'time-and-work/retire-earlier']) {
      const applied = entryOf(file, plan, ctx).apply(plan, ctx);
      expect(applied.income.find((s) => s.id === 'work-2')!.to).toEqual({ year: 2029, month: 5 });
      expect(applied.household.people[1]!.retirement).toEqual({ year: 2025, month: 12 });
    }
    const part = entryOf('time-and-work/part-time', plan, ctx).apply(plan, ctx);
    expect(part.income.filter((s) => s.id.startsWith('part-time:')).map((s) => s.ownerId)).toEqual(['person-1']);
    // with one person left to retire there is no second earner
    expect(entryOf('time-and-work/second-earner-date', plan, ctx).applies(plan, ctx)).toBeNull();
    // and with nobody left to retire the retirement levers do not apply at all
    plan.household.people[0] = { ...plan.household.people[0]!, retirement: { year: 2025, month: 12 } };
    for (const file of ['time-and-work/retire-later', 'time-and-work/retire-earlier', 'time-and-work/part-time']) expect(entryOf(file, plan, context(plan)).applies(plan, context(plan))).toBeNull();
  });

  it('joint work moves with a household-wide shift and stays out of a one-person one', () => {
    const plan = fixtureHousehold();
    plan.income.find((s) => s.id === 'work-1')!.ownerId = 'joint';
    const ctx = context(plan);
    const later = entryOf('time-and-work/retire-later', plan, ctx);
    expect(later.applies(plan, ctx)).not.toBeNull();
    expect(later.apply(plan, ctx).income.find((s) => s.id === 'work-1')!.to).toEqual({ year: 2031, month: 5 });
    expect(entryOf('time-and-work/retire-earlier', plan, ctx).apply(plan, ctx).income.find((s) => s.id === 'work-1')!.to).toEqual({ year: 2027, month: 5 });
    // only joint wages: the levers still apply while someone is yet to retire
    const jointOnly = fixtureHousehold();
    for (const s of jointOnly.income) s.ownerId = 'joint';
    const jctx = context(jointOnly);
    expect(entryOf('time-and-work/retire-later', jointOnly, jctx).applies(jointOnly, jctx)).not.toBeNull();
    expect(entryOf('time-and-work/retire-later', jointOnly, jctx).apply(jointOnly, jctx).income.every((s) => s.to!.year === 2031)).toBe(true);
    // with everyone retired, joint wages are left alone and the lever does not apply
    for (let i = 0; i < 2; i++) jointOnly.household.people[i] = { ...jointOnly.household.people[i]!, retirement: { year: 2025, month: 12 } };
    expect(entryOf('time-and-work/retire-later', jointOnly, context(jointOnly)).applies(jointOnly, context(jointOnly))).toBeNull();
    // part-time is per person: a joint stream is nobody's own final income, as before
    const part = entryOf('time-and-work/part-time', plan, ctx).apply(plan, ctx);
    expect(part.income.filter((s) => s.id.startsWith('part-time:')).map((s) => s.ownerId)).toEqual(['person-2']);
  });

  it('part-time counts running work only', () => {
    const plan = withFinishedWork();
    const ctx = context(plan);
    const applied = entryOf('time-and-work/part-time', plan, ctx).apply(plan, ctx);
    const added = applied.income.filter((s) => s.id.startsWith('part-time:'));
    expect(added.map((s) => s.ownerId)).toEqual(['person-1']);
    expect(added[0]!.amountPerYear).toBe(62_500);
  });
});

describe('supplemental plan', () => {
  it('supplemental letter change drops the old quote', () => {
    const plan = fixtureHousehold();
    const medicare = usPlan(plan).coverage.segments.filter((s) => s.coverage === 'medicare');
    medicare[0]!.medigapPremiumOverrideMonthly = 300;
    medicare[1]!.medigapLetter = 'N';
    medicare[1]!.medigapPremiumOverrideMonthly = 150;
    const ctx = context(plan);
    const applied = entryOf('healthcare-and-care/supplemental', plan, ctx, 'health.supplemental:N').apply(plan, ctx);
    const after = usPlan(applied).coverage.segments.filter((s) => s.coverage === 'medicare');
    expect(after[0]!.medigapLetter).toBe('N');
    expect('medigapPremiumOverrideMonthly' in after[0]!).toBe(false);
    // a segment already on the letter keeps the quote the household typed for it
    expect(after[1]!.medigapPremiumOverrideMonthly).toBe(150);
    const none = entryOf('healthcare-and-care/supplemental', plan, ctx, 'health.supplemental:none').apply(plan, ctx);
    for (const s of usPlan(none).coverage.segments.filter((x) => x.coverage === 'medicare')) expect('medigapPremiumOverrideMonthly' in s).toBe(false);

    // priced: person 1 turns 65 in 2034; with the quote gone the year is priced on the pack's N rate, below the G quote
    const single = fixtureHousehold();
    for (const s of usPlan(single).coverage.segments) if (s.coverage === 'medicare') s.medigapPremiumOverrideMonthly = 300;
    const sctx = context(single);
    const switched = entryOf('healthcare-and-care/supplemental', single, sctx, 'health.supplemental:N').apply(single, sctx);
    const premiums = (p: Plan) => runProjection(p, fixturePacks(), { ...opts, lean: true }).years.find((y) => y.year === 2040)!.healthcarePremiums;
    expect(premiums(switched)).toBeLessThan(premiums(single));
  });

  it('supplemental letter with no public rate is unpriced', () => {
    const packs = fixturePacks();
    const medicare = packs['us']!.healthcare!.medicare!;
    medicare.medigap = medicare.medigap.filter((m) => m.letter !== 'N');
    const plan = fixtureHousehold();
    for (const s of usPlan(plan).coverage.segments) if (s.coverage === 'medicare') s.medigapPremiumOverrideMonthly = 300;
    const r = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    expect(r.unpriced.map((u) => u.leverId)).toContain('health.supplemental:N');
    expect(r.choices.map((c) => c.leverId)).not.toContain('health.supplemental:N');
  }, 60_000);
});

describe('guardrails', () => {
  it("guardrails stay inside the line's dates", () => {
    const plan = fixtureHousehold();
    plan.budget.find((l) => l.id === 'leisure')!.start = { year: 2028, month: 1 };
    plan.budget.find((l) => l.id === 'dining')!.end = { year: 2027, month: 6 };
    const real = context(plan);
    // a baseline whose first year lost money, so 2027 is the guarded year
    const years = real.baseline.years.map((y, i) => (i === 0 ? { ...y, growth: { brokerage: -1 } } : y));
    const ctx: LeverContext = { ...real, baseline: { ...real.baseline, years } };
    const applied = entryOf('spending/guardrails', plan, ctx).apply(plan, ctx);
    const cut = (id: string) => applied.budget.find((l) => l.id === `${id}:guardrail:2027`);
    expect(cut('leisure')).toBeUndefined();
    expect(cut('dining')).toMatchObject({ start: { year: 2027, month: 1 }, end: { year: 2027, month: 6 }, amount: -45 });
    expect(cut('transport')).toMatchObject({ start: { year: 2027, month: 1 }, end: { year: 2027, month: 12 } });
  });
});

describe('enhanced premium credits', () => {
  it('enhanced credit switch selects the enhanced law', () => {
    const laws = shippedPacks('2026-11-12')['us']!.healthcare!.subsidy!.laws!;
    for (const year of [2026, 2027, 2035]) {
      const on = lawInForce(laws, year, true);
      expect(on.eligibilityCliffFplPct).toBeNull();
      expect(creditMonthlyAt(on, 100_000, 21_640, 1_500, 1_500)).toBeCloseTo(791.67, 2);
      const off = lawInForce(laws, year, false);
      expect(off.eligibilityCliffFplPct).toBe(400);
      expect(creditMonthlyAt(off, 100_000, 21_640, 1_500, 1_500)).toBe(0);
    }
    // while the enhanced law itself runs, the switch changes nothing
    expect(lawInForce(laws, 2025, false)).toBe(lawInForce(laws, 2025, true));
  });

  it('enhanced credit switch with no flagged law', () => {
    const laws = structuredClone(fixturePacks()['us']!.healthcare!.subsidy!.laws!);
    expect(lawInForce(laws, 2027, true).eligibilityCliffFplPct).toBeNull();
    for (const l of laws) delete l.extendable;
    expect(lawInForce(laws, 2027, true)).toBe(lawInForce(laws, 2027, false));
  });
});

describe('marketplace members', () => {
  function tiers(first: 'bronze' | 'silver' | 'gold', second: 'bronze' | 'silver' | 'gold'): Plan {
    const plan = fixtureHousehold();
    for (const s of usPlan(plan).coverage.segments) if (s.coverage === 'marketplace') s.tier = s.personId === 'person-1' ? first : second;
    return plan;
  }
  const gross = (plan: Plan, personId: string) => runProjection(plan, fixturePacks(), opts).healthcare.find((h) => h.year === 2026 && h.personId === personId)!.grossPremium;

  it("marketplace prices each member's own plan", () => {
    const mixed = tiers('bronze', 'gold');
    expect(gross(mixed, 'person-2')).toBeCloseTo(gross(tiers('gold', 'gold'), 'person-2'), 6);
    expect(gross(mixed, 'person-1')).toBeCloseTo(gross(tiers('bronze', 'bronze'), 'person-1'), 6);
    expect(gross(mixed, 'person-2')).toBeGreaterThan(gross(tiers('bronze', 'bronze'), 'person-2'));
  });

  it('marketplace members in two places warn', () => {
    const plan = fixtureHousehold();
    for (const s of usPlan(plan).coverage.segments) if (s.coverage === 'marketplace' && s.personId === 'person-2') s.locationId = 'us/ca/cheaptown';
    const p = runProjection(plan, fixturePacks(), opts);
    expect(p.warnings.some((w) => w.includes('us/ca/cheaptown') && w.includes('us/ca/fremont'))).toBe(true);
    expect(Number.isFinite(p.headline.netWorthAtLongevityToday)).toBe(true);
  });

  it("a member elsewhere is priced on the first member's plan, whatever their own segment names", () => {
    // fx-silver-9 and gold-9 are offered only in cheaptown's rating area; neither is looked up in the first member's
    const packs = fixturePacks();
    const marketplace = packs['us/ca']!.healthcare!.marketplace!;
    marketplace.plans.push({ ...marketplace.plans.find((x) => x.id === 'fx-gold-1')!, id: 'gold-9', ratingAreaId: 'us-ca-9' });
    const grossIn = (plan: Plan) => runProjection(plan, packs, opts).healthcare.find((h) => h.year === 2026 && h.personId === 'person-2')!.grossPremium;
    const asFirst = grossIn(fixtureHousehold());
    for (const own of [{ planId: 'fx-silver-9' }, { planId: 'gold-9' }, { tier: 'gold' as const }]) {
      const plan = fixtureHousehold();
      const second = usPlan(plan).coverage.segments.find((s) => s.coverage === 'marketplace' && s.personId === 'person-2')!;
      delete second.tier;
      Object.assign(second, own, { locationId: 'us/ca/cheaptown' });
      expect(grossIn(plan)).toBeCloseTo(asFirst, 6);
    }
    // the first member on bronze: the member elsewhere follows them, and the warning says whose plan prices it
    const bronze = fixtureHousehold();
    for (const s of usPlan(bronze).coverage.segments) if (s.coverage === 'marketplace' && s.personId === 'person-1') s.tier = 'bronze';
    const moved = structuredClone(bronze);
    const second = usPlan(moved).coverage.segments.find((s) => s.coverage === 'marketplace' && s.personId === 'person-2')!;
    second.locationId = 'us/ca/cheaptown';
    second.tier = 'gold';
    const allBronze = structuredClone(bronze);
    for (const s of usPlan(allBronze).coverage.segments) if (s.coverage === 'marketplace') s.tier = 'bronze';
    expect(grossIn(moved)).toBeCloseTo(grossIn(allBronze), 6);
    expect(runProjection(moved, packs, opts).warnings.some((w) => w.includes("person-1's plan"))).toBe(true);
  });
});

describe('long-term care', () => {
  it('long-term care approaches do not stack', () => {
    const plan = fixtureHousehold();
    const ctx = context(plan);
    const insure = entryOf('healthcare-and-care/ltc', plan, ctx, 'health.ltc:insured');
    const insured = insure.apply(plan, ctx);
    expect(insured.budget.filter((l) => l.id === 'lever:ltc-premium').length).toBe(1);
    expect(insure.apply(insured, ctx).budget.filter((l) => l.id === 'lever:ltc-premium').length).toBe(1);
    const net = entryOf('healthcare-and-care/ltc', plan, ctx, 'health.ltc:public-safety-net').apply(insured, ctx);
    expect(net.budget.some((l) => l.id === 'lever:ltc-premium')).toBe(false);
    // and the other way: a self-funded reserve does not survive a later approach
    const safety = fixtureHousehold();
    safety.ltc = { approach: 'public-safety-net' };
    const sctx = context(safety);
    const reserved = entryOf('healthcare-and-care/ltc', safety, sctx, 'health.ltc:self-fund').apply(safety, sctx);
    expect(reserved.oneTime.filter((o) => o.id === 'lever:ltc-reserve').length).toBe(1);
    expect(entryOf('healthcare-and-care/ltc', safety, sctx, 'health.ltc:insured').apply(reserved, sctx).oneTime.some((o) => o.id === 'lever:ltc-reserve')).toBe(false);
  });
});
