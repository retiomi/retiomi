import { describe, expect, it } from 'vitest';
import { ESTIMATORS, costOfLiving, healthcareUtilisation, travel } from '../src/index.js';

describe('ESTIMATORS registry', () => {
  it('is keyed by estimator id and every interview question is plain English with no dashes', () => {
    expect(Object.keys(ESTIMATORS).sort()).toEqual(['cost-of-living', 'healthcare-costs', 'healthcare-utilisation', 'travel']);
    expect(ESTIMATORS['healthcare-utilisation']).toBe(healthcareUtilisation);
    expect(ESTIMATORS['cost-of-living']).toBe(costOfLiving);
    expect(ESTIMATORS['travel']).toBe(travel);
    for (const est of Object.values(ESTIMATORS)) {
      expect(est.interview.id).toBe(est.id);
      const ids = new Set<string>();
      for (const q of est.interview.questions) {
        expect(ids.has(q.id)).toBe(false);
        ids.add(q.id);
        expect(q.text).not.toMatch(/[\u2013\u2014]/);
        for (const o of q.options ?? []) expect(o.label).not.toMatch(/[\u2013\u2014]/);
        if (q.dependsOn) expect(ids.has(q.dependsOn.questionId)).toBe(true);
        if (q.kind === 'single' || q.kind === 'multi') expect((q.options ?? []).length).toBeGreaterThan(0);
      }
    }
  });
});
