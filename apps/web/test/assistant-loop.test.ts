// The loop against recorded responses: criterion 16 (cards, nothing written before Accept), 17 (one default-phrased
// question from the open list after Accept), 31 (the conversion window reaches the prompt and the reply after a
// relocation is accepted), 33 (decisions and the never-an-alternative rule in the prompt), 22a (the dollar rule in
// the prompt), 8 (the health interview payload leaves the transcript), the handoff, the round cap and trimming.
import { describe, expect, it } from 'vitest';
import { askNext, recorded, SCRIPTS, type FakeRequest, type FakeResponseBody, type Step } from '../e2e/fixtures/assistant/fake-provider.js';
import { appendNote, emptyConversation, MAX_MESSAGES, readConversation, redactHealthInterview, trimTranscript, type ConversationState, type StoredMessage } from '../src/assistant/conversation.js';
import { lastAssistantText, MAX_TOOL_ROUNDS, runTurn, systemPromptFor, toWire } from '../src/assistant/loop.js';
import { CONVERSION_RULE, DECISIONS_RULE, DOLLAR_RULE, buildSystemPrompt } from '../src/assistant/prompt.js';
import { exampleHousehold } from '../src/example/household.js';
import { employerCovered, loopDeps, makeStore, NOW, relocatedPlan, scriptedFetch } from './assistant-harness.js';

const CRITERION_16 = "We're 56 and 54, retiring June 2030, we own in San Mateo with $380k left at 2.75%";

function openQuestionsOn(store: ReturnType<typeof makeStore>) {
  store.setOpenQuestions('plan-a', [
    { input: 'assumptions.inflationProfile.ratesPct.general', label: 'General inflation', effectOnNetWorthAtLongevity: -900_000, effectForMinus10: 900_000 },
    { input: 'modules.us.coverage.segments[0].healthBand', label: 'Health band', effectOnNetWorthAtLongevity: -600_000, effectForMinus10: 500_000 },
    { input: 'accounts[0].balance', label: 'Brokerage balance', effectOnNetWorthAtLongevity: 400_000, effectForMinus10: -400_000 },
  ]);
}

describe('criterion 16: conversation to cards', () => {
  it('an empty completion is asked once more; a second empty one is a retryable failure, never a silent blank', async () => {
    const empty: FakeResponseBody = { message: { role: 'assistant', content: [] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 0 }, model: 'small-fixture' };
    const spoken: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'text', text: 'Two of you, retiring in 2029. Noted.' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'small-fixture' };
    const once = scriptedFetch([empty, spoken]);
    const first = await runTurn(loopDeps(makeStore(), once), { text: 'We are two, retiring 2029.', kind: 'chat' });
    expect(first.failure).toBeNull();
    expect(first.text).toBe('Two of you, retiring in 2029. Noted.');
    expect(once.requests).toHaveLength(2);
    // the empty reply was never stored, so the second request carries the same messages as the first
    expect(once.requests[1]!.messages).toEqual(once.requests[0]!.messages);

    const twice = scriptedFetch([empty, empty]);
    const store = makeStore();
    const second = await runTurn(loopDeps(store, twice), { text: 'We are two, retiring 2029.', kind: 'chat' });
    expect(second.failure).toEqual({ kind: 'retryable', message: 'the assistant returned an empty reply twice' });
    expect(second.text).toBe('');
    expect(twice.requests).toHaveLength(2);
    // the household message stays at the end of the transcript so Retry can re-run it
    const messages = readConversation(store).messages;
    expect(messages[messages.length - 1]!.role).toBe('user');
  });

  it('a small reply cut off at its token limit with nothing in it is asked once more of the strong model', async () => {
    const cut: FakeResponseBody = { message: { role: 'assistant', content: [] }, stopReason: 'max_tokens', usage: { inputTokens: 1, outputTokens: 4096 }, model: 'small-fixture' };
    const spoken: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'strong-fixture' };
    const rec = scriptedFetch([cut, spoken]);
    const result = await runTurn(loopDeps(makeStore(), rec), { text: 'We are two, retiring 2029.', kind: 'chat' });
    expect(result.failure).toBeNull();
    expect(result.tiers).toEqual(['small', 'strong']);
    expect(rec.requests.map((r) => [r.tier, r.maxTokens])).toEqual([['small', 4096], ['strong', 8192]]);
  });

  it('a recorded extraction produces five cards; the plan is unchanged before Accept and changed after', async () => {
    const store = makeStore();
    const rec = scriptedFetch(SCRIPTS.cardsThenAskNext());
    const deps = loopDeps(store, rec);
    const result = await runTurn(deps, { text: CRITERION_16, kind: 'chat' });
    expect(result.failure).toBeNull();
    expect(result.tiers).toEqual(['small']);
    expect(result.cardIds).toHaveLength(5);
    expect(result.text).toMatch(/five cards/);
    expect(rec.requests).toHaveLength(2);
    expect(rec.requests[0]!.tier).toBe('small');
    expect(rec.requests[0]!.tools!.map((t) => t.name)).toContain('plan.propose');
    // the second request echoes the opaque state with the assistant message it came with
    const echoed = rec.requests[1]!.messages.find((m) => m.role === 'assistant');
    expect(echoed?.opaque).toBe('opaque-state-1');
    expect(rec.requests[1]!.messages[rec.requests[1]!.messages.length - 1]!.content.filter((p) => p.type === 'tool_result')).toHaveLength(5);

    const plan = () => store.getState().plans['plan-a']!;
    expect(plan().household.people[0]!.birth).toEqual({ year: 1969, month: 3 });
    expect(plan().household.homeLocationId).toBe('us/ca/fremont');
    expect(plan().realEstate[0]!.mortgage!.ratePct).toBe(3);
    // the recording states June 2030 and $380k at 2.75%: each a change, since a held value makes no card (issue 78)
    expect(store.getState().pendingCards.map((c) => c.title)).toEqual(['Ages 56 and 54 (born 1970 and 1972)', 'Both retire June 2030', 'Home in San Mateo (priced from the Bay Area pack)', 'Mortgage balance $380,000', 'Mortgage rate 2.75%']);
    expect(store.getState().history).toHaveLength(0);
    for (const id of result.cardIds) store.commit(id);
    expect(plan().household.people[0]!.birth).toEqual({ year: 1970, month: 1 });
    expect(plan().household.people[1]!.retirement).toEqual({ year: 2030, month: 6 });
    expect(plan().household.homeLocationId).toBe('us/ca/sf-bay-area');
    expect(plan().realEstate[0]!.mortgage!.balance).toBe(380_000);
    expect(store.getState().history.every((c) => c.status === 'committed' && c.source.kind === 'assistant')).toBe(true);
    // the transcript is in the store's plaintext
    expect(readConversation(store).messages.map((m) => m.kind)).toEqual(['chat', 'tool', 'tool', 'chat']);
  });
});

describe('criterion 17: ask next', () => {
  it('after Accept the strong turn gets the open questions in its prompt and replies with exactly one default-phrased question', async () => {
    const store = makeStore();
    openQuestionsOn(store);
    const rec = scriptedFetch(SCRIPTS.cardsThenAskNext());
    const deps = loopDeps(store, rec);
    const first = await runTurn(deps, { text: CRITERION_16, kind: 'chat' });
    for (const id of first.cardIds) store.commit(id);
    const next = await runTurn(deps, { text: 'The household accepted the card "Mortgage rate 2.75%" (changed: realEstate[0].mortgage.ratePct). Nothing is waiting for them now.', kind: 'event', tier: 'strong' });
    expect(next.failure).toBeNull();
    const req = rec.requests[2]!;
    expect(req.tier).toBe('strong');
    expect(req.system).toContain('Open questions (highest effect first');
    expect(req.system).toContain('- [assumptions.inflationProfile.ratesPct.general] Is general inflation still 3? That is the current default; yes keeps it.');
    expect(req.system).toContain('Ask about one thing per turn');
    const questions = next.text.match(/\?/g) ?? [];
    expect(questions).toHaveLength(1);
    const top5 = store.getState().openQuestions.slice(0, 5).map((q) => q.text);
    expect(top5.some((t) => next.text.includes(t))).toBe(true);
    expect(next.text).toMatch(/That is the current default; yes keeps it\./);
  });
});

describe('criterion 31: conversion window after a relocation', () => {
  it('once a relocation card is accepted on a plan with a tax-deferred balance, the next prompt carries the window and the reply raises it', async () => {
    const store = makeStore(employerCovered());
    openQuestionsOn(store);
    const rec = scriptedFetch(SCRIPTS.relocationThenWindow());
    const deps = loopDeps(store, rec);
    const first = await runTurn(deps, { text: 'We move to Nevada in 2030', kind: 'chat' });
    expect(first.cardIds).toHaveLength(1);
    expect(rec.requests[0]!.system).not.toContain('Conversion window (from the engine');
    expect(rec.requests[0]!.system).toContain(CONVERSION_RULE);
    store.commit(first.cardIds[0]!);
    expect(store.getState().plans['plan-a']!.household.relocations[0]!.taxResidence).toBe('us-nv');
    const next = await runTurn(deps, { text: 'The household accepted the card "Move to Nevada in January 2030" (changed: household.relocations[0]).', kind: 'event', tier: 'strong' });
    const system = rec.requests[2]!.system!;
    const line = /Conversion window \(from the engine, for this plan\): (\d{4}) to (\d{4}), zero state income tax in ([\d, ]+);/.exec(system);
    expect(line, system.slice(system.indexOf('Conversion window'), system.indexOf('Conversion window') + 200)).not.toBeNull();
    expect(Number(line![1])).toBeGreaterThanOrEqual(2029);
    expect(line![3]).toContain(line![2]);
    expect(next.text).toMatch(/conversion window/);
    expect(next.text).toContain(`${line![1]} to ${line![2]}`);
    expect(next.text).toMatch(/\?/);
  });

  it('when the engine cannot run the relocated plan the prompt says so instead of failing the turn', async () => {
    const plan = exampleHousehold();
    plan.household.relocations = [{ id: 'r', when: { year: 2030, month: 1 }, homeLocationId: 'us/ca', taxResidence: 'us-ca' }];
    // the California pack has county rating areas only, so a marketplace year at the state level cannot be priced
    const deps = loopDeps(makeStore(plan), scriptedFetch([]));
    const system = await systemPromptFor(deps, 'strong', emptyConversation());
    expect(system).toContain('the engine cannot run the plan as it stands (');
    expect(system).toContain('names no county');
  });

  it('a plan with a relocation but no tax-deferred balance gets no window block', async () => {
    const plan = relocatedPlan();
    plan.accounts = plan.accounts.filter((a) => a.taxTreatment !== 'taxDeferred');
    const store = makeStore(plan);
    const deps = loopDeps(store, scriptedFetch([]));
    const system = await systemPromptFor(deps, 'strong', emptyConversation());
    expect(system).not.toContain('Conversion window');
  });
});

describe('criterion 33: decisions in the prompt', () => {
  it('lists every decision with the never-an-alternative rule, and the dollar rule is always present (22a)', async () => {
    const plan = exampleHousehold();
    plan.decisions = [{ id: 'd1', kind: 'location', statement: 'We move to Nevada in 2027, not Washington or Florida', rationale: 'family', affects: [], madeOn: '2026-11-02' }];
    const store = makeStore(plan);
    store.remember({ kind: 'preference', text: 'Round numbers are fine', planId: 'plan-a' });
    const deps = loopDeps(store, scriptedFetch([]));
    const system = await systemPromptFor(deps, 'small', emptyConversation());
    expect(system).toContain(DECISIONS_RULE);
    expect(system).toContain('- (location) We move to Nevada in 2027, not Washington or Florida: family');
    expect(system).toContain(DOLLAR_RULE);
    expect(system).toContain("today's dollars first");
    // the rule teaches the token, never a typed figure the model would copy (issue 22)
    expect(DOLLAR_RULE).not.toMatch(/\$\d/);
    expect(system).toContain('- (preference) Round numbers are fine');
    expect(system).toContain('Today is 2026-11-02');
    expect(system).not.toMatch(/[\u2013\u2014]/);
    expect(system).not.toContain('healthProfile');
  });

  it('a decision card from the recorded transcript binds the entity only after Accept', async () => {
    const store = makeStore();
    const rec = scriptedFetch(SCRIPTS.decision());
    const result = await runTurn(loopDeps(store, rec), { text: 'we decided not to sell the condo', kind: 'chat' });
    expect(result.cardIds).toHaveLength(1);
    expect(store.getState().plans['plan-a']!.decisions).toHaveLength(0);
    store.commit(result.cardIds[0]!);
    expect(store.getState().plans['plan-a']!.decisions[0]!.statement).toBe('We do not sell the condo');
  });
});

describe('criterion 8: the health profile leaves the transcript after the interview turn', () => {
  it('the answers are in the interview turn\'s tool payload and absent from the next request', async () => {
    const store = makeStore();
    const answers = { conditions: ['type-2-diabetes'], familyHistory: ['heart-disease'], medications: '1-2', smoker: false, careFrequency: 'quarterly', bmiBand: 'normal', activity: 'moderate' };
    const callAnswer: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_ans', name: 'interview.answer', input: { estimatorId: 'healthcare-utilisation', answers } }] }, stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 }, model: 'strong-fixture' };
    const done: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'text', text: 'The estimator puts this in the managed band.' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'strong-fixture' };
    const later: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'small-fixture' };
    const rec = scriptedFetch([callAnswer, done, later]);
    const deps = loopDeps(store, rec);
    const turn = await runTurn(deps, { text: `Interview answers for healthcare-utilisation: ${JSON.stringify(answers)}. Call interview.answer with them.`, kind: 'interview-answers', tier: 'strong' });
    expect(turn.failure).toBeNull();
    // in the interview turn the profile travelled: the answers message and the tool_use input
    expect(JSON.stringify(rec.requests[1]!.messages)).toContain('type-2-diabetes');
    // after the turn the stored transcript and every later request are clean
    const stored = JSON.stringify(readConversation(store));
    expect(stored).not.toContain('diabetes');
    expect(stored).not.toContain('heart-disease');
    await runTurn(deps, { text: 'thanks', kind: 'chat' });
    expect(JSON.stringify(rec.requests[2])).not.toContain('diabetes');
    expect(JSON.stringify(rec.requests[2])).not.toContain('heart-disease');
    expect(JSON.stringify(rec.requests[2])).toContain('managed band');
  });
});

describe('tiers, handoff, cap and failures', () => {
  it('a small-tier handoff moves the turn to the strong tier with the full tool set', async () => {
    const store = makeStore();
    const strongReply = (req: FakeRequest): FakeResponseBody => {
      expect(req.tier).toBe('strong');
      return { message: { role: 'assistant', content: [{ type: 'text', text: 'Net worth at longevity is {{money:1,2,2069}}.' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'strong-fixture' };
    };
    const rec = scriptedFetch([recorded('handoff', 'small'), recorded('handoff', 'strongRuns'), strongReply]);
    const tiers: string[] = [];
    const result = await runTurn(loopDeps(store, rec, { onCall: (t) => tiers.push(t) }), { text: 'why is net worth only that much?', kind: 'chat' });
    expect(result.failure).toBeNull();
    expect(result.tiers).toEqual(['small', 'strong']);
    // onCall fires once per household message with the tier it started on; the handoff itself is in result.tiers
    expect(tiers).toEqual(['small']);
    expect(rec.requests[1]!.tools!.map((t) => t.name)).toContain('projection.run');
    expect(rec.requests[0]!.tools!.map((t) => t.name)).not.toContain('projection.run');
    expect(result.text).toContain('{{money:1,2,2069}}');
    // the projection.run result reached the model as a tool_result carrying the money token
    const results = rec.requests[2]!.messages[rec.requests[2]!.messages.length - 1]!.content;
    expect(results[0]!.content).toContain('moneyToken');
  });

  it('a budget error leaves the household message in place, drops the half turn and reports resetsAt', async () => {
    const store = makeStore();
    const rec = scriptedFetch(SCRIPTS.exhausted('2026-11-03T00:00:00.000Z'));
    const result = await runTurn(loopDeps(store, rec), { text: 'hello', kind: 'chat' });
    expect(result.failure).toEqual({ kind: 'budget', resetsAt: '2026-11-03T00:00:00.000Z' });
    const c = readConversation(store);
    expect(c.messages).toHaveLength(1);
    expect(c.messages[0]!.role).toBe('user');
    // a retry sends the two user messages merged into one
    expect(toWire([...c.messages, { ...c.messages[0]!, id: 'x', content: [{ type: 'text', text: 'again' }] }])).toHaveLength(1);
  });

  it('a mid-loop failure after cards were proposed keeps the cards pending and the transcript consistent', async () => {
    const store = makeStore();
    const rec = scriptedFetch([recorded('cards', 'extraction'), { status: 502, body: { error: 'provider', providerStatus: 500 } }]);
    const result = await runTurn(loopDeps(store, rec), { text: CRITERION_16, kind: 'chat' });
    expect(result.failure?.kind).toBe('retryable');
    expect(store.getState().pendingCards).toHaveLength(5);
    expect(readConversation(store).messages).toHaveLength(1);
  });

  it('caps the tool rounds per message and asks for a closing reply', async () => {
    const store = makeStore();
    const loopForever: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_loop', name: 'memory.recall', input: {} }] }, stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 }, model: 'small-fixture' };
    const closing: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'text', text: 'Here is what I have.' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'small-fixture' };
    const steps: Step[] = [];
    for (let i = 0; i <= MAX_TOOL_ROUNDS; i++) steps.push(loopForever);
    steps.push(closing);
    const rec = scriptedFetch(steps);
    const result = await runTurn(loopDeps(store, rec), { text: 'hi', kind: 'chat' });
    expect(result.rounds).toBe(MAX_TOOL_ROUNDS + 1);
    expect(result.text).toBe('Here is what I have.');
    expect(rec.requests).toHaveLength(MAX_TOOL_ROUNDS + 2);
    expect(rec.requests[rec.requests.length - 1]!.tools).toBeUndefined();
  });

  it('an invalid tool input goes back as an error result and the model gets another round', async () => {
    const store = makeStore();
    const bad: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_bad', name: 'plan.propose', input: { title: 'x' } }] }, stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 }, model: 'small-fixture' };
    const rec = scriptedFetch([bad, recorded('cards', 'extractionDone')]);
    await runTurn(loopDeps(store, rec), { text: 'hi', kind: 'chat' });
    const result = rec.requests[1]!.messages[rec.requests[1]!.messages.length - 1]!.content[0] as { type: string; isError?: boolean; content?: string };
    expect(result.type).toBe('tool_result');
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/invalid input/);
  });

  it('question-answer turns reach the ask-next helper with the page\'s own question text', () => {
    const r = askNext({ tier: 'strong', system: 'Open questions:\n- [a.b] Is x still 3? That is the current default; yes keeps it.', messages: [] });
    expect((r.message.content[0] as { text: string }).text).toContain('Is x still 3?');
  });
});

describe('page-side notes, retry and the ask-next dedupe', () => {
  it('a note never reaches the wire and the next turn runs as if it were not there', async () => {
    const store = makeStore();
    const rec = scriptedFetch([recorded('cards', 'extractionDone')]);
    const deps = loopDeps(store, rec);
    appendNote(store, { id: 'n-1', at: NOW, note: { kind: 'accepted', titles: ['Mortgage balance $380,000'] } });
    expect(readConversation(store).messages[0]!.kind).toBe('note');
    await runTurn(deps, { text: 'hello', kind: 'chat' });
    expect(rec.requests[0]!.messages.map((m) => m.role)).toEqual(['user']);
    expect(JSON.stringify(rec.requests[0]!.messages)).not.toContain('Mortgage balance');
    expect(toWire(readConversation(store).messages).some((m) => JSON.stringify(m).includes('Mortgage balance'))).toBe(false);
  });

  it('a retry reuses the household message left by the failed turn instead of adding a second one', async () => {
    const store = makeStore();
    const rec = scriptedFetch([{ status: 502, body: { error: 'provider', providerStatus: 500 } }, recorded('cards', 'extractionDone')]);
    const deps = loopDeps(store, rec);
    const failed = await runTurn(deps, { text: 'hello', kind: 'chat' });
    expect(failed.failure?.kind).toBe('retryable');
    expect(readConversation(store).messages.map((m) => m.role)).toEqual(['user']);
    const again = await runTurn(deps, { retry: true });
    expect(again.failure).toBeNull();
    expect(readConversation(store).messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(rec.requests[1]!.messages.filter((m) => m.role === 'user')).toHaveLength(1);
  });

  it('a retry with nothing to retry fails loudly', async () => {
    const store = makeStore();
    const deps = loopDeps(store, scriptedFetch([]));
    await expect(runTurn(deps, { retry: true })).rejects.toThrow(/nothing to retry/);
  });

  it('an ask-next reply that repeats the previous assistant text is dropped from the transcript', async () => {
    const store = makeStore();
    openQuestionsOn(store);
    const same = (): FakeResponseBody => ({ message: { role: 'assistant', content: [{ type: 'text', text: 'Is general inflation still 3? That is the current default; yes keeps it.' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'strong-fixture' });
    const rec = scriptedFetch([same(), same()]);
    const deps = loopDeps(store, rec);
    await runTurn(deps, { text: 'accepted one', kind: 'event', tier: 'strong' });
    const before = readConversation(store).messages.length;
    const second = await runTurn(deps, { text: 'accepted another', kind: 'event', tier: 'strong', dropIfRepeated: true });
    expect(second.repeated).toBe(true);
    // the event stays (the model saw it); the duplicate reply does not
    expect(readConversation(store).messages.length).toBe(before + 1);
    expect(lastAssistantText(readConversation(store))).toBe('Is general inflation still 3? That is the current default; yes keeps it.');
  });

  it('a reply that asks an open question in the page\'s words carries that question for the quick reply', async () => {
    const store = makeStore();
    openQuestionsOn(store);
    const rec = scriptedFetch([askNext]);
    const deps = loopDeps(store, rec);
    await runTurn(deps, { text: 'accepted', kind: 'event', tier: 'strong' });
    const msgs = readConversation(store).messages;
    const last = msgs[msgs.length - 1]!;
    expect(last.question).toEqual({ id: 'plan-a:assumptions.inflationProfile.ratesPct.general', input: 'assumptions.inflationProfile.ratesPct.general', label: 'General inflation', currentValue: '3' });
  });
});

describe('transcript housekeeping', () => {
  function msg(i: number, role: 'user' | 'assistant', kind: StoredMessage['kind'] = 'chat'): StoredMessage {
    return { id: `m${i}`, role, kind, at: NOW, content: kind === 'tool' && role === 'user' ? [{ type: 'tool_result', toolUseId: 't', content: '{}' }] : [{ type: 'text', text: `m${i}` }] };
  }
  it('trims to the last 40 messages without cutting between a tool_use and its result', () => {
    const messages: StoredMessage[] = [];
    for (let i = 0; i < 50; i++) {
      // pattern: user chat, assistant tool, user tool, assistant chat
      const k = i % 4;
      messages.push(k === 0 ? msg(i, 'user') : k === 1 ? msg(i, 'assistant', 'tool') : k === 2 ? msg(i, 'user', 'tool') : msg(i, 'assistant'));
    }
    const c: ConversationState = { messages, summary: null, dropped: 0 };
    const t = trimTranscript(c);
    expect(t.messages.length).toBeLessThanOrEqual(MAX_MESSAGES);
    expect(t.messages[0]!.role).toBe('user');
    expect(t.messages[0]!.kind).toBe('chat');
    expect(t.dropped).toBe(50 - t.messages.length);
    expect(trimTranscript({ messages: messages.slice(0, 10), summary: null, dropped: 0 }).dropped).toBe(0);
  });

  it('redaction scrubs the answers from every part that carried them', () => {
    const c: ConversationState = {
      summary: null,
      dropped: 0,
      messages: [
        { id: '1', role: 'user', kind: 'interview-answers', at: NOW, content: [{ type: 'text', text: 'Interview answers: diabetes' }] },
        { id: '2', role: 'assistant', kind: 'tool', at: NOW, content: [{ type: 'tool_use', id: 't1', name: 'interview.answer', input: { estimatorId: 'healthcare-utilisation', answers: { conditions: ['diabetes'] } } }] },
        { id: '3', role: 'user', kind: 'tool', at: NOW, content: [{ type: 'tool_result', toolUseId: 't1', content: JSON.stringify({ complete: true, estimate: { value: { band: 'managed' } }, answers: { conditions: ['diabetes'] } }) }] },
      ],
    };
    const r = redactHealthInterview(c, 'healthcare-utilisation');
    expect(JSON.stringify(r)).not.toContain('diabetes');
    expect(JSON.stringify(r)).toContain('managed');
    expect(r.messages.every((m) => m.redacted)).toBe(true);
  });

  it('the prompt builder refuses an em dash in its own words, and shows the household\'s as a hyphen (issue 69)', () => {
    const plan = exampleHousehold();
    plan.name = 'A \u2014 B';
    const base = { now: NOW, plan, scenarios: [], topicLabel: 'Summary', openQuestions: [], guide: null, memory: [], tier: 'small' as const, conversionWindow: null, hasTaxDeferred: true, hasRelocation: false, summary: null, dropped: 0 };
    expect(buildSystemPrompt(base)).toContain('A - B');
    expect(() => buildSystemPrompt({ ...base, topicLabel: 'Summary \u2014 all' })).toThrow(/em or en dash/);
  });
});

// Issue 35: the provider refused a history in which a tool call had no result in the next message.
type WirePart = { type: string; id?: string; toolUseId?: string; isError?: boolean };
function unpairedToolCalls(messages: { role: string; content: WirePart[] }[]): string[] {
  const problems: string[] = [];
  messages.forEach((m, i) => {
    const ids = m.content.filter((p) => p.type === 'tool_use').map((p) => p.id!);
    if (m.role !== 'assistant' || ids.length === 0) return;
    const next = messages[i + 1];
    const lead = next && next.role === 'user' ? next.content.slice(0, ids.length) : [];
    for (const id of ids) if (!lead.some((p) => p.type === 'tool_result' && p.toolUseId === id)) problems.push(`message ${i}: ${id}`);
  });
  return problems;
}

describe('every tool call has its result in the next message (issue 35)', () => {
  it('reproduced: after the tool round limit, the closing request and the next turn send a valid history', async () => {
    const store = makeStore();
    const loopForever: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_loop', name: 'memory.recall', input: {} }] }, stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 }, model: 'small-fixture' };
    const closing: FakeResponseBody = { message: { role: 'assistant', content: [{ type: 'text', text: 'Here is what I have.' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'small-fixture' };
    const steps: Step[] = [];
    for (let i = 0; i <= MAX_TOOL_ROUNDS; i++) steps.push(loopForever);
    steps.push(closing, closing);
    const rec = scriptedFetch(steps);
    await runTurn(loopDeps(store, rec), { text: 'hi', kind: 'chat' });
    expect(unpairedToolCalls(rec.requests[rec.requests.length - 1]!.messages as never)).toEqual([]);
    await runTurn(loopDeps(store, rec), { text: 'and then?', kind: 'chat' });
    expect(unpairedToolCalls(rec.requests[rec.requests.length - 1]!.messages as never)).toEqual([]);
  });

  it('toWire gives a tool call with no stored result an error result, ahead of the next message text', () => {
    const at = '2026-11-21T00:00:00.000Z';
    const messages: StoredMessage[] = [
      { id: 'm1', role: 'user', kind: 'chat', at, content: [{ type: 'text', text: 'hi' }] },
      { id: 'm2', role: 'assistant', kind: 'tool', at, content: [{ type: 'tool_use', id: 'a', name: 'plan.read', input: {} }, { type: 'tool_use', id: 'b', name: 'plan.read', input: {} }] },
      { id: 'm3', role: 'user', kind: 'chat', at, content: [{ type: 'text', text: 'next' }] },
    ];
    const wire = toWire(messages);
    expect(wire).toHaveLength(3);
    const next = wire[2]!.content as WirePart[];
    expect(next.slice(0, 2)).toEqual([expect.objectContaining({ type: 'tool_result', toolUseId: 'a', isError: true }), expect.objectContaining({ type: 'tool_result', toolUseId: 'b', isError: true })]);
    expect(next[2]).toEqual({ type: 'text', text: 'next' });
    expect(unpairedToolCalls(wire as never)).toEqual([]);
  });

  it('toWire leaves results that already answer every call alone, in any order', () => {
    const at = '2026-11-21T00:00:00.000Z';
    const messages: StoredMessage[] = [
      { id: 'm1', role: 'user', kind: 'chat', at, content: [{ type: 'text', text: 'hi' }] },
      { id: 'm2', role: 'assistant', kind: 'tool', at, content: [{ type: 'tool_use', id: 'a', name: 'plan.read', input: {} }, { type: 'tool_use', id: 'b', name: 'plan.read', input: {} }] },
      { id: 'm3', role: 'user', kind: 'tool', at, content: [{ type: 'tool_result', toolUseId: 'b', content: 'ok' }, { type: 'tool_result', toolUseId: 'a', content: 'ok' }, { type: 'text', text: 'next' }] },
    ];
    expect(toWire(messages)).toEqual(messages.map(({ role, content }) => ({ role, content })));
  });

  it('toWire moves a stored result ahead of other content and adds one for a call that ends the history', () => {
    const at = '2026-11-21T00:00:00.000Z';
    const messages: StoredMessage[] = [
      { id: 'm1', role: 'user', kind: 'chat', at, content: [{ type: 'text', text: 'hi' }] },
      { id: 'm2', role: 'assistant', kind: 'tool', at, content: [{ type: 'tool_use', id: 'a', name: 'plan.read', input: {} }] },
      { id: 'm3', role: 'user', kind: 'event', at, content: [{ type: 'text', text: 'note' }] },
      { id: 'm4', role: 'user', kind: 'tool', at, content: [{ type: 'tool_result', toolUseId: 'a', content: 'ok' }] },
      { id: 'm5', role: 'assistant', kind: 'tool', at, content: [{ type: 'tool_use', id: 'c', name: 'plan.read', input: {} }] },
    ];
    const wire = toWire(messages);
    expect(wire[2]!.content[0]).toEqual({ type: 'tool_result', toolUseId: 'a', content: 'ok' });
    expect(wire[wire.length - 1]!.role).toBe('user');
    expect(unpairedToolCalls(wire as never)).toEqual([]);
  });
});
