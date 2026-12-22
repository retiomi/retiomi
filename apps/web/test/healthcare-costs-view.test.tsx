// @vitest-environment jsdom
// Decision 60: each coverage period shows the engine's premium and out-of-pocket with the source of every rate (title,
// as-of date, link), and the household's own figure beside each replaces the published rate.
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement as h } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { HealthcareYear } from '@planner/engine';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import { exampleHousehold } from '../src/example/household.js';
import { HealthcareCosts, sourcesOf } from '../src/forms/HealthcareCosts.js';
import { StoreContext, useStoreState } from '../src/state/hooks.js';
import { createStore, initialState, type PlanStore } from '../src/state/store.js';
import type { EngineClient } from '../src/worker/client.js';
import { usPlan } from '@planner/engine';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const RATE = { packId: 'us/ca', level: 'region' as const, path: 'healthcare.marketplace.plans[x].baseRate21', asOf: '2025-09-01', source: 'State exchange 2026 plan rates', sourceUrl: 'https://example.gov/rates.pdf' };
const OOP = { packId: 'us', level: 'country' as const, path: 'healthcare.typicalOop.rows[45-64].annualOop', asOf: '2026-08-28', source: 'National survey 2024 file', sourceUrl: 'https://example.gov/survey' };

function rows(): HealthcareYear[] {
  return [
    { year: 2029, personId: 'person-1', coverage: 'marketplace', grossPremium: 24_000, credit: 0, netPremium: 24_000, outOfPocket: 900, surcharge: 0, basis: [RATE, RATE, OOP] },
  ];
}

function client(): EngineClient {
  return { async run() { return { result: { projection: { healthcare: rows() }, summary: {} }, ms: 1, cached: false }; } } as unknown as EngineClient;
}

function View() {
  const plan = useStoreState((s) => s.plans['plan-a']!);
  return h(HealthcareCosts, { plan });
}

function renderView(store: PlanStore) {
  return render(h(StoreContext.Provider, { value: store }, h(AnalyticsContext.Provider, { value: { client: client(), cache: new ResultCache(), startYear: 2026 } }, h(View))));
}

describe('healthcare costs and their sources', () => {
  it('splits sources into premium and out-of-pocket, each once', () => {
    const s = sourcesOf([RATE, RATE, OOP, { packId: 'household', level: 'override', path: 'healthcare.segments.oopOverrideAnnual', asOf: '', source: 'Your own figure' }]);
    expect(s.premium).toEqual([RATE]);
    expect(s.outOfPocket.map((b) => b.level)).toEqual(['country', 'override']);
  });

  it('shows each figure with its source title, date and link, and the own figure replaces the rate', async () => {
    let n = 0;
    const store = createStore(initialState(exampleHousehold()), { now: () => '2026-11-07T10:00:00.000Z', newId: () => `id-${++n}` });
    const { container } = renderView(store);
    await waitFor(() => expect(container.querySelector('[data-testid="premium-sources"]')).not.toBeNull());
    const seg = container.querySelector('[data-testid="hc-segment"][data-segment="0"]')!;
    expect(seg.querySelector('[data-field="premium"] strong')!.textContent).toBe('$24,000 a year');
    const link = seg.querySelector<HTMLAnchorElement>('[data-testid="premium-sources"] a')!;
    expect(link.textContent).toBe('State exchange 2026 plan rates');
    expect(link.href).toBe('https://example.gov/rates.pdf');
    expect(seg.querySelector('[data-testid="premium-sources"]')!.textContent).toContain('as of 2025-09-01');
    expect(seg.querySelectorAll('[data-testid="premium-sources"] li')).toHaveLength(1);
    expect(seg.querySelector('[data-testid="oop-sources"]')!.textContent).toContain('National survey 2024 file');
    const input = seg.querySelector<HTMLInputElement>('#hc-0-premium')!;
    await act(async () => {
      fireEvent.change(input, { target: { value: '1,500' } });
      fireEvent.blur(input);
    });
    expect(usPlan(store.getState().plans['plan-a']!).coverage.segments[0]!.premiumOverrideMonthly).toBe(1500);
  });
});
