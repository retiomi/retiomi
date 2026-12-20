import { describe, expect, it } from 'vitest';
import type { Plan } from '@planner/engine';
import { fixtureHousehold } from '../../../packages/engine/test/fixtures/household.js';
import { exampleHousehold, EXAMPLE_MEDIGAP_OVERRIDE_MONTHLY } from '../src/example/household.js';
import { usPlan } from '@planner/engine';

/** The display labels differ on purpose (the fixture uses ids, the example reads naturally); drop them on both sides. */
function withoutLabels(plan: Plan): unknown {
  const strip = <T extends { label?: string }>(list: T[]) => list.map(({ label, ...rest }) => rest);
  return {
    ...plan,
    household: { ...plan.household, people: strip(plan.household.people) },
    accounts: strip(plan.accounts),
    realEstate: strip(plan.realEstate),
    income: strip(plan.income),
    budget: strip(plan.budget),
  };
}

describe('example household', () => {
  it('equals the engine fixture apart from labels and the medigap premium override on the 65+ segments', () => {
    // goals are the household's words, not an engine input; the engine fixture has none
    const { goals, ...example } = exampleHousehold();
    expect(goals?.length).toBeGreaterThan(0);
    const fixture = fixtureHousehold();
    const stripped: Plan = {
      ...example,
      modules: {
        us: {
          ...usPlan(example),
          coverage: {
            ...usPlan(example).coverage,
            segments: usPlan(example).coverage.segments.map((s) => {
              const { medigapPremiumOverrideMonthly, ...rest } = s;
              expect(medigapPremiumOverrideMonthly === undefined || medigapPremiumOverrideMonthly === EXAMPLE_MEDIGAP_OVERRIDE_MONTHLY).toBe(true);
              return rest;
            }),
          },
        },
      },
    };
    expect(withoutLabels(stripped)).toEqual(withoutLabels(fixture));
  });

  it('labels read as names, never as ids', () => {
    const example = exampleHousehold();
    const labels = [...example.household.people, ...example.accounts, ...example.realEstate, ...example.income, ...example.budget].map((e) => e.label);
    for (const l of labels) expect(l).toMatch(/^[A-Z][A-Za-z ,]*[a-z0-9]$/);
  });
});
