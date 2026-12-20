import { describe, expect, it } from 'vitest';
import { getAtPath, leafPaths, parsePath, setAtPath, shapeOfPath } from '../src/state/paths.js';

describe('paths', () => {
  it('parses dotted and bracket paths', () => {
    expect(parsePath('accounts[2].balance')).toEqual(['accounts', 2, 'balance']);
    expect(parsePath('household.people.0.birth.year')).toEqual(['household', 'people', 0, 'birth', 'year']);
    expect(parsePath('')).toEqual([]);
  });

  it('reads and writes without mutating the source', () => {
    const plan = { accounts: [{ id: 'a', balance: 1 }, { id: 'b', balance: 2 }], household: { people: [] } };
    const next = setAtPath(plan, 'accounts[1].balance', 5);
    expect(getAtPath(next, 'accounts[1].balance')).toBe(5);
    expect(plan.accounts[1]!.balance).toBe(2);
    expect(next.accounts[0]).toBe(plan.accounts[0]);
  });

  it('appends at the end index and removes with undefined', () => {
    const plan = { accounts: [{ id: 'a' }] };
    const added = setAtPath(plan, 'accounts[1]', { id: 'b' });
    expect(added.accounts.map((a) => a.id)).toEqual(['a', 'b']);
    const removed = setAtPath(added, 'accounts[0]', undefined);
    expect(removed.accounts.map((a) => a.id)).toEqual(['b']);
    const noKey = setAtPath({ x: { y: 1, z: 2 } }, 'x.y', undefined);
    expect(noKey).toEqual({ x: { z: 2 } });
  });

  it('refuses an index past the end', () => {
    expect(() => setAtPath({ a: [] }, 'a[3]', 1)).toThrow(/past the end/);
  });

  it('creates missing containers along the way', () => {
    expect(setAtPath({}, 'a.b[0].c', 1)).toEqual({ a: { b: [{ c: 1 }] } });
  });

  it('lists leaf paths and their shapes', () => {
    const paths = leafPaths({ a: [{ b: 1 }, { b: 2 }], c: { d: null }, e: [] });
    expect(paths).toEqual(['a[0].b', 'a[1].b', 'c.d', 'e']);
    expect(shapeOfPath('a[0].b')).toBe('a[].b');
    expect(shapeOfPath('household.people[1].birth.year')).toBe('household.people[].birth.year');
  });
});
