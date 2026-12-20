// Issue 135: an empty required number made every year's tax NaN and the settlement report "$NaN" in every year. The
// projection names the field with a PlanError instead; numbers the engine reads as zero when absent stay optional.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { contractHousehold, exploreClaiming, PlanError, runMonteCarlo, runProjection, type Plan } from '../src/index.js';
import { INFLATION_CATEGORIES } from '../src/inflation.js';

const packs = shippedPacks('2026-11-12');
const run = (p: Plan) => runProjection(p, packs, { band: 'expected', startYear: 2026 });
const caught = (p: Plan): unknown => {
  try {
    run(p);
  } catch (e) {
    return e;
  }
  return undefined;
};
const household = (id: string): Plan => structuredClone(contractHousehold(id)!) as Plan;
/** Set `path` (dotted, numeric segments index arrays) on a copy of the household to `value`; undefined deletes it. */
const withValue = (id: string, path: string, value: unknown): Plan => {
  const p = household(id) as unknown as Record<string, unknown>;
  const keys = path.split('.');
  let cur = p as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) cur = cur[k] as Record<string, unknown>;
  const last = keys[keys.length - 1]!;
  if (value === undefined) delete cur[last];
  else cur[last] = value;
  return p as unknown as Plan;
};
const nanWarnings = (p: Plan): string[] => [...run(p).warnings].filter((w) => w.includes('NaN'));

// Every case the reproduction on #135 found, with the name the refusal must carry.
const CASES: [household: string, path: string, named: (p: Plan) => string][] = [
  ['early-retiree', 'income.0.amountPerYear', (p) => `income.${p.income[0]!.id}.amountPerYear`],
  ['early-retiree', 'budget.0.amount', (p) => `budget.${p.budget[0]!.id}.amount`],
  ['early-retiree', 'assumptions.inflationProfile.ratesPct.general', () => 'assumptions.inflationProfile.ratesPct.general'],
  ['early-retiree', 'assumptions.inflationProfile.benefitColaPct', () => 'assumptions.inflationProfile.benefitColaPct'],
  ['conversion-window', 'accounts.0.contributions.0.amountPerYear', (p) => `accounts.${p.accounts[0]!.id}.contributions[0].amountPerYear`],
  ['conversion-window', 'transfers.0.amount', (p) => `transfers.${p.transfers[0]!.id}.amount`],
  ['sell-the-home', 'realEstate.0.value', (p) => `realEstate.${p.realEstate[0]!.id}.value`],
  ['sell-the-home', 'realEstate.0.purchaseDate.year', (p) => `realEstate.${p.realEstate[0]!.id}.purchaseDate`],
  ['sell-the-home', 'realEstate.0.plannedSale.sellingCostPct', (p) => `realEstate.${p.realEstate[0]!.id}.plannedSale.sellingCostPct`],
  ['sell-the-home', 'assumptions.inflationProfile.housingAppreciationPct', () => 'assumptions.inflationProfile.housingAppreciationPct'],
];

describe('an empty required number is named, not carried as NaN (issue 135)', () => {
  for (const [id, path, named] of CASES) {
    it(`${id}: ${path} absent`, () => {
      const p = withValue(id, path, undefined);
      const e = caught(p);
      expect(e).toBeInstanceOf(PlanError);
      expect((e as Error).message).toContain(named(household(id)));
      expect((e as Error).message).toContain('is missing');
    });
  }

  it('null, a string and NaN are refused the same as an absent amount', () => {
    for (const bad of [null, '500', Number.NaN, Number.POSITIVE_INFINITY]) {
      const e = caught(withValue('early-retiree', 'budget.0.amount', bad));
      expect(e, String(bad)).toBeInstanceOf(PlanError);
      expect((e as Error).message).toContain(`budget.${household('early-retiree').budget[0]!.id}.amount`);
    }
  });

  it('a one-time expense, a debt owing money and a travel leg are checked', () => {
    const p = household('early-retiree');
    p.oneTime = [{ id: 'roof', label: 'Roof', amount: undefined as never, when: { year: 2030, month: 6 }, category: 'housing' }];
    expect((caught(p) as Error).message).toContain('oneTime.roof.amount');
    const d = household('early-retiree');
    d.debts = [{ id: 'car', label: 'Car', kind: 'auto', balance: 10_000, ratePct: 5 } as never];
    expect((caught(d) as Error).message).toContain('debts.car.paymentMonthly');
    const t = household('early-retiree');
    t.itineraries = [{ id: 'trip', label: 'Trip', legs: [{ nights: 7, transportToNext: 500 } as never], recurrence: 'once', firstYear: 2030, lastYear: null }];
    expect((caught(t) as Error).message).toContain('itineraries.trip.legs[0].lodgingPerNight');
  });

  it('a custom inflation preset needs every category; official needs the general rate; lived needs none from the plan', () => {
    const c = household('early-retiree');
    c.assumptions.inflationProfile = { ...c.assumptions.inflationProfile, preset: 'custom', ratesPct: Object.fromEntries(INFLATION_CATEGORIES.map((k) => [k, 2.5])) as never };
    expect(caught(c)).toBeUndefined();
    delete (c.assumptions.inflationProfile.ratesPct as Partial<Record<string, number>>)['food'];
    expect((caught(c) as Error).message).toContain('assumptions.inflationProfile.ratesPct.food');
    const o = household('early-retiree');
    o.assumptions.inflationProfile = { ...o.assumptions.inflationProfile, preset: 'official', ratesPct: { general: 2.5 } as never };
    expect(caught(o)).toBeUndefined();
    delete (o.assumptions.inflationProfile.ratesPct as Partial<Record<string, number>>)['general'];
    expect((caught(o) as Error).message).toContain('assumptions.inflationProfile.ratesPct.general');
    const l = household('early-retiree');
    l.assumptions.inflationProfile = { ...l.assumptions.inflationProfile, preset: 'lived', ratesPct: {} as never };
    expect(caught(l)).toBeUndefined();
  });

  it('a debt lump sum with no amount is named', () => {
    const p = household('early-retiree');
    p.debts = [{ id: 'car', label: 'Car', kind: 'auto', balance: 10_000, ratePct: 5, paymentMonthly: 100, lumpSum: { when: { year: 2026, month: 6 } } } as never];
    expect((caught(p) as Error).message).toContain('debts.car.lumpSum.amount');
  });

  it('a spend-down target with no floor or age, a guardrails policy and a withdrawal policy missing a number are named', () => {
    const person = household('early-retiree').household.people[0]!.id;
    const withSpending = (policy: unknown, start: unknown = { kind: 'start' }): Plan => {
      const p = household('early-retiree');
      p.strategy = { spending: [{ id: 's1', start, policy } as never] };
      return p;
    };
    expect((caught(withSpending({ kind: 'target', personId: person, age: 85 })) as Error).message).toContain('strategy.spending[0].policy.floorToday');
    expect((caught(withSpending({ kind: 'target', personId: person, floorToday: 100_000 })) as Error).message).toContain('strategy.spending[0].policy.age');
    expect((caught(withSpending({ kind: 'guardrails', upperPct: 20, lowerPct: 20, cutPct: 10, raisePct: 10, maxCutPct: 30 })) as Error).message).toContain('strategy.spending[0].policy.maxRaisePct');
    expect((caught(withSpending({ kind: 'budget' }, { kind: 'age', personId: person })) as Error).message).toContain('strategy.spending[0].start.age');
    const w = household('early-retiree');
    w.strategy = { withdrawal: [{ id: 'w1', start: { kind: 'start' }, policy: { kind: 'incomeCeiling', fplPct: 400 } } as never] };
    expect((caught(w) as Error).message).toContain('strategy.withdrawal[0].policy.marginToday');
  });

  it('a purchase date or any date whose year is NaN is named (Codex round 2)', () => {
    const p = withValue('sell-the-home', 'realEstate.0.purchaseDate.year', Number.NaN);
    expect((caught(p) as Error).message).toContain(`realEstate.${household('sell-the-home').realEstate[0]!.id}.purchaseDate`);
  });

  it('daily spending on a travel leg must be numbers where given; a category left out is fine (Codex round 2)', () => {
    const trip = (dailySpend: Record<string, unknown>): Plan => {
      const t = household('early-retiree');
      t.itineraries = [{ id: 'trip', label: 'Trip', legs: [{ nights: 7, lodgingPerNight: 100, transportToNext: 500, dailySpend } as never], recurrence: 'once', firstYear: 2030, lastYear: null }];
      return t;
    };
    expect(caught(trip({ dining: 40 }))).toBeUndefined();
    expect((caught(trip({ groceries: Number.NaN })) as Error).message).toContain('itineraries.trip.legs[0].dailySpend.groceries');
    expect((caught(trip({ dining: undefined })) as Error).message).toContain('itineraries.trip.legs[0].dailySpend.dining');
  });

  it('an optional number may be left out, but one that is given must be a number (Codex round 2 lead)', () => {
    const cases: [string, string, (p: Plan) => string][] = [
      ['early-retiree', 'accounts.0.taxable.costBasis', (p) => `accounts.${p.accounts[0]!.id}.taxable.costBasis`],
      ['sell-the-home', 'realEstate.0.insuranceAnnual', (p) => `realEstate.${p.realEstate[0]!.id}.insuranceAnnual`],
      ['with-pension', 'income.2.survivorPct', (p) => `income.${p.income[2]!.id}.survivorPct`],
    ];
    for (const [id, path, named] of cases) {
      expect((caught(withValue(id, path, Number.NaN)) as Error).message, path).toContain(named(household(id)));
      expect(caught(withValue(id, path, undefined)), `${path} absent`).toBeUndefined();
    }
  });

  it('rent on a rented calendar segment must be a number, in a pattern or an override (Codex round 3)', () => {
    for (const bad of [undefined, Number.NaN, '1500']) {
      const p = household('early-retiree');
      const seg = { startMonth: 1, endMonth: 12, locationId: p.household.homeLocationId, housing: 'rent', rentPerMonth: bad };
      p.calendar = { ...p.calendar, patterns: [{ id: 'rental', fromYear: 2026, toYear: null, segments: [seg as never] }] };
      expect((caught(p) as Error).message, String(bad)).toContain('calendar.patterns.rental.segments[0].rentPerMonth');
      const o = household('early-retiree');
      o.calendar = { ...o.calendar, overrides: [{ year: 2027, segments: [seg as never] }] };
      expect((caught(o) as Error).message, String(bad)).toContain('calendar.overrides[0].segments[0].rentPerMonth');
    }
    const ok = household('early-retiree');
    ok.calendar = { ...ok.calendar, patterns: [{ id: 'rental', fromYear: 2026, toYear: null, segments: [{ startMonth: 1, endMonth: 12, locationId: ok.household.homeLocationId, housing: 'rent', rentPerMonth: 1500 }] }] };
    expect(caught(ok)).toBeUndefined();
  });

  it('an empty birth year or month is named, not a pack error or a silent January (issue 143)', () => {
    for (const bad of [undefined, null, Number.NaN, '5']) {
      const y = caught(withValue('early-retiree', 'household.people.0.birth.year', bad));
      expect(y, `year ${String(bad)}`).toBeInstanceOf(PlanError);
      expect((y as Error).message).toBe('household.people[0].birth.year is missing; give the year of birth');
      const m = caught(withValue('early-retiree', 'household.people.0.birth.month', bad));
      expect(m, `month ${String(bad)}`).toBeInstanceOf(PlanError);
      expect((m as Error).message).toBe('household.people[0].birth.month is missing; give the month of birth');
    }
    // the second person is checked too
    const couple = household('conversion-window');
    expect(couple.household.people.length).toBe(2);
    expect((caught(withValue('conversion-window', 'household.people.1.birth.month', Number.NaN)) as Error).message).toContain('household.people[1].birth.month');
  });

  it('Monte Carlo and the claiming explorer name an empty birth year before reading it (issue 143, Codex round 1)', () => {
    const o = { band: 'expected' as const, startYear: 2026, paths: 1, seed: 1 };
    for (const bad of [undefined, null, Number.NaN, '5']) {
      const p = withValue('early-retiree', 'household.people.0.birth.year', bad);
      expect(() => runMonteCarlo(p, packs, o), `Monte Carlo ${String(bad)}`).toThrow(new PlanError('household.people[0].birth.year is missing; give the year of birth'));
      expect(() => exploreClaiming(p, packs, o), `claiming ${String(bad)}`).toThrow(new PlanError('household.people[0].birth.year is missing; give the year of birth'));
    }
  });

  it('a debt with nothing owed is not refused for a missing rate or payment', () => {
    for (const balance of [0, -1]) {
      const p = household('early-retiree');
      p.debts = [{ id: 'paid', label: 'Paid off', kind: 'other', balance } as never];
      expect(caught(p), String(balance)).toBeUndefined();
    }
  });

  it('a home with no purchase date still projects (issue 90)', () => {
    expect(caught(withValue('sell-the-home', 'realEstate.0.purchaseDate', undefined))).toBeUndefined();
    expect(caught(withValue('sell-the-home', 'realEstate.0.purchaseDate', null))).toBeUndefined();
  });

  it('optional numbers stay optional: a taxable account with no details projects with no NaN', () => {
    const p = household('conversion-window');
    const i = p.accounts.findIndex((a) => a.taxTreatment === 'taxable');
    expect(i).toBeGreaterThanOrEqual(0);
    delete p.accounts[i]!.taxable;
    expect(caught(p)).toBeUndefined();
    expect(nanWarnings(p)).toEqual([]);
  });

  it('every contract household still projects with no NaN warning', () => {
    for (const id of ['early-retiree', 'conversion-window', 'claiming-ages', 'sell-the-home', 'medicare-single', 'moving-states', 'spend-to-zero', 'with-pension']) {
      expect(nanWarnings(household(id)), id).toEqual([]);
    }
  });
});

// Issue 163: an income line's rise category is a choice, not a number, so the checks above never saw it; left out, it
// made every year's income, and so its tax, NaN.
describe('an income line\'s rise category (issue 163)', () => {
  const PATH = 'income.0.colaCategory';
  const refused: [string, unknown][] = [['left out', undefined], ['null', null], ['an empty string', ''], ['an unknown word', 'wages']];
  for (const [name, value] of refused) {
    it(`${name} is refused naming the line`, () => {
      const e = caught(withValue('conversion-window', PATH, value));
      expect(e).toBeInstanceOf(PlanError);
      expect((e as Error).message).toContain('income.work-1.colaCategory');
      expect((e as Error).message).toContain(value === 'wages' ? 'is "wages", which is not one of the choices' : 'is missing');
    });
  }

  for (const value of ['none', ...INFLATION_CATEGORIES]) {
    it(`${value} projects`, () => {
      expect(nanWarnings(withValue('conversion-window', PATH, value))).toEqual([]);
    });
  }
});
