// Issue 72: a household that ends its opening with a question gets that question answered after it accepts the cards,
// from the projection, before the next open question is asked.
import { describe, expect, it } from 'vitest';
import type { StoredMessage } from '../src/assistant/conversation.js';
import type { FactCard } from '../src/state/types.js';
import { acceptedEvent, openHouseholdQuestion } from '../src/conversation/ConversationPanel.js';
import { tierBlock } from '../src/assistant/prompt.js';

const msg = (over: Partial<StoredMessage>): StoredMessage => ({ id: 'm', kind: 'chat', at: '2026-11-22T00:00:00Z', role: 'user', content: [], ...over }) as StoredMessage;
const said = (text: string) => msg({ role: 'user', content: [{ type: 'text', text }] });
const ran = (name: string) => msg({ role: 'assistant', kind: 'tool', content: [{ type: 'tool_use', id: 't', name, input: {} }] });
const card = { title: 'Ages 56 and 54', changes: [{ path: 'household.people[0].birth' }] } as unknown as FactCard;

describe('the household question is answered after Accept (issue 72)', () => {
  it('quotes the unanswered question and asks for projection.run before the next question', () => {
    const q = openHouseholdQuestion([said('Here are our numbers. Can we retire next year?'), msg({ role: 'assistant', content: [{ type: 'text', text: 'Accept the cards first.' }] })]);
    expect(q).toBe('Can we retire next year?');
    const e = acceptedEvent([card], q);
    expect(e).toContain('"Can we retire next year?"');
    expect(e).toContain('projection.run');
    expect(e.indexOf('projection.run')).toBeLessThan(e.indexOf('next open question'));
  });
  it('a question a later projection answered is not quoted again', () => {
    const q = openHouseholdQuestion([said('Can we retire next year?'), ran('projection.run'), said('Also, we have a condo.')]);
    expect(q).toBeNull();
    expect(acceptedEvent([card], q)).not.toContain('projection.run');
  });
  it('with no question, the event is as before', () => {
    const q = openHouseholdQuestion([said('We have $500K in savings.')]);
    expect(q).toBeNull();
    expect(acceptedEvent([card], q)).toMatch(/Say in one line what changed, raise the conversion window if the rules call for it, then ask the next open question\.$/);
  });
  it('a question earlier than a plain statement still counts; events are not household questions', () => {
    const q = openHouseholdQuestion([said('Can we retire at 60?'), said('Our home is worth $1M.'), msg({ kind: 'event', role: 'user', content: [{ type: 'text', text: 'What now?' }] })]);
    expect(q).toBe('Can we retire at 60?');
  });
  it('the strong tier answers an earlier question before asking the next one', () => {
    expect(tierBlock('strong')).toMatch(/asked a question earlier that no projection has answered, run projection\.run and answer that question first/);
  });
  it('keeps a decimal amount in the question whole (review round 1)', () => {
    expect(openHouseholdQuestion([said('Our savings are 2.1M. Can we retire with $1.5 million?')])).toBe('Can we retire with $1.5 million?');
  });
});

