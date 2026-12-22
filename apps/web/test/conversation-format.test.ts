// Card values are never raw: the registry gives every dotted path its field kind, and the shared label helpers
// turn the value into the words the forms use (dates as "Mar 1969", money as "$400,000", locations as pack names).
import { describe, expect, it } from 'vitest';
import { describeChange, fieldForPath, formatPathValue } from '../src/conversation/cardFormat.js';
import { exampleHousehold } from '../src/example/household.js';
import { REGISTRY } from '../src/forms/registry.js';
import { packs } from './assistant-harness.js';

const plan = exampleHousehold();
const p = packs();

describe('fieldForPath', () => {
  it('resolves a collection field, a nested field, a singular section and a year-month leaf', () => {
    expect(fieldForPath('household.people[0].birth')?.field?.kind).toBe('yearMonth');
    expect(fieldForPath('realEstate[0].mortgage.balance')?.field?.kind).toBe('money');
    expect(fieldForPath('household.homeLocationId')?.field?.kind).toBe('location');
    expect(fieldForPath('household.people[1].birth.year')?.field?.kind).toBe('yearMonth');
    expect(fieldForPath('accounts[0].contributions[0].from')?.field?.kind).toBe('yearMonth');
  });

  it('returns the entity with no field for a whole-entity path and null for an unknown root', () => {
    const whole = fieldForPath('decisions[0]');
    expect(whole?.entity.key).toBe('decisions');
    expect(whole?.field).toBeNull();
    expect(fieldForPath('nothing.here')).toBeNull();
  });
});

describe('formatPathValue', () => {
  it('a whole ongoing care cost reads as the form\'s summary, so the card shows the amount and the years (issue 236)', () => {
    const entry = { id: 'care-1', personId: 'person-1', label: 'Ongoing prescription', amountAnnual: 4_800, fromYear: 2026, growth: 'healthcare', covered: true };
    const words = formatPathValue('modules.us.coverage.careCosts[0]', entry, plan, p);
    expect(words).toContain('Ongoing prescription');
    expect(words).toContain('$4,800 a year');
    expect(words).toContain('from 2026');
    expect(formatPathValue('modules.us.coverage.careCosts[0]', { ...entry, toYear: 2030 }, plan, p)).toContain('2026 to 2030');
    // the same entry arriving as the whole list reads the same way (Codex round 4)
    const list = formatPathValue('modules.us.coverage.careCosts', [{ ...entry, toYear: 2030 }, { ...entry, id: 'care-2', label: 'Home help', amountAnnual: 12_000 }], plan, p);
    for (const part of ['Ongoing prescription', '$4,800 a year', '2026 to 2030', 'Home help', '$12,000 a year', 'from 2026']) expect(list).toContain(part);
    expect(list).toBe(`${formatPathValue('modules.us.coverage.careCosts[0]', { ...entry, toYear: 2030 }, plan, p)}; ${formatPathValue('modules.us.coverage.careCosts[1]', { ...entry, id: 'care-2', label: 'Home help', amountAnnual: 12_000 }, plan, p)}`);
    // a part-formed entry (no amount yet) still reads as its label, never as "NaN"
    expect(formatPathValue('modules.us.coverage.careCosts[0]', { label: 'Ongoing prescription' }, plan, p)).toBe('Ongoing prescription');
  });

  it('formats by the field kind', () => {
    expect(formatPathValue('household.people[0].birth', { year: 1969, month: 3 }, plan, p)).toBe('Mar 1969');
    expect(formatPathValue('realEstate[0].mortgage.balance', 400_000, plan, p)).toBe('$400,000');
    expect(formatPathValue('realEstate[0].mortgage.ratePct', 3, plan, p)).toBe('3%');
    expect(formatPathValue('household.homeLocationId', 'us/ca/cheaptown', plan, p)).toBe('Fixture cheap city, Fixture region');
    expect(formatPathValue('household.homeLocationId', 'us/nv', plan, p)).toBe('Fixture zero-tax region');
    expect(formatPathValue('realEstate[0].isPrimaryHome', true, plan, p)).toBe('yes');
    expect(formatPathValue('modules.us.filingStatus', 'marriedJoint', plan, p)).toBe('Married, filing jointly');
    expect(formatPathValue('accounts[0].ownerId', 'joint', plan, p)).toBe('Joint');
    expect(formatPathValue('accounts[0].ownerId', plan.household.people[0]!.id, plan, p)).toBe('Person 1');
    expect(formatPathValue('household.people[0].birth.year', 1969, plan, p)).toBe('1969');
    expect(formatPathValue('realEstate[0].mortgage.balance', undefined, plan, p)).toBe('not set');
  });

  it('describes a whole entity by its statement or label instead of dumping JSON', () => {
    expect(formatPathValue('decisions[0]', { id: 'd', kind: 'lifestyle', statement: 'We do not sell the condo', affects: [], madeOn: '2026-11-02' }, plan, p)).toBe('We do not sell the condo');
    expect(formatPathValue('household.people[2]', { id: 'x', label: 'person-3', birth: { year: 1980, month: 1 }, retirement: { year: 2045, month: 1 }, longevityAge: 95 }, plan, p)).toBe('Person 3');
    expect(formatPathValue('accounts[3]', { id: 'a', label: 'roth-1', ownerId: 'joint', taxTreatment: 'taxFree', balance: 10 }, plan, p)).toBe('ROTH 1');
  });

  // Issue 34: on an empty plan the model fills a list in one change, and every card showed the list as JSON.
  it('reads a whole list as its entries, one phrase each with the first amount, never as JSON', () => {
    const accounts = [
      { id: 'a1', label: 'Brokerage', ownerId: 'joint', taxTreatment: 'taxable', balance: 250_000 },
      { id: 'a2', label: 'Savings', ownerId: 'joint', taxTreatment: 'cash', balance: 40_000 },
    ];
    expect(formatPathValue('accounts', accounts, plan, p)).toBe('Brokerage, $250,000; Savings, $40,000');
    expect(formatPathValue('accounts', [], plan, p)).toBe('none');
    const budget = [{ id: 'b1', category: 'other', label: 'School', amount: 30_000, frequency: 'yearly', essential: true, deductible: false, start: null, end: null, scope: 'everywhere' }];
    expect(formatPathValue('budget', budget, plan, p)).toBe('School, $30,000 a year');
  });

  it('every collection the registry declares reads without JSON', () => {
    for (const entity of REGISTRY) {
      if (entity.collection === null || !entity.create) continue;
      const text = formatPathValue(entity.collection, [entity.create(plan, 'n-1')], plan, p);
      expect(text, entity.collection).not.toMatch(/[{[]/);
    }
  });

  it('reads any other structured value as labelled parts, never as JSON', () => {
    expect(formatPathValue('unknown.path', { a: 1, b: 'x' }, plan, p)).toBe('a: 1; b: x');
    expect(formatPathValue('unknown.path', { a: { b: 2 } }, plan, p)).toBe('a: b: 2');
    expect(formatPathValue('unknown.path', [1, 'two'], plan, p)).toBe('1; two');
  });
});

describe('describeChange', () => {
  it('names the entity and the field in plain words, with old and new formatted', () => {
    const c = describeChange({ path: 'household.people[0].birth', label: 'person-1 birth', old: { year: 1969, month: 3 }, new: { year: 1970, month: 1 } }, plan, p);
    expect(c).toEqual({ label: 'Person 1 born', oldText: 'Mar 1969', newText: 'Jan 1970' });
    const m = describeChange({ path: 'realEstate[0].mortgage.balance', label: 'mortgage balance', old: 350_000, new: 400_000 }, plan, p);
    expect(m.label).toMatch(/^Home mortgage balance/);
    expect(m.oldText).toBe('$350,000');
    expect(m.newText).toBe('$400,000');
    const h = describeChange({ path: 'household.homeLocationId', label: 'home location', old: 'us/ca/fremont', new: 'us/nv' }, plan, p);
    expect(h).toEqual({ label: fieldForPath('household.homeLocationId')!.field!.label, oldText: 'Fixture city, Fixture region', newText: 'Fixture zero-tax region' });
  });

  it('falls back to the card label, tidied, when the path is not in the registry', () => {
    const c = describeChange({ path: 'unknown.thing', label: 'some_thing', old: undefined, new: 'x' }, plan, p);
    expect(c.label).toBe('Some Thing');
    expect(c.oldText).toBe('not set');
    expect(c.newText).toBe('x');
  });
});

describe('return rows by band read in words, never as field names (issue 134)', () => {
  const row = { pessimistic: { nominalMeanPct: 4, deviationPct: 12 }, expected: { nominalMeanPct: 6, deviationPct: 12 }, optimistic: { nominalMeanPct: 8, deviationPct: 12 } };
  const raw = /nominalMeanPct|deviationPct/;

  it('one account row', () => {
    const text = formatPathValue('assumptions.returnProfile.perAccount.brokerage', row, plan, p);
    expect(text).toBe('Pessimistic 4% (deviation 12%), expected 6% (12%), optimistic 8% (12%)');
    expect(text).not.toMatch(raw);
  });

  it('the whole map names each row by its account label, else the tidied key', () => {
    const text = formatPathValue('assumptions.returnProfile.perAccount', { brokerage: row, equity: { ...row, pessimistic: { nominalMeanPct: 5, deviationPct: 12 } } }, plan, p);
    expect(text).toBe('Brokerage: Pessimistic 4% (deviation 12%), expected 6% (12%), optimistic 8% (12%); Equity: Pessimistic 5% (deviation 12%), expected 6% (12%), optimistic 8% (12%)');
    expect(text).not.toMatch(raw);
  });

  it('never rounds a figure and shows any other field in a band (Codex round 1)', () => {
    expect(formatPathValue('assumptions.returnProfile.perAccount.equity.expected.nominalMeanPct', 6.125, null, null)).toBe('6.125%');
    expect(formatPathValue('assumptions.returnProfile.perAccount.equity.expected', { nominalMeanPct: 6, deviationPct: 12, deviation: 9 }, null, null)).toBe('6% (deviation 12%); deviation: 9');
    expect(formatPathValue('assumptions.returnProfile.perAccount.equity.expected.deviation', 9, null, null)).toBe('9');
    expect(formatPathValue('assumptions.returnProfile.perAccount.equity.expectd', { deviation: 9 }, null, null)).toBe('deviation: 9');
    expect(formatPathValue('assumptions.returnProfile.perAccount.equity.expected.note', 'from the pack', null, null)).toBe('from the pack');
    expect(formatPathValue('assumptions.returnProfile.perAccount.equity', { pessimistic: { nominalMeanPct: 4, deviationPct: 12 }, expected: { nominalMeanPct: 6, deviationPct: 12, deviation: 9 } }, null, null)).toBe('Pessimistic 4% (deviation 12%), expected 6% (12%); deviation: 9');
  });

  it('shows a key that is not a band by its own name, so the card never hides what Accept writes', () => {
    const text = formatPathValue('assumptions.returnProfile.perAccount.equity', { expected: { nominalMeanPct: 6, deviationPct: 12 }, expectd: { nominalMeanPct: 9, deviationPct: 12 } }, null, null);
    expect(text).toBe('Expected 6% (deviation 12%), expectd 9% (12%)');
  });

  it('keeps decimals, leaves out a missing band, and reads an empty row as not set', () => {
    expect(formatPathValue('assumptions.returnProfile.perAccount.cash', { expected: { nominalMeanPct: 6.5, deviationPct: 0.5 } }, plan, p)).toBe('Expected 6.5% (deviation 0.5%)');
    expect(formatPathValue('assumptions.returnProfile.perAccount.cash', {}, plan, p)).toBe('not set');
  });

  it('one band and one figure', () => {
    expect(formatPathValue('assumptions.returnProfile.perAccount.brokerage.expected', { nominalMeanPct: 6, deviationPct: 12 }, plan, p)).toBe('6% (deviation 12%)');
    expect(formatPathValue('assumptions.returnProfile.perAccount.brokerage.expected.nominalMeanPct', 6, plan, p)).toBe('6%');
  });
});
