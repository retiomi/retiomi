import { describe, expect, it } from 'vitest';
import { ESTIMATORS, costOfLiving, travel } from '../src/index.js';

describe('ESTIMATORS registry', () => {
  it('holds exactly the two interviews that are left, neither about health, and every question is plain English with no dashes', () => {
    expect(Object.keys(ESTIMATORS).sort()).toEqual(['cost-of-living', 'travel']);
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
