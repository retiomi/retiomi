// The statement eval suite (Decision 93): does a real model read a real-looking statement? Each synthetic PDF under
// this folder goes through the page's own reader (statement-files.ts) to a deployment's statement route with the
// runner's own key (unmetered), to that provider's strong model, range by range as the sheet sends it. What comes back
// is scored by score.ts against the rows the file prints: every row and every total. The record lands in
// evals/results/statements-<hash>.json; the release script requires a passing one for the reference provider.
//
// Run: PLANNER_EVAL_KEY=<provider key> pnpm eval:statements   PLANNER_EVAL_URL=<the deployment to test>

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readPdf, statementApi, type Destination } from '../../src/assistant/statement-files.js';
import rawCases from './cases.json' with { type: 'json' };
import { resultPath, statementsEvalHash } from './hash.mjs';
import { scoreStatement, type StatementCase } from './score.js';

const cases = (rawCases as unknown as { cases: StatementCase[] }).cases;
const KEY = process.env.PLANNER_EVAL_KEY ?? '';
const URL_BASE = process.env.PLANNER_EVAL_URL ?? '';
const PROVIDER = process.env.PLANNER_EVAL_PROVIDER ?? 'anthropic';

interface CaseResult {
  file: string;
  pass: boolean;
  rows: number;
  ranges: number;
  seconds: number;
  failures: string[];
}

describe('statement evals', () => {
  it('every synthetic statement is read row for row and total for total', async () => {
    if (!KEY) throw new Error('PLANNER_EVAL_KEY is not set: the suite runs against the real model with your own provider key');
    if (!URL_BASE) throw new Error('PLANNER_EVAL_URL is not set: name the deployment the suite runs against');
    // the destination the sheet would show a household using this key: that provider's strong model
    const config = (await (await fetch(`${URL_BASE}/api/config`)).json()) as { providerModels?: Record<string, { strong?: string }> };
    const model = config.providerModels?.[PROVIDER]?.strong;
    if (!model) throw new Error(`the deployment at ${URL_BASE} names no strong model for ${PROVIDER}; it may not have the statement route yet`);
    const destination: Destination = { provider: PROVIDER, model };
    const api = statementApi({ fetch: globalThis.fetch, baseUrl: URL_BASE, installId: 'statement-eval-runner-01', ownKey: () => ({ key: KEY, provider: PROVIDER }) });

    const results: CaseResult[] = [];
    for (const k of cases) {
      const base64 = readFileSync(fileURLToPath(new URL(k.file, import.meta.url))).toString('base64');
      const t0 = Date.now();
      const out = await readPdf(api, k.file, base64, destination);
      const seconds = Math.round((Date.now() - t0) / 1000);
      // A spent account, a refused key or a changed model fails every file the same way until a person acts, so the
      // run stops here and writes no record (Decision 54).
      if (out.kind === 'stopped' || out.kind === 'destination-changed') throw new Error(`the statement route is unavailable (${out.kind === 'stopped' ? out.reason : 'the destination changed during the run'}); every file would fail the same way, so the suite stopped`);
      const failures = out.kind === 'read' ? scoreStatement(k, out.file) : [`the file was refused: ${out.reason}`];
      const pass = failures.length === 0;
      results.push({ file: k.file, pass, rows: out.kind === 'read' ? out.file.rows.length : 0, ranges: out.kind === 'read' ? out.ranges : 0, seconds, failures });
      console.log(`${pass ? 'pass' : 'FAIL'} ${k.file} (${k.rows.length} rows printed, ${seconds}s)${pass ? '' : `: ${failures.join(' | ')}`}`);
    }
    const hash = statementsEvalHash();
    const record = { hash, at: new Date().toISOString(), url: URL_BASE, provider: PROVIDER, model, passed: results.every((x) => x.pass), cases: results };
    writeFileSync(resultPath(hash), JSON.stringify(record, null, 2) + '\n');
    console.log(`statement evals ${record.passed ? 'passed' : 'FAILED'}: ${results.filter((x) => x.pass).length}/${results.length}; record ${hash}`);
    expect(results.filter((x) => !x.pass).map((x) => `${x.file}: ${x.failures.join(' | ')}`)).toEqual([]);
  });
});
