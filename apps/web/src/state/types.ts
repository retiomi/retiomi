// The web app's store: every plan, the pending and committed fact cards, memory and open questions.
// The whole StoreState is the Vault's plaintext, wrapped as StoredHousehold.

import type { Id, Plan } from '@planner/engine';

export type CardSourceKind = 'form' | 'assistant' | 'estimator' | 'lever';

export interface FactChange {
  /** Dotted path into the plan, e.g. "accounts[1].balance". `new` undefined removes the slot. */
  path: string;
  label: string;
  old: unknown;
  new: unknown;
  /** The id of the list entry this change writes into, recorded when it was proposed, so Accept writes into that entry
   *  wherever it now sits and refuses when it is gone (Decision 96). Absent on a whole new entry and on older cards. */
  entryId?: string;
  /** For a change into a list whose entries have no id (coverage segments), the whole outermost list as it was when
   *  the change was proposed; Accept applies the card only while the list is unchanged (Decision 96). */
  listBefore?: unknown[];
}

export interface FactCard {
  id: Id;
  planId: Id;
  title: string;
  changes: FactChange[];
  source: { kind: CardSourceKind; quote?: string };
  impact: 'low' | 'high';
  status: 'pending' | 'committed' | 'rejected';
  createdOn: string;
  settledOn?: string;
}

export type ProposeInput = Omit<FactCard, 'id' | 'status' | 'createdOn' | 'settledOn'>;

export interface MemoryEntry {
  id: Id;
  kind: 'decision' | 'preference' | 'fact';
  text: string;
  madeOn: string;
  planId?: Id;
  /** Set when the entry was turned into a plan Decision (Decision 38). */
  decisionId?: Id;
}

export interface OpenQuestion {
  id: Id;
  planId: Id;
  /** Dotted path of the input the question is about. */
  input: string;
  label: string;
  /** The question, phrased with the current default so "yes" is a valid answer. */
  text: string;
  currentValue: string;
  effect: number;
  answered: boolean;
}

export interface StoreState {
  plans: Record<Id, Plan>;
  activePlanId: Id;
  baselineId: Id;
  /** Plans shown side by side in the comparison view. */
  comparisonIds: Id[];
  pendingCards: FactCard[];
  /** Committed and rejected cards, oldest first. The record criterion 19 asks for. */
  history: FactCard[];
  memory: MemoryEntry[];
  openQuestions: OpenQuestion[];
  /** Commits since the last export; the backup nag fires at 5. */
  commitsSinceExport: number;
  lastExportOn: string | null;
  /** Per-household setting (D1): auto-accept low-impact assistant cards. Default off. */
  autoAcceptLowImpact: boolean;
  /** Assistant transcript and settings (own provider key), owned by src/assistant/conversation.ts. Both ride inside the encrypted vault. */
  conversation?: import('../assistant/conversation.js').ConversationState;
  settings?: import('../assistant/conversation.js').AssistantSettings;
}

export interface StoredHousehold {
  version: 2;
  state: StoreState;
}

export const BACKUP_NAG_AFTER_COMMITS = 5;
