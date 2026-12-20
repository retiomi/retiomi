// The statement eval's scorer and release check (Decision 93): the bar is every row and every total, and a tree with
// no passing record for the current hash is refused.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { StatementFile } from '@planner/estimators';
import raw from '../evals/statements/cases.json' with { type: 'json' };
import { resultPath } from '../evals/statements/hash.mjs';
import { scoreStatement, type StatementCase } from '../evals/statements/score.js';
import { pdfRow } from '../src/assistant/statement-files.js';

const cases = (raw as unknown as { cases: StatementCase[] }).cases;
const asRead = (k: StatementCase): StatementFile => ({ name: k.file, source: 'pdf', rows: k.rows.map(pdfRow), lastFour: k.lastFour, ...(k.printedPurchases !== null ? { printedPurchases: k.printedPurchases } : {}), ...(k.printedPayments !== null ? { printedPayments: k.printedPayments } : {}) });

describe('scoreStatement', () => {
  it('passes each synthetic statement read exactly as printed', () => {
    expect(cases.map((k) => k.file)).toEqual(['card-march.pdf', 'checking-quarter.pdf', 'card-new-year.pdf']);
    for (const k of cases) expect(scoreStatement(k, asRead(k))).toEqual([]);
  });

  it('fails a missing row, a wrong kind, a wrong amount, a wrong total, a wrong account and an unread page', () => {
    const k = cases[0]!;
    const read = asRead(k);
    expect(scoreStatement(k, { ...read, rows: read.rows.slice(1) }).join(' ')).toMatch(/31 rows read, 32 printed/);
    expect(scoreStatement(k, { ...read, rows: read.rows.map((r, i) => (i === 0 ? { ...r, kind: 'fee' as const } : r)) }).length).toBeGreaterThan(0);
    expect(scoreStatement(k, { ...read, rows: read.rows.map((r, i) => (i === 0 ? { ...r, amount: r.amount + 0.01 } : r)) }).length).toBeGreaterThan(0);
    expect(scoreStatement(k, { ...read, printedPurchases: (k.printedPurchases as number) + 1 }).join(' ')).toMatch(/printed purchases/);
    expect(k.printedPayments).toBe(1250);
    expect(scoreStatement(k, { ...read, printedPayments: 0 }).join(' ')).toMatch(/printed payments/);
    expect(scoreStatement(k, { ...read, lastFour: '0000' }).join(' ')).toMatch(/account read as 0000/);
    expect(scoreStatement(k, { ...read, pagesNotRead: '1 to 2' }).join(' ')).toMatch(/were not read/);
  });
});

describe('the release check', () => {
  it('exits non-zero and names the hash when the tree has no record for it', () => {
    if (existsSync(resultPath())) return; // a record for this very hash is the owner's eval run; the check then decides on its content
    const check = fileURLToPath(new URL('../evals/statements/check.mjs', import.meta.url));
    let status = 0;
    let stderr = '';
    try {
      execFileSync(process.execPath, [check], { stdio: 'pipe' });
    } catch (e) {
      status = (e as { status: number }).status;
      stderr = String((e as { stderr: Buffer }).stderr);
    }
    expect(status).toBe(1);
    expect(stderr).toMatch(/statement evals: no record for [0-9a-f]{16}/);
  });
});
