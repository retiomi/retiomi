// Issue 77: one question.keepDefault call confirms every open question it names, and a call naming anything that is not
// an open, unanswered question is refused whole.
import { describe, expect, it } from 'vitest';
import { executeTool } from '../src/assistant/tools.js';
import { ONE_QUESTION_RULE, tierBlock } from '../src/assistant/prompt.js';
import { makeStore, toolContext } from './assistant-harness.js';

const A = 'assumptions.inflationProfile.ratesPct.general';
const B = 'assumptions.inflationProfile.ratesPct.healthcare';
const C = 'assumptions.inflationProfile.housingAppreciationPct';
const setup = () => {
  const store = makeStore();
  store.setOpenQuestions('plan-a', [A, B, C].map((input, i) => ({ input, label: input, effectOnNetWorthAtLongevity: -1000 * (i + 1), effectForMinus10: 1000 * (i + 1) })));
  return { store, ctx: toolContext(store) };
};
const answered = (store: ReturnType<typeof makeStore>) => store.getState().openQuestions.filter((q) => q.answered).map((q) => q.input).sort();

describe('question.keepDefault with several questions (issue 77)', () => {
  it('one call confirms every listed question', async () => {
    const { store, ctx } = setup();
    const r = await executeTool('question.keepDefault', { inputs: [A, B, C] }, ctx, 'small');
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(r.content)).toMatchObject({ answered: [A, B, C] });
    expect(answered(store)).toEqual([A, B, C].sort());
  });

  it('an unknown path refuses the whole call and marks nothing', async () => {
    const { store, ctx } = setup();
    const r = await executeTool('question.keepDefault', { inputs: [A, 'no.such.path'] }, ctx, 'small');
    expect(r.isError).toBe(true);
    expect(r.content).toContain('no.such.path');
    expect(answered(store)).toEqual([]);
  });

  it('an already-answered question refuses the whole call', async () => {
    const { store, ctx } = setup();
    await executeTool('question.keepDefault', { inputs: [B] }, ctx, 'small');
    const r = await executeTool('question.keepDefault', { inputs: [A, B] }, ctx, 'small');
    expect(r.isError).toBe(true);
    expect(r.content).toContain(B);
    expect(answered(store)).toEqual([B]);
  });

  it('the prompt tells the assistant to confirm every listed question at once', () => {
    expect(ONE_QUESTION_RULE).toContain('call it once with every one of those questions\' input paths');
    expect(tierBlock('small')).toContain('call question.keepDefault once with every one of those input paths');
  });
});
