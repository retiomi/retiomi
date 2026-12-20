// The plan store. Every write to a plan is a fact card: propose -> commit (or reject). Forms propose and commit in
// one step because they are the household's own hand, but they produce the same record (criterion 19).
// External store shape (subscribe/getState) so React reads it through useSyncExternalStore.

import type { Decision, DecisionKind, Id, Plan, Sensitivity } from '@planner/engine';
import { COUNTRY_MODULES, isFillToBracketTransfer, storedModuleProblems, type Transfer } from '@planner/engine';
import { formatPath, getAtPath, parsePath, setAtPath, type PathToken } from './paths.js';
import { repairPlan } from './repair.js';
import { directBlockers } from './card-dependencies.js';
import { cardProblem, type CheckContext } from './plan-checks.js';
import type { FactCard, FactChange, MemoryEntry, OpenQuestion, ProposeInput, StoreState, StoredHousehold } from './types.js';
import { deepClone } from './clone.js';
import { randomId } from './ids.js';

export interface StoreOptions {
  now?: () => string;
  newId?: () => string;
  /** The packs' resolver and the first year, for the marketplace check at Accept, read at each Accept (the packs load
   *  after the store can exist); without them that check is skipped. */
  checks?: () => CheckContext | undefined;
}

export interface DecisionInput {
  planId: Id;
  kind: DecisionKind;
  statement: string;
  rationale?: string;
  affects?: { entity: string; id: Id }[];
  leverId?: string;
  source: FactCard['source'];
}

export interface PlanStore {
  getState(): StoreState;
  subscribe(listener: () => void): () => void;
  /** Replaces the whole state (unlock, import). */
  replace(state: StoreState): void;

  propose(input: ProposeInput): Id;
  commit(cardId: Id): void;
  /** True while `cardId` is the plan's latest commit in this session and nothing has changed the plan since. */
  canUndo(cardId: Id): boolean;
  /** Restore the plan as it was before `cardId` committed. Session-only; recorded as its own card. */
  undo(cardId: Id): Id;
  reject(cardId: Id): void;
  /** Propose and commit in one step: a form edit. Returns the committed card's id. */
  edit(planId: Id, title: string, changes: FactChange[], source?: FactCard['source'], impact?: FactCard['impact']): Id;
  /** Build a change from the plan's current value at `path`. */
  changeFor(planId: Id, path: string, label: string, next: unknown): FactChange;

  forkScenario(fromId: Id, name: string): Id;
  /** Adds a copy of `source` (a contract household, Decision 71) as a new scenario standing on its own. Touches no other plan. */
  addScenario(source: Plan, name: string): Id;
  /** Replaces a plan's contents with `next` through one card whose changes are the top-level keys that differ. */
  replacePlan(planId: Id, next: Plan, title: string, source: FactCard['source']): Id;
  setActivePlan(id: Id): void;
  setComparison(ids: Id[]): void;
  renamePlan(id: Id, name: string): void;

  recordDecision(input: DecisionInput): { decisionId: Id; cardId: Id };
  updateDecision(planId: Id, decisionId: Id, patch: Partial<Pick<Decision, 'kind' | 'statement' | 'rationale'>>): Id | null;
  deleteDecision(planId: Id, decisionId: Id): Id | null;
  remember(entry: Omit<MemoryEntry, 'id' | 'madeOn'>): Id;

  setOpenQuestions(planId: Id, sensitivity: Sensitivity[]): void;
  answerQuestion(id: Id): void;
  /** Mark answered the open questions on a plan that these set paths answer, matched as a commit matches them (issue 78). */
  answerSet(planId: Id, set: readonly SetPath[]): void;

  markExported(): void;
  setAutoAcceptLowImpact(on: boolean): void;
}

export function initialState(plan: Plan): StoreState {
  return {
    plans: { [plan.id]: plan },
    activePlanId: plan.id,
    baselineId: plan.id,
    comparisonIds: [plan.id],
    pendingCards: [],
    history: [],
    memory: [],
    openQuestions: [],
    commitsSinceExport: 0,
    lastExportOn: null,
    autoAcceptLowImpact: false,
  };
}

/** The version of the stored household and of the plans in it (Decision 94). Nothing older is read or converted. */
export const STORED_VERSION = 2;

/** A stored household or export file this version cannot read. It is refused and left exactly as it is: nothing is
 *  converted, and only the household's own clear action removes it. */
export class EarlierVersionError extends Error {
  constructor(found: unknown) {
    const which = typeof found === 'number' && found < STORED_VERSION ? 'an earlier version of the planner' : 'a version of the planner this one does not know';
    super(`This plan was made by ${which} and cannot be read by this one. Nothing was changed. To start again, clear the stored plan.`);
    this.name = 'EarlierVersionError';
  }
}

export function toStored(state: StoreState): StoredHousehold {
  return { version: STORED_VERSION, state };
}

/** True when one path is the other or holds it: `household.people[0]` and `household.people[0].longevityAge`. */
export function pathsOverlap(a: string, b: string): boolean {
  // compared as parsed tokens, so every spelling of a path is the same path and people[1] never matches people[10]
  const tokens = (p: string): readonly PathToken[] | null => {
    try {
      return parsePath(p);
    } catch {
      return null;
    }
  };
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta || !tb) return a === b;
  const n = Math.min(ta.length, tb.length);
  for (let i = 0; i < n; i++) if (ta[i] !== tb[i]) return false;
  return true;
}

/**
 * The plan paths a sensitivity input stands for. The engine names its inputs with a wildcard (people[*]), an id in place
 * of an index (realEstate.home.value), a group of budget lines (budget[essential], budget[travel]) or several joined by
 * " + "; a card names indexed paths. Resolving the input against the plan lets the two be compared (review round 2).
 */
export function inputPaths(plan: Plan, input: string): string[] {
  const read = (path: string): unknown => {
    try {
      return path === '' ? plan : getAtPath(plan, path);
    } catch {
      return undefined;
    }
  };
  const out: string[] = [];
  for (const part of input.split(' + ')) {
    let paths = [''];
    for (const seg of part.trim().split('.')) {
      const m = /^([^[\]]+)(?:\[([^\]]+)\])?$/.exec(seg);
      if (!m) return [];
      const key = m[1]!;
      const sel = m[2];
      const next: string[] = [];
      for (const base of paths) {
        const parent = read(base);
        if (sel === undefined && Array.isArray(parent)) {
          const i = parent.findIndex((x) => (x as { id?: unknown } | null)?.id === key);
          if (i >= 0) next.push(`${base}[${i}]`);
          continue;
        }
        const at = base === '' ? key : `${base}.${key}`;
        if (sel === undefined) {
          // a field the engine names one level up from where the plan keeps it (a return mean, which the plan keeps
          // per band) stands for that field in each child: equity.nominalMeanPct is equity.expected.nominalMeanPct and
          // so on (review round 3)
          if (read(at) === undefined && parent !== null && typeof parent === 'object') {
            const kids = Object.keys(parent).filter((k) => read(`${base === '' ? k : `${base}.${k}`}.${key}`) !== undefined);
            if (kids.length > 0) {
              for (const k of kids) next.push(`${base === '' ? k : `${base}.${k}`}.${key}`);
              continue;
            }
          }
          next.push(at);
          continue;
        }
        const list = read(at);
        if (!Array.isArray(list)) continue;
        list.forEach((x, i) => {
          const e = (x ?? {}) as { id?: unknown; category?: unknown; essential?: unknown };
          const hit = sel === '*' || sel === String(i) || e.id === sel || e.category === sel || (sel === 'essential' && e.essential === true) || (sel === 'discretionary' && e.essential !== true);
          if (hit) next.push(`${at}[${i}]`);
        });
      }
      paths = next;
    }
    // an income's yearly amount may be given as a monthly amount (amountBasis "month"): setting either sets the yearly
    // figure the engine reads, so either answers its question (review round 5)
    for (const p of paths) {
      out.push(p);
      if (/^income\[\d+\]\.amountPerYear$/.test(p)) {
        const base = p.slice(0, -'.amountPerYear'.length);
        out.push(`${base}.amountPerMonth`, `${base}.amountBasis`);
      }
    }
  }
  return out;
}

/** A set path: where it was written, and the id of the list entry it wrote into when it had one (Decision 96). */
export type SetPath = { path: string; entryId?: string };

/**
 * Where a set path sits in `plan` now. A change into an entry with an id follows that entry wherever it has moved, and
 * points nowhere once the entry is gone, so a removal or a later reorder never makes it match another entry (review
 * round 3). Any other change keeps its path.
 */
function setPathNow(plan: Plan, c: SetPath): string[] {
  if (!c.entryId) return [c.path];
  let tokens: PathToken[];
  try {
    tokens = parsePath(c.path);
  } catch {
    return [c.path];
  }
  const i = tokens.findIndex((t) => typeof t === 'number');
  if (i < 0) return [c.path];
  const rest = tokens.slice(i + 1).map((t) => (typeof t === 'number' ? `[${t}]` : `.${t}`)).join('');
  const stable = `${formatPath(tokens.slice(0, i))}.${c.entryId}${rest}`;
  return inputPaths(plan, stable).filter((r) => r !== stable);
}

/** Whether a set path is one a question's input stands for, both read against `plan`. */
export function setsInput(plan: Plan, c: SetPath, input: string): boolean {
  const resolved = inputPaths(plan, input);
  const targets = resolved.length > 0 ? resolved : [input];
  return setPathNow(plan, c).some((p) => targets.some((r) => pathsOverlap(p, r)));
}

/**
 * The changes with the id of the list entry each one writes into, read against the plan it is written into, change by
 * change. A form edit or a whole new entry carries no entryId from plan.propose; without one, a removal or an append
 * whose index moved before Accept would be matched by an index that now names another entry (review round 4).
 */
function identified(before: Plan, changes: readonly FactChange[]): FactChange[] {
  let seq = before;
  return changes.map((c) => {
    let out = c;
    if (c.entryId === undefined) {
      try {
        const tokens = parsePath(c.path);
        const i = tokens.findIndex((t) => typeof t === 'number');
        if (i >= 0) {
          const newId = i === tokens.length - 1 && c.new !== null && typeof c.new === 'object' ? (c.new as { id?: unknown }).id : undefined;
          const list = getAtPath(seq, formatPath(tokens.slice(0, i)));
          const item = Array.isArray(list) ? (list[tokens[i] as number] as { id?: unknown } | undefined) : undefined;
          const id = c.old === undefined && typeof newId === 'string' ? newId : item !== null && typeof item === 'object' ? item.id : undefined;
          if (typeof id === 'string' && id !== '') out = { ...c, entryId: id };
        }
      } catch {
        // an unreadable path keeps its index
      }
    }
    try {
      seq = applyChanges(seq, [c]);
    } catch {
      // the card was already applied whole; a change that cannot be replayed alone keeps the plan as it was
    }
    return out;
  });
}

/** The question's wording: only a value nobody has set is "the current default" (issue 64). */
const questionText = (label: string, value: string, theirs: boolean): string =>
  theirs ? `Is ${label.toLowerCase()} still ${value}? Yes keeps it.` : `Is ${label.toLowerCase()} still ${value}? That is the current default; yes keeps it.`;

/** The open questions on `plan` that `set` touch marked answered, worded with the value the household set (review round 1). */
function answeredBy(questions: readonly OpenQuestion[], plan: Plan, set: readonly SetPath[]): OpenQuestion[] {
  return questions.map((q) => {
    if (q.answered || q.planId !== plan.id || !set.some((c) => setsInput(plan, c, q.input))) return q;
    let currentValue = q.currentValue;
    try {
      currentValue = formatValue(getAtPath(plan, q.input));
    } catch {
      // an input the engine names in its own form keeps the value it was listed with
    }
    return { ...q, answered: true, currentValue, text: questionText(q.label, currentValue, true) };
  });
}

/**
 * The paths the household has set on a plan, from its committed history in order. A removal sets nothing. A change into
 * a list whose entries have no id (coverage segments) is kept only until an entry is removed from or added to that list:
 * after that its index may name another entry, so it is evidence for nothing (review round 1).
 */
function setEvidence(cards: readonly FactCard[]): SetPath[] {
  const out: SetPath[] = [];
  for (const card of cards) {
    for (const c of card.changes) {
      let tokens: PathToken[] | null = null;
      try {
        tokens = parsePath(c.path);
      } catch {
        tokens = null;
      }
      // stored in one spelling, so segments.0 and segments[0] are the same entry (review round 2)
      const path = tokens ? formatPath(tokens) : c.path;
      const last = tokens?.[tokens.length - 1];
      if (tokens && typeof last === 'number' && (c.new === undefined || c.old === undefined)) {
        const list = tokens.slice(0, -1);
        for (let i = out.length - 1; i >= 0; i--) {
          const e = out[i]!;
          if (e.entryId !== undefined) continue;
          let et: PathToken[];
          try {
            et = parsePath(e.path);
          } catch {
            continue;
          }
          if (et.length > list.length && typeof et[list.length] === 'number' && list.every((t, k) => et[k] === t)) out.splice(i, 1);
        }
      }
      if (c.new !== undefined) out.push(c.entryId === undefined ? { path } : { path, entryId: c.entryId });
    }
  }
  return out;
}

export function fromStored(value: unknown): StoreState {
  if (!value || typeof value !== 'object') throw new Error('stored household is not an object');
  const v = value as Partial<StoredHousehold>;
  if (v.version !== STORED_VERSION) throw new EarlierVersionError(v.version);
  if (!v.state || typeof v.state !== 'object') throw new Error('stored household has no state');
  const s = v.state;
  if (!s.plans || !s.activePlanId || !s.plans[s.activePlanId]) throw new Error('stored household: activePlanId does not name a plan');
  // Plans saved before the shape check can hold an item with a list left out; fill those so every screen can read them.
  const plans: Record<Id, Plan> = {};
  for (const p of Object.values(s.plans)) if ((p as { schemaVersion?: unknown }).schemaVersion !== STORED_VERSION) throw new EarlierVersionError((p as { schemaVersion?: unknown }).schemaVersion);
  // a country module's section that fails the module's schema, or is missing, is refused here, before any repair: the
  // stored record is left as it is (criterion 58)
  for (const p of Object.values(s.plans)) {
    const problems = storedModuleProblems(COUNTRY_MODULES, p);
    if (problems.length > 0) throw new Error(`This plan cannot be read by this version of the planner (${problems.join('; ')}). Nothing was changed.`);
  }
  // what the load repair takes off is recorded as a committed card, old values included, so it is named and kept
  const history = [...s.history];
  for (const [id, p] of Object.entries(s.plans)) {
    const removed: FactChange[] = [];
    plans[id] = repairPlan(p, removed);
    if (removed.length === 0) continue;
    const on = new Date().toISOString();
    history.push({ id: defaultNewId(), planId: id, title: `Repaired on load: removed ${removed.map((c) => c.label).join('; ')}`, changes: removed, source: { kind: 'form' }, impact: 'high', status: 'committed', createdOn: on, settledOn: on });
  }
  return { ...s, plans, history };
}

export function labelForPath(path: string): string {
  return path
    .replace(/\[(\d+)\]/g, ' $1')
    .replace(/\./g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
}

let counter = 0;
function defaultNewId(): string {
  counter += 1;
  return `${randomId(8)}-${counter.toString(36)}`;
}

// A change that adds a whole new entry to a list names the list's end as it was when the card was proposed. Cards
// are accepted in any order and other cards may have added entries since, so the entry goes at the end as it is
// now: never past it (which cannot be written) and never over a different entry.
function addedAtEnd(p: Plan, c: Pick<FactChange, 'path' | 'old' | 'new'>): string {
  const tokens = parsePath(c.path);
  const index = tokens[tokens.length - 1];
  if (c.old !== undefined || c.new === undefined || typeof index !== 'number') return c.path;
  const list = getAtPath(p, formatPath(tokens.slice(0, -1)));
  if (!Array.isArray(list) || index === list.length) return c.path;
  const there = list[index] as { id?: unknown } | undefined;
  const added = c.new as { id?: unknown } | null;
  const another = there !== undefined && typeof there === 'object' && there !== null && typeof added === 'object' && added !== null && there.id !== undefined && there.id !== added.id;
  return index > list.length || another ? formatPath([...tokens.slice(0, -1), list.length]) : c.path;
}

/** A change written as Accept writes it. */
export type ChangeLike = Pick<FactChange, 'path' | 'old' | 'new'> & Partial<Pick<FactChange, 'entryId' | 'listBefore'>>;

/** A change that can no longer be placed: the entry it writes into is gone, or its list changed (Decision 96). */
export class PlacementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlacementError';
  }
}

/** One fill-to-bracket schedule at a time (Decision 103): a card adding a helper schedule must remove every helper-made
 *  conversion the plan holds when it is accepted. A card made before another schedule was accepted would stack the two,
 *  so it is refused and computed again. */
export function staleHelperSchedule(plan: Plan, changes: readonly ChangeLike[]): string | null {
  const isHelper = (v: unknown): boolean => v !== null && typeof v === 'object' && isFillToBracketTransfer(v as Transfer);
  if (!changes.some((c) => c.path.startsWith('transfers[') && c.old === undefined && isHelper(c.new))) return null;
  const removed = new Set(changes.filter((c) => c.path.startsWith('transfers[') && c.new === undefined).map((c) => c.entryId ?? (c.old as { id?: string } | undefined)?.id));
  const left = plan.transfers.filter((t) => isFillToBracketTransfer(t) && !removed.has(t.id));
  return left.length > 0 ? 'another conversion schedule was accepted after this one was made' : null;
}

/** A card Accept refuses: it waits on another card, or it would leave a plan a check refuses (Decision 96). */
export class CardRefusedError extends Error {
  constructor(
    readonly cardId: Id,
    readonly reason: string,
  ) {
    super(`This card cannot be accepted: ${reason}`);
    this.name = 'CardRefusedError';
  }
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// The path a change with an entry id or a list snapshot writes to in `p`, or a PlacementError.
function placedPath(p: Plan, c: ChangeLike): string {
  const tokens = parsePath(c.path);
  const i = tokens.findIndex((t) => typeof t === 'number');
  if (i < 0) return c.path;
  const list = getAtPath(p, formatPath(tokens.slice(0, i)));
  if (c.listBefore !== undefined) {
    if (!Array.isArray(list) || !sameJson(list, c.listBefore)) throw new PlacementError('the list changed; propose it again');
    return c.path;
  }
  const at = Array.isArray(list) ? list.findIndex((x) => x !== null && typeof x === 'object' && (x as { id?: unknown }).id === c.entryId) : -1;
  if (at < 0) throw new PlacementError('the entry it changes is gone');
  return formatPath([...tokens.slice(0, i), at, ...tokens.slice(i + 1)]);
}

// A goal's links written by a card made after this change: only the links the card adds or removes move, so a link
// another card made since is kept and a link the card never made is not written (Decision 96).
function linksValue(p: Plan, path: string, c: ChangeLike): unknown {
  const t = parsePath(path);
  if (c.entryId === undefined || t.length !== 3 || t[0] !== 'goals' || t[2] !== 'backedBy' || !Array.isArray(c.new)) return c.new;
  const old = Array.isArray(c.old) ? c.old : [];
  const key = (x: unknown) => JSON.stringify(x);
  const was = new Set(old.map(key));
  const want = new Set(c.new.map(key));
  const current = getAtPath(p, path);
  const kept = (Array.isArray(current) ? current : []).filter((x) => !(was.has(key(x)) && !want.has(key(x))));
  const have = new Set(kept.map(key));
  return [...kept, ...c.new.filter((x) => !was.has(key(x)) && !have.has(key(x)))];
}

/**
 * Records on each change the entry it writes into (Decision 96), read in order against the plan with the card's
 * earlier changes written, as Accept writes them: an entry's id, or, for a list whose entries have no id and for a new
 * entry without one, the whole list as it then is. A new entry with its own id needs neither. Mutates `changes`.
 */
export function recordPlacement(p: Plan, changes: FactChange[]): FactChange[] {
  let seq: Plan = p;
  for (const c of changes) {
    const at = seq;
    try {
      seq = setAtPath(seq, c.path, c.new);
    } catch {
      // a path that cannot be written is reported when the card is applied
    }
    let tokens: PathToken[];
    try {
      tokens = parsePath(c.path);
    } catch {
      continue;
    }
    const i = tokens.findIndex((t) => typeof t === 'number');
    if (i < 0) continue;
    const list = getAtPath(at, formatPath(tokens.slice(0, i)));
    if (!Array.isArray(list)) continue;
    const added = i === tokens.length - 1 && c.old === undefined;
    const newId = c.new !== null && typeof c.new === 'object' ? (c.new as { id?: unknown }).id : undefined;
    if (added && typeof newId === 'string' && newId !== '') continue;
    const item = list[tokens[i] as number] as { id?: unknown } | undefined;
    const deeper = tokens.slice(i + 1).some((t) => typeof t === 'number');
    if (!added && !deeper && item !== null && typeof item === 'object' && typeof item.id === 'string' && item.id !== '') c.entryId = item.id;
    else c.listBefore = structuredClone(list);
  }
  return changes;
}

/** A card's changes applied as Accept applies them: a change into an entry goes to the entry with its id, or only while
 *  its list is unchanged, and each new list entry goes at the list's end as it is then. Throws a PlacementError when a
 *  change can no longer be placed. A change recorded before entry ids existed is placed by its index. */
export function applyChanges(p: Plan, changes: readonly ChangeLike[]): Plan {
  // A card's changes are written in order, each against the plan its earlier changes left, exactly as `plan.propose`
  // read them: an entry named by id is found where it now sits, and a list recorded whole must be as it was then.
  let next = p;
  for (const c of changes) {
    const path = c.entryId !== undefined || c.listBefore !== undefined ? placedPath(next, c) : addedAtEnd(next, c);
    next = setAtPath(next, path, linksValue(next, path, c));
  }
  return next;
}

/** Where a pending card stands: ready to accept, waiting on earlier cards, or one that would stop the plan. */
export type CardState = { kind: 'ready' } | { kind: 'waiting'; on: FactCard[] } | { kind: 'stops'; reason: string };

/** A pending card's state, judged against the plan as it is now (Decision 96). A form card is always ready. */
export function cardState(state: StoreState, cardId: Id, checks?: CheckContext): CardState {
  const card = state.pendingCards.find((c) => c.id === cardId);
  if (!card) throw new Error(`store: no pending card "${cardId}"`);
  if (card.source.kind === 'form') return { kind: 'ready' };
  const on = directBlockers(state.pendingCards, cardId);
  if (on.length > 0) return { kind: 'waiting', on };
  const before = state.plans[card.planId];
  if (!before) return { kind: 'stops', reason: 'its plan is gone' };
  let after: Plan;
  try {
    after = applyChanges(before, card.changes);
  } catch (e) {
    return { kind: 'stops', reason: e instanceof PlacementError ? e.message : `a change cannot be written: ${e instanceof Error ? e.message : String(e)}` };
  }
  // one fill-to-bracket schedule at a time: a card made before another schedule was accepted no longer fits (Decision 103)
  const stale = staleHelperSchedule(before, card.changes);
  if (stale) return { kind: 'stops', reason: stale };
  const problem = cardProblem(before, after, checks);
  return problem ? { kind: 'stops', reason: problem.reason } : { kind: 'ready' };
}

export function createStore(initial: StoreState, options: StoreOptions = {}): PlanStore {
  const now = options.now ?? (() => new Date().toISOString());
  const newId = options.newId ?? defaultNewId;
  let state = initial;
  /** Session-only undo: the plan before and after each commit. Never persisted. */
  const undoable = new Map<Id, { before: Plan; after: string }>();
  const listeners = new Set<() => void>();

  const set = (next: StoreState): void => {
    state = next;
    for (const l of listeners) l();
  };

  const plan = (id: Id): Plan => {
    const p = state.plans[id];
    if (!p) throw new Error(`store: no plan "${id}"`);
    return p;
  };

  const propose = (input: ProposeInput): Id => {
    plan(input.planId);
    if (input.changes.length === 0) throw new Error('store: a card needs at least one change');
    // every card waiting for Accept records the entries it writes into, so no caller can leave a card placed by index;
    // a card that already carries placement (plan.propose's, read against its blockers) keeps it
    const placed = input.source.kind === 'form' || input.changes.some((c) => c.entryId !== undefined || c.listBefore !== undefined);
    const changes = placed ? input.changes : recordPlacement(plan(input.planId), input.changes.map((c) => ({ ...c })));
    const card: FactCard = { ...input, changes, id: newId(), status: 'pending', createdOn: now() };
    set({ ...state, pendingCards: [...state.pendingCards, card] });
    return card.id;
  };

  // A write the household makes by its own hand (a form, a lever, an undo: everything through `edit`) commits at once;
  // a proposed card is judged first (Decision 96).
  const commit = (cardId: Id): void => commitCard(cardId, true);
  const commitCard = (cardId: Id, judge: boolean): void => {
    const card = state.pendingCards.find((c) => c.id === cardId);
    if (!card) throw new Error(`store: no pending card "${cardId}"`);
    const before = plan(card.planId);
    if (judge && card.source.kind !== 'form') {
      const judged = cardState(state, cardId, options.checks?.());
      if (judged.kind === 'waiting') throw new CardRefusedError(cardId, `it waits for ${judged.on.map((c) => `"${c.title}"`).join(', ')}`);
      if (judged.kind === 'stops') throw new CardRefusedError(cardId, judged.reason);
    }
    const stale = staleHelperSchedule(before, card.changes);
    if (stale) throw new CardRefusedError(cardId, stale);
    const nextPlan = repairPlan(applyChanges(before, card.changes));
    const changes = identified(before, card.changes);
    const settled: FactCard = { ...card, changes, status: 'committed', settledOn: now() };
    undoable.set(cardId, { before, after: JSON.stringify(nextPlan) });
    set({
      ...state,
      plans: { ...state.plans, [card.planId]: nextPlan },
      pendingCards: state.pendingCards.filter((c) => c.id !== cardId),
      history: [...state.history, settled],
      commitsSinceExport: state.commitsSinceExport + 1,
      // a value the household has now set is answered: it is never asked about again (issue 64)
      // the same evidence rule as a later run: a removal on this card voids its earlier id-less edits (review round 2)
      openQuestions: answeredBy(state.openQuestions, nextPlan, setEvidence([settled])),
    });
  };

  const canUndo = (cardId: Id): boolean => {
    const entry = undoable.get(cardId);
    const card = state.history.find((c) => c.id === cardId);
    return entry !== undefined && card !== undefined && JSON.stringify(state.plans[card.planId]) === entry.after;
  };

  const undo = (cardId: Id): Id => {
    const entry = undoable.get(cardId);
    const card = state.history.find((c) => c.id === cardId);
    if (!entry || !card) throw new Error(`store: card "${cardId}" cannot be undone in this session`);
    if (JSON.stringify(state.plans[card.planId]) !== entry.after) throw new Error('store: the plan changed after this card; undo the later change first');
    undoable.delete(cardId);
    return replacePlan(card.planId, entry.before, `Undo: ${card.title}`, { kind: 'form' });
  };

  const reject = (cardId: Id): void => {
    const card = state.pendingCards.find((c) => c.id === cardId);
    if (!card) throw new Error(`store: no pending card "${cardId}"`);
    set({
      ...state,
      pendingCards: state.pendingCards.filter((c) => c.id !== cardId),
      history: [...state.history, { ...card, status: 'rejected', settledOn: now() }],
    });
  };

  const changeFor = (planId: Id, path: string, label: string, next: unknown): FactChange => ({
    path,
    label,
    old: getAtPath(plan(planId), path),
    new: next,
  });

  const edit = (planId: Id, title: string, changes: FactChange[], source: FactCard['source'] = { kind: 'form' }, impact: FactCard['impact'] = 'low'): Id => {
    const id = propose({ planId, title, changes, source, impact });
    commitCard(id, false);
    return id;
  };

  const forkScenario = (fromId: Id, name: string): Id => {
    const source = plan(fromId);
    const id = newId();
    const copy: Plan = { ...deepClone(source), id, name, parentId: fromId, createdOn: now().slice(0, 10) };
    set({ ...state, plans: { ...state.plans, [id]: copy }, comparisonIds: [...state.comparisonIds.filter((x) => x !== id), id] });
    return id;
  };

  const addScenario = (source: Plan, name: string): Id => {
    const id = newId();
    const copy: Plan = { ...deepClone(source), id, name, parentId: null, createdOn: now().slice(0, 10) };
    set({ ...state, plans: { ...state.plans, [id]: copy } });
    return id;
  };

  const replacePlan = (planId: Id, next: Plan, title: string, source: FactCard['source']): Id => {
    const current = plan(planId);
    const fixed: Plan = { ...next, id: planId, parentId: current.parentId, name: current.name, createdOn: current.createdOn };
    const changes: FactChange[] = [];
    for (const key of Object.keys(fixed) as (keyof Plan)[]) {
      if (JSON.stringify(fixed[key]) !== JSON.stringify(current[key])) {
        changes.push({ path: key, label: labelForPath(key), old: current[key], new: fixed[key] });
      }
    }
    if (changes.length === 0) throw new Error('store: replacePlan found nothing to change');
    return edit(planId, title, changes, source, 'high');
  };

  const recordDecision = (input: DecisionInput): { decisionId: Id; cardId: Id } => {
    const p = plan(input.planId);
    const decisionId = newId();
    const decision: Decision = {
      id: decisionId,
      kind: input.kind,
      statement: input.statement,
      affects: input.affects ?? [],
      madeOn: now().slice(0, 10),
      ...(input.rationale !== undefined ? { rationale: input.rationale } : {}),
      ...(input.leverId !== undefined ? { leverId: input.leverId } : {}),
    };
    const path = `decisions[${p.decisions.length}]`;
    const cardId = edit(input.planId, `Decision: ${input.statement}`, [{ path, label: 'decision', old: undefined, new: decision }], input.source, 'high');
    const entry: MemoryEntry = { id: newId(), kind: 'decision', text: input.statement, madeOn: now(), planId: input.planId, decisionId };
    set({ ...state, memory: [...state.memory, entry] });
    return { decisionId, cardId };
  };

  const indexOfDecision = (planId: Id, decisionId: Id): number => plan(planId).decisions.findIndex((d) => d.id === decisionId);

  const updateDecision: PlanStore['updateDecision'] = (planId, decisionId, patch) => {
    const i = indexOfDecision(planId, decisionId);
    if (i < 0) return null;
    const changes: FactChange[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      changes.push(changeFor(planId, `decisions[${i}].${k}`, `decision ${k}`, v));
    }
    if (changes.length === 0) return null;
    const cardId = edit(planId, 'Edit decision', changes, { kind: 'form' }, 'high');
    if (patch.statement !== undefined) {
      set({ ...state, memory: state.memory.map((m) => (m.decisionId === decisionId ? { ...m, text: patch.statement! } : m)) });
    }
    return cardId;
  };

  const deleteDecision: PlanStore['deleteDecision'] = (planId, decisionId) => {
    const i = indexOfDecision(planId, decisionId);
    if (i < 0) return null;
    const cardId = edit(planId, 'Delete decision', [changeFor(planId, `decisions[${i}]`, 'decision', undefined)], { kind: 'form' }, 'high');
    set({ ...state, memory: state.memory.filter((m) => m.decisionId !== decisionId) });
    return cardId;
  };

  const remember: PlanStore['remember'] = (entry) => {
    const id = newId();
    set({ ...state, memory: [...state.memory, { ...entry, id, madeOn: now() }] });
    return id;
  };

  const setOpenQuestions: PlanStore['setOpenQuestions'] = (planId, sensitivity) => {
    const p = plan(planId);
    const answered = new Set(state.openQuestions.filter((q) => q.planId === planId && q.answered).map((q) => q.input));
    const keep = state.openQuestions.filter((q) => q.planId !== planId || q.answered);
    // the paths the household has set, by a card or the forms: a question about one of them is already answered, and
    // its value is theirs, never "the current default" (issue 64)
    const given = setEvidence(state.history.filter((c) => c.planId === planId && c.status === 'committed'));
    const fresh: OpenQuestion[] = sensitivity
      .filter((s) => !answered.has(s.input))
      .map((s) => {
        const current = getAtPath(p, s.input);
        const currentValue = formatValue(current);
        const theirs = given.some((g) => setsInput(p, g, s.input));
        return {
          id: `${planId}:${s.input}`,
          planId,
          input: s.input,
          label: s.label,
          text: questionText(s.label, currentValue, theirs),
          currentValue,
          effect: Math.max(Math.abs(s.effectOnNetWorthAtLongevity), Math.abs(s.effectForMinus10)),
          answered: theirs,
        };
      });
    set({ ...state, openQuestions: [...keep, ...fresh] });
  };

  const answerQuestion: PlanStore['answerQuestion'] = (id) => {
    set({ ...state, openQuestions: state.openQuestions.map((q) => (q.id === id ? { ...q, answered: true } : q)) });
  };

  const answerSet: PlanStore['answerSet'] = (planId, paths) => {
    const plan = state.plans[planId];
    if (!plan || paths.length === 0) return;
    set({ ...state, openQuestions: answeredBy(state.openQuestions, plan, paths) });
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    replace(next) {
      set(next);
    },
    propose,
    commit,
    canUndo,
    undo,
    reject,
    edit,
    changeFor,
    forkScenario,
    addScenario,
    replacePlan,
    setActivePlan(id) {
      plan(id);
      set({ ...state, activePlanId: id });
    },
    setComparison(ids) {
      for (const id of ids) plan(id);
      set({ ...state, comparisonIds: ids });
    },
    renamePlan(id, name) {
      edit(id, 'Rename scenario', [changeFor(id, 'name', 'name', name)]);
    },
    recordDecision,
    updateDecision,
    deleteDecision,
    remember,
    setOpenQuestions,
    answerQuestion,
    answerSet,
    markExported() {
      set({ ...state, commitsSinceExport: 0, lastExportOn: now() });
    },
    setAutoAcceptLowImpact(on) {
      set({ ...state, autoAcceptLowImpact: on });
    },
  };
}

export function formatValue(value: unknown): string {
  if (value === undefined || value === null) return 'not set';
  if (typeof value === 'number') return Number.isInteger(value) ? value.toLocaleString('en-US') : value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (typeof value === 'string' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object' && 'year' in (value as object) && 'month' in (value as object)) {
    const ym = value as { year: number; month: number };
    return `${ym.year}-${String(ym.month).padStart(2, '0')}`;
  }
  return JSON.stringify(value);
}
