// The transcript lives in the store's plaintext (so it is encrypted at rest with the rest of the household) under
// a `conversation` key the store does not know about: StoreState is owned by state/types.ts, so this module reads
// and writes the key through store.replace and a widened type. Messages carry page-side metadata the wire never
// sees (ids, event markers, card ids).

import type { PlanStore } from '../state/store.js';
import type { StoreState } from '../state/types.js';
import type { Part, WireMessage } from './types.js';

export type MessageKind =
  | 'chat' // typed by the household, or the assistant's reply
  | 'event' // a page-generated note the model sees as user text ("the household accepted ...")
  | 'interview-answers' // the answers a form collected
  | 'tool' // tool_use / tool_result exchanges
  | 'note'; // a page-side line ("Accepted: ..."); shown in the transcript, never sent to the model

export interface Note {
  kind: 'accepted' | 'rejected' | 'kept';
  /** Card titles, or the phrase for a kept default. */
  titles: string[];
  /** After Accept all: how many cards it left pending, waiting or unable to be accepted (Decision 96). */
  waiting?: number;
}

/** The open question an assistant reply asked, in the page's own words, so the panel can offer the default as a button. */
export interface AskedQuestion {
  id: string;
  input: string;
  label: string;
  currentValue: string;
}

export interface StoredMessage extends WireMessage {
  id: string;
  kind: MessageKind;
  at: string;
  /** Cards this assistant message proposed, for inline rendering. */
  cardIds?: string[];
  /** Only on kind "note". */
  note?: Note;
  /** The open question this assistant reply asked, when its text matched one. */
  question?: AskedQuestion;
  /** A pasted statement read by rules on this device: the text stays here for the household; toWire sends a stand-in. */
  statement?: { lines: number };
  /** This assistant reply was produced by rules on this device, not by the model. */
  rules?: true;
}

export interface ConversationState {
  messages: StoredMessage[];
  /** The model's own running summary of what was dropped from the transcript (conversation.summarise). */
  summary: string | null;
  /** Count of messages dropped by trimming, so the prompt can say the transcript is partial. */
  dropped: number;
}

export interface AssistantSettings {
  providerKey?: string;
  provider?: string;
  /** The provider and model the household agreed to send statement PDFs to (Decision 93). A different one asks again. */
  statementConsent?: { provider: string; model: string };
}

/** The store's state plus the two keys this module owns. Both ride inside the encrypted vault. */
export type StateWithAssistant = StoreState & { conversation?: ConversationState; settings?: AssistantSettings };

export const MAX_MESSAGES = 40;

export function emptyConversation(): ConversationState {
  return { messages: [], summary: null, dropped: 0 };
}

export function readConversation(store: PlanStore): ConversationState {
  const s = store.getState() as StateWithAssistant;
  return s.conversation ?? emptyConversation();
}

export function writeConversation(store: PlanStore, conversation: ConversationState): void {
  const s = store.getState() as StateWithAssistant;
  store.replace({ ...s, conversation } as StoreState);
}

/** Appends a page-side note to the transcript. It renders as one muted line and never goes on the wire. */
export function appendNote(store: PlanStore, input: { id: string; at: string; note: Note }): void {
  const c = readConversation(store);
  const message: StoredMessage = { id: input.id, role: 'assistant', kind: 'note', at: input.at, content: [{ type: 'text', text: noteText(input.note) }], note: input.note };
  writeConversation(store, { ...c, messages: [...c.messages, message] });
}

/** "Accepted: Mortgage balance $400,000", or "Accepted 5 cards" when more than three were settled at once. */
export function noteText(note: Note): string {
  const verb = note.kind === 'accepted' ? 'Accepted' : note.kind === 'rejected' ? 'Rejected' : 'Kept the default';
  if (note.waiting) return `Accepted ${note.titles.length}; ${note.waiting} still waiting`;
  if (note.titles.length > 3) return `${verb} ${note.titles.length} cards`;
  return note.titles.map((t) => `${verb}: ${t}`).join('\n');
}

export function readSettings(store: PlanStore): AssistantSettings {
  return (store.getState() as StateWithAssistant).settings ?? {};
}

export function writeSettings(store: PlanStore, settings: AssistantSettings): void {
  const s = store.getState() as StateWithAssistant;
  store.replace({ ...s, settings } as StoreState);
}

function isToolResultMessage(m: WireMessage): boolean {
  return m.content.some((p) => p.type === 'tool_result');
}

/**
 * Keeps the last MAX_MESSAGES messages, never cutting between a tool_use and its tool_result: the first kept
 * message is always a plain user message. Dropped messages are counted; the model may summarise them.
 */
export function trimTranscript(c: ConversationState, max = MAX_MESSAGES): ConversationState {
  if (c.messages.length <= max) return c;
  let start = c.messages.length - max;
  while (start < c.messages.length) {
    const m = c.messages[start]!;
    if (m.role === 'user' && !isToolResultMessage(m)) break;
    start += 1;
  }
  return { ...c, messages: c.messages.slice(start), dropped: c.dropped + start };
}

export function textOf(m: WireMessage): string {
  return m.content
    .filter((p): p is Extract<Part, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
}
