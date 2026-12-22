// @vitest-environment jsdom
// Healthcare by expense (docs/healthcare-expense-spec.md, section H4; criterion 8): the "Ongoing care costs" form adds,
// edits and removes an entry and the projection moves by the entry's amount; an entry whose last year is before its
// first shows the field's error and is not saved; and the default beside an empty "Usual care cost" is the engine's.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Pack } from '@planner/packs';
import { runProjection, typicalCareCost, usPlan, type CareCost, type Plan } from '@planner/engine';
import { fixtureHousehold } from '../../../packages/engine/test/fixtures/household.js';
import { fixturePacks } from '../../../packages/engine/test/fixtures/packs.js';
import { EntityList } from '../src/forms/EntityList.js';
import { Form } from '../src/forms/Form.js';
import { sourcesOf } from '../src/forms/HealthcareCosts.js';
import { entityByKey } from '../src/forms/registry.js';
import { PacksContext } from '../src/packs/context.js';
import { StoreContext, useStoreState } from '../src/state/hooks.js';
import type { PlanStore } from '../src/state/store.js';
import { makeStore, packsContextValue } from './helpers.js';

afterEach(cleanup);

const THIS_YEAR = new Date().getFullYear();
const planOf = (store: PlanStore): Plan => store.getState().plans['plan-a']!;
const costs = (store: PlanStore): CareCost[] => usPlan(planOf(store)).coverage.careCosts ?? [];
/** Person 1's care cost in the plan's first year, from the engine. */
const careCost = (plan: Plan, packs: Record<string, Pack>): number =>
  runProjection(plan, packs, { band: 'expected', startYear: THIS_YEAR })
    .healthcare.filter((r) => r.year === THIS_YEAR && r.personId === 'person-1')
    .reduce((s, r) => s + r.outOfPocket, 0);

function mountList(store: PlanStore, packs: Record<string, Pack> = fixturePacks()) {
  function List() {
    const plan = useStoreState((s) => s.plans['plan-a']!);
    return h(EntityList, { plan, def: entityByKey('careCosts') });
  }
  return render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packsContextValue(packs) }, h(List))));
}

/** Types a value into a field of the open entry and leaves the box, as a household does. */
function type(container: HTMLElement, path: string, value: string): HTMLElement {
  const field = container.querySelector(`[data-field="${path}"]`) as HTMLElement;
  const input = field.querySelector('input') as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
  return field;
}
const errorOf = (field: HTMLElement): string | null => field.querySelector('[role="alert"]')?.textContent ?? null;

describe('the "Ongoing care costs" form', () => {
  it('adds an entry, edits it and removes it, and the first year\'s care cost moves by the entry\'s amount', () => {
    const packs = fixturePacks();
    const store = makeStore();
    const before = careCost(planOf(store), packs);
    const { container } = mountList(store, packs);
    const add = container.querySelector('[data-action="add"]') as HTMLButtonElement;
    expect(add.textContent).toBe('Add an ongoing care cost');
    fireEvent.click(add);
    expect(costs(store)).toHaveLength(1);
    expect(costs(store)[0]).toMatchObject({ personId: 'person-1', amountAnnual: 0, fromYear: THIS_YEAR, growth: 'healthcare', covered: true });
    expect(costs(store)[0]!.toYear).toBeUndefined();

    type(container, 'amountAnnual', '1000');
    expect(costs(store)[0]!.amountAnnual).toBe(1_000);
    expect(careCost(planOf(store), packs) - before).toBeCloseTo(1_000, 6);

    type(container, 'amountAnnual', '2500');
    expect(careCost(planOf(store), packs) - before).toBeCloseTo(2_500, 6);

    fireEvent.click(container.querySelector('[data-action="remove"]') as HTMLButtonElement);
    expect(costs(store)).toHaveLength(0);
    expect(careCost(planOf(store), packs)).toBeCloseTo(before, 6);
  });

  it('a last year before the first year shows the field\'s error and is not saved, and so does a first year after the last', () => {
    const store = makeStore();
    const { container } = mountList(store);
    fireEvent.click(container.querySelector('[data-action="add"]') as HTMLButtonElement);
    type(container, 'fromYear', '2030');
    expect(costs(store)[0]!.fromYear).toBe(2030);

    const last = type(container, 'toYear', '2029');
    expect(errorOf(last)).toContain('The last year cannot be before the first year, 2030');
    expect(costs(store)[0]!.toYear).toBeUndefined();

    expect(errorOf(type(container, 'toYear', '2032'))).toBeNull();
    expect(costs(store)[0]!.toYear).toBe(2032);

    const first = type(container, 'fromYear', '2033');
    expect(errorOf(first)).toContain('The first year cannot be after the last year, 2032');
    expect(costs(store)[0]!.fromYear).toBe(2030);

    // the same year for both is one year of cost, and is allowed
    expect(errorOf(type(container, 'toYear', '2030'))).toBeNull();
    expect(costs(store)[0]!.toYear).toBe(2030);
  });

  it('never saves a negative amount, allows zero, and an emptied last year means for life', () => {
    const store = makeStore();
    const { container } = mountList(store);
    fireEvent.click(container.querySelector('[data-action="add"]') as HTMLButtonElement);
    type(container, 'amountAnnual', '300');
    // the money box drops a minus sign as it is typed, so a negative amount cannot be entered; the field's own rule
    // refuses one that arrives any other way
    type(container, 'amountAnnual', '-5');
    expect(costs(store)[0]!.amountAnnual).toBe(5);
    const rule = entityByKey('careCosts').fields.find((f) => f.path === 'amountAnnual')!.schema;
    expect(rule.safeParse(-5).success).toBe(false);
    expect(errorOf(type(container, 'amountAnnual', '0'))).toBeNull();
    expect(costs(store)[0]!.amountAnnual).toBe(0);

    type(container, 'toYear', String(THIS_YEAR + 3));
    expect(costs(store)[0]!.toYear).toBe(THIS_YEAR + 3);
    type(container, 'toYear', '');
    expect('toYear' in costs(store)[0]!).toBe(false);
  });
});

describe('the default beside an empty "Usual care cost"', () => {
  function mountCoverage(store: PlanStore, packs: Record<string, Pack>) {
    function Row() {
      const plan = useStoreState((s) => s.plans['plan-a']!);
      const def = entityByKey('healthSegments');
      return h(Form, { plan, basePath: `${def.collection}[0]`, entityLabel: def.singular, fields: def.fields });
    }
    return render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packsContextValue(packs) }, h(Row))));
  }
  const helpOf = (container: HTMLElement): string => container.querySelector('[data-field="oopOverrideAnnual"] .help')!.textContent ?? '';

  it('is the engine\'s figure for the person\'s age at the row\'s place, and goes away once a figure is typed', () => {
    const packs = fixturePacks();
    const store = makeStore();
    const plan = planOf(store);
    const row = usPlan(plan).coverage.segments[0]!;
    const person = plan.household.people.find((p) => p.id === row.personId)!;
    const age = Math.min(row.toAge, Math.max(row.fromAge, THIS_YEAR - person.birth.year));
    const { resolver } = packsContextValue(packs);
    const engine = typicalCareCost(resolver, plan.household.homeLocationId, age).annual;
    // fixture rows of 100, 200 and 300 at a care price index of 1.2: the 45 to 64 group is $240
    expect(age).toBeGreaterThanOrEqual(45);
    expect(age).toBeLessThanOrEqual(64);
    expect(engine).toBeCloseTo(240, 6);

    const { container } = mountCoverage(store, packs);
    expect(helpOf(container)).toContain(`Empty now means $240 a year at age ${age}, in today's dollars, or your cover's yearly maximum when that is lower, or nothing in a year the household is priced as on Medicaid.`);
    expect(helpOf(container)).toContain('Leave out anything entered under Ongoing care costs.');

    type(container, 'oopOverrideAnnual', '2000');
    expect(usPlan(planOf(store)).coverage.segments[0]!.oopOverrideAnnual).toBe(2_000);
    expect(helpOf(container)).not.toContain('$');
  });

  it('is the figure the projection charges: the plan\'s own price changes and a move before that year both count', () => {
    const packs = fixturePacks();
    const charged = (plan: Plan): number => careCost(plan, packs);
    const figure = (plan: Plan): string => {
      const { container } = mountCoverage(makeStore(plan), packs);
      const text = helpOf(container);
      cleanup();
      return text;
    };
    const base = planOf(makeStore());
    expect(charged(base)).toBeCloseTo(240, 6);

    // the household changes the care price index at home to 2: the projection charges 200 x 2
    const repriced: Plan = { ...base, packOverrides: [{ locationId: base.household.homeLocationId, path: 'prices.healthcareOop', value: 2 }] };
    expect(charged(repriced)).toBeCloseTo(400, 6);
    expect(figure(repriced)).toContain('Empty now means $400 a year');

    // the household moved last year to a place whose care price index is 1: the projection charges 200 there
    // (on employer cover: the fixture packs hold no marketplace prices for that place)
    const moved = structuredClone(base);
    moved.household.relocations = [{ id: 'move-1', when: { year: THIS_YEAR - 1, month: 6 }, homeLocationId: 'us/nv', taxResidence: 'us-nv' }];
    const rows = usPlan(moved).coverage.segments;
    rows.forEach((r, i) => {
      if (r.coverage === 'marketplace') rows[i] = { personId: r.personId, fromAge: r.fromAge, toAge: r.toAge, coverage: 'employer', employerPremiumMonthly: 300 };
    });
    expect(charged(moved)).toBeCloseTo(200, 6);
    expect(figure(moved)).toContain('Empty now means $200 a year');
  });

  it('the sources of the default figure and of an ongoing cost are listed under out of pocket, not under the premium', () => {
    const packs = fixturePacks();
    const basisOf = (plan: Plan) => runProjection(plan, packs, { band: 'expected', startYear: THIS_YEAR }).healthcare.filter((r) => r.year === THIS_YEAR && r.personId === 'person-1').flatMap((r) => r.basis);
    // (the fixture packs give every fact one source, and the list shows a source once, so the default's own rows
    // are classified on their own)
    const typical = basisOf(planOf(makeStore())).filter((b) => b.path.includes('typicalOop'));
    expect(typical.length).toBeGreaterThan(0);
    expect(sourcesOf(typical).outOfPocket).toHaveLength(1);
    expect(sourcesOf(typical).premium).toHaveLength(0);

    const withCost = structuredClone(planOf(makeStore()));
    usPlan(withCost).coverage.careCosts = [{ id: 'c-1', personId: 'person-1', label: 'Care', amountAnnual: 100, fromYear: THIS_YEAR, growth: 'none', covered: true }];
    const listed = sourcesOf(basisOf(withCost));
    expect(listed.outOfPocket.some((b) => b.path.includes('careCosts'))).toBe(true);
    expect(listed.premium.some((b) => b.path.includes('careCosts'))).toBe(false);
  });

  it('shows no figure while the packs are not loaded', () => {
    const { container } = mountCoverage(makeStore(), {});
    expect(helpOf(container)).toContain('national average');
    expect(helpOf(container)).not.toContain('$');
    expect(helpOf(container)).not.toContain('could not be worked out');
  });

  it('says so, with the missing fact named, when loaded packs cannot price the default', () => {
    const packs = fixturePacks();
    for (const pack of Object.values(packs)) if (pack.healthcare) delete (pack.healthcare as { typicalOop?: unknown }).typicalOop;
    const { container } = mountCoverage(makeStore(), packs);
    expect(helpOf(container)).toContain('The default could not be worked out');
    expect(helpOf(container)).toContain('typicalOop');
    expect(helpOf(container)).not.toContain('$');
  });

  it('is not shown on a row the engine does not price by the default (the engine\'s own fixture household, whose rows hold a typed figure)', () => {
    const plan: Plan = { ...fixtureHousehold(), id: 'plan-a' };
    const packs = fixturePacks();
    const row = usPlan(plan).coverage.segments[0]!;
    const person = plan.household.people.find((p) => p.id === row.personId)!;
    const age = Math.min(row.toAge, Math.max(row.fromAge, THIS_YEAR - person.birth.year));
    // the projection does not charge the age default on this row, so the form must not promise it
    expect(careCost(plan, packs)).toBeGreaterThan(0);
    expect(careCost(plan, packs)).not.toBeCloseTo(typicalCareCost(packsContextValue(packs).resolver, plan.household.homeLocationId, age).annual, 6);
    const { container } = mountCoverage(makeStore(plan), packs);
    expect(helpOf(container)).not.toContain('Empty now means');
    expect(helpOf(container)).not.toContain('$');
  });

  it('names the Medicaid year on a marketplace row, where the projection charges nothing, and not on other cover', () => {
    const base = planOf(makeStore());
    expect(usPlan(base).coverage.segments[0]!.coverage).toBe('marketplace');
    expect(helpOf(mountCoverage(makeStore(base), fixturePacks()).container)).toContain('when that is lower, or nothing in a year the household is priced as on Medicaid.');
    cleanup();
    const employer = structuredClone(base);
    const row = usPlan(employer).coverage.segments[0]!;
    usPlan(employer).coverage.segments[0] = { personId: row.personId, fromAge: row.fromAge, toAge: row.toAge, coverage: 'employer', employerPremiumMonthly: 300 };
    const text = helpOf(mountCoverage(makeStore(employer), fixturePacks()).container);
    expect(text).toContain('or your cover\'s yearly maximum when that is lower.');
    expect(text).not.toContain('Medicaid');
  });
});
