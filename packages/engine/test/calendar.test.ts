// Criteria 5 (follows-me repricing), 9 (calendar pattern with override), 10 (itineraries), 11 (no double counting).

import { describe, expect, it } from 'vitest';
import { itineraryCostByCategory, itineraryTotalToday, runProjection, type Itinerary, type Plan, type Segment } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const F = (year: number) => Math.pow(1.03, year - 2026);

function run(plan: Plan) {
  return runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 });
}

function month(p: ReturnType<typeof run>, year: number, m: number) {
  const row = p.months.find((x) => x.year === year && x.month === m);
  if (!row) throw new Error(`no month ${year}-${m}`);
  return row;
}

const cruise: Itinerary = {
  id: 'cruise',
  label: 'cruise',
  legs: [{ locationId: 'sea', nights: 90, lodgingPerNight: 300, dailySpend: { dining: 80 }, transportToNext: 2_000 }],
  recurrence: 'annual',
  firstYear: 2030,
  lastYear: 2037,
};

const europe: Itinerary = {
  id: 'europe',
  label: 'europe',
  legs: [
    { locationId: 'eu-a', nights: 20, lodgingPerNight: 180, dailySpend: { dining: 70, leisure: 40 }, transportToNext: 300 },
    { locationId: 'eu-b', nights: 20, lodgingPerNight: 160, dailySpend: { dining: 60, leisure: 30 }, transportToNext: 250 },
    { locationId: 'eu-c', nights: 21, lodgingPerNight: 200, dailySpend: { dining: 75, leisure: 50 }, transportToNext: 1_400 },
  ],
  recurrence: 'once',
  firstYear: 2031,
  lastYear: null,
};

const asia: Itinerary = {
  id: 'asia',
  label: 'asia',
  legs: [
    { locationId: 'as-a', nights: 45, lodgingPerNight: 90, dailySpend: { dining: 40, leisure: 20, transport: 10 }, transportToNext: 400 },
    { locationId: 'as-b', nights: 45, lodgingPerNight: 70, dailySpend: { dining: 35, leisure: 15, transport: 8 }, transportToNext: 350 },
    { locationId: 'as-c', nights: 45, lodgingPerNight: 110, dailySpend: { dining: 50, leisure: 25, transport: 12 }, transportToNext: 500 },
    { locationId: 'as-d', nights: 45, lodgingPerNight: 80, dailySpend: { dining: 38, leisure: 18, transport: 9 }, transportToNext: 1_600 },
  ],
  recurrence: 'once',
  firstYear: 2032,
  lastYear: null,
};

describe('cost of living (criterion 5)', () => {
  it('prices follows-me lines at 0.45 in a location whose groceries and dining index is 0.45 of home, home lines unchanged', () => {
    const plan = fixtureHousehold();
    plan.calendar.patterns = [{ id: 'p', fromYear: 2030, toYear: 2030, segments: [{ startMonth: 1, endMonth: 3, locationId: 'us/ca/cheaptown', housing: 'included' }] }];
    const p = run(plan);
    const base = run(fixtureHousehold());
    for (const m of [1, 2, 3]) {
      const away = month(p, 2030, m);
      const home = month(base, 2030, m);
      expect(away.locationId).toBe('us/ca/cheaptown');
      expect(away.expenses.groceries).toBeCloseTo(1_400 * F(2030) * 0.45, 6);
      expect(away.expenses.dining).toBeCloseTo(900 * F(2030) * 0.45, 6);
      expect(away.expenses.groceries).toBeCloseTo(home.expenses.groceries * 0.45, 6);
      // transport and leisure inherit the region's index at both places, so the ratio is 1
      expect(away.expenses.transport).toBeCloseTo(home.expenses.transport, 6);
      expect(away.expenses.leisure).toBeCloseTo(home.expenses.leisure, 6);
      // home and everywhere lines unchanged
      expect(away.expenses.utilities).toBeCloseTo(home.expenses.utilities, 6);
      expect(away.expenses.insurance).toBeCloseTo(home.expenses.insurance, 6);
      expect(away.expenses.subscriptions).toBeCloseTo(home.expenses.subscriptions, 6);
      expect(away.expenses.housing).toBeCloseTo(home.expenses.housing, 6);
    }
    const april = month(p, 2030, 4);
    expect(april.locationId).toBe('us/ca/fremont');
    expect(april.expenses.groceries).toBeCloseTo(month(base, 2030, 4).expenses.groceries, 6);
  });

  it('a rented segment adds the rent under housing, inflated by the housing rate', () => {
    const plan = fixtureHousehold();
    plan.calendar.patterns = [{ id: 'p', fromYear: 2030, toYear: 2030, segments: [{ startMonth: 1, endMonth: 2, locationId: 'us/ca/cheaptown', housing: 'rent', rentPerMonth: 1_500 }] }];
    const p = run(plan);
    const base = run(fixtureHousehold());
    expect(month(p, 2030, 1).expenses.housing - month(base, 2030, 1).expenses.housing).toBeCloseTo(1_500 * F(2030), 6);
  });
});

describe('residence calendar (criterion 9)', () => {
  it('prices each month from its segment for the pattern years and honours a 2033 override', () => {
    const plan = fixtureHousehold();
    plan.itineraries = [cruise];
    const segments: Segment[] = [
      { startMonth: 1, endMonth: 3, locationId: 'us/ca/cheaptown', housing: 'included' },
      { startMonth: 11, endMonth: 12, locationId: 'sea', housing: 'itinerary', itineraryId: 'cruise' },
    ];
    plan.calendar.patterns = [{ id: 'p', fromYear: 2030, toYear: 2037, segments }];
    plan.calendar.overrides = [{ year: 2033, segments: [{ startMonth: 1, endMonth: 6, locationId: 'us/ca/cheaptown', housing: 'included' }] }];
    const p = run(plan);
    for (let year = 2030; year <= 2037; year++) {
      for (let m = 1; m <= 12; m++) {
        const row = month(p, year, m);
        const expected = year === 2033 ? (m <= 6 ? 'us/ca/cheaptown' : 'us/ca/fremont') : m <= 3 ? 'us/ca/cheaptown' : m >= 11 ? 'sea' : 'us/ca/fremont';
        expect(row.locationId, `${year}-${m}`).toBe(expected);
        if (expected === 'us/ca/cheaptown') expect(row.expenses.groceries).toBeCloseTo(1_400 * F(year) * 0.45, 6);
        if (expected === 'us/ca/fremont') expect(row.expenses.groceries).toBeCloseTo(1_400 * F(year), 6);
        if (expected === 'sea') {
          expect(row.expenses.groceries).toBe(0);
          expect(row.expenses.travel).toBeGreaterThan(0);
        }
      }
    }
    // outside the pattern years every month is home
    expect(month(p, 2029, 2).locationId).toBe('us/ca/fremont');
    expect(month(p, 2038, 12).locationId).toBe('us/ca/fremont');
    expect(month(p, 2038, 12).expenses.travel).toBe(0);
  });
});

describe('itineraries (criteria 10 and 11)', () => {
  function planWithTrips(): Plan {
    const plan = fixtureHousehold();
    plan.itineraries = [cruise, europe, asia];
    plan.calendar.patterns = [{ id: 'cruise-years', fromYear: 2030, toYear: 2037, segments: [{ startMonth: 10, endMonth: 12, locationId: 'sea', housing: 'itinerary', itineraryId: 'cruise' }] }];
    plan.calendar.overrides = [
      { year: 2031, segments: [{ startMonth: 5, endMonth: 6, locationId: 'eu', housing: 'itinerary', itineraryId: 'europe' }] },
      { year: 2032, segments: [{ startMonth: 1, endMonth: 6, locationId: 'as', housing: 'itinerary', itineraryId: 'asia' }] },
    ];
    return plan;
  }

  it('each trip costs the sum of its legs in today and future dollars, rolled evenly into its months', () => {
    const p = run(planWithTrips());
    const cases: { it: Itinerary; year: number; months: number[] }[] = [
      { it: cruise, year: 2030, months: [10, 11, 12] },
      { it: europe, year: 2031, months: [5, 6] },
      { it: asia, year: 2032, months: [1, 2, 3, 4, 5, 6] },
    ];
    for (const c of cases) {
      const byCat = itineraryCostByCategory(c.it);
      const today = itineraryTotalToday(c.it);
      const legsToday = c.it.legs.reduce((s, l) => s + l.nights * l.lodgingPerNight + l.transportToNext + l.nights * Object.values(l.dailySpend).reduce((a, b) => a + b, 0), 0);
      expect(today).toBeCloseTo(legsToday, 6);
      let travel = 0;
      let dining = 0;
      let leisure = 0;
      let transport = 0;
      for (const m of c.months) {
        const row = month(p, c.year, m);
        travel += row.expenses.travel;
        dining += row.expenses.dining;
        leisure += row.expenses.leisure;
        transport += row.expenses.transport;
        // follows-me home lines are suppressed in trip months
        expect(row.expenses.groceries).toBe(0);
      }
      // every category inflates at 3% under the official preset, so the future cost is today's x the factor
      expect(travel).toBeCloseTo(byCat.travel * F(c.year), 4);
      expect(dining).toBeCloseTo(byCat.dining * F(c.year), 4);
      expect(leisure).toBeCloseTo(byCat.leisure * F(c.year), 4);
      expect(transport).toBeCloseTo(byCat.transport * F(c.year), 4);
      expect(travel + dining + leisure + transport).toBeCloseTo(today * F(c.year), 4);
    }
    // the travel series is zero in non-trip months
    expect(month(p, 2031, 3).expenses.travel).toBe(0);
    expect(p.headline.lifetimeTravel).toBeGreaterThan(0);
  });

  it('a travel month holds home lines + everywhere lines + leg costs and nothing else (criterion 11)', () => {
    const p = run(planWithTrips());
    const base = run(fixtureHousehold());
    const row = month(p, 2030, 11);
    const home = month(base, 2030, 11);
    const legsMonthly = itineraryTotalToday(cruise) / 3 * F(2030);
    const homeLines = home.expenses.housing + home.expenses.utilities + home.expenses.insurance;
    const everywhere = home.expenses.subscriptions + home.expenses.gifts;
    const total = Object.values(row.expenses).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(homeLines + everywhere + legsMonthly, 4);
    expect(row.expenses.groceries + row.expenses.transport + row.expenses.leisure).toBe(0);
    expect(row.expenses.dining).toBeCloseTo((80 * 90 / 3) * F(2030), 4);
    expect(row.healthcare.premiums).toBeCloseTo(home.healthcare.premiums, 4);
    // the year row sums the same parts
    const y = p.years.find((r) => r.year === 2030)!;
    const monthsSum = p.months.filter((m) => m.year === 2030).reduce((s, m) => s + Object.values(m.expenses).reduce((a, b) => a + b, 0), 0);
    expect(y.expenses).toBeCloseTo(monthsSum, 6);
  });

  it('a segment that names an itinerary outside its recurrence is priced as home with a warning', () => {
    const plan = fixtureHousehold();
    plan.itineraries = [{ ...cruise, recurrence: 'once', firstYear: 2030 }];
    plan.calendar.patterns = [{ id: 'p', fromYear: 2030, toYear: 2031, segments: [{ startMonth: 11, endMonth: 12, locationId: 'sea', housing: 'itinerary', itineraryId: 'cruise' }] }];
    const p = run(plan);
    expect(month(p, 2030, 11).expenses.travel).toBeGreaterThan(0);
    expect(month(p, 2031, 11).expenses.travel).toBe(0);
    expect(month(p, 2031, 11).expenses.groceries).toBeGreaterThan(0);
    expect(p.warnings.some((w) => w.includes('cruise') && w.includes('2031'))).toBe(true);
  });
});
