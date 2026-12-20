// The live no-advice check (issue 1): a reply that reads as advice is restated once, outside the transcript; a second
// advice reply is replaced by the fallback; a clean reply passes untouched.
import { ADVICE_FALLBACK, RESTATE_NOTE } from '@planner/advice';
import { describe, expect, it } from 'vitest';
import type { FakeRequest, FakeResponseBody } from '../e2e/fixtures/assistant/fake-provider.js';
import { readConversation } from '../src/assistant/conversation.js';
import { runTurn } from '../src/assistant/loop.js';
import { loopDeps, makeStore, scriptedFetch } from './assistant-harness.js';

const say = (text: string): FakeResponseBody => ({
  message: { role: 'assistant', content: [{ type: 'text', text }] },
  stopReason: 'end',
  usage: { inputTokens: 1, outputTokens: 1 },
  model: 'fixture',
});
const lastUserText = (req: FakeRequest) => JSON.stringify(req.messages[req.messages.length - 1]?.content ?? []);

describe('no-advice check in the conversation', () => {
  it('passes a clean reply untouched and makes no extra call', async () => {
    const store = makeStore();
    const rec = scriptedFetch([say('If you move to Nevada in 2030, the plan shows {{money:1200000,2100000,2066}} more at 95.')]);
    const r = await runTurn(loopDeps(store, rec), { text: 'should we move?', kind: 'chat' });
    expect(r.advice).toBeNull();
    expect(rec.requests).toHaveLength(1);
  });

  it('sends an advice reply back once and stores only the restated reply', async () => {
    const store = makeStore();
    const rec = scriptedFetch([
      say('You should move to Nevada; it is the best option for you.'),
      (req) => {
        expect(lastUserText(req)).toContain(RESTATE_NOTE.slice(0, 40));
        return say('If you move to Nevada in 2030, the plan shows {{money:1200000,2100000,2066}} more at 95; staying shows nothing more. The choice is yours.');
      },
    ]);
    const r = await runTurn(loopDeps(store, rec), { text: 'should we move?', kind: 'chat' });
    expect(r.advice).toEqual({ rules: expect.arrayContaining(['directive.you-should', 'directive.best-for-you']), outcome: 'restated', original: 'You should move to Nevada; it is the best option for you.' });
    expect(r.text).toContain('If you move to Nevada');
    const stored = JSON.stringify(readConversation(store)!.messages);
    expect(stored).not.toContain('You should move');
    expect(stored).not.toContain(RESTATE_NOTE.slice(0, 40));
  });

  it('shows the fallback when the restatement is still advice', async () => {
    const store = makeStore();
    const rec = scriptedFetch([say('I recommend claiming at 70.'), say('Honestly, I would claim at 70.')]);
    const r = await runTurn(loopDeps(store, rec), { text: 'when should I claim?', kind: 'chat' });
    expect(r.advice?.outcome).toBe('fallback');
    expect(r.text).toBe(ADVICE_FALLBACK);
    expect(JSON.stringify(readConversation(store)!.messages)).not.toContain('claim at 70');
  });

  it('shows the fallback when the restate call fails, without failing the turn', async () => {
    const store = makeStore();
    const rec = scriptedFetch([say('Sell your bond funds now.'), { status: 502, body: { error: 'provider', providerStatus: 599 } }]);
    const r = await runTurn(loopDeps(store, rec), { text: 'what about bonds?', kind: 'chat' });
    expect(r.failure).toBeNull();
    expect(r.text).toBe(ADVICE_FALLBACK);
  });
});

describe('an empty reply', () => {
  it('is not stored and is asked once more in the same turn, so no request ever carries an empty message', async () => {
    const store = makeStore();
    const empty: FakeResponseBody = { message: { role: 'assistant', content: [] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'fixture' };
    const rec = scriptedFetch([empty, say('Here is what is still missing.')]);
    const r = await runTurn(loopDeps(store, rec), { text: 'what info is missing?', kind: 'chat' });
    expect(r.failure).toBeNull();
    expect(r.text).toBe('Here is what is still missing.');
    expect(rec.requests).toHaveLength(2);
    expect(readConversation(store)!.messages.every((m) => m.content.length > 0)).toBe(true);
    expect(rec.requests[1]!.messages.every((m) => m.content.length > 0)).toBe(true);
  });
});
