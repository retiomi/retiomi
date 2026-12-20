// Issue 73: a message, or the whole conversation, copies as plain text.
import { describe, expect, it } from 'vitest';
import type { StoredMessage } from '../src/assistant/conversation.js';
import { conversationText, messageText, noteText } from '../src/conversation/ConversationPanel.js';
import { splitMoneyTokens } from '../src/assistant/money.js';

const msg = (over: Partial<StoredMessage>): StoredMessage => ({ id: 'm', kind: 'chat', at: '2026-11-22T00:00:00Z', role: 'user', content: [], ...over }) as StoredMessage;

describe('copying the conversation (issue 73)', () => {
  const you = msg({ id: 'a', role: 'user', content: [{ type: 'text', text: 'Can we retire?' }] });
  const them = msg({ id: 'b', role: 'assistant', content: [{ type: 'text', text: 'Accept the cards first.' }] });
  it('copies every shown message in order, labelled, with a blank line between', () => {
    expect(conversationText([you, them])).toBe('You: Can we retire?\n\nAssistant: Accept the cards first.');
  });
  it('a message copies alone, unlabelled', () => {
    expect(messageText(them)).toBe('Accept the cards first.');
  });
  it('a settled-card note copies as it shows, and the model-only accept event is left out', () => {
    const note = msg({ id: 'n', kind: 'note', role: 'assistant', note: { kind: 'accepted', titles: ['Ages 56 and 54'] } as NonNullable<StoredMessage['note']> });
    const event = msg({ id: 'e', kind: 'event', role: 'user', content: [{ type: 'text', text: 'The household accepted the card "x".' }] });
    expect(conversationText([you, note, event, them])).toBe('You: Can we retire?\n\nAccepted: Ages 56 and 54\n\nAssistant: Accept the cards first.');
  });
  it('money figures copy as the panel shows them, never as the raw token (review round 1)', () => {
    const text = 'Net worth: {{money:16600000,54000000,2069}}';
    const out = messageText(msg({ role: 'assistant', content: [{ type: 'text', text }] }))!;
    expect(out).not.toContain('{{money');
    expect(out).toBe(splitMoneyTokens(text).map((x) => x.text).join(''));
  });
  it('a note copies worded as it shows: grouped past three, with its waiting count (review round 1)', () => {
    expect(noteText({ kind: 'accepted', titles: ['a', 'b', 'c', 'd', 'e'] } as never)).toBe('Accepted 5 cards\n- a\n- b\n- c\n- d\n- e');
    expect(noteText({ kind: 'accepted', titles: [], waiting: 2 } as never)).toBe('Accepted 0; 2 still waiting');
  });
  it('the opening leads the copied conversation before any chat (review round 1)', () => {
    expect(conversationText([], 'Here is how this works:')).toBe('Assistant: Here is how this works:');
  });
});

