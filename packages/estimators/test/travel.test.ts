// Criterion 12: "two months in Portugal, mid-range, autumn" yields legs priced from the Portugal pack x the mid-range
// multiplier x nights, with basis rows; a destination with no pack falls back to its parent and the basis says so.

import { describe, expect, it } from 'vitest';
import { createResolver, type Pack } from '@planner/packs';
import { fixturePacks, src } from '../../engine/test/fixtures/packs.js';
import { fixtureHousehold } from '../../engine/test/fixtures/household.js';
import { travel, TRAVEL_DAILY_BASELINE, LODGING_PER_NIGHT_BASELINE, CRUISE_PER_NIGHT_BASELINE, STYLE_MULTIPLIER, type Answers } from '../src/index.js';

function withPortugal(): Record<string, Pack> {
  const packs = fixturePacks();
  packs['pt'] = {
    meta: { id: 'pt', name: 'Fixture Portugal', country: 'pt', parentId: null, currency: 'USD', asOf: '2026-01-01', maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0' },
    prices: {
      housingRent1br: src(0.5), housingRent2br: src(0.5), housingRent3br: src(0.5), groceries: src(0.6), dining: src(0.55),
      localTransport: src(0.5), utilities: src(0.8), leisure: src(0.7), healthcareOop: src(0.4), overall: src(0.6),
    },
  };
  packs['pt/lisbon'] = {
    meta: { id: 'pt/lisbon', name: 'Fixture Lisbon', country: 'pt', parentId: 'pt', currency: 'USD', asOf: '2026-02-01', maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0' },
    prices: { housingRent2br: src(0.7), dining: src(0.65) },
  };
  return packs;
}

const resolver = createResolver(withPortugal());
const ctx = { resolver, startYear: 2026 };

function answers(over: Answers = {}): Answers {
  return { destinationLocationId: 'pt', nights: 61, style: 'mid-range', mode: 'land', recurrence: 'once', firstYear: 2030, label: 'Two months in Portugal', ...over };
}

describe('travel estimator', () => {
  it('validates required answers', () => {
    const v = travel.validate({ nights: 10 });
    expect(v.ok).toBe(false);
    expect(v.missing).toEqual(expect.arrayContaining(['destinationLocationId', 'style', 'mode', 'recurrence', 'firstYear']));
    expect(travel.validate(answers()).ok).toBe(true);
    expect(travel.validate(answers({ recurrence: 'everyNYears' })).missing).toContain('everyN');
  });

  it('two months in Portugal, mid-range: leg costs = fixture index x mid-range multiplier x nights (criterion 12)', () => {
    const est = travel.estimate(answers(), ctx);
    const it = est.value;
    expect(it.legs).toHaveLength(1);
    const leg = it.legs[0]!;
    expect(leg.locationId).toBe('pt');
    expect(leg.nights).toBe(61);
    expect(STYLE_MULTIPLIER['mid-range']).toBe(1);
    expect(leg.lodgingPerNight).toBeCloseTo(LODGING_PER_NIGHT_BASELINE['mid-range'] * 0.5, 6);
    expect(leg.dailySpend.groceries).toBeCloseTo(TRAVEL_DAILY_BASELINE.groceries * 0.6 * 1, 6);
    expect(leg.dailySpend.dining).toBeCloseTo(TRAVEL_DAILY_BASELINE.dining * 0.55 * 1, 6);
    expect(leg.dailySpend.transport).toBeCloseTo(TRAVEL_DAILY_BASELINE.transport * 0.5 * 1, 6);
    expect(leg.dailySpend.leisure).toBeCloseTo(TRAVEL_DAILY_BASELINE.leisure * 0.7 * 1, 6);
    expect(leg.transportToNext).toBe(0);
    expect(est.notes.join(' ')).toMatch(/transport/i);
    const daily = TRAVEL_DAILY_BASELINE.groceries * 0.6 + TRAVEL_DAILY_BASELINE.dining * 0.55 + TRAVEL_DAILY_BASELINE.transport * 0.5 + TRAVEL_DAILY_BASELINE.leisure * 0.7;
    expect(est.expected).toBeCloseTo(61 * (LODGING_PER_NIGHT_BASELINE['mid-range'] * 0.5 + daily), 6);
    expect(it.recurrence).toBe('once');
    expect(it.firstYear).toBe(2030);
    expect(it.lastYear).toBe(2030);
    expect(it.style).toBe('mid-range');
    const paths = est.basis.rows.map((r) => `${r.packId}:${r.path}`);
    expect(paths).toContain('pt:prices.housingRent2br');
    expect(paths).toContain('pt:prices.dining');
    expect(paths).toContain('pt:prices.groceries');
    expect(est.basis.estimator).toBe('travel');
  });

  it('premium and hostel scale daily spend by 1.6 and 0.6 and switch the lodging baseline', () => {
    const prem = travel.estimate(answers({ style: 'premium' }), ctx);
    const hostel = travel.estimate(answers({ style: 'hostel' }), ctx);
    expect(prem.value.legs[0]!.dailySpend.dining).toBeCloseTo(TRAVEL_DAILY_BASELINE.dining * 0.55 * 1.6, 6);
    expect(hostel.value.legs[0]!.dailySpend.dining).toBeCloseTo(TRAVEL_DAILY_BASELINE.dining * 0.55 * 0.6, 6);
    expect(prem.value.legs[0]!.lodgingPerNight).toBeCloseTo(LODGING_PER_NIGHT_BASELINE.premium * 0.5, 6);
  });

  it('a city with a partial pack takes missing categories from its parent and the basis names the parent', () => {
    const est = travel.estimate(answers({ destinationLocationId: 'pt/lisbon' }), ctx);
    const leg = est.value.legs[0]!;
    expect(leg.lodgingPerNight).toBeCloseTo(LODGING_PER_NIGHT_BASELINE['mid-range'] * 0.7, 6);
    expect(leg.dailySpend.dining).toBeCloseTo(TRAVEL_DAILY_BASELINE.dining * 0.65, 6);
    expect(leg.dailySpend.groceries).toBeCloseTo(TRAVEL_DAILY_BASELINE.groceries * 0.6, 6);
    expect(est.basis.rows.find((r) => r.path === 'prices.groceries')?.packId).toBe('pt');
    expect(est.basis.rows.find((r) => r.path === 'prices.dining')?.packId).toBe('pt/lisbon');
  });

  it('a destination with no pack falls back to its parent pack and the basis says so', () => {
    const est = travel.estimate(answers({ destinationLocationId: 'pt/porto' }), ctx);
    expect(est.value.legs[0]!.locationId).toBe('pt');
    expect(est.notes.join(' ')).toMatch(/pt\/porto.*no pack.*pt/);
    expect(est.basis.rows.every((r) => r.packId === 'pt')).toBe(true);
    expect(est.confidence).toBe('low');
  });

  it('fails loudly when neither the destination nor any parent has a pack', () => {
    expect(() => travel.estimate(answers({ destinationLocationId: 'zz/nowhere' }), ctx)).toThrow(/zz\/nowhere/);
  });

  it('falls back to the overall index for lodging when no rent index exists, and says so', () => {
    const packs = withPortugal();
    const pt = packs['pt']!;
    const { housingRent1br, housingRent2br, housingRent3br, ...rest } = pt.prices!;
    void housingRent1br; void housingRent2br; void housingRent3br;
    pt.prices = rest;
    const est = travel.estimate(answers(), { resolver: createResolver(packs), startYear: 2026 });
    expect(est.value.legs[0]!.lodgingPerNight).toBeCloseTo(LODGING_PER_NIGHT_BASELINE['mid-range'] * 0.6, 6);
    expect(est.notes.join(' ')).toMatch(/overall/);
  });

  it('uses the household\'s follows-me lines for daily spend when a plan is given', () => {
    const plan = fixtureHousehold();
    const est = travel.estimate(answers(), { ...ctx, plan });
    const leg = est.value.legs[0]!;
    // fixture groceries 1,400/month follows-me at home index 1.3 -> national-level daily = 1,400 / 1.3 / (365/12), then x pt 0.6.
    const homeDaily = 1_400 / 1.3 / (365 / 12);
    expect(leg.dailySpend.groceries).toBeCloseTo(homeDaily * 0.6, 6);
    expect(leg.dailySpend.dining).toBeCloseTo((900 / 1.35 / (365 / 12)) * 0.55, 6);
    // utilities is a home line: not carried on a trip.
    expect(leg.dailySpend.utilities).toBeUndefined();
    expect(est.notes.join(' ')).toMatch(/follows-me/);
  });

  it('cruise: one per-night rate by style, no destination index, excursions as leisure', () => {
    const est = travel.estimate(answers({ mode: 'cruise', nights: 90, style: 'premium', destinationLocationId: 'pt' }), ctx);
    const leg = est.value.legs[0]!;
    expect(leg.lodgingPerNight).toBeCloseTo(CRUISE_PER_NIGHT_BASELINE * STYLE_MULTIPLIER.premium, 6);
    expect(leg.dailySpend.dining).toBeUndefined();
    expect(leg.dailySpend.groceries).toBeUndefined();
    expect(leg.dailySpend.leisure).toBeCloseTo(TRAVEL_DAILY_BASELINE.leisure * STYLE_MULTIPLIER.premium, 6);
    expect(est.notes.join(' ')).toMatch(/cruise/i);
  });

  it('recurrence: annual leaves lastYear open; everyNYears carries everyN', () => {
    const annual = travel.estimate(answers({ recurrence: 'annual' }), ctx);
    expect(annual.value.lastYear).toBeNull();
    const every = travel.estimate(answers({ recurrence: 'everyNYears', everyN: 3, lastYear: 2040 }), ctx);
    expect(every.value.everyN).toBe(3);
    expect(every.value.lastYear).toBe(2040);
  });

  it('rejects zero nights', () => {
    expect(() => travel.estimate(answers({ nights: 0 }), ctx)).toThrow(/nights/);
  });
});
