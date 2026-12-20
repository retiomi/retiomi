// The replay suite (issue 37): a household's whole conversation, replayed from an empty plan against the real model,
// with every card accepted after each turn and the projection run after each acceptance. The case is read from
// PLANNER_REPLAY_CASE, a file outside the repository (a real conversation is personal data); the record is written
// outside the tree and holds no household text. Not part of CI or the release: it needs a case.
//
// Run: PLANNER_REPLAY_CASE=<case.json> PLANNER_EVAL_URL=<proxy> [PLANNER_EVAL_KEY=<key>] pnpm eval:replay
// Case: { now: "2026-11-21", messages: string[], fallbackReply: string, maxExtraTurns?: number, expectations: Expectation[] }

import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plan } from '@planner/engine';
import { loadPackDir } from '@planner/packs/node';
import { describe, expect, it } from 'vitest';
import { AssistantClient } from '../../src/assistant/client.js';
import { readConversation } from '../../src/assistant/conversation.js';
import { runTurn, type TurnResult } from '../../src/assistant/loop.js';
import { describeChange } from '../../src/conversation/cardFormat.js';
import { emptyPlan } from '../../src/example/household.js';
import { createStore, initialState } from '../../src/state/store.js';
import { engineApi } from '../../src/worker/engine-api.js';
import { evalDeps } from '../engine.js';
import { checkExpectation, guardFailures, guardKinds, outsideRepository, recordCommit, writeReplayRecord, type CheckResult, type Expectation, type RunEvents } from './checks.js';

interface ReplayCase {
  now: string;
  messages: string[];
  fallbackReply: string;
  maxExtraTurns?: number;
  expectations: Expectation[];
}

const CASE_PATH = process.env.PLANNER_REPLAY_CASE ?? '';
const URL_BASE = process.env.PLANNER_EVAL_URL ?? '';
const KEY = process.env.PLANNER_EVAL_KEY ?? '';
const PROVIDER = process.env.PLANNER_EVAL_PROVIDER ?? 'anthropic';
const RUNS = Number(process.env.PLANNER_REPLAY_RUNS ?? '3');
const OUT = process.env.PLANNER_REPLAY_OUT ?? join(tmpdir(), `planner-replay-${Date.now()}.json`);
// opt-in, for reading a failure: each run's final plan, transcript and engine error, written beside the record. It holds
// the household's own words and numbers, so it is never on by default and never inside the tree.
const DUMP = process.env.PLANNER_REPLAY_DUMP === '1';
// a directory outside the tree: the record is also written there as records/<commit>.json, for the release (issue 207)
const RECORDS = process.env.PLANNER_REPLAY_RECORDS ?? '';
const REPO = realpathSync(fileURLToPath(new URL('../../../../', import.meta.url)));

/** The errors of a plan still being built, before it first runs: the engine's plan check and the missing cash account. */
const INCOMPLETE = /^PlanError:|a cash account is required/;

interface RunRecord {
  run: number;
  pass: boolean;
  turns: number;
  cardsAccepted: number;
  checks: CheckResult[];
  guards: string[];
}

async function replayOnce(k: ReplayCase, run: number): Promise<RunRecord> {
  const now = new Date(`${k.now}T10:00:00Z`);
  const startYear = now.getUTCFullYear();
  const packs = loadPackDir(fileURLToPath(new URL('../../../../packs/', import.meta.url)), { now: k.now }).packs;
  let n = 0;
  const store = createStore(initialState(emptyPlan('plan-replay', k.now)), { now: () => now.toISOString(), newId: () => `id-${++n}` });
  const client = new AssistantClient({ fetch: globalThis.fetch, baseUrl: URL_BASE, installId: `replay-eval-${run}-${Date.now()}`, ownKey: () => (KEY ? { key: KEY, provider: PROVIDER } : null) });
  const deps = evalDeps(store, client, packs, startYear, now, () => ++n);
  const events: RunEvents = { cardLines: [], engineErrors: [], turnFailures: [] };
  const plan = (): Plan => store.getState().plans[store.getState().activePlanId]!;
  let ranOnce = false;
  let cardsAccepted = 0;
  const projection = (): string | null => {
    try {
      engineApi.run(plan(), packs, { band: 'expected', startYear, lean: true });
      return null;
    } catch (e) {
      return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    }
  };
  const turn = async (text: string): Promise<TurnResult> => {
    const r = await runTurn(deps, { text, kind: 'chat' });
    if (r.failure) events.turnFailures.push(`${r.failure.kind}${'message' in r.failure ? `: ${r.failure.message}` : ''}`);
    for (const card of store.getState().pendingCards.filter((c) => c.planId === plan().id)) {
      for (const ch of card.changes) events.cardLines.push({ path: ch.path, text: describeChange(ch, plan(), packs).newText });
      try {
        store.commit(card.id);
      } catch (e) {
        // Accept refused it (Decision 96): it waits on a refused card, or would stop the plan
        events.turnFailures.push(`refused: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      cardsAccepted += 1;
      // a plan that ran must keep running; one that has not run yet may only be incomplete (no people, no cash account)
      const err = projection();
      if (err === null) ranOnce = true;
      else if (ranOnce || !INCOMPLETE.test(err)) events.engineErrors.push(err.split(':')[0]!);
    }
    return r;
  };
  let turns = 0;
  let last: TurnResult | null = null;
  for (const m of k.messages) {
    last = await turn(m);
    turns += 1;
  }
  for (let extra = 0; extra < (k.maxExtraTurns ?? 4) && last && /\?\s*$/.test(last.text); extra++) {
    last = await turn(k.fallbackReply);
    turns += 1;
  }
  const finalError = projection();
  if (finalError !== null) events.engineErrors.push(`at the end, ${finalError.split(':')[0]!}`);
  if (DUMP) {
        writeFileSync(outsideRepository(OUT.replace(/\.json$/, '') + `.run${run}.dump.json`, REPO), JSON.stringify({ finalError, plan: plan(), conversation: readConversation(store) }, null, 2) + '\n');
  }
  const today = { year: Number(k.now.slice(0, 4)), month: Number(k.now.slice(5, 7)) };
  const checks = k.expectations.map((e) => checkExpectation(plan(), e, { today }));
  const guards = guardFailures(events);
  return { run, pass: guards.length === 0 && checks.every((c) => c.pass), turns, cardsAccepted, checks, guards };
}

describe('replay evals', () => {
  it('the case conversation, replayed from an empty plan with every card accepted, holds what the household said', async () => {
    if (!CASE_PATH) throw new Error('PLANNER_REPLAY_CASE is not set: name a case file outside the repository');
    if (!URL_BASE) throw new Error('PLANNER_EVAL_URL is not set: name the proxy the suite runs against');
    const k = JSON.parse(readFileSync(CASE_PATH, 'utf8')) as ReplayCase;
    const out = outsideRepository(OUT, REPO);
    // a record is filed only for code a commit names: the tree must be clean before the paid runs and unchanged after
    const startCommit = RECORDS ? recordCommit(REPO) : '';
    const runs: RunRecord[] = [];
    for (let run = 1; run <= RUNS; run++) {
      const r = await replayOnce(k, run);
      runs.push(r);
      const failed = [...r.guards, ...r.checks.filter((c) => !c.pass).map((c) => `${c.id}: ${c.reason}`)];
      console.log(`${r.pass ? 'pass' : 'FAIL'} run ${run} (${r.turns} turns, ${r.cardsAccepted} cards)${failed.length ? `\n  ${failed.join('\n  ')}` : ''}`);
      // the record names each expectation and whether it passed; the reasons carry the household's values and go
      // only to the terminal and the opt-in dump
      const record = runs.map(({ checks, ...rest }) => ({ ...rest, checks: checks.map(({ id, pass }) => ({ id, pass })) }));
      writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), url: URL_BASE, runs: record }, null, 2) + '\n');
    }
    console.log(`replay record: ${out}`);
    // the release gate (issue 207) reads the record by the commit the suite ran on
    if (RECORDS) {
      const commit = recordCommit(REPO);
      if (commit !== startCommit) throw new Error(`the tree moved from ${startCommit} to ${commit} during the replay: no record is filed`);
      const record = runs.map(({ checks, guards, ...rest }) => ({ ...rest, guards: guardKinds(guards), checks: checks.map(({ id, pass }) => ({ id, pass })) }));
      console.log(`replay record for ${commit}: ${writeReplayRecord(RECORDS, commit, { at: new Date().toISOString(), url: URL_BASE, runs: record }, REPO)}`);
    }
    expect(runs.filter((r) => !r.pass).map((r) => `run ${r.run}`)).toEqual([]);
  }, 60 * 60_000);
});
