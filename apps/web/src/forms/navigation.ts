// Where the forms should look next. Two callers: the conversation panel after a card is accepted (openPath) and the
// topic switch, which reopens whatever a card changed in the last minute. No URL, no router: one module-level target
// that the forms subscribe to with useSyncExternalStore.

import { useSyncExternalStore } from 'react';
import { parsePath } from '../state/paths.js';
import { topicForPath, type TopicId } from '../state/topics.js';
import type { FactCard } from '../state/types.js';

export interface OpenTarget {
  /** Dotted plan path, e.g. "accounts[1].balance" or "household.people[0]". */
  path: string;
  /** Epoch milliseconds when the target was set; the highlight fades 2 s later. */
  at: number;
  /**
   * Set by a coverage Open on a missing list and the empty dashboard's "Add a person" (issue 200): the list that takes
   * the target adds one item, as its own Add button would, and opens its form.
   */
  add?: true;
  /** The row the target names was just added by an Open elsewhere: focus its first field, centred (issue 200). */
  focus?: true;
}

/** How long a committed card keeps pointing the forms at its entity after a topic opens. */
export const RECENT_CARD_WINDOW_MS = 60_000;
export const HIGHLIGHT_MS = 2_000;

let target: OpenTarget | null = null;
const listeners = new Set<() => void>();
let selectTopic: ((topic: TopicId) => void) | null = null;

/** The workspace registers how a topic is selected; the forms do not own that state. */
export function registerTopicSelector(fn: ((topic: TopicId) => void) | null): void {
  selectTopic = fn;
}

function setTarget(next: OpenTarget | null): void {
  target = next;
  for (const l of listeners) l();
}

/**
 * Select the topic that owns `path`, open the entity it names and highlight it. The conversation panel calls this
 * after Accept; the row scrolls into view and glows for 2 s.
 */
export function openPath(path: string, now: number = Date.now()): void {
  const topic = topicForPath(path);
  if (topic && selectTopic) selectTopic(topic);
  setTarget({ path, at: now });
}

/**
 * Like openPath, for a whole list the household has nothing in yet: the first list on screen for that collection adds
 * one item and opens its form with the first field focused (issue 200). A path that names no list behaves as openPath.
 */
export function openToAdd(path: string, now: number = Date.now()): void {
  const topic = topicForPath(path);
  if (topic && selectTopic) selectTopic(topic);
  setTarget({ path, at: now, add: true });
}

let addTaken: OpenTarget | null = null;

/**
 * True the first time a list asks for an add target, false after: one click adds one item, whatever re-renders,
 * development double effects or remounts follow.
 */
export function takeAddTarget(t: OpenTarget): boolean {
  if (addTaken === t) return false;
  addTaken = t;
  return true;
}

/** Point the forms at a path without changing the topic (the topic switch uses this for recent cards). */
export function highlightPath(path: string, now: number = Date.now(), focus = false): void {
  setTarget(focus ? { path, at: now, focus: true } : { path, at: now });
}

export function clearTarget(): void {
  setTarget(null);
}

export function currentTarget(): OpenTarget | null {
  return target;
}

export function subscribeTarget(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOpenTarget(): OpenTarget | null {
  return useSyncExternalStore(subscribeTarget, currentTarget, currentTarget);
}

/**
 * The index of the entity in `collection` that `path` points into, or null when the path is elsewhere.
 * entityIndexForPath("accounts", "accounts[2].balance") is 2; ("household.people", "household.people[1]") is 1.
 */
export function entityIndexForPath(collection: string, path: string): number | null {
  const want = parsePath(collection);
  const have = parsePath(path);
  if (have.length < want.length + 1) return null;
  for (let i = 0; i < want.length; i++) if (have[i] !== want[i]) return null;
  const index = have[want.length];
  return typeof index === 'number' ? index : null;
}

/**
 * True when `path` names the collection itself rather than an item in it: a coverage fact for a missing list points
 * at "goals" or "household.people" (issue 189), where entityIndexForPath finds no index.
 */
export function namesCollection(collection: string, path: string): boolean {
  if (!collection) return false;
  const want = parsePath(collection);
  const have = parsePath(path);
  return have.length === want.length && want.every((p, i) => have[i] === p);
}

/** True while a target is new enough to act on; a list mounted long after an Open must not take focus. */
export function isFresh(t: OpenTarget, now: number = Date.now()): boolean {
  return now - t.at <= HIGHLIGHT_MS;
}

let listClaim: { target: OpenTarget; owner: object } | null = null;

/**
 * The first list to ask for a whole-list target takes it; every other list for the same collection lets it pass, so
 * focus lands once. The same owner asking again (an effect re-run) keeps its claim.
 */
export function claimListTarget(t: OpenTarget, owner: object): boolean {
  if (listClaim && listClaim.target === t) return listClaim.owner === owner;
  listClaim = { target: t, owner };
  return true;
}

/** True when `path` is `fieldPath` itself or something beneath it ("birth" covers "birth.year"). */
export function pathTouches(fieldPath: string, path: string): boolean {
  return path === fieldPath || path.startsWith(`${fieldPath}.`) || path.startsWith(`${fieldPath}[`);
}

/**
 * The newest committed card that touched `topic` within the last minute, as the path to open. Lets a topic opened
 * right after a conversation card land on the row the card changed.
 */
export function recentCardTarget(history: readonly FactCard[], planId: string, topic: TopicId, now: number): string | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const card = history[i]!;
    if (card.planId !== planId || card.status !== 'committed' || !card.settledOn) continue;
    const settled = Date.parse(card.settledOn);
    if (!Number.isFinite(settled) || now - settled > RECENT_CARD_WINDOW_MS) continue;
    const change = card.changes.find((c) => topicForPath(c.path) === topic);
    if (change) return change.path;
  }
  return null;
}
