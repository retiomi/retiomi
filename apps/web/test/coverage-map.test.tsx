// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { CoverageMap, TopicCoverageStrip, countsInWords, sentenceCase } from '../src/dashboard/Coverage.js';
import { Dashboard } from '../src/dashboard/Dashboard.js';
import { EmptyStart } from '../src/plan/PlanPanel.js';
import { planSections } from '../src/plan/sections.js';
import { onPrefill } from '../src/conversation/prefill.js';
import { clearTarget, currentTarget, registerTopicSelector } from '../src/forms/navigation.js';
import { emptyPlan, exampleHousehold } from '../src/example/household.js';
import { PacksContext, type PacksContextValue } from '../src/packs/context.js';
import { planCoverage } from '../src/state/coverage.js';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import type { EngineClient } from '../src/worker/client.js';
import type { HomeCost } from '@planner/engine';

afterEach(() => {
  cleanup();
  clearTarget();
});

// The map reads the loaded packs' region facts; these tests pin the map itself, so no pack switches anything on.
const noPacks = { resolver: { chain: () => [], factsFor: () => [], resolve: () => undefined }, packs: { 'us/ca/fremont': { meta: { name: 'Fremont, California' } } } } as unknown as PacksContextValue;
// The map reads the dashboard's run for the home's tax figure (issue 109). By default it never arrives.
const pending = { run: () => new Promise(() => {}) } as unknown as EngineClient;
const withRun = (homeCosts: HomeCost[]) => ({ async run() { return { result: { projection: { homeCosts }, summary: {} }, ms: 1, cached: false }; } }) as unknown as EngineClient;
const mount = (el: ReturnType<typeof h>, client: EngineClient = pending) =>
  render(h(PacksContext.Provider, { value: noPacks }, h(AnalyticsContext.Provider, { value: { client, cache: new ResultCache(), startYear: 2026 } }, el)));

describe('coverage map', () => {
  it('says the counts in words and sentence-cases topic names', () => {
    expect(countsInWords({ given: 20, assumed: 9, missing: 2 })).toBe('20 from you, 9 assumed, 2 missing');
    expect(countsInWords({ given: 0, assumed: 2, missing: 0 })).toBe('2 assumed');
    expect(countsInWords({ given: 0, assumed: 0, missing: 0 })).toBe('Nothing yet');
    expect(sentenceCase('Where You Live and Travel')).toBe('Where you live and travel');
  });

  it('an empty plan lists what is missing first, with the fallback and both ways to fill each fact', () => {
    const plan = emptyPlan('p', '2026-11-03');
    const cov = planCoverage(plan);
    const { getByTestId } = mount(h(CoverageMap, { plan }));
    expect(getByTestId('coverage-total').textContent).toBe(`${cov.total} facts: ${countsInWords(cov)}`);
    const missing = getByTestId('coverage-missing');
    const rows = missing.querySelectorAll('[data-state="missing"]');
    expect(rows.length).toBe(cov.missing);
    expect(missing.querySelectorAll('[data-state="assumed"]').length).toBe(0);
    // every missing fact names what the plan uses instead
    for (const row of rows) expect(row.querySelector('.cov-fallback')?.textContent).toBeTruthy();

    // "Tell the assistant" hands the fact's sentence to the composer; "Open" points the forms at its path
    const sent: string[] = [];
    const off = onPrefill((t) => sent.push(t));
    const first = rows[0]!;
    const fact = cov.topics.flatMap((t) => t.facts).find((f) => f.id === first.getAttribute('data-fact'))!;
    fireEvent.click(first.querySelector('[data-action="tell-assistant"]')!);
    expect(sent).toEqual([fact.ask]);
    off();
    fireEvent.click(first.querySelector('[data-action="open-fact"]')!);
    expect(currentTarget()?.path).toBe(fact.path);
  });

  it('Open on the missing people fact selects the Household topic and points the forms at the whole list (issue 189)', () => {
    const plan = emptyPlan('p', '2026-11-03');
    const topics: string[] = [];
    registerTopicSelector((t) => topics.push(t));
    try {
      const { getByTestId } = mount(h(CoverageMap, { plan }));
      const row = getByTestId('coverage-missing').querySelector('[data-fact="household:people"]')!;
      fireEvent.click(row.querySelector('[data-action="open-fact"]')!);
      expect(topics).toEqual(['household']);
      expect(currentTarget()?.path).toBe('household.people');
      // issue 200: a missing fact's Open asks the list to add the item
      expect(currentTarget()?.add).toBe(true);
    } finally {
      registerTopicSelector(null);
    }
  });

  it('Open on an assumed fact only points the forms at it; it adds nothing (issue 200)', () => {
    const plan = exampleHousehold();
    const { container } = mount(h(CoverageMap, { plan }));
    for (const toggle of container.querySelectorAll('button.cov-row')) fireEvent.click(toggle);
    const row = container.querySelector('.cov-fact[data-state="assumed"]');
    expect(row).not.toBeNull();
    fireEvent.click(row!.querySelector('[data-action="open-fact"]')!);
    expect(currentTarget()?.add).toBeUndefined();
  });

  it('the plan panel\'s empty start "Add a person" opens Household and asks the people list to add one (issue 200)', () => {
    const plan = emptyPlan('p', '2026-11-03');
    const opened: string[] = [];
    const { container } = mount(h(EmptyStart, { plan, sections: planSections(plan), onOpen: (id: string) => opened.push(id) }));
    fireEvent.click(container.querySelector('[data-action="add-first-person"]')!);
    expect(opened).toEqual(['household']);
    expect(currentTarget()).toMatchObject({ path: 'household.people', add: true });
  });

  it('the empty dashboard\'s "Add a person" selects Household and asks the people list to add one (issue 200)', () => {
    const plan = emptyPlan('p', '2026-11-03');
    const topics: string[] = [];
    registerTopicSelector((t) => topics.push(t));
    try {
      // every engine call stays pending: the empty dashboard renders before any result
      const never = new Proxy({}, { get: () => () => new Promise(() => {}) }) as unknown as EngineClient;
      const { container } = mount(h(Dashboard, { plan, topic: 'summary', onScenario: () => {} }), never);
      fireEvent.click(container.querySelector('[data-action="add-first-person"]')!);
      expect(topics).toEqual(['household']);
      expect(currentTarget()).toMatchObject({ path: 'household.people', add: true });
    } finally {
      registerTopicSelector(null);
    }
  });

  it('a topic row shows its counts and opens to its missing facts before its assumed ones', () => {
    const plan = exampleHousehold();
    // drop home insurance: one missing beside the assumed upkeep in the same topic
    plan.realEstate = plan.realEstate.map((r) => (r.isPrimaryHome ? { ...r, insuranceAnnual: undefined, maintenancePctOfValue: undefined } : r)) as typeof plan.realEstate;
    const { container } = mount(h(CoverageMap, { plan }));
    const row = container.querySelector('[data-topic-row="home"]')!;
    const t = planCoverage(plan).topics.find((x) => x.topic === 'home')!;
    expect(t.missing).toBeGreaterThan(0);
    expect(row.querySelector('[data-role="counts"]')!.textContent).toBe(countsInWords(t));
    const toggle = row.querySelector('button.cov-row')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const states = [...row.querySelectorAll('.cov-fact')].map((f) => f.getAttribute('data-state'));
    expect(states.indexOf('missing')).toBe(0);
    expect(states.lastIndexOf('missing')).toBeLessThan(states.indexOf('assumed'));
  });

  it('says plainly when nothing is missing', () => {
    const plan = exampleHousehold();
    const cov = planCoverage(plan);
    if (cov.missing > 0) return; // the example is complete today; the line below only holds then
    const { getByTestId } = mount(h(CoverageMap, { plan }));
    expect(getByTestId('coverage-missing').textContent).toMatch(/^Nothing is missing\./);
  });

  it('the topic strip shows only where something is assumed or missing', () => {
    const plan = exampleHousehold();
    const cov = planCoverage(plan);
    const complete = cov.topics.find((t) => t.assumed === 0 && t.missing === 0);
    const open = cov.topics.find((t) => t.assumed + t.missing > 0);
    if (complete) expect(mount(h(TopicCoverageStrip, { plan, topic: complete.topic })).container.innerHTML).toBe('');
    cleanup();
    if (open) {
      const { getByTestId } = mount(h(TopicCoverageStrip, { plan, topic: open.topic }));
      expect(getByTestId('topic-coverage').querySelectorAll('.cov-fact').length).toBe(open.assumed + open.missing);
    }
  });
});

describe('the home\'s estimated property tax (issue 109)', () => {
  const RATE = { packId: 'us/ca/fremont', level: 'city' as const, asOf: '2026-04-01', path: 'housing.propertyTax.rate', source: 'State board 2024-25 annual report, Alameda County', sourceUrl: 'https://example.gov/report.pdf' };
  const CAP = { ...RATE, path: 'housing.propertyTax.annualAssessmentCapPct', source: 'State board: two percent cap' };
  const capped: HomeCost = { realEstateId: 'home', year: 2026, propertyTax: 14_487.877, propertyTaxBasis: 'capped', ratePct: 1.22, insurance: 2_400, basis: [RATE, CAP] };
  // opens the home topic once; reading the row again must not click, or waitFor's observer loops on its own click
  const openHome = (container: HTMLElement) => fireEvent.click(container.querySelector('[data-topic-row="home"] button.cov-row')!);
  const taxRow = (container: HTMLElement) => container.querySelector('[data-topic-row="home"] [data-fact="home:tax"]')!;

  it('writes the figure, the rate, the rule and the source under the tax fact', async () => {
    const { container } = mount(h(CoverageMap, { plan: exampleHousehold() }), withRun([capped]));
    openHome(container);
    await waitFor(() => expect(taxRow(container).textContent).toContain('About $14,488 in 2026'));
    const text = taxRow(container).textContent!;
    expect(text).toContain('1.22% of the assessed value, capped since purchase');
    expect(text).toContain('Rate: State board 2024-25 annual report, Alameda County, from the Fremont, California pack.');
  });

  it('says when today\'s value is used because the price is missing', async () => {
    const plan = exampleHousehold();
    delete plan.realEstate[0]!.purchasePrice;
    const uncapped: HomeCost = { ...capped, propertyTax: 19_520, propertyTaxBasis: 'uncapped-no-price', basis: [RATE] };
    const { container } = mount(h(CoverageMap, { plan }), withRun([uncapped]));
    openHome(container);
    await waitFor(() => expect(taxRow(container).textContent).toContain('About $19,520 in 2026'));
    expect(taxRow(container).textContent).toContain("1.22% of today's value, because the purchase price is missing");
  });

  it('draws the fact before the run is in, with no figure line', () => {
    const { container } = mount(h(CoverageMap, { plan: exampleHousehold() }));
    openHome(container);
    const row = taxRow(container);
    expect(row.textContent).toContain('Property tax');
    expect(row.textContent).toContain('Estimated from the local tax rule');
    expect(row.textContent).not.toContain('About $');
  });

  it('a price with no date says the price was used, not today\'s value', async () => {
    const plan = exampleHousehold();
    delete plan.realEstate[0]!.purchaseDate;
    const onPrice: HomeCost = { ...capped, propertyTax: 10_980, propertyTaxBasis: 'price-without-date', basis: [RATE] };
    const { container } = mount(h(CoverageMap, { plan }), withRun([onPrice]));
    openHome(container);
    await waitFor(() => expect(taxRow(container).textContent).toContain('About $10,980 in 2026'));
    expect(taxRow(container).textContent).not.toContain("of today's value");
    expect(taxRow(container).textContent).toContain('1.22% of the purchase price, because the purchase date is missing');
  });
});

describe('the home\'s estimated insurance (issue 110)', () => {
  const PREMIUM = { packId: 'us/ca', level: 'region' as const, asOf: '2026-10-29', path: 'housing.insuranceAnnual', source: 'U.S. Census Bureau, American Community Survey 2025 1-Year Estimates, table B25141, California', sourceUrl: 'https://example.gov/b25141.dat' };
  const packs = { resolver: { chain: () => [], factsFor: () => [], resolve: (_id: string, path: string) => (path === 'housing.insuranceAnnual' ? { value: 1620, basis: PREMIUM } : undefined) }, packs: { 'us/ca': { meta: { name: 'California' } } } } as unknown as PacksContextValue;
  const cost: HomeCost = { realEstateId: 'home', year: 2026, propertyTax: 14_487.877, propertyTaxBasis: 'capped', ratePct: 1.22, insurance: 1620, basis: [PREMIUM] };

  it('writes the charged premium and its source under the insurance fact', async () => {
    const plan = exampleHousehold();
    delete plan.realEstate[0]!.insuranceAnnual;
    const client = { async run() { return { result: { projection: { homeCosts: [cost] }, summary: {} }, ms: 1, cached: false }; } } as unknown as EngineClient;
    const { container } = render(h(PacksContext.Provider, { value: packs }, h(AnalyticsContext.Provider, { value: { client, cache: new ResultCache(), startYear: 2026 } }, h(CoverageMap, { plan }))));
    fireEvent.click(container.querySelector('[data-topic-row="home"] button.cov-row')!);
    const row = () => container.querySelector('[data-topic-row="home"] [data-fact="home:insurance"]')!;
    await waitFor(() => expect(row().textContent).toContain('About $1,620 in 2026'));
    expect(row().getAttribute('data-state')).toBe('assumed');
    expect(row().textContent).toContain('the typical premium in California');
    expect(row().textContent).toContain('American Community Survey 2025');
  });
});
