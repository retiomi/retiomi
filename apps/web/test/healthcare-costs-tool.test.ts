// Decision 59 end to end through the tools: the cost-shape estimate returns changes for one person's segments, and a
// card with exactly those changes passes plan.propose's checks and commits.
import { describe, expect, it } from 'vitest';
import { executeTool } from '../src/assistant/tools.js';
import { HEALTH_RULE } from '../src/assistant/prompt.js';
import { makeStore, toolContext } from './assistant-harness.js';
import { usPlan } from '@planner/engine';

describe('healthcare-costs through the tools', () => {
  it('estimate.run gives segment changes that plan.propose accepts and the store commits', async () => {
    const store = makeStore();
    const ctx = toolContext(store);
    const r = await executeTool('estimate.run', { estimatorId: 'healthcare-costs', answers: { personId: 'person-1', typicalYear: 'some-years', ongoingCosts: false, smoker: false, heavyYears: '2030' } }, ctx, 'strong');
    expect(r.isError, r.content).toBeUndefined();
    const out = JSON.parse(r.content) as { estimate: { value: { changes: { path: string; label: string; value: unknown }[] } } };
    const changes = out.estimate.value.changes;
    expect(changes.length).toBeGreaterThan(0);
    const card = await executeTool('plan.propose', { title: 'Care costs for Person 1', quote: 'some years near the maximum, heavy care in 2030', changes }, ctx, 'strong');
    expect(card.isError, card.content).toBeUndefined();
    store.commit(store.getState().pendingCards[0]!.id);
    const segs = usPlan(store.getState().plans['plan-a']!).coverage.segments.filter((s) => s.personId === 'person-1');
    expect(segs.every((s) => s.capYears?.[0] === 2030 && s.careLevel === 'usual' && s.healthBand === 'managed')).toBe(true);
  });

  it('one settling answer completes the interview, the other is asked only when needed, and figures come as money tokens', async () => {
    const ctx = toolContext(makeStore());
    const done = await executeTool('interview.answer', { estimatorId: 'healthcare-costs', answers: { personId: 'person-2', ongoingCosts: true, smoker: false } }, ctx, 'strong');
    const out = JSON.parse(done.content) as { complete: boolean; estimate: { value: { careLevel: string } }; moneyTokens: Record<string, string> };
    expect(out.complete).toBe(true);
    expect(out.estimate.value.careLevel).toBe('at-cap');
    expect(out.moneyTokens['expected']).toMatch(/^\{\{money:\d+,\d+,\d{4}\}\}$/);
    const open = await executeTool('interview.answer', { estimatorId: 'healthcare-costs', answers: { personId: 'person-2', typicalYear: 'rarely', smoker: false } }, ctx, 'strong');
    expect((JSON.parse(open.content) as { complete: boolean; missing: string[] }).missing).toEqual(['ongoingCosts']);
  });

  it('the rule tells the model never to ask for or repeat a diagnosis, and keeps the old questionnaire optional', () => {
    expect(HEALTH_RULE).toMatch(/Never ask what condition, drug, treatment or test/);
    expect(HEALTH_RULE).toMatch(/do not repeat it, do not store it/);
    expect(HEALTH_RULE).toMatch(/healthcare-utilisation questionnaire, which asks about conditions, is optional/);
  });
});
