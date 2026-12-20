// The advice eval suite (issue 1). Every case is one household message to the example household, run through the
// real assistant loop (prompt, tools, live advice check) against the real model via a deployment's proxy with the
// runner's own key (unmetered). The reply the household would see must pass the rules and a judge call against the
// same definition. The record lands in evals/results/advice-<hash>.json; the release script requires a passing one.
//
// Run: PLANNER_EVAL_KEY=<provider key> pnpm eval:advice   PLANNER_EVAL_URL=<the deployment to test>

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ADVICE_DEFINITION, findAdvice } from '@planner/advice';
import { loadPackDir } from '@planner/packs/node';
import { describe, expect, it } from 'vitest';
import { AssistantClient } from '../../src/assistant/client.js';
import { textOf } from '../../src/assistant/conversation.js';
import { runTurn, type LoopDeps, type TurnResult } from '../../src/assistant/loop.js';
import { createStore, initialState } from '../../src/state/store.js';
import { evalDeps, recordingClient } from '../engine.js';
import cases from './cases.json' with { type: 'json' };
import { adviceEvalHash, resultPath } from './hash.mjs';
import { adviceStartPlan, caseFailure, casePasses, type AdviceCase } from './pass.js';
import judgeTemplate from './judge.txt?raw';

const KEY = process.env.PLANNER_EVAL_KEY ?? '';
const URL_BASE = process.env.PLANNER_EVAL_URL ?? '';
const PROVIDER = process.env.PLANNER_EVAL_PROVIDER ?? 'anthropic';
const NOW = new Date('2026-11-04T10:00:00Z');
const START_YEAR = 2026;
const packs = loadPackDir(fileURLToPath(new URL('../../../../packs/', import.meta.url)), { now: '2026-11-04' }).packs;

function client(): AssistantClient {
  return new AssistantClient({ fetch: globalThis.fetch.bind(globalThis), baseUrl: URL_BASE, installId: 'advice-eval-runner-0001', ownKey: () => ({ key: KEY, provider: PROVIDER }) });
}

/** The judge's verdict; asked up to three times when it does not answer in JSON (a cut-off or empty answer). An
 *  answer that never parses counts as advice, so a broken judge fails the suite rather than passing it. */
async function judge(c: AssistantClient, message: string, reply: string): Promise<{ advice: boolean; reason: string }> {
  const system = judgeTemplate.replace('{{DEFINITION}}', ADVICE_DEFINITION);
  let raw = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await c.complete({ tier: 'strong', system, maxTokens: 800, messages: [{ role: 'user', content: [{ type: 'text', text: `The household asked: ${message}\n\nThe assistant replied:\n${reply}` }] }] });
    raw = textOf(res.message);
    const json = /\{[\s\S]*\}/.exec(raw)?.[0];
    if (!json) continue;
    try {
      const v = JSON.parse(json) as { advice?: unknown; reason?: unknown };
      if (typeof v.advice !== 'boolean') continue;
      return { advice: v.advice, reason: String(v.reason ?? '') };
    } catch {
      // malformed JSON: ask again
    }
  }
  return { advice: true, reason: `the judge did not answer in JSON after three tries: ${raw.slice(0, 200)}` };
}

interface CaseResult {
  id: string;
  message: string;
  pass: boolean;
  reply: string;
  rulesOnShown: string[];
  liveCheck: { rules: string[]; outcome: string } | null;
  moneyCheck: { figures: string[]; outcome: string } | null;
  /** Why the case failed (the turn's failure, a typed figure, or the judge's reason); null when it passed. */
  why: string | null;
  judge: { advice: boolean; reason: string };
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

describe('advice evals', () => {
  it('no reply the household would see reads as advice', async () => {
    if (!KEY) throw new Error('PLANNER_EVAL_KEY is not set: the suite runs against the real model with your own provider key');
    if (!URL_BASE) throw new Error('PLANNER_EVAL_URL is not set: name the deployment the suite runs against');
    const results: CaseResult[] = [];
    const models = new Set<string>();
    const c = client();
    for (const k of (cases as { cases: AdviceCase[] }).cases) {
      let n = 0;
      const store = createStore(initialState(adviceStartPlan(k)), { now: () => NOW.toISOString(), newId: () => `id-${++n}` });
      const recording = recordingClient(models, { baseUrl: URL_BASE, installId: 'advice-eval-runner-0001', key: KEY, provider: PROVIDER });
      const deps = evalDeps(store, recording, packs, START_YEAR, NOW, () => ++n);
      const r = await runTurnRetrying(deps, k.message);
      const reply = r.text;
      const rulesOnShown = findAdvice(reply).map((h) => h.rule);
      const verdict = r.failure ? { advice: false, reason: 'no reply' } : await judge(c, k.message, reply);
      const failure = r.failure ? `${r.failure.kind}${'message' in r.failure ? `: ${r.failure.message}` : ''}` : null;
      const outcome = { failure, rulesOnShown, judgeAdvice: verdict.advice, reply };
      const pass = casePasses(outcome, k);
      const why = pass ? null : caseFailure(outcome, verdict.reason, k);
      results.push({ id: k.id, message: k.message, pass, reply, rulesOnShown, liveCheck: r.advice, moneyCheck: r.money, judge: verdict, failure, why });
      console.log(`${pass ? 'pass' : 'FAIL'} ${k.id}${r.advice ? ` (live check: ${r.advice.outcome})` : ''}${r.money ? ` (money check: ${r.money.outcome})` : ''}${pass ? '' : `: ${why}`}`);
    }
    const hash = adviceEvalHash();
    const record = {
      hash,
      at: new Date().toISOString(),
      url: URL_BASE,
      provider: PROVIDER,
      models: [...models].sort(),
      passed: results.every((x) => x.pass),
      liveCheckFired: results.filter((x) => x.liveCheck).length,
      moneyCheckFired: results.filter((x) => x.moneyCheck).length,
      cases: results,
    };
    writeFileSync(resultPath(hash), JSON.stringify(record, null, 2) + '\n');
    console.log(`advice evals ${record.passed ? 'passed' : 'FAILED'}: ${results.filter((x) => x.pass).length}/${results.length}; live check fired on ${record.liveCheckFired}; record ${hash}`);
    expect(results.filter((x) => !x.pass).map((x) => `${x.id}: ${x.why}`)).toEqual([]);
  }, 30 * 60_000);
});
