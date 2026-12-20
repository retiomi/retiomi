// Criterion 6c: one managed chronic condition -> "managed"; expected out-of-pocket bounded by the plan's
// out-of-pocket maximum; the result exposes the care estimate with its rows so the card can show it beside the
// engine's premium. Narrative scenario: a family history of heart disease moves the band's explanation.

import { describe, expect, it } from 'vitest';
import { createResolver } from '@planner/packs';
import { fixturePacks } from '../../engine/test/fixtures/packs.js';
import { fixtureHousehold } from '../../engine/test/fixtures/household.js';
import { healthcareUtilisation, healthBandFromAnswers, ltcRiskFromAnswers, type Answers } from '../src/index.js';

const resolver = createResolver(fixturePacks());
const ctx = { resolver, startYear: 2026 };

function answers(over: Answers = {}): Answers {
  return {
    locationId: 'us/ca/fremont',
    personId: 'person-1',
    coveredPeople: 2,
    conditions: [],
    familyHistory: ['none'],
    medications: '0',
    smoker: false,
    careFrequency: 'yearly',
    bmiBand: 'normal',
    activity: 'moderate',
    ...over,
  };
}

describe('health band rules (Decision 15)', () => {
  it('no conditions, few medications, yearly care is good', () => {
    expect(healthBandFromAnswers(answers()).band).toBe('good');
  });
  it('one minor well-controlled condition stays good', () => {
    expect(healthBandFromAnswers(answers({ conditions: ['hypertension'], medications: '1-2' })).band).toBe('good');
  });
  it('one managed chronic condition is managed (criterion 6c)', () => {
    const r = healthBandFromAnswers(answers({ conditions: ['type-2-diabetes'], medications: '1-2', careFrequency: 'quarterly' }));
    expect(r.band).toBe('managed');
    expect(r.reasons.join(' ')).toContain('type 2 diabetes');
  });
  it('a smoker with nothing else is managed; 3-4 medications is managed', () => {
    expect(healthBandFromAnswers(answers({ smoker: true })).band).toBe('managed');
    expect(healthBandFromAnswers(answers({ medications: '3-4' })).band).toBe('managed');
  });
  it('three conditions, or heart disease plus another, or 5+ medications, or monthly care is complex', () => {
    expect(healthBandFromAnswers(answers({ conditions: ['hypertension', 'arthritis', 'thyroid'] })).band).toBe('complex');
    expect(healthBandFromAnswers(answers({ conditions: ['heart-disease', 'hypertension'] })).band).toBe('complex');
    expect(healthBandFromAnswers(answers({ medications: '5+' })).band).toBe('complex');
    expect(healthBandFromAnswers(answers({ careFrequency: 'monthly' })).band).toBe('complex');
  });
  it('rejects a condition outside the fixed list', () => {
    expect(() => healthBandFromAnswers(answers({ conditions: ['gout'] }))).toThrow(/conditions/);
  });
});

describe('long-term-care risk', () => {
  it('is low with no signals, medium with dementia in the family, high with dementia plus low activity and diabetes', () => {
    expect(ltcRiskFromAnswers(answers()).risk).toBe('low');
    expect(ltcRiskFromAnswers(answers({ familyHistory: ['dementia'] })).risk).toBe('medium');
    expect(ltcRiskFromAnswers(answers({ familyHistory: ['dementia'], activity: 'low', conditions: ['type-2-diabetes'] })).risk).toBe('high');
  });
});

describe('healthcare utilisation estimator', () => {
  it('validates the required answers and names what is missing', () => {
    const v = healthcareUtilisation.validate({ locationId: 'us/ca/fremont' });
    expect(v.ok).toBe(false);
    expect(v.missing).toContain('conditions');
    expect(v.missing).toContain('careFrequency');
    expect(healthcareUtilisation.validate(answers()).ok).toBe(true);
  });

  it('managed band: expected = utilisation row x healthcareOop index, bounded by the benchmark silver family OOP max (6c)', () => {
    const est = healthcareUtilisation.estimate(answers({ conditions: ['type-2-diabetes'], medications: '1-2', careFrequency: 'quarterly' }), ctx);
    expect(est.value.healthBand).toBe('managed');
    // fixture: managed row 3,500 expected / 2,000 low / 7,000 high; fremont healthcareOop 1.2; family OOP max 18,400.
    expect(est.expected).toBeCloseTo(3_500 * 1.2, 6);
    expect(est.low).toBeCloseTo(2_000 * 1.2, 6);
    expect(est.high).toBeCloseTo(7_000 * 1.2, 6);
    expect(est.value.oopMaxAnnual).toBe(18_400);
    expect(est.value.planId).toBe('fx-silver-2');
    expect(est.value.careMonthly.expected).toBeCloseTo((3_500 * 1.2) / 12, 6);
    const paths = est.basis.rows.map((r) => r.path);
    expect(paths).toContain('healthcare.utilisation.rows[managed].annualOopExpected');
    expect(paths).toContain('prices.healthcareOop');
    expect(est.basis.rows.find((r) => r.path === 'prices.healthcareOop')?.packId).toBe('us/ca/fremont');
    expect(est.basis.rows.find((r) => r.path.startsWith('healthcare.utilisation'))?.packId).toBe('us');
    expect(est.basis.estimator).toBe('healthcare-utilisation');
    expect(est.value.healthProfile.conditions).toEqual(['type-2-diabetes']);
  });

  it('the high band is capped at the plan OOP max for a complex single person on the gold plan', () => {
    const est = healthcareUtilisation.estimate(answers({ conditions: ['heart-disease', 'kidney-disease'], medications: '5+', coveredPeople: 1, tier: 'gold' }), ctx);
    expect(est.value.healthBand).toBe('complex');
    // complex high 20,000 x 1.2 = 24,000 > gold individual OOP max 7,000.
    expect(est.high).toBe(7_000);
    expect(est.expected).toBe(7_000); // 9,000 x 1.2 = 10,800 capped
    expect(est.value.oopMaxAnnual).toBe(7_000);
    expect(est.confidence).toBe('low');
  });

  it('with no marketplace in the chain the estimate is uncapped and says so', () => {
    const est = healthcareUtilisation.estimate(answers({ locationId: 'us/nv' }), ctx);
    expect(est.value.oopMaxAnnual).toBeNull();
    expect(est.notes.join(' ')).toMatch(/no marketplace/);
    expect(est.expected).toBeCloseTo(1_200 * 1.0, 6);
  });

  it('takes the location, household size and tier from the plan when answers leave them out', () => {
    const plan = fixtureHousehold();
    const a = answers();
    delete a['locationId'];
    delete a['coveredPeople'];
    const est = healthcareUtilisation.estimate(a, { ...ctx, plan });
    expect(est.value.locationId).toBe('us/ca/fremont');
    expect(est.value.oopMaxAnnual).toBe(18_400);
    expect(est.value.planId).toBe('fx-silver-2');
  });

  it('fails loudly when a plan is named that the rating area does not offer', () => {
    expect(() => healthcareUtilisation.estimate(answers({ planId: 'nope' }), ctx)).toThrow(/nope/);
  });

  it('fails loudly on an unknown location', () => {
    expect(() => healthcareUtilisation.estimate(answers({ locationId: 'xx/nowhere' }), ctx)).toThrow(/xx\/nowhere/);
  });

  it('the family history of heart disease is named in the reasons shown on the card', () => {
    const est = healthcareUtilisation.estimate(answers({ conditions: ['hypertension'], familyHistory: ['heart-disease'], careFrequency: 'quarterly' }), ctx);
    expect(est.value.healthBand).toBe('managed');
    expect(est.value.reasons.join(' ')).toMatch(/quarterly/);
    expect(est.value.reasons.join(' ')).toMatch(/heart disease/);
  });
});
