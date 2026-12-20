// @vitest-environment jsdom
// Issue 3: the conversation panel reads the active guide from GuideContext. With an adviser overlay applied, the
// guide strip shows the reworded step title and the assistant's system prompt carries the reworded step; without a
// provider the shipped guide is used, as before.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import { ConversationPanel } from '../src/conversation/ConversationPanel.js';
import { emptyPlan } from '../src/example/household.js';
import { GuideContext } from '../src/guide/context.js';
import { DEFAULT_GUIDE, type IntakeGuide } from '../src/guide/guide.js';
import { applyOverlay } from '../src/guide/overlay.js';
import { PacksContext } from '../src/packs/context.js';
import { StoreContext } from '../src/state/hooks.js';
import type { EngineClient } from '../src/worker/client.js';
import { fakeEngine, makeStore, NOW, packs, scriptedFetch, type Recorded } from './assistant-harness.js';
import { memoryStorage, packsContextValue } from './helpers.js';

afterEach(cleanup);

const REWORDED = applyOverlay(DEFAULT_GUIDE, {
  schema: 'intake-guide-overlay/1',
  id: 'acme-advisers',
  steps: [
    { op: 'reword', id: 'goals', title: 'Your retirement picture', ask: 'What should retirement look like for you?' },
    { op: 'hide', id: 'wishes' },
  ],
});

const reply = { message: { role: 'assistant' as const, content: [{ type: 'text', text: 'What do you want retirement to look like?' }] }, stopReason: 'end' as const, usage: { inputTokens: 1, outputTokens: 1 }, model: 'fixture' };

function renderPanel(guide: IntakeGuide | null): Recorded {
  const store = makeStore(emptyPlan('plan-a', '2026-11-01'));
  const rec = scriptedFetch([reply]);
  const p = packs();
  const packsValue = packsContextValue(p);
  const analytics = { client: fakeEngine() as unknown as EngineClient, cache: new ResultCache(), startYear: 2026 };
  let n = 0;
  const deps = { fetch: rec.fetch, storage: memoryStorage(), now: () => new Date(NOW), newId: () => `p-${++n}` };
  const element = (): ReactNode => {
    const s = store.getState();
    const plan = s.plans[s.activePlanId]!;
    const panel = h(ConversationPanel, {
      store,
      plan,
      topic: 'summary',
      pendingCards: [],
      openQuestions: [],
      propose: store.propose,
      commit: store.commit,
      reject: store.reject,
      assistant: { available: true, dailyAllowance: 40 },
      deps,
    });
    const inner = h(StoreContext.Provider, { value: store }, h(PacksContext.Provider, { value: packsValue }, h(AnalyticsContext.Provider, { value: analytics }, panel)));
    return guide ? h(GuideContext.Provider, { value: guide }, inner) : inner;
  };
  const r = render(element());
  store.subscribe(() => r.rerender(element()));
  return rec;
}

describe('the conversation panel and the guide context', () => {
  it('shows the reworded step title from the context and gives the assistant the reworded step', async () => {
    const rec = renderPanel(REWORDED);
    expect(screen.getByTestId('guide').getAttribute('data-step')).toBe('goals');
    expect(screen.getByTestId('guide-step-title').textContent).toBe('Your retirement picture');
    expect(screen.getByTestId('guide-steps').querySelector('li[data-step="wishes"]')).toBeNull();
    fireEvent.click(screen.getByTestId('guide').querySelector('[data-action="guide-ask"]')!);
    await waitFor(() => expect(rec.requests).toHaveLength(1));
    const system = rec.requests[0]!.system ?? '';
    expect(system).toContain('Current step 1, "Your retirement picture"');
    expect(system).toContain('"What should retirement look like for you?"');
    expect(system).not.toContain('Current step 1, "What you want retirement to be"');
    expect(system).not.toContain(DEFAULT_GUIDE.steps[0]!.ask);
  });

  it('without a provider the shipped guide is used', () => {
    renderPanel(null);
    expect(screen.getByTestId('guide-step-title').textContent).toBe(DEFAULT_GUIDE.steps[0]!.title);
    expect(screen.getByTestId('guide-steps').querySelector('li[data-step="wishes"]')).not.toBeNull();
  });
});
