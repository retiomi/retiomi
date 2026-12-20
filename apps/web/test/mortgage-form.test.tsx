// @vitest-environment jsdom
// Issue 42: while years left drive a mortgage's payment, the form shows the worked-out payment read-only and says how to
// type one instead, so a typed payment is never silently replaced; without years left the payment is an ordinary box.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, render } from '@testing-library/react';
import type { Pack, Resolver } from '@planner/packs';
import { exampleHousehold } from '../src/example/household.js';
import { Form } from '../src/forms/Form.js';
import { entityByKey } from '../src/forms/registry.js';
import { PacksContext, type PacksContextValue } from '../src/packs/context.js';
import { StoreContext, useStoreState } from '../src/state/hooks.js';
import { makeStore } from './helpers.js';

afterEach(cleanup);

const packs: PacksContextValue = { loaded: {} as never, packs: {} as Record<string, Pack>, resolver: {} as Resolver, listing: [] };

function renderHome(mortgage: Record<string, unknown>) {
  const plan = exampleHousehold();
  plan.id = 'plan-a';
  const i = plan.realEstate.findIndex((r) => r.isPrimaryHome);
  plan.realEstate[i]!.mortgage = mortgage as never;
  const store = makeStore(plan);
  function HomeForm() {
    const p = useStoreState((s) => s.plans['plan-a']!);
    const def = entityByKey('realEstate');
    return h(Form, { plan: p, basePath: `realEstate[${i}]`, entityLabel: def.singular, fields: def.fields });
  }
  return render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(HomeForm))));
}

describe('the mortgage payment in the home form (issue 42)', () => {
  it('is shown read-only, as money, while years left drive it', () => {
    const { container } = renderHome({ balance: 300_000, ratePct: 2.5, termYearsLeft: 22, paymentMonthly: 1478.52 });
    const field = container.querySelector('[data-field="mortgage.paymentMonthly"]')!;
    expect(field.querySelector('input')).toBeNull();
    expect(field.querySelector('output')!.textContent).toMatch(/\$1,47[89]/);
    expect(field.textContent).toMatch(/Clear Years left to type the payment instead/);
  });
  it('is an ordinary box when no years left are given', () => {
    const { container } = renderHome({ balance: 300_000, ratePct: 2.5, paymentMonthly: 2_000 });
    const field = container.querySelector('[data-field="mortgage.paymentMonthly"]')!;
    expect(field.querySelector('input')).not.toBeNull();
  });
});
