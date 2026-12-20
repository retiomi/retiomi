// Decision 73: the reports' words and the CSV. Every part the engine reports has a name and a colour; the CSV holds
// one row per year in both dollar bases, and a household's own words cannot start a spreadsheet formula.
import { buildReport, contractHousehold, runProjection, type FlowSourceKey, type FlowUseKey } from '@planner/engine';
import { loadPackDir } from '@planner/packs/node';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SOURCE_FILL, SOURCE_LABEL, spendingLabel, TAX_LABEL, TREATMENT_LABEL, USE_FILL, USE_LABEL } from '../src/reports/labels.js';
import { reportCsv } from '../src/reports/YearTable.js';
import { planSections } from '../src/plan/sections.js';

const packs = loadPackDir(fileURLToPath(new URL('../../../packs/', import.meta.url)), { now: '2026-11-07' }).packs;
const plan = contractHousehold('conversion-window')!;
const report = buildReport(plan, runProjection(plan, packs, { band: 'expected', startYear: 2026 }));

describe('report labels', () => {
  it('names and colours every flow part, tax and holding the engine reports', () => {
    for (const f of [...report.flows.byYear, report.flows.lifetime]) {
      for (const p of f.sources) expect([SOURCE_LABEL[p.key as FlowSourceKey], SOURCE_FILL[p.key as FlowSourceKey]].every(Boolean)).toBe(true);
      for (const p of f.uses) expect([USE_LABEL[p.key as FlowUseKey], USE_FILL[p.key as FlowUseKey]].every(Boolean)).toBe(true);
    }
    for (const s of report.taxes.series) expect(TAX_LABEL[s.key]).toBeTruthy();
    for (const s of report.netWorth.series) expect(TREATMENT_LABEL[s.key]).toBeTruthy();
  });

  it('names every spending group and category in words, never by key', () => {
    for (const g of report.spending.lifetime.children ?? []) {
      expect(spendingLabel(g.key, 1)).not.toBe(g.key);
      for (const c of g.children ?? []) expect(spendingLabel(c.key, 2)).not.toBe(c.key);
    }
  });
});

describe('year-by-year CSV', () => {
  it('has a header and one row per year with both dollar bases', () => {
    const lines = reportCsv(plan, report).trimEnd().split('\r\n');
    expect(lines).toHaveLength(report.table.length + 1);
    expect(lines[0]).toContain("Net worth (today's dollars)");
    expect(lines[0]).toContain('Net worth (future dollars)');
    const last = lines[lines.length - 1]!.split(',');
    expect(Number(last[last.length - 1])).toBe(Math.round(report.table[report.table.length - 1]!.future.netWorthEnd));
  });

  it('keeps a person label from starting a formula and quotes commas', () => {
    const odd = { ...plan, household: { ...plan.household, people: plan.household.people.map((p, i) => ({ ...p, label: i === 0 ? '=HYPERLINK("x")' : 'Sam, Jr' })) } };
    const head = reportCsv(odd, report).split('\r\n')[0]!;
    expect(head).toContain(`"'=HYPERLINK(""x"") age"`);
    expect(head).toContain('"Sam, Jr age"');
  });
});

describe('debts in the reports and the plan panel (Decision 75)', () => {
  const withDebts = { ...plan, debts: [{ id: 'card', label: 'Visa', kind: 'creditCard' as const, balance: 12_000, ratePct: 22, paymentMonthly: 400 }] };
  const r = buildReport(withDebts, runProjection(withDebts, packs, { band: 'expected', startYear: 2026 }));

  it('names and colours debt payments and debts owed, and lists the card in the paydown', () => {
    expect(USE_LABEL.debtPayments).toBe('Debt payments');
    expect(TREATMENT_LABEL.debts).toBe('Debts owed');
    expect(r.debts.loans.map((l) => l.id)).toContain('card');
    expect(r.netWorth.series.find((s) => s.key === 'debts')!.values[0]).toBeLessThan(0);
  });

  it('adds the debt columns to the CSV only when there are debts', () => {
    expect(reportCsv(withDebts, r).split('\r\n')[0]).toContain("Debts owed (today's dollars)");
    expect(reportCsv(plan, report).split('\r\n')[0]).not.toContain('Debts owed');
  });

  it('gives the Debts section the owed total, the monthly payments and one list per kind', () => {
    const s = planSections(withDebts, { year: 2026, month: 1 }).find((x) => x.id === 'debts')!;
    expect(s.label).toBe('Debts');
    expect(s.figure).toMatch(/owed/);
    expect(s.subsections.map((x) => x.id)).toEqual(['debts-mortgages', 'debts-cards', 'debts-auto', 'debts-student', 'debts-home-equity', 'debts-other']);
    expect(s.subsections.find((x) => x.id === 'debts-cards')!.figure).toBe('$12k owed');
    const none = planSections({ ...plan, realEstate: [] }, { year: 2026, month: 1 }).find((x) => x.id === 'debts')!;
    expect(none.figure).toBe('None');
  });
});
