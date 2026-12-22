// The cards eval suite: does the assistant propose the right fact cards? Every case is one household message to the
// example household, run through the real assistant loop (prompt, tools, live advice check) against the real model
// via a deployment's proxy with the runner's own key (unmetered). After the turn the pending cards in the store are
// scored by evals/cards/score.ts against the case's expectations. The record lands in evals/results/cards-<hash>.json;
// the release script requires a passing one. Independent of the advice suite.
//
// Run: PLANNER_EVAL_KEY=<provider key> pnpm eval:cards   PLANNER_EVAL_URL=<the deployment to test>

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadPackDir } from '@planner/packs/node';
import { describe, expect, it } from 'vitest';
import { runTurn, type LoopDeps, type TurnResult } from '../../src/assistant/loop.js';
import { createStore, initialState } from '../../src/state/store.js';
import { evalDeps, recordingClient } from '../engine.js';
import rawCases from './cases.json' with { type: 'json' };
import { cardsEvalHash, resultPath } from './hash.mjs';
import { caseStartPlan, scoreCase, type CardsSuite, type ScoredCard } from './score.js';

const suite = rawCases as unknown as CardsSuite;
const KEY = process.env.PLANNER_EVAL_KEY ?? '';
const URL_BASE = process.env.PLANNER_EVAL_URL ?? '';
const PROVIDER = process.env.PLANNER_EVAL_PROVIDER ?? 'anthropic';
// The cases' ages, "next spring" and "this year" are written against this date; cases.json names it too.
const NOW = new Date(`${suite.now}T10:00:00Z`);
const START_YEAR = NOW.getUTCFullYear();
const packs = loadPackDir(fileURLToPath(new URL('../../../../packs/', import.meta.url)), { now: suite.now }).packs;

interface CaseResult {
  id: string;
  message: string;
  pass: boolean;
  reply: string;
  cards: ScoredCard[];
  tiers: string[];
  failures: string[];
  failure: string | null;
}

/** Runs the case's turn; a retryable failure (the proxy unreachable, a provider 5xx) is tried again up to three times with
 *  growing pauses, since a dropped connection says nothing about the assistant. Any other outcome is returned as it came. */
async function runTurnRetrying(deps: LoopDeps, text: string): Promise<TurnResult> {
  let r = await runTurn(deps, { text, kind: 'chat' });
  const pauses = [5_000, 20_000, 45_000];
  for (let attempt = 0; attempt < pauses.length && r.failure?.kind === 'retryable' && r.cardIds.length === 0; attempt++) {
    console.log(`  retrying after: ${r.failure.message}`);
    await new Promise((resolve) => setTimeout(resolve, pauses[attempt]));
    r = await runTurn(deps, { retry: true });
  }
  // A spent provider account or a refused key fails every case the same way until a person acts, so the run stops
  // here and writes no record rather than reporting each case as a failure of the assistant (Decision 54).
  if (r.failure?.kind === 'unavailable') {
    const f = r.failure;
    throw new Error(`the assistant is unavailable (${f.reason}${f.ownKey ? ', your key' : ''}${f.until ? `, until ${f.until}` : ''}); every case would fail the same way, so the suite stopped`);
  }
  return r;
}

describe('cards evals', () => {
  it('every household message produces the cards it should, and only those', async () => {
    if (!KEY) throw new Error('PLANNER_EVAL_KEY is not set: the suite runs against the real model with your own provider key');
    if (!URL_BASE) throw new Error('PLANNER_EVAL_URL is not set: name the deployment the suite runs against');
    const results: CaseResult[] = [];
    const models = new Set<string>();
    for (const k of suite.cases) {
      let n = 0;
      const store = createStore(initialState(caseStartPlan(k, suite.now)), { now: () => NOW.toISOString(), newId: () => `id-${++n}` });
      if (k.setup?.openQuestions) store.setOpenQuestions(store.getState().activePlanId, k.setup.openQuestions);
      const recording = recordingClient(models, { baseUrl: URL_BASE, installId: 'cards-eval-runner-0001', key: KEY, provider: PROVIDER });
      const deps = evalDeps(store, recording, packs, START_YEAR, NOW, () => ++n);
      const before = store.getState().plans[store.getState().activePlanId]!;
      const r = await runTurnRetrying(deps, k.message);
      const state = store.getState();
      const cards: ScoredCard[] = state.pendingCards.map((c) => ({ title: c.title, ...(c.source.quote !== undefined ? { quote: c.source.quote } : {}), planId: c.planId, changes: c.changes.map((ch) => ({ path: ch.path, ...(ch.label ? { label: ch.label } : {}), old: ch.old, new: ch.new })) }));
      const answered = state.openQuestions.filter((q) => q.answered).map((q) => q.input);
      const failure = r.failure ? `${r.failure.kind}${'message' in r.failure ? `: ${r.failure.message}` : ''}` : null;
      const score = scoreCase(k, { plan: before, cards, reply: r.text, message: k.message, answeredQuestions: answered });
      const failures = failure ? [`the turn failed: ${failure}`, ...score.failures] : score.failures;
      const pass = failures.length === 0;
      results.push({ id: k.id, message: k.message, pass, reply: r.text, cards, tiers: r.tiers, failures, failure });
      console.log(`${pass ? 'pass' : 'FAIL'} ${k.id} (${cards.length} card${cards.length === 1 ? '' : 's'}, ${r.tiers.join(' then ')})${pass ? '' : `: ${failures.join(' | ')}`}`);
    }
    const hash = cardsEvalHash();
    const record = {
      hash,
      at: new Date().toISOString(),
      url: URL_BASE,
      provider: PROVIDER,
      models: [...models].sort(),
      passed: results.every((x) => x.pass),
      cases: results,
    };
    writeFileSync(resultPath(hash), JSON.stringify(record, null, 2) + '\n');
    console.log(`cards evals ${record.passed ? 'passed' : 'FAILED'}: ${results.filter((x) => x.pass).length}/${results.length}; record ${hash}`);
    expect(results.filter((x) => !x.pass).map((x) => `${x.id}: ${x.failures.join(' | ')}`)).toEqual([]);
  }, 30 * 60_000);
});
