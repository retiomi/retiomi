// Where the forms look next: the path a card changed maps to the entity row, and a topic opened within a minute of
// a card lands on that row.
import { describe, expect, it } from 'vitest';
import { clearTarget, currentTarget, entityIndexForPath, highlightPath, openPath, pathTouches, recentCardTarget, registerTopicSelector, subscribeTarget } from '../src/forms/navigation.js';
import type { FactCard } from '../src/state/types.js';

const card = (path: string, settledOn: string, status: FactCard['status'] = 'committed', planId = 'plan-a'): FactCard => ({
  id: path,
  planId,
  title: path,
  changes: [{ path, label: path, old: 1, new: 2 }],
  source: { kind: 'assistant' },
  impact: 'low',
  status,
  createdOn: settledOn,
  settledOn,
});

describe('navigation', () => {
  it('finds the entity index a path points into', () => {
    expect(entityIndexForPath('accounts', 'accounts[2].balance')).toBe(2);
    expect(entityIndexForPath('household.people', 'household.people[1]')).toBe(1);
    expect(entityIndexForPath('household.people', 'household.homeLocationId')).toBeNull();
    expect(entityIndexForPath('accounts', 'accounts')).toBeNull();
    expect(entityIndexForPath('budget', 'accounts[0].balance')).toBeNull();
    expect(pathTouches('birth', 'birth.year')).toBe(true);
    expect(pathTouches('birth', 'birthday')).toBe(false);
  });
  it('openPath selects the topic and sets the target; subscribers hear it', () => {
    const topics: string[] = [];
    registerTopicSelector((t) => topics.push(t));
    let heard = 0;
    const off = subscribeTarget(() => heard++);
    openPath('accounts[1].balance', 1000);
    expect(topics).toEqual(['accounts']);
    expect(currentTarget()).toEqual({ path: 'accounts[1].balance', at: 1000 });
    highlightPath('budget[0].amount', 2000);
    expect(topics).toEqual(['accounts']);
    expect(currentTarget()?.path).toBe('budget[0].amount');
    clearTarget();
    expect(currentTarget()).toBeNull();
    expect(heard).toBe(3);
    off();
    registerTopicSelector(null);
  });
  it('the newest committed card within a minute that touched the topic wins', () => {
    const now = Date.parse('2026-11-02T10:01:00.000Z');
    const history = [
      card('accounts[0].balance', '2026-11-02T10:00:30.000Z'),
      card('budget[2].amount', '2026-11-02T10:00:40.000Z'),
      card('accounts[1].balance', '2026-11-02T10:00:50.000Z', 'rejected'),
      card('accounts[3].balance', '2026-11-02T09:59:00.000Z'),
      card('accounts[4].balance', '2026-11-02T10:00:55.000Z', 'committed', 'plan-b'),
    ];
    expect(recentCardTarget(history, 'plan-a', 'accounts', now)).toBe('accounts[0].balance');
    expect(recentCardTarget(history, 'plan-a', 'expenses', now)).toBe('budget[2].amount');
    expect(recentCardTarget(history, 'plan-a', 'healthcare', now)).toBeNull();
    expect(recentCardTarget(history, 'plan-a', 'accounts', now + 120_000)).toBeNull();
  });
});
