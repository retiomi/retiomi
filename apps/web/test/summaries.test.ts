// The one-line summaries every entity row shows: names, not ids; money with its sign; dates as "Mar 1969".
import { describe, expect, it } from 'vitest';
import { exampleHousehold } from '../src/example/household.js';
import { accountRuleSummary, accountSummary, benefitSummary, budgetSummary, contributionSummary, entitySummary, formatYearMonth, healthSegmentSummary, incomeSummary, locationName, monthSpan, oneTimeSummary, personSummary, realEstateSummary, relocationSummary, segmentSummary, soloPlanSummary, tidyLabel, transferSummary, wordLabel } from '../src/format/plan.js';
import type { Pack } from '@planner/packs';
import { usPlan } from '@planner/engine';
import { REGISTRY } from '../src/forms/registry.js';

const packs = {
  us: { meta: { id: 'us', name: 'United States', parentId: null } },
  'us/ca': { meta: { id: 'us/ca', name: 'California', parentId: 'us', taxJurisdiction: 'us-ca' } },
  'us/ca/fremont': { meta: { id: 'us/ca/fremont', name: 'Fremont, California', parentId: 'us/ca' } },
  'us/ca/bare': { meta: { id: 'us/ca/bare', name: 'Bare', parentId: 'us/ca' } },
} as unknown as Record<string, Pack>;

describe('entity summaries', () => {
  const plan = exampleHousehold();
  it('people, accounts, income, budget and healthcare read as the spec shows them', () => {
    expect(personSummary(plan.household.people[0]!, 0)).toBe('Person 1 · born Mar 1969 · retires Jun 2029 · to age 95');
    expect(accountSummary(plan.accounts[0]!, plan)).toBe('Brokerage · Taxable · $2,400,000 · Joint');
    expect(accountSummary(plan.accounts[1]!, plan)).toBe('Pretax retirement, Person 1 · Tax-deferred · $900,000 · Person 1');
    expect(budgetSummary(plan.budget[0]!)).toBe('Groceries · $1,400 a month · follows you · essential');
    expect(incomeSummary(plan.income[0]!, plan)).toBe('Salary, Person 1 · $250,000 a year · Person 1 · Jan 2026 to May 2029');
    const annuity = { ...plan.income[0]!, label: 'Annuity', kind: 'annuity' as const, amountPerMonth: 300, amountPerYear: 3600, amountBasis: 'month' as const, fromAge: 59.5, startBasis: 'age' as const, from: { year: 2029, month: 9 }, to: null };
    expect(incomeSummary(annuity, plan)).toBe('Annuity · $300 a month · Person 1 · from age 59½ (Sep 2029)');
    expect(healthSegmentSummary(usPlan(plan).coverage.segments[1]!, plan, 2026)).toBe('Person 1 · from age 65, for life · Medicare + Plan G');
    // a period that has begun reads from now, never "ages 0 to 64"
    expect(healthSegmentSummary(usPlan(plan).coverage.segments[0]!, plan, 2026)).toBe('Person 1 · now to 64 · Marketplace plan (silver)');
    expect(realEstateSummary(plan.realEstate[0]!, packs)).toBe('Home · Fremont, California · $1,600,000 · mortgage $400,000 at 3.0%');
  });
  it('the rest never show an id', () => {
    expect(relocationSummary({ id: 'r', when: { year: 2030, month: 1 }, homeLocationId: 'us/ca/fremont', taxResidence: 'us-ca' }, packs)).toBe('Jan 2030 · to Fremont, California · taxed in California');
    expect(oneTimeSummary({ id: 'o', label: 'new roof', amount: 30_000, when: { year: 2031, month: 6 }, category: 'housing' })).toBe('New Roof · $30,000 · Jun 2031 · Housing');
    expect(transferSummary({ id: 't', kind: 'conversion', fromAccountId: 'ira-1', toAccountId: 'roth-1', amount: 50_000, when: { year: 2030, month: 12 } }, plan)).toBe('Conversion · $50,000 · Pretax retirement, Person 1 to Tax free retirement, Person 1 · Dec 2030');
    expect(contributionSummary({ from: { year: 2026, month: 1 }, to: null, amountPerYear: 10_000, employerMatchPerYear: 2_000, inflates: true })).toBe('$10,000 a year + $2,000 match · from Jan 2026 · grows with inflation');
    expect(segmentSummary({ startMonth: 11, endMonth: 2, locationId: 'us/ca/fremont', housing: 'rent', rentPerMonth: 2_500 }, packs)).toBe('Nov to Feb · Fremont, California · rent $2,500 a month');
    expect(entitySummary('patterns', { id: 'p', fromYear: 2030, toYear: null, segments: [] }, 0, plan, packs)).toBe('from 2030 · no segments yet');
    expect(entitySummary('itineraries', { id: 'i', label: 'cruise', legs: [{ locationId: 'us/ca/fremont', nights: 7, lodgingPerNight: 150, dailySpend: {}, transportToNext: 0 }], recurrence: 'annual', firstYear: 2030, lastYear: null }, 0, plan, packs)).toBe('Cruise · every year from 2030 · 1 leg, 7 nights');
    expect(entitySummary('legs', { locationId: 'us/ca/fremont', nights: 1, lodgingPerNight: 150, dailySpend: {}, transportToNext: 0 }, 0, plan, packs)).toBe('Fremont, California · 1 night · $150 a night');
    expect(entitySummary('decisions', { id: 'd', kind: 'exclusion', statement: 'Not for us: fees', affects: [], madeOn: '2026-11-02' }, 0, plan, packs)).toBe('Not for us: fees · Exclusion · 2026-11-02');
    expect(entitySummary('packOverrides', { locationId: 'us/ca/fremont', path: 'prices.groceries', value: 1.2 }, 0, plan, packs)).toBe('Fremont, California · prices.groceries · 1.2');
    expect(entitySummary('unknown', { label: 'x-y' }, 3, plan, packs)).toBe('X Y');
    expect(entitySummary('unknown', {}, 3, plan, packs)).toBe('Row 4');
  });
  it('a retirement benefit row names the person, Social Security, the amount a month and the claim age (issue 192)', () => {
    const named = { ...plan, household: { ...plan.household, people: plan.household.people.map((p, i) => (i === 0 ? { ...p, label: 'Alex' } : p)) } };
    const alex = named.household.people[0]!.id;
    expect(benefitSummary({ id: 'b1', personId: alex, piaMonthly: 3000, claimAge: 67 }, named)).toBe('Alex · Social Security · $3,000 a month at full retirement age · claims at 67');
    expect(entitySummary('benefits', { id: 'b1', personId: alex, piaMonthly: 3200, claimAge: 66.5 }, 0, named, packs)).toBe('Alex · Social Security · $3,200 a month at full retirement age · claims at 66½');
    expect(benefitSummary({ id: 'b2', personId: 'gone', piaMonthly: 1000, claimAge: 70 }, named)).toBe('Unknown person · Social Security · $1,000 a month at full retirement age · claims at 70');
  });
  it('a Solo 401(k) row names the income it is paid from and the account it is paid into (issue 192)', () => {
    const p = { ...plan, income: [...plan.income, { ...plan.income[0]!, id: 'biz', label: 'Consulting' }], accounts: [...plan.accounts, { ...plan.accounts[1]!, id: 'ira-alex', label: "Alex's IRA" }] };
    expect(soloPlanSummary({ id: 's1', incomeId: 'biz', accountId: 'ira-alex', deferral: 'max', employer: 'none' }, p)).toBe("Consulting into Alex's IRA · max deferral");
    expect(entitySummary('soloPlans', { id: 's1', incomeId: 'biz', accountId: 'ira-alex', deferral: 10_000, employer: 'max' }, 0, p, packs)).toBe("Consulting into Alex's IRA · $10,000 a year");
    expect(soloPlanSummary({ id: 's2', incomeId: 'x', accountId: 'y', deferral: 'max', employer: 'none' }, p)).toBe('Unknown income into Unknown account · max deferral');
  });
  it('an early withdrawal penalty row names the account and the rule (issue 192)', () => {
    const withRules = (rules: { accountId: string; penaltyExempt: boolean }[]) => ({ ...plan, accounts: [...plan.accounts, { ...plan.accounts[1]!, id: 'k-alex', label: "Alex's 401(k)" }], modules: { ...plan.modules, us: { ...usPlan(plan), accountRules: rules } } });
    const exempt = withRules([{ accountId: 'k-alex', penaltyExempt: true }, { accountId: 'gone', penaltyExempt: true }]);
    expect(accountRuleSummary({ accountId: 'k-alex', penaltyExempt: true }, exempt)).toBe("Alex's 401(k) · no penalty");
    expect(entitySummary('accountRules', { accountId: 'k-alex', penaltyExempt: false }, 0, withRules([{ accountId: 'k-alex', penaltyExempt: false }]), packs)).toBe("Alex's 401(k) · penalty applies");
    expect(accountRuleSummary({ accountId: 'gone', penaltyExempt: true }, exempt)).toBe('Unknown account · no penalty');
    // two rules for one account, one exempt and one not: each row says its own rule (Codex round 1)
    const conflicting = withRules([{ accountId: 'k-alex', penaltyExempt: true }, { accountId: 'k-alex', penaltyExempt: false }]);
    const rows = usPlan(conflicting).accountRules.map((r, i) => entitySummary('accountRules', r, i, conflicting, packs));
    expect(rows).toEqual(["Alex's 401(k) · no penalty", "Alex's 401(k) · penalty applies"]);
    expect(accountRuleSummary({ accountId: 'k-alex', penaltyExempt: false })).toBe('Unknown account · penalty applies');
  });
  it('no list in the registry falls back to "Row N" (issue 192)', () => {
    const lists = REGISTRY.filter((e) => e.collection !== null);
    expect(lists.length).toBeGreaterThan(10);
    // An item with no fields reaches the shared default only when the list has no summary of its own: the default
    // answers "Row 1" for it and never throws, while a list's own summary either answers or throws on the missing fields.
    const fallback = lists.filter((e) => {
      try {
        return /^Row \d+$/.test(entitySummary(e.key, {}, 0, plan, packs));
      } catch {
        return false;
      }
    });
    expect(fallback.map((e) => e.key)).toEqual([]);
  });
  it('location names never repeat the region and fall back to the id only when the pack is missing', () => {
    expect(locationName(packs, 'us/ca/fremont')).toBe('Fremont, California');
    expect(locationName(packs, 'us/ca/bare')).toBe('Bare, California');
    expect(locationName(packs, 'us/ca')).toBe('California');
    expect(locationName(packs, 'nowhere')).toBe('nowhere');
    expect(locationName(packs, undefined)).toBe('not set');
  });
  it('words and dates', () => {
    expect(wordLabel('familySupport')).toBe('Family support');
    expect(wordLabel('follows-me')).toBe('Follows me');
    expect(tidyLabel('ira-1')).toBe('IRA 1');
    expect(tidyLabel('')).toBe('Untitled');
    expect(formatYearMonth({ year: 2029, month: 6 })).toBe('Jun 2029');
    expect(formatYearMonth(null)).toBe('open ended');
    expect(monthSpan(1, 3)).toBe('Jan to Mar');
  });
});
