// @vitest-environment jsdom
// The conversation panel in jsdom with an injected fetch: the welcome and its chips, the card flow through the tray
// (criterion 16) with human values, Accept all, the "Accepted: ..." line, the jump to the form through openPath, the
// ask-next dedupe and the quick reply, the budget-exhausted state with the reset time while the forms still work
// (23c), the provider picker driven by providersPassing (23e), the own-key settings in the vault, the not-configured
// state, the retry, the interview form and the dual-dollar rendering (22a).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement as h, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import { readConversation, readSettings, type StateWithAssistant } from '../src/assistant/conversation.js';
import { acceptedEvent, AssistantText, COMPOSER_NOTE, ConversationPanel, stillMissingLine, InterviewForm, placeholderRange, UNAVAILABLE_MESSAGE, unavailableMessage, WELCOME_CHIPS, WELCOME_MESSAGE } from '../src/conversation/ConversationPanel.js';
import { prefillComposer } from '../src/conversation/prefill.js';
import { openAssistantSettings } from '../src/settings/open.js';
import { fieldForPath } from '../src/conversation/cardFormat.js';
import { openPath } from '../src/forms/navigation.js';
import { PacksContext } from '../src/packs/context.js';
import { StoreContext } from '../src/state/hooks.js';
import type { PlanStore } from '../src/state/store.js';
import type { EngineClient } from '../src/worker/client.js';
import { recorded, SCRIPTS, type FakeResponseBody, type Step } from '../e2e/fixtures/assistant/fake-provider.js';
import { fakeEngine, makeStore, NOW, packs, scriptedFetch, type Recorded } from './assistant-harness.js';
import { memoryStorage, packsContextValue } from './helpers.js';

vi.mock('../src/forms/navigation.js', () => ({ openPath: vi.fn() }));

afterEach(cleanup);
beforeEach(() => vi.mocked(openPath).mockClear());

interface Harness {
  store: PlanStore;
  rec: Recorded;
  rerender: () => void;
}

function renderPanel(steps: Step[], options: { assistant?: { available: boolean; dailyAllowance: number | null } | null; config?: Record<string, unknown> | null; store?: PlanStore; gate?: Promise<void> } = {}): Harness {
  const store = options.store ?? makeStore();
  const rec = scriptedFetch(steps, options.config === undefined ? undefined : options.config);
  const storage = memoryStorage();
  const p = packs();
  const packsValue = packsContextValue(p);
  const analytics = { client: fakeEngine() as unknown as EngineClient, cache: new ResultCache(), startYear: 2026 };
  let n = 0;
  const gated: typeof fetch = async (...args) => {
    if (options.gate) await options.gate;
    return rec.fetch(...args);
  };
  const deps = { fetch: gated, storage, now: () => new Date(NOW), newId: () => `p-${++n}` };
  const element = (): ReactNode => {
    const s = store.getState();
    const plan = s.plans[s.activePlanId]!;
    return h(
      StoreContext.Provider,
      { value: store },
      h(
        PacksContext.Provider,
        { value: packsValue },
        h(
          AnalyticsContext.Provider,
          { value: analytics },
          h(ConversationPanel, {
            store,
            plan,
            topic: 'summary',
            pendingCards: s.pendingCards.filter((c) => c.planId === s.activePlanId),
            openQuestions: s.openQuestions.filter((q) => q.planId === s.activePlanId && !q.answered).sort((a, b) => b.effect - a.effect),
            propose: store.propose,
            commit: store.commit,
            reject: store.reject,
            assistant: options.assistant === undefined ? { available: true, dailyAllowance: 40 } : options.assistant,
            deps,
          }),
        ),
      ),
    );
  };
  const r = render(element());
  // the App re-renders the panel from the store; mimic that
  store.subscribe(() => r.rerender(element()));
  return { store, rec, rerender: () => r.rerender(element()) };
}

const settled = () => waitFor(() => expect(screen.getByTestId('conversation-panel').getAttribute('data-running')).toBe('false'));

async function sendMessage(text: string): Promise<void> {
  const input = screen.getByTestId('composer-input') as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await settled();
}

const notes = () => screen.queryAllByTestId('message').filter((m) => m.getAttribute('data-kind') === 'note');

const ASK_NEXT = 'Is general inflation still 3? That is the current default; yes keeps it.';
const sameQuestion = (): FakeResponseBody => ({ message: { role: 'assistant', content: [{ type: 'text', text: `Those are in the plan now. ${ASK_NEXT}` }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'strong-fixture' });

function withQuestions(store: PlanStore): void {
  store.setOpenQuestions('plan-a', [{ input: 'assumptions.inflationProfile.ratesPct.general', label: 'General inflation', effectOnNetWorthAtLongevity: -900_000, effectForMinus10: 900_000 }]);
}

describe('first visit', () => {
  it('shows one welcome with five suggested replies, the scope pill, the note under the composer and the quiet allowance text', async () => {
    renderPanel([]);
    const opening = screen.getByTestId('assistant-opening');
    expect(opening.textContent).toContain(WELCOME_MESSAGE);
    expect(opening.querySelectorAll('li')).toHaveLength(3);
    expect(screen.getByTestId('still-missing').textContent).toMatch(/^(Still missing: .+\.|The plan has what the guide asks for\..*)$/);
    expect(screen.getAllByTestId('message')).toHaveLength(1);
    expect(screen.getAllByTestId('welcome-chip').map((c) => c.textContent)).toEqual(['How do I use this?', "What's still missing?", 'What you want retirement to be', 'Paste a statement', 'Add statement files']);
    expect(screen.getByTestId('conversation-scope').textContent).toBe('Talking about: Summary');
    // the assistant's settings open from the header's Settings menu, so the chat header has no button of its own
    expect(screen.queryByText('Settings')).toBeNull();
    expect(screen.getByTestId('composer-note').textContent).toBe(COMPOSER_NOTE);
    const allowance = screen.getByTestId('allowance-line');
    expect(allowance.textContent).toBe('40 of 40 calls left today');
    expect(allowance.getAttribute('title')).toBe('Resets at midnight UTC');
    expect(document.body.textContent).not.toMatch(/[–—]/);
  });

  it('a chip sends its prompt as the household message; the paste chip fills the composer instead', async () => {
    const { rec } = renderPanel([recorded('cards', 'extractionDone')]);
    fireEvent.click(screen.getAllByTestId('welcome-chip')[0]!);
    await settled();
    expect(screen.getByTestId('user-text').textContent).toBe(WELCOME_CHIPS[0]!.send);
    expect(rec.requests).toHaveLength(1);
    expect(screen.queryByTestId('assistant-opening')).toBeNull();
    cleanup();
    renderPanel([]);
    fireEvent.click(screen.getByText('Paste a statement'));
    expect((screen.getByTestId('composer-input') as HTMLTextAreaElement).value).toBe(WELCOME_CHIPS.find((c) => c.id === 'statement')!.prefill);
  });
});

describe('criterion 16 through the tray', () => {
  it('a message yields five cards with human values; nothing is written until Accept', async () => {
    const { store } = renderPanel(SCRIPTS.cardsThenAskNext());
    await sendMessage("We're 56 and 54, retiring June 2030, we own in San Mateo with $380k left at 2.75%");
    const tray = screen.getByTestId('pending-cards');
    const cards = within(tray).getAllByTestId('fact-card');
    expect(cards).toHaveLength(5);
    expect(within(tray).getByText('Accept all 5')).toBeTruthy();
    expect(screen.getAllByTestId('assistant-text').map((e) => e.textContent).join(' ')).toContain('five cards');
    // one household message is one call, however many tool rounds it took
    expect(screen.getByTestId('allowance-line').textContent).toBe('39 of 40 calls left today');
    // the values read like the forms, never raw
    const ages = cards[0]!;
    expect(within(ages).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Person 1 born:Mar 1969→Jan 1970', 'Person 2 born:Jul 1971→Jan 1972']);
    expect(within(ages).getByTestId('card-quote').textContent).toBe('You said: “We\'re 56 and 54”');
    expect(within(ages).getByTestId('card-proposer').textContent).toBe('Proposed by the assistant');
    const homeLabel = fieldForPath('household.homeLocationId')!.field!.label;
    expect(within(cards[2]!).getAllByRole('listitem')[0]!.textContent).toBe(`${homeLabel}:Fixture city, Fixture region→us/ca/sf-bay-area`);
    // the example owes $400,000 at 3%; the recording states $380k at 2.75%, so both are changes (a held value makes no card, issue 78)
    expect(within(cards[3]!).getAllByRole('listitem')[0]!.textContent).toMatch(/^Home mortgage balance[a-z ]*:\$400,000→\$380,000$/);
    expect(within(cards[4]!).getAllByRole('listitem')[0]!.textContent).toMatch(/:3%→2\.75%$/);
    expect(tray.textContent).not.toContain('Source:');
    expect(tray.textContent).not.toContain('Impact:');
    expect(store.getState().plans['plan-a']!.realEstate[0]!.mortgage!.balance).toBe(400_000);
    expect(store.getState().plans['plan-a']!.household.homeLocationId).toBe('us/ca/fremont');
  });

  it('Accept commits, writes one "Accepted: ..." line, opens the first changed path, and the last Accept asks the next question', async () => {
    const { store, rec } = renderPanel(SCRIPTS.cardsThenAskNext());
    withQuestions(store);
    await sendMessage("We're 56 and 54, retiring June 2030, we own in San Mateo with $380k left at 2.75%");
    const first = screen.getAllByTestId('fact-card')[0]!;
    fireEvent.click(within(first).getByText('Accept'));
    expect(store.getState().plans['plan-a']!.household.people[0]!.birth).toEqual({ year: 1970, month: 1 });
    expect(vi.mocked(openPath)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openPath)).toHaveBeenCalledWith('household.people[0].birth');
    expect(notes().map((n) => n.textContent)).toEqual(['Accepted: Ages 56 and 54 (born 1970 and 1972)']);
    expect(screen.getAllByTestId('fact-card')).toHaveLength(4);
    // no ask-next yet: four assistant cards still wait
    expect(rec.requests).toHaveLength(2);
    for (let i = 0; i < 4; i++) fireEvent.click(within(screen.getAllByTestId('fact-card')[0]!).getByText('Accept'));
    expect(screen.queryByTestId('pending-cards')).toBeNull();
    expect(store.getState().plans['plan-a']!.household.homeLocationId).toBe('us/ca/sf-bay-area');
    await waitFor(() => expect(rec.requests).toHaveLength(3));
    await settled();
    expect(rec.requests[2]!.tier).toBe('strong');
    const texts = screen.getAllByTestId('assistant-text').map((e) => e.textContent ?? '');
    const last = texts[texts.length - 1]!;
    expect(last.match(/\?/g)).toHaveLength(1);
    expect(last).toContain(ASK_NEXT);
    // the model's event is not shown; the five notes are
    expect(screen.queryAllByTestId('message').some((m) => m.getAttribute('data-kind') === 'event')).toBe(false);
    expect(notes()).toHaveLength(5);
    // the question comes with its default as a quick reply
    expect(screen.getByTestId('quick-replies').getAttribute('data-question')).toBe('assumptions.inflationProfile.ratesPct.general');
    expect(screen.getByText('Not sure? Keep the default: general inflation stays 3')).toBeTruthy();
  });

  it('Accept all commits every card, writes one disclosure line, opens the first card\'s path and asks once', async () => {
    const { store, rec } = renderPanel(SCRIPTS.cardsThenAskNext());
    withQuestions(store);
    await sendMessage("We're 56 and 54, retiring June 2030, we own in San Mateo with $380k left at 2.75%");
    fireEvent.click(screen.getByText('Accept all 5'));
    expect(screen.queryByTestId('pending-cards')).toBeNull();
    expect(store.getState().plans['plan-a']!.realEstate[0]!.mortgage!.ratePct).toBe(2.75);
    expect(store.getState().plans['plan-a']!.household.homeLocationId).toBe('us/ca/sf-bay-area');
    expect(vi.mocked(openPath)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openPath)).toHaveBeenCalledWith('household.people[0].birth');
    const line = notes();
    expect(line).toHaveLength(1);
    expect(line[0]!.tagName).toBe('DETAILS');
    expect(within(line[0]!).getByText('Accepted 5 cards')).toBeTruthy();
    expect(within(line[0]!).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Ages 56 and 54 (born 1970 and 1972)', 'Both retire June 2030', 'Home in San Mateo (priced from the Bay Area pack)', 'Mortgage balance $380,000', 'Mortgage rate 2.75%']);
    await waitFor(() => expect(rec.requests).toHaveLength(3));
    await settled();
    const event = rec.requests[2]!.messages[rec.requests[2]!.messages.length - 1]!;
    expect(event.content[0]!.text).toBe(acceptedEvent(store.getState().history.filter((c) => c.status === 'committed')));
    expect(event.content[0]!.text).toContain('5 cards');
  });

  it('Reject drops a card without touching the plan and writes a "Rejected: ..." line', async () => {
    const { store } = renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    await sendMessage("We're 56 and 54");
    fireEvent.click(within(screen.getAllByTestId('fact-card')[3]!).getByText('Dismiss'));
    expect(screen.getAllByTestId('fact-card')).toHaveLength(4);
    expect(store.getState().plans['plan-a']!.realEstate[0]!.mortgage!.balance).toBe(400_000);
    expect(store.getState().history[0]!.status).toBe('rejected');
    expect(notes().map((n) => n.textContent)).toEqual(['Rejected: Mortgage balance $380,000']);
    expect(vi.mocked(openPath)).not.toHaveBeenCalled();
  });

  it('a repeated ask-next reply is not shown twice', async () => {
    const { store, rec } = renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone'), sameQuestion(), sameQuestion()]);
    withQuestions(store);
    await sendMessage("We're 56 and 54");
    // accept four, leave one; then accept it: first ask-next
    for (let i = 0; i < 5; i++) fireEvent.click(within(screen.getAllByTestId('fact-card')[0]!).getByText('Accept'));
    await waitFor(() => expect(rec.requests).toHaveLength(3));
    await settled();
    const shown = () => screen.getAllByTestId('assistant-text').map((e) => e.textContent ?? '').filter((t) => t.includes(ASK_NEXT));
    expect(shown()).toHaveLength(1);
    // a second assistant card accepted later: the reply repeats the question and is dropped
    store.propose({ planId: 'plan-a', title: 'Longevity 97', changes: [{ path: 'household.people[0].longevityAge', label: 'plan to age', old: 95, new: 97 }], source: { kind: 'assistant', quote: 'to 97' }, impact: 'low' });
    fireEvent.click(within(screen.getByTestId('fact-card')).getByText('Accept'));
    await waitFor(() => expect(rec.requests).toHaveLength(4));
    await settled();
    expect(shown()).toHaveLength(1);
    // the closing line and the first question; the dropped repeat never entered the transcript
    expect(readConversation(store).messages.filter((m) => m.role === 'assistant' && m.kind === 'chat')).toHaveLength(2);
  });

  it('the ask-next turn is skipped while the household has unsent text in the composer', async () => {
    const { rec } = renderPanel([recorded('decision', 'extraction'), recorded('decision', 'extractionDone')]);
    await sendMessage('we decided not to sell the condo');
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'also we' } });
    fireEvent.click(within(screen.getByTestId('fact-card')).getByText('Accept'));
    await new Promise((r) => setTimeout(r, 20));
    expect(rec.requests).toHaveLength(2);
    expect(notes()).toHaveLength(1);
  });
});

describe('the quick reply', () => {
  it('Keep the default answers the question without a model call; Change it focuses the composer', async () => {
    const { store, rec } = renderPanel([sameQuestion()]);
    withQuestions(store);
    await sendMessage('what next?');
    fireEvent.click(screen.getByText('Not sure? Keep the default: general inflation stays 3'));
    expect(store.getState().openQuestions[0]!.answered).toBe(true);
    expect(rec.requests).toHaveLength(1);
    expect(notes().map((n) => n.textContent)).toEqual(['Kept the default: general inflation stays 3']);
    expect(screen.queryByTestId('quick-replies')).toBeNull();
    cleanup();
    const again = renderPanel([sameQuestion()]);
    withQuestions(again.store);
    await sendMessage('what next?');
    fireEvent.click(screen.getByText('Change it'));
    expect(document.activeElement).toBe(screen.getByTestId('composer-input'));
  });
});

describe('after Accept: Added to plan, See in plan, Undo (design 5.10, 5.12)', () => {
  it('an accepted card says Added to plan; Undo restores the plan and the line says so', async () => {
    const { store } = renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    await sendMessage("We're 56 and 54");
    const before = store.getState().plans['plan-a']!.household.people[0]!.birth;
    fireEvent.click(within(screen.getAllByTestId('fact-card')[0]!).getByText('Accept'));
    expect(store.getState().plans['plan-a']!.household.people[0]!.birth).toEqual({ year: 1970, month: 1 });
    const group = screen.getByTestId('accepted');
    expect(group.textContent).toContain('Added to plan');
    vi.mocked(openPath).mockClear();
    fireEvent.click(within(group).getByText('See in plan'));
    expect(vi.mocked(openPath)).toHaveBeenCalledWith('household.people[0].birth');
    fireEvent.click(within(group).getByText('Undo'));
    expect(store.getState().plans['plan-a']!.household.people[0]!.birth).toEqual(before);
    expect(screen.getByTestId('accepted').getAttribute('data-undone')).toBe('true');
    expect(screen.getByTestId('accepted').textContent).toContain('Undone');
    expect(within(screen.getByTestId('accepted')).queryByText('Undo')).toBeNull();
  });

  it('Undo is offered only while nothing has changed the plan since', async () => {
    const { store } = renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    await sendMessage("We're 56 and 54");
    fireEvent.click(within(screen.getAllByTestId('fact-card')[0]!).getByText('Accept'));
    expect(within(screen.getByTestId('accepted')).getByText('Undo')).toBeTruthy();
    store.edit('plan-a', 'Edit account', [store.changeFor('plan-a', 'accounts[0].balance', 'balance', 2_500_000)]);
    expect(within(screen.getByTestId('accepted')).queryByText('Undo')).toBeNull();
  });

  it('Edit opens the form for the value and writes nothing; the card keeps waiting', async () => {
    const { store } = renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    await sendMessage("We're 56 and 54");
    const plan = JSON.stringify(store.getState().plans['plan-a']);
    vi.mocked(openPath).mockClear();
    fireEvent.click(within(screen.getAllByTestId('fact-card')[0]!).getByText('Edit'));
    expect(vi.mocked(openPath)).toHaveBeenCalledWith('household.people[0].birth');
    expect(JSON.stringify(store.getState().plans['plan-a'])).toBe(plan);
    expect(screen.getAllByTestId('fact-card')).toHaveLength(5);
  });
});

describe('prefill from other panels', () => {
  it('fills the composer, focuses it and selects the first placeholder', async () => {
    renderPanel([]);
    act(() => prefillComposer('We spend about $… a month on groceries.'));
    const input = screen.getByTestId('composer-input') as HTMLTextAreaElement;
    expect(input.value).toBe('We spend about $… a month on groceries.');
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect([input.selectionStart, input.selectionEnd]).toEqual([16, 17]);
  });
  it('placeholderRange falls back to the end of the text', () => {
    expect(placeholderRange('abc')).toEqual([3, 3]);
    expect(placeholderRange('a … b …')).toEqual([2, 3]);
  });
});

describe('criterion 23c: budget exhausted', () => {
  it('shows the reset time, pauses the composer, keeps the allowance title, and the forms still write', async () => {
    const { store } = renderPanel(SCRIPTS.exhausted('2026-11-03T00:00:00.000Z'));
    await sendMessage('hello');
    const banner = screen.getByTestId('assistant-budget');
    expect(within(banner).getByTestId('budget-resets-at').textContent).toBe('2026-11-03 00:00 UTC');
    expect(within(banner).getByText('Add your own key')).toBeTruthy();
    expect((screen.getByTestId('composer-input') as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByTestId('allowance-line').getAttribute('title')).toBe('Resets at 2026-11-03 00:00 UTC');
    // a form edit goes through the same store and still works
    store.edit('plan-a', 'Edit account', [store.changeFor('plan-a', 'accounts[0].balance', 'balance', 2_500_000)]);
    expect(store.getState().plans['plan-a']!.accounts[0]!.balance).toBe(2_500_000);
    // the household's message is kept
    expect(screen.getAllByTestId('user-text').map((e) => e.textContent)).toEqual(['hello']);
    fireEvent.click(within(banner).getByText('Add your own key'));
    expect(screen.getByTestId('assistant-settings')).toBeTruthy();
  });

  it('a provider failure shows a banner with Retry; the retry re-sends the kept message once', async () => {
    const { rec } = renderPanel([{ status: 502, body: { error: 'provider', providerStatus: 500 } }, recorded('cards', 'extractionDone')]);
    await sendMessage('hello');
    const banner = screen.getByTestId('assistant-error');
    expect(banner.textContent).toMatch(/try again/);
    expect((screen.getByTestId('composer-input') as HTMLTextAreaElement).disabled).toBe(false);
    fireEvent.click(within(banner).getByText('Retry'));
    await settled();
    expect(screen.queryByTestId('assistant-error')).toBeNull();
    expect(rec.requests).toHaveLength(2);
    expect(screen.getAllByTestId('user-text')).toHaveLength(1);
    expect(screen.getAllByTestId('assistant-text')).toHaveLength(1);
  });

  it('shows a thinking row while a turn runs', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    renderPanel([recorded('cards', 'extractionDone')], { gate });
    const input = screen.getByTestId('composer-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'hello' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('assistant-thinking')).toBeTruthy());
    expect(screen.getByTestId('assistant-thinking').querySelectorAll('.dot')).toHaveLength(3);
    release();
    await settled();
    expect(screen.queryByTestId('assistant-thinking')).toBeNull();
  });
});

describe('criterion 23e and the own key', () => {
  it('the picker lists only the providers that passed conformance; the key goes to the vault state, never to storage', async () => {
    const { store } = renderPanel([], { config: { provider: 'anthropic', assistantAvailable: true, allowances: { daily: 40, monthly: 400 }, themeAvailable: false, providersPassing: ['anthropic', 'openai'], version: 'test' } });
    act(() => openAssistantSettings());
    await waitFor(() => expect(screen.getByTestId('metered-provider')).toBeTruthy());
    const picker = screen.getByTestId('provider-picker') as HTMLSelectElement;
    expect(Array.from(picker.options).map((o) => o.value)).toEqual(['anthropic', 'openai']);
    expect(screen.getByTestId('own-key-statements').textContent).toMatch(/We never keep your key/);
    fireEvent.change(picker, { target: { value: 'openai' } });
    fireEvent.change(screen.getByTestId('own-key-input'), { target: { value: 'sk-own-key' } });
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByTestId('own-key-statements').textContent).toMatch(/spending limit in your OpenAI account/);
    expect(readSettings(store)).toEqual({ providerKey: 'sk-own-key', provider: 'openai' });
    expect((store.getState() as StateWithAssistant).settings?.providerKey).toBe('sk-own-key');
    expect(screen.getByTestId('allowance-line').textContent).toMatch(/own key/);
    fireEvent.click(screen.getByText('Remove'));
    expect(screen.getByTestId('key-status').textContent).toBe('Removed from this browser.');
    expect(readSettings(store)).toEqual({});
    fireEvent.click(screen.getByText('Back to the chat'));
    expect(screen.queryByTestId('assistant-settings')).toBeNull();
  });

  it('a server with no passing provider offers no picker', async () => {
    renderPanel([], { config: { provider: 'anthropic', assistantAvailable: false, allowances: { daily: 40, monthly: 400 }, themeAvailable: false, providersPassing: [], version: 'test' }, assistant: { available: false, dailyAllowance: 40 } });
    act(() => openAssistantSettings());
    await waitFor(() => expect(screen.getByTestId('no-providers')).toBeTruthy());
  });

  it('the own key is sent as headers and the call is not counted against the allowance', async () => {
    const { store, rec } = renderPanel([recorded('cards', 'extractionDone')]);
    store.replace({ ...(store.getState() as StateWithAssistant), settings: { providerKey: 'sk-own', provider: 'anthropic' } } as never);
    await sendMessage('hello');
    expect(rec.headers[0]!['x-provider-key']).toBe('sk-own');
    expect(rec.headers[0]!['x-provider']).toBe('anthropic');
    expect(screen.getByTestId('allowance-line').getAttribute('data-used')).toBe('0');
  });
});

describe('not configured', () => {
  it('says so with the next step and pauses the conversation until an own key is added', async () => {
    const { store } = renderPanel([], { assistant: { available: false, dailyAllowance: 40 } });
    expect(screen.getByTestId('assistant-unavailable').textContent).toContain(UNAVAILABLE_MESSAGE);
    expect(within(screen.getByTestId('assistant-unavailable')).getByText('Add your own key')).toBeTruthy();
    expect((screen.getByTestId('composer-input') as HTMLTextAreaElement).disabled).toBe(true);
    expect((screen.getAllByTestId('welcome-chip')[0] as HTMLButtonElement).disabled).toBe(true);
    store.replace({ ...(store.getState() as StateWithAssistant), settings: { providerKey: 'sk-own', provider: 'anthropic' } } as never);
    await waitFor(() => expect(screen.queryByTestId('assistant-unavailable')).toBeNull());
    expect((screen.getByTestId('composer-input') as HTMLTextAreaElement).disabled).toBe(false);
  });

  it('a 503 from the proxy shows the same state', async () => {
    renderPanel([{ status: 503, body: { error: 'not-configured' } }], { assistant: null, config: null });
    await sendMessage('hello');
    expect(screen.getByTestId('assistant-unavailable').textContent).toContain(UNAVAILABLE_MESSAGE);
  });
});

describe('a spent provider account or a refused key (Decision 54)', () => {
  it('the deployment account at its limit says when it returns, offers an own key, and shows no Retry', async () => {
    const { store } = renderPanel([{ status: 503, body: { error: 'provider-limit', ownKey: false, until: '2026-12-01T00:00:00.000Z' } }], { assistant: null, config: null });
    await sendMessage('hello');
    const banner = screen.getByTestId('assistant-unavailable');
    expect(banner.textContent).toContain("This deployment's model provider account has reached its usage limit. It comes back on December 1, 2026.");
    expect(within(banner).getByText('Add your own key')).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
    expect(banner.textContent).not.toMatch(/try again/i);
    expect((screen.getByTestId('composer-input') as HTMLTextAreaElement).disabled).toBe(true);
    // adding a key is the way out, so it lifts the block at once
    store.replace({ ...(store.getState() as StateWithAssistant), settings: { providerKey: 'sk-own', provider: 'anthropic' } } as never);
    await waitFor(() => expect(screen.queryByTestId('assistant-unavailable')).toBeNull());
    expect((screen.getByTestId('composer-input') as HTMLTextAreaElement).disabled).toBe(false);
  });

  it('the household key refused points at Settings, and changing the key lifts the block', async () => {
    const { store } = renderPanel([{ status: 503, body: { error: 'provider-key', ownKey: true } }], { assistant: null, config: null });
    store.replace({ ...(store.getState() as StateWithAssistant), settings: { providerKey: 'sk-bad', provider: 'anthropic' } } as never);
    await sendMessage('hello');
    const banner = screen.getByTestId('assistant-unavailable');
    expect(banner.textContent).toContain('Your model provider refused your key.');
    expect(within(banner).getByText('Open Settings')).toBeTruthy();
    store.replace({ ...(store.getState() as StateWithAssistant), settings: { providerKey: 'sk-good', provider: 'anthropic' } } as never);
    await waitFor(() => expect(screen.queryByTestId('assistant-unavailable')).toBeNull());
  });

  it('each case has its own sentence, and a missing date is left out rather than guessed', () => {
    expect(unavailableMessage({ kind: 'unavailable', reason: 'provider-limit', ownKey: true })).toBe('Your model provider account has reached its usage limit. Raise the limit with your provider, or remove your key in Settings to use this deployment\'s assistant.');
    expect(unavailableMessage({ kind: 'unavailable', reason: 'provider-limit', ownKey: false })).toBe("This deployment's model provider account has reached its usage limit. The forms and the engine keep working; add your own key in Settings to continue the conversation.");
    expect(unavailableMessage({ kind: 'unavailable', reason: 'provider-key', ownKey: false })).toBe("This deployment's model provider key was refused. The forms and the engine keep working; add your own key in Settings to continue the conversation.");
    expect(unavailableMessage({ kind: 'unavailable', reason: 'not-configured' })).toBe(UNAVAILABLE_MESSAGE);
    expect(unavailableMessage(null)).toBe(UNAVAILABLE_MESSAGE);
  });
});

describe('interview form', () => {
  it('renders the questions as buttons, submits the answers on the strong tier, and proposes the health profile as a page card', async () => {
    const answered = { message: { role: 'assistant' as const, content: [{ type: 'text', text: 'The estimator puts this in the managed band.' }] }, stopReason: 'end' as const, usage: { inputTokens: 1, outputTokens: 1 }, model: 'strong-fixture' };
    const { store, rec } = renderPanel([recorded('handoff', 'small'), recorded('interview', 'start'), recorded('interview', 'started'), answered]);
    await sendMessage('What will our healthcare cost?');
    const form = screen.getByTestId('interview-form');
    expect(form.getAttribute('data-estimator')).toBe('healthcare-utilisation');
    const q = (id: string) => within(form).getByText((_, el) => el?.getAttribute('data-question') === id, { selector: '[data-question]' });
    fireEvent.click(within(q('conditions')).getByText('Type 2 diabetes'));
    fireEvent.click(within(q('familyHistory')).getByText('None'));
    fireEvent.click(within(q('medications')).getByText('1 to 2'));
    fireEvent.click(within(q('careFrequency')).getByText('Every few months'));
    fireEvent.click(within(form).getByText('Send answers'));
    await settled();
    const last = rec.requests[rec.requests.length - 1]!;
    expect(last.tier).toBe('strong');
    expect(JSON.stringify(last.messages)).toContain('type-2-diabetes');
    const card = store.getState().pendingCards.find((c) => c.source.kind === 'estimator')!;
    expect(card.changes[0]!.path).toBe('household.people[0].healthProfile');
    expect(card.changes[0]!.new).toMatchObject({ conditions: ['type-2-diabetes'], smoker: false, careFrequency: 'quarterly' });
    expect(store.getState().plans['plan-a']!.household.people[0]!.healthProfile).toBeUndefined();
    // the form is gone and the answers note replaces the raw text
    expect(screen.queryByTestId('interview-form')).toBeNull();
    expect(screen.getAllByTestId('message').some((m) => m.textContent?.includes('answered the interview questions'))).toBe(true);
    // the estimator card says who proposed it
    expect(within(screen.getByTestId('fact-card')).getByTestId('card-proposer').textContent).toBe('Proposed by the estimator');
  });

  it('a question that depends on another appears only when the answer matches', () => {
    render(h(InterviewForm, { prompt: { estimatorId: 'travel', title: 'Trip', questions: [{ id: 'recurrence', text: 'How often?', kind: 'single', options: [{ id: 'once', label: 'Once' }, { id: 'everyNYears', label: 'Every few years' }] }, { id: 'everyN', text: 'Every how many years?', kind: 'number', dependsOn: { questionId: 'recurrence', equals: 'everyNYears' } }] }, disabled: false, onSubmit: () => {}, onCancel: () => {} }));
    expect(screen.queryByLabelText('Every how many years?')).toBeNull();
    fireEvent.click(screen.getByText('Every few years'));
    expect(screen.getByLabelText('Every how many years?')).toBeTruthy();
  });
});

describe('criterion 22a: dual dollars in a reply', () => {
  it('renders a money token as both figures, today first', () => {
    render(h(AssistantText, { text: 'Net worth at longevity comes to {{money:16600000,54000000,2069}} under the expected band.' }));
    const money = screen.getByTestId('money');
    expect(money.textContent).toBe("about $16.6M in today's dollars ($54M in 2069 dollars)");
    expect(money.getAttribute('data-today')).toBe('16600000');
    expect(money.getAttribute('data-future-year')).toBe('2069');
  });
});

describe('stillMissingLine', () => {
  it('names up to three steps, counts the rest, and says so when nothing is missing', () => {
    expect(stillMissingLine(['A', 'B'])).toBe('Still missing: A; B.');
    expect(stillMissingLine(['A', 'B', 'C', 'D', 'E'])).toBe('Still missing: A; B; C, and 2 more.');
    expect(stillMissingLine([])).toBe('The plan has what the guide asks for. Ask me anything, or try a what-if.');
  });
});

describe('copy buttons (issue 73)', () => {
  const icon = (button: HTMLElement) => button.querySelector('svg')?.getAttribute('data-icon') ?? null;
  const clip = (impl: (t: string) => Promise<void>) => {
    const writeText = vi.fn(impl);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    return writeText;
  };
  it('Copy conversation copies the transcript and says Copied', async () => {
    renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    await sendMessage("We're 56 and 54");
    const writeText = clip(async () => {});
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(screen.getByTestId('copy-conversation'));
      const button = screen.getByTestId('copy-conversation');
      await waitFor(() => expect(button.textContent).toBe('Copied'));
      expect(button.getAttribute('data-status')).toBe('copied');
      expect(icon(button)).toBe('check');
      expect(writeText.mock.calls[0]![0]).toMatch(/^You: We're 56 and 54\n\nAssistant: /);
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(button.textContent).toBe('');
      expect(icon(button)).toBe('copy');
    } finally {
      vi.useRealTimers();
    }
  });
  it('at rest every copy button is an icon named by its word, with no visible word (issue 108)', async () => {
    renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    await sendMessage("We're 56 and 54");
    const header = screen.getByRole('button', { name: 'Copy conversation' });
    const perMessage = screen.getAllByRole('button', { name: 'Copy' });
    expect(perMessage.length).toBe(screen.getAllByTestId('copy-message').length);
    expect(perMessage.length).toBeGreaterThanOrEqual(2);
    for (const [button, name] of [[header, 'Copy conversation'], ...perMessage.map((b) => [b, 'Copy'] as const)] as const) {
      expect(button.querySelector('svg')).not.toBeNull();
      expect(icon(button)).toBe('copy');
      expect(button.getAttribute('title')).toBe(name);
      expect(button.textContent).toBe('');
    }
  });
  it('a browser with no clipboard says Copy failed (issue 108)', async () => {
    renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    await sendMessage("We're 56 and 54");
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    fireEvent.click(screen.getByTestId('copy-conversation'));
    await waitFor(() => expect(screen.getByTestId('copy-conversation').textContent).toBe('Copy failed'));
    expect(icon(screen.getByTestId('copy-conversation'))).toBe('copy');
    // a screen reader hears the result: the button's name follows it and a status region announces it (review of PR #113)
    expect(screen.getByTestId('copy-conversation').getAttribute('aria-label')).toBe('Copy failed');
    expect(screen.getByTestId('copy-conversation-status').textContent).toBe('Copy failed');
    expect(screen.getByTestId('copy-conversation-status').getAttribute('role')).toBe('status');
  });
  it('a message copy button copies that message alone', async () => {
    renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    await sendMessage("We're 56 and 54");
    const writeText = clip(async () => {});
    const user = screen.getAllByTestId('message').find((m) => m.getAttribute('data-role') === 'user')!;
    fireEvent.click(within(user).getByTestId('copy-message'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("We're 56 and 54"));
  });
  it('a refused clipboard says Copy failed', async () => {
    renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    await sendMessage("We're 56 and 54");
    clip(async () => {
      throw new Error('denied');
    });
    fireEvent.click(screen.getByTestId('copy-conversation'));
    await waitFor(() => expect(screen.getByTestId('copy-conversation').textContent).toBe('Copy failed'));
    expect(icon(screen.getByTestId('copy-conversation'))).toBe('copy');
  });
  it('a settled note and the opening each have a copy button (review round 1)', async () => {
    renderPanel([recorded('cards', 'extraction'), recorded('cards', 'extractionDone')]);
    const writeText = clip(async () => {});
    fireEvent.click(within(screen.getByTestId('assistant-opening').closest('article')!).getByTestId('copy-message'));
    await waitFor(() => expect(writeText.mock.calls[0]![0]).toMatch(/^Here is how this works:/));
    fireEvent.click(screen.getByTestId('copy-conversation'));
    await waitFor(() => expect(writeText.mock.calls[1]![0]).toMatch(/^Assistant: Here is how this works:/));
    await sendMessage("We're 56 and 54");
    for (const card of screen.getAllByTestId('fact-card')) fireEvent.click(within(card).getByText('Accept'));
    await waitFor(() => expect(notes().length).toBeGreaterThan(0));
    const note = notes()[0]!;
    const button = (note.querySelector('[data-testid="copy-message"]') ?? note.nextElementSibling) as HTMLElement;
    expect(button.getAttribute('data-testid')).toBe('copy-message');
  });
});

