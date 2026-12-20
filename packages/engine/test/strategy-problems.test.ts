// The check on a strategy before it reaches the plan (Decision 85, phases edited field by field): closed shape,
// known policies, people the plan has, numbers in range. Every preset the engine offers passes it.
import { describe, expect, it } from 'vitest';
import { CONTRACT_HOUSEHOLDS, DEFAULT_GUARDRAILS, DEFAULT_SPEND_DOWN_GUARDRAIL, strategyPresets, strategyProblems, type Plan } from '../src/index.js';

const plan = (): Plan => CONTRACT_HOUSEHOLDS.find((h) => h.id === 'spend-to-zero')!.plan();

describe('strategyProblems', () => {
  it('no strategy, an empty one and every preset are sound', () => {
    const p = plan();
    expect(strategyProblems(undefined, p)).toEqual([]);
    expect(strategyProblems({}, p)).toEqual([]);
    for (const pre of strategyPresets(p)) expect(strategyProblems(pre.strategy, p)).toEqual([]);
  });

  it('a timeline of several phases with every start and policy kind is sound', () => {
    const p = plan();
    const s = {
      withdrawal: [
        { id: 'w1', start: { kind: 'start' }, policy: { kind: 'order' } },
        { id: 'w2', start: { kind: 'date', at: { year: 2030, month: 1 } }, policy: { kind: 'bracket', bracketTopPct: 22 } },
        { id: 'w3', start: { kind: 'age', personId: 'person-1', age: 73 }, policy: { kind: 'proportional' } },
      ],
      spending: [
        { id: 's1', start: { kind: 'retirement', personId: 'person-2' }, policy: { kind: 'target', personId: 'person-1', age: 85, floorToday: 100_000, guardrail: { ...DEFAULT_SPEND_DOWN_GUARDRAIL } } },
        { id: 's2', start: { kind: 'age', personId: 'person-1', age: 86 }, policy: DEFAULT_GUARDRAILS },
      ],
    };
    expect(strategyProblems(s, p)).toEqual([]);
  });

  it('names each fault at its phase and field', () => {
    const p = plan();
    const s = {
      withdrawal: [
        { id: 'a', start: { kind: 'age', personId: 'nobody', age: 200 }, policy: { kind: 'bracket', bracketTopPct: 37 } },
        { id: 'a', start: { kind: 'someday' }, policy: { kind: 'order', extra: 1 } },
      ],
      spending: [{ id: 'b', start: { kind: 'start' }, policy: { kind: 'target', personId: 'person-1', age: 49.5, floorToday: -1, guardrail: { triggerPct: 5, cutPct: 0, maxCutPct: 30 } } }],
    };
    const got = strategyProblems(s, p).map((x) => `${x.slot}[${x.index}].${x.field}`);
    expect(got).toEqual([
      'withdrawal[0].start.personId',
      'withdrawal[0].start.age',
      'withdrawal[0].policy.bracketTopPct',
      'withdrawal[1].id',
      'withdrawal[1].start',
      'withdrawal[1].policy.extra',
      'spending[0].policy.age',
      'spending[0].policy.floorToday',
      'spending[0].policy.guardrail.cutPct',
    ]);
  });

  it('refuses a strategy that is not an object, a slot that is not a list and an unknown part', () => {
    const p = plan();
    expect(strategyProblems(3, p)).toHaveLength(1);
    expect(strategyProblems({ spending: {} }, p)[0]!.message).toBe('Must be a list of phases');
    expect(strategyProblems({ conversion: [] }, p)[0]!.message).toBe('Unknown part "conversion"');
  });

  it('the income ceiling climb fields (Decision 107): on or off, a margin from 0 to 25, and a plan saved before them validates', () => {
    const p = plan();
    const phase = (policy: Record<string, unknown>) => ({ withdrawal: [{ id: 'a', start: { kind: 'start' }, policy: { kind: 'incomeCeiling', fplPct: 400, marginToday: 2_000, ...policy } }] });
    expect(strategyProblems(phase({}), p)).toEqual([]);
    expect(strategyProblems(phase({ climb: false }), p)).toEqual([]);
    expect(strategyProblems(phase({ climb: true, climbMarginPct: 0 }), p)).toEqual([]);
    expect(strategyProblems(phase({ climbMarginPct: 25 }), p)).toEqual([]);
    // a ceiling under the line plus its margin is allowed: its years are not climbed
    expect(strategyProblems(phase({ fplPct: 101, marginToday: 0, climbMarginPct: 2 }), p)).toEqual([]);
    expect(strategyProblems(phase({ climb: 'yes' }), p).map((x) => x.field)).toEqual(['policy.climb']);
    expect(strategyProblems(phase({ climb: 1 }), p).map((x) => x.field)).toEqual(['policy.climb']);
    expect(strategyProblems(phase({ climbMarginPct: -1 }), p).map((x) => x.field)).toEqual(['policy.climbMarginPct']);
    expect(strategyProblems(phase({ climbMarginPct: 26 }), p).map((x) => x.field)).toEqual(['policy.climbMarginPct']);
    expect(strategyProblems(phase({ climbMarginPct: '2' }), p).map((x) => x.field)).toEqual(['policy.climbMarginPct']);
  });
});
