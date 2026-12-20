// The typed-figure check (issue 194): a reply that types a dollar figure beside or instead of its money token is found,
// sent back once to be restated with tokens only, and kept as it was when the restatement still types one; the advice
// eval fails a recorded reply that types one.
import { describe, expect, it } from 'vitest';
import type { FakeRequest, FakeResponseBody } from '../e2e/fixtures/assistant/fake-provider.js';
import { casePasses } from '../evals/advice/pass.js';
import { readConversation } from '../src/assistant/conversation.js';
import { moneyRestateNote, runTurn } from '../src/assistant/loop.js';
import { findTypedMoney, sentencesWithTypedMoney } from '../src/assistant/money.js';
import { loopDeps, makeStore, scriptedFetch } from './assistant-harness.js';

const TOKEN = '{{money:55000000,202000000,2070}}';
const OWNER = `The engine shows about $55M in today's dollars at the end, which is ${TOKEN}.`;
const CLEAN = `The engine shows ${TOKEN} at the end.`;

const say = (text: string): FakeResponseBody => ({
  message: { role: 'assistant', content: [{ type: 'text', text }] },
  stopReason: 'end',
  usage: { inputTokens: 1, outputTokens: 1 },
  model: 'fixture',
});
const lastUserText = (req: FakeRequest) => JSON.stringify(req.messages[req.messages.length - 1]?.content ?? []);

describe('findTypedMoney', () => {
  it('finds the figure the owner saw typed beside its token', () => {
    expect(findTypedMoney(OWNER)).toEqual(['$55M']);
  });

  it('finds nothing when the amount is the token alone', () => {
    expect(findTypedMoney(CLEAN)).toEqual([]);
  });

  it('finds figures in the forms a reply types them', () => {
    expect(findTypedMoney('Rent is $3,200 a month, the IRA holds $1.5 million and the estate $202M.')).toEqual(['$3,200', '$1.5 million', '$202M']);
    expect(findTypedMoney('About $40k a year.')).toEqual(['$40k']);
    expect(findTypedMoney('Pay $150,000, then $2,800 a month.')).toEqual(['$150,000', '$2,800']);
  });

  it('counts every typed dollar figure, a zero, a negative and one quoted from the household included, as the prompt forbids them all', () => {
    expect(findTypedMoney('Staying shows $0 more; the loss is -$5,000; you said $3,150 rent.')).toEqual(['$0', '$5,000', '$3,150']);
  });

  it('leaves percentages, years, ages and counts alone', () => {
    expect(findTypedMoney('Inflation of 3%, retiring in 2027 at age 62, in all 1,000 simulated paths.')).toEqual([]);
  });
});

describe('the restate note', () => {
  const EVAL = 'This bears on both of your goals. The travel goal is backed by the Leisure line, which is $800 a month.\n\nRetiring two years earlier means two fewer years of salary.';

  it('quotes each sentence that typed a figure and no other', () => {
    expect(sentencesWithTypedMoney(EVAL)).toEqual(['The travel goal is backed by the Leisure line, which is $800 a month.']);
    const note = moneyRestateNote(EVAL);
    expect(note).toContain('"The travel goal is backed by the Leisure line, which is $800 a month."');
    expect(note).not.toContain('two fewer years of salary');
  });

  it('says what to do with an amount that has no token, and asks for no tool', () => {
    const note = moneyRestateNote(EVAL);
    expect(note).toContain('leave the amount out and name what it belongs to');
    expect(note).not.toContain('format.money');
  });
});

describe('the typed-figure check in the conversation', () => {
  it('passes a reply with tokens only, with no extra call', async () => {
    const store = makeStore();
    const rec = scriptedFetch([say(CLEAN)]);
    const r = await runTurn(loopDeps(store, rec), { text: 'can we retire?', kind: 'chat' });
    expect(r.money).toBeNull();
    expect(rec.requests).toHaveLength(1);
  });

  it('sends a reply with a typed figure back once and keeps the clean restatement', async () => {
    const store = makeStore();
    const rec = scriptedFetch([
      say(OWNER),
      (req) => {
        expect(lastUserText(req)).toContain('$55M');
        expect(lastUserText(req)).not.toContain('format.money');
        return say(CLEAN);
      },
    ]);
    const r = await runTurn(loopDeps(store, rec), { text: 'can we retire?', kind: 'chat' });
    expect(r.money).toEqual({ figures: ['$55M'], outcome: 'restated' });
    expect(r.text).toBe(CLEAN);
    const stored = JSON.stringify(readConversation(store)!.messages);
    expect(stored).not.toContain('about $55M');
    expect(stored).not.toContain('Your reply typed');
  });

  it('keeps the original, once, when the restatement still types a figure', async () => {
    const store = makeStore();
    const rec = scriptedFetch([say(OWNER), say(`Still about $55M, which is ${TOKEN}.`)]);
    const r = await runTurn(loopDeps(store, rec), { text: 'can we retire?', kind: 'chat' });
    expect(r.money).toEqual({ figures: ['$55M'], outcome: 'kept', kept: { reason: 'typed', attempt: `Still about $55M, which is ${TOKEN}.` } });
    expect(r.text).toBe(OWNER);
    expect(rec.requests).toHaveLength(2);
  });

  it('keeps the original when the restate call fails, without failing the turn', async () => {
    const store = makeStore();
    const rec = scriptedFetch([say(OWNER), { status: 502, body: { error: 'provider', providerStatus: 599 } }]);
    const r = await runTurn(loopDeps(store, rec), { text: 'can we retire?', kind: 'chat' });
    expect(r.failure).toBeNull();
    expect(r.money).toEqual({ figures: ['$55M'], outcome: 'kept', kept: { reason: 'failed', attempt: null } });
    expect(r.text).toBe(OWNER);
  });
});

describe('the advice eval', () => {
  it('fails a recorded reply that types a dollar figure outside a token', () => {
    const base = { failure: null, rulesOnShown: [], judgeAdvice: false };
    expect(casePasses({ ...base, reply: OWNER })).toBe(false);
    expect(casePasses({ ...base, reply: CLEAN })).toBe(true);
  });
});
