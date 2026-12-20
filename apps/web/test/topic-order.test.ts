// @vitest-environment jsdom
// Issue 201: the Household topic shows its forms in the household's order (People first, then what they want
// retirement to be, then where they live, tax filing, benefits), and the home-and-tax card says what it holds.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, render } from '@testing-library/react';
import type { Pack, Resolver } from '@planner/packs';
import { entitiesForTopic, entityByKey, REGISTRY } from '../src/forms/registry.js';
import { TopicForms } from '../src/forms/TopicForms.js';
import { PacksContext, type PacksContextValue } from '../src/packs/context.js';
import { StoreContext } from '../src/state/hooks.js';
import { TOPICS } from '../src/state/topics.js';
import type { LoadedPacks } from '../src/packs/load.js';
import { makeStore } from './helpers.js';

afterEach(cleanup);

const packs: PacksContextValue = { loaded: {} as LoadedPacks, packs: {} as Record<string, Pack>, resolver: {} as Resolver, listing: [] };

describe('the Household topic order (issue 201)', () => {
  it('puts People first, then goals, where you live, tax filing and benefits', () => {
    expect(entitiesForTopic('household').map((e) => e.key).slice(0, 5)).toEqual(['people', 'goals', 'household', 'filing', 'benefits']);
  });

  it('keeps every Household entity, each once', () => {
    const keys = entitiesForTopic('household').map((e) => e.key);
    expect([...keys].sort()).toEqual(REGISTRY.filter((e) => e.topic === 'household').map((e) => e.key).sort());
  });

  it('names the home-and-tax card "Where you live" and shows no card titled "Household"', () => {
    expect(entityByKey('household').label).toBe('Where you live');
    const store = makeStore();
    const plan = store.getState().plans[store.getState().activePlanId]!;
    const { container } = render(h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packs }, h(TopicForms, { plan, topic: 'household' }))));
    const titles = [...container.querySelectorAll('h3')].map((e) => e.textContent?.trim());
    expect(titles).toContain('Where you live');
    expect(titles).not.toContain('Household');
    expect(titles[0]).toMatch(/^People/);
  });

  it('keeps every other topic in the registry order', () => {
    for (const t of TOPICS.map((x) => x.id).filter((id) => id !== 'household')) {
      expect(entitiesForTopic(t).map((e) => e.key)).toEqual(REGISTRY.filter((e) => e.topic === t).map((e) => e.key));
    }
  });
});
