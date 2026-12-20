// CI rules for region facts (issue 3), over the packs this build ships: every fact a pack switches on is a coverage
// fact name with a question in the default guide, and the one shipped switch (California, property tax) actually
// changes a plan's coverage where it applies and nowhere else.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createResolver } from '@planner/packs';
import { exampleHousehold } from '../src/example/household.js';
import { DEFAULT_GUIDE, guideProgress } from '../src/guide/guide.js';
import { loadPacks } from '../src/packs/load.js';
import { FACT_KEYS, planCoverage } from '../src/state/coverage.js';
import { homesWithPackInsurance, regionFactsFor } from '../src/state/region-facts.js';

const PACKS_DIR = fileURLToPath(new URL('../../../packs/', import.meta.url));
const TODAY = { year: 2026, month: 11 };

const fakeFetch: typeof fetch = (async (input: string | URL | Request) => {
  const rel = String(input instanceof Request ? input.url : input).replace(/^\/packs\//, '');
  if (rel === 'index.json') return new Response('', { status: 404 });
  const file = join(PACKS_DIR, rel);
  return existsSync(file) ? new Response(readFileSync(file, 'utf8'), { status: 200 }) : new Response('', { status: 404 });
}) as typeof fetch;

const shipped = await loadPacks('/packs', '2026-11-02', fakeFetch);
const resolver = createResolver(shipped.packs);
const guideFacts = new Set(DEFAULT_GUIDE.steps.flatMap((s) => s.facts));

describe('shipped packs: facts.json rules', () => {
  const withFacts = Object.values(shipped.packs).filter((p) => p.facts !== undefined);

  it('at least one shipped pack switches a fact on (California)', () => {
    expect(withFacts.map((p) => p.meta.id)).toContain('us/ca');
  });

  it('every switched-on fact is a coverage fact name and has a question in the default guide', () => {
    for (const pack of withFacts) {
      for (const { key } of pack.facts!.facts) {
        expect(FACT_KEYS, `${pack.meta.id}/facts.json names "${key}", which coverage does not produce`).toContain(key);
        expect(guideFacts.has(key), `${pack.meta.id}/facts.json switches on "${key}" but no step of the default guide asks for it`).toBe(true);
      }
    }
  });
});

describe('the California switch on a plan', () => {
  it('a household in us/ca/fremont whose home lacks its purchase date must be asked for it, with the pack why beside the fallback', () => {
    const plan = exampleHousehold();
    expect(plan.household.homeLocationId).toBe('us/ca/fremont');
    // with its price and date the home is taxed on its own price and the estimate stands (issue 109)
    expect(planCoverage(plan, TODAY, regionFactsFor(plan, resolver)).topics.flatMap((t) => t.facts).find((f) => f.key === 'home:tax')!.state).toBe('assumed');
    delete plan.realEstate[0]!.purchaseDate;
    const facts = regionFactsFor(plan, resolver);
    expect(facts.map((f) => f.key)).toEqual(['home:tax']);
    expect(facts[0]!.packId).toBe('us/ca');
    const plain = planCoverage(plan, TODAY).topics.flatMap((t) => t.facts).find((f) => f.key === 'home:tax')!;
    const switched = planCoverage(plan, TODAY, facts).topics.flatMap((t) => t.facts).find((f) => f.key === 'home:tax')!;
    expect(plain.state).toBe('assumed');
    expect(switched.state).toBe('missing');
    expect(switched.fallback).toBe('Estimated from the local tax rule. Property tax here follows the purchase price, not the current value, so the planner\'s estimate from today\'s value can be far off');
    // so the guide's home step becomes the current step for the example household
    const progress = guideProgress(DEFAULT_GUIDE, planCoverage(plan, TODAY, facts));
    expect(progress.current?.step.id).toBe('home');
    expect(progress.current?.missing.map((f) => f.key)).toEqual(['home:tax']);
  });

  it('does nothing for a household outside California (the country pack alone)', () => {
    const plan = exampleHousehold();
    plan.household.homeLocationId = 'us';
    plan.realEstate[0]!.locationId = 'us';
    const facts = regionFactsFor(plan, resolver);
    expect(facts).toEqual([]);
    expect(planCoverage(plan, TODAY, facts)).toEqual(planCoverage(plan, TODAY));
  });

  it('a planned move into California switches the fact on for a household living elsewhere', () => {
    const plan = exampleHousehold();
    plan.household.homeLocationId = 'us';
    plan.household.relocations = [{ id: 'move', when: { year: 2032, month: 1 }, homeLocationId: 'us/ca/san-jose', taxResidence: 'us-ca' }];
    expect(regionFactsFor(plan, resolver).map((f) => f.key)).toEqual(['home:tax']);
  });
});

describe('which homes have a typical premium in the packs (issue 110)', () => {
  it('every home in a place whose chain carries the figure, and none where the chain is unknown', () => {
    const plan = exampleHousehold();
    plan.realEstate.push({ id: 'elsewhere', label: 'Elsewhere', locationId: 'nowhere/at-all', value: 1, isPrimaryHome: false });
    expect(homesWithPackInsurance(plan, resolver)).toEqual(['home']);
  });
});
