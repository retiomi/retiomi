// Decision 59: care costs from their shape. The answers map to segment fields without any health detail, and the
// interview itself asks for no condition, drug or procedure.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createResolver } from '@planner/packs';
import { loadPackDir } from '@planner/packs/node';
import { healthcareCosts, healthcareCostsInterview, parseYears } from '../src/index.js';
import { usPlan } from '@planner/engine';
import { fixtureHousehold } from '../../engine/test/fixtures/household.js';

const packs = loadPackDir(fileURLToPath(new URL('../../../packs/', import.meta.url)), { now: '2026-11-07' }).packs;
const resolver = createResolver(packs);

function run(answers: Record<string, string | number | boolean>, plan = fixtureHousehold()) {
  plan.household.homeLocationId = 'us/ca/san-jose';
  return healthcareCosts.estimate({ personId: 'person-1', ...answers }, { resolver, plan, startYear: 2026 });
}

describe('healthcare costs from their shape', () => {
  it('asks nothing about conditions, drugs, procedures, weight or family history', () => {
    const text = healthcareCostsInterview.questions.map((q) => `${q.text} ${(q.options ?? []).map((o) => o.label).join(' ')}`).join(' ');
    expect(text).not.toMatch(/condition|diagnos|disease|medication|drug name|procedure|weight|family history|surgery/i);
  });

  it('every year, or an ongoing high cost, is at the cap: heavy band, at-cap level, the plan maximum as the estimate', () => {
    for (const a of [{ typicalYear: 'every-year', ongoingCosts: false }, { typicalYear: 'rarely', ongoingCosts: true }]) {
      const r = run({ ...a, smoker: false });
      expect(r.value.careLevel).toBe('at-cap');
      expect(r.value.healthBand).toBe('complex');
      expect(r.value.oopMaxAnnual).not.toBeNull();
      expect(r.expected).toBe(r.value.oopMaxAnnual);
    }
  });

  it('either answer alone settles the cap, and the other is needed only when neither does', () => {
    expect(run({ typicalYear: 'every-year', smoker: false }).value.careLevel).toBe('at-cap');
    expect(run({ ongoingCosts: true, smoker: false }).value.careLevel).toBe('at-cap');
    expect(() => run({ typicalYear: 'rarely', smoker: false })).toThrow(/ongoingCosts/);
    expect(() => run({ ongoingCosts: false, smoker: false })).toThrow(/typicalYear/);
  });

  it('some years is the middle band with the maximum as the high end; rarely is the light band', () => {
    const some = run({ typicalYear: 'some-years', ongoingCosts: false, smoker: false });
    expect(some.value.healthBand).toBe('managed');
    expect(some.value.careLevel).toBe('usual');
    expect(some.high).toBe(some.value.oopMaxAnnual);
    expect(run({ typicalYear: 'rarely', ongoingCosts: false, smoker: false }).value.healthBand).toBe('good');
  });

  it('heavy years, last year\'s figure and tobacco become changes on the person\'s own segments only', () => {
    const r = run({ typicalYear: 'rarely', ongoingCosts: false, smoker: true, heavyYears: '2030 and 2029, 2030', lastYearOop: 1800 });
    expect(r.value.capYears).toEqual([2029, 2030]);
    expect(r.value.oopOverrideAnnual).toBe(1800);
    const paths = r.value.changes.map((c) => c.path);
    const plan = fixtureHousehold();
    const own = usPlan(plan).coverage.segments.map((s, k) => (s.personId === 'person-1' ? k : -1)).filter((k) => k >= 0);
    expect(paths.every((p) => own.some((k) => p.startsWith(`modules.us.coverage.segments[${k}].`)))).toBe(true);
    expect(r.value.changes).toContainEqual({ path: `modules.us.coverage.segments[${own[0]}].capYears`, label: 'heavy-care years', value: [2029, 2030] });
    expect(r.value.changes.some((c) => c.path.endsWith('.tobacco') && c.value === true)).toBe(true);
    expect(r.value.reasons.join(' ')).not.toMatch(/condition|disease/i);
  });

  it('parses years from free text and refuses one outside the plan', () => {
    expect(parseYears('2031, 2029; maybe 2031', 2026)).toEqual([2029, 2031]);
    expect(parseYears(undefined, 2026)).toEqual([]);
    expect(() => parseYears('2019', 2026)).toThrow(/outside/);
  });
});
