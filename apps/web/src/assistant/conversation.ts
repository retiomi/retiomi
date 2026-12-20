// The transcript lives in the store's plaintext (so it is encrypted at rest with the rest of the household) under
// a `conversation` key the store does not know about: StoreState is owned by state/types.ts, so this module reads
// and writes the key through store.replace and a widened type. Messages carry page-side metadata the wire never
// sees (ids, event markers, card ids, the redaction flag).

import type { PlanStore } from '../state/store.js';
import type { StoreState } from '../state/types.js';
import type { Part, WireMessage } from './types.js';

export type MessageKind =
  | 'chat' // typed by the household, or the assistant's reply
  | 'event' // a page-generated note the model sees as user text ("the household accepted ...")
  | 'interview-answers' // the answers a form collected; redacted after the interview turn (criterion 8)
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
  /** Set once a health interview payload has been scrubbed from this message. */
  redacted?: boolean;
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

const REDACTED_INPUT = { note: 'health interview answers removed after the interview turn (criterion 8)' };
const REDACTED_TEXT = 'Health interview answers were given here and are kept private; the estimate they produced is in the plan.';

/** Scrubs a health interview from the transcript once its turn is over: the answers, the tool input, the result. */
export function redactHealthInterview(c: ConversationState, estimatorId: string): ConversationState {
  const sensitiveToolIds = new Set<string>();
  const messages = c.messages.map((m) => {
    let touched = false;
    const content: Part[] = m.content.map((p) => {
      if (p.type === 'tool_use' && (p.name === 'interview.answer' || p.name === 'estimate.run') && p.input['estimatorId'] === estimatorId) {
        sensitiveToolIds.add(p.id);
        touched = true;
        return { type: 'tool_use', id: p.id, name: p.name, input: { estimatorId, answers: REDACTED_INPUT } };
      }
      return p;
    });
    if (m.kind === 'interview-answers' && !m.redacted) {
      touched = true;
      return { ...m, content: [{ type: 'text', text: REDACTED_TEXT }] as Part[], redacted: true };
    }
    return touched ? { ...m, content, redacted: true } : m;
  });
  // the results that answered those tool calls carry the band and basis, not the profile; keep them but drop the
  // echoed answers block they may contain
  const final = messages.map((m) => {
    if (m.role !== 'user') return m;
    let touched = false;
    const content: Part[] = m.content.map((p) => {
      if (p.type === 'tool_result' && sensitiveToolIds.has(p.toolUseId)) {
        touched = true;
        return { ...p, content: stripAnswers(p.content) };
      }
      return p;
    });
    return touched ? { ...m, content, redacted: true } : m;
  });
  return { ...c, messages: final };
}

/** Keys of a health estimate that carry or echo the profile; the band and the figures stay. */
const HEALTH_KEYS = new Set(['answers', 'healthProfile', 'reasons', 'familyHistory', 'conditions']);

export function scrubHealth<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => scrubHealth(v)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (HEALTH_KEYS.has(k)) continue;
      out[k] = scrubHealth(v);
    }
    return out as T;
  }
  return value;
}

function stripAnswers(content: string): string {
  try {
    const v: unknown = JSON.parse(content);
    if (v && typeof v === 'object') return JSON.stringify(scrubHealth(v));
  } catch {
    // not JSON: fall through
  }
  return content;
}

export function textOf(m: WireMessage): string {
  return m.content
    .filter((p): p is Extract<Part, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
}
