// A list of entities (accounts, people, budget lines...) as a summary list (design 3.23): one row per item with its
// summary line from format/plan.ts and visible Change and Remove actions (6.7), the form opening in place under the
// row (3.25), and "Add another ..." below the list (3.24). Remove happens at once and offers Undo for UNDO_MS (3.26)
// through the store's session undo. An empty list says what goes in it and offers the Add button (3.27). Adding and
// removing are cards too: the record shows the whole entity as old or new. A row the conversation just changed opens
// on its own and glows for two seconds (navigation.ts).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Plan } from '@planner/engine';
import { entitySummary } from '../format/plan.js';
import { usePacks } from '../packs/context.js';
import { useStore } from '../state/hooks.js';
import { getAtPath } from '../state/paths.js';
import { Form } from './Form.js';
import {
  claimListTarget,
  entityIndexForPath,
  HIGHLIGHT_MS,
  isFresh,
  namesCollection,
  takeAddTarget,
  highlightPath,
  useOpenTarget,
  type OpenTarget,
} from './navigation.js';
import type { EntityDef, NestedDef } from './registry.js';
import { randomId } from '../state/ids.js';

/** How long the Undo offer stays after a Remove: at least 10 s (design 3.26), longer for slower readers. */
export const UNDO_MS = 20_000;

export function newEntityId(prefix: string): string {
  return `${prefix}-${randomId(6)}`;
}

/** "Add a person", "Add an account"; once the list has items, "Add another person". */
export function addLabel(singular: string, count: number): string {
  if (count > 0) return `Add another ${singular}`;
  // "an account", but "a one-time cost": the article follows the sound, and "one" starts with a w sound
  return `Add ${/^[aeiou]/i.test(singular) && !/^one/i.test(singular) ? 'an' : 'a'} ${singular}`;
}

/** The item's name for action labels: the summary's first part ("Groceries" from "Groceries · $1,400 a month"). */
export function itemName(summary: string): string {
  return summary.split(' · ')[0] ?? summary;
}

/**
 * When a target names this list's whole collection (a coverage fact for a missing list, issue 189), scrolls the list
 * into view and focuses its Add button. Only the first list for the collection takes a given target. A target with
 * the add intent on an empty list adds the item instead, once per click (issue 200); on a list that already has
 * items it only focuses Add, so a per-person fact never adds a row for the wrong person.
 */
function useWholeListTarget(
  collection: string | null,
  target: OpenTarget | null,
  decided: boolean | undefined,
  addItem: { current: (() => void) | null },
  empty: { current: boolean },
) {
  const owner = useRef({});
  const card = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!target || collection === null || !namesCollection(collection, target.path) || !isFresh(target)) return;
    if (decided === false || (decided === undefined && !claimListTarget(target, owner.current))) return;
    // issue 200: an Open on a missing list adds the item and opens its form, once per click
    if (target.add && empty.current) {
      if (takeAddTarget(target)) addItem.current?.();
      return;
    }
    // after the section's own scroll (PlanPanel reveal), which runs in the next frame too
    const frame = requestAnimationFrame(() => {
      card.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      addButton.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [collection, target, decided]);
  return { card, addButton };
}

/** The first field in a form a household can type in or choose from, or null. */
export function firstField(root: HTMLElement): HTMLElement | null {
  const all = root.querySelectorAll<HTMLElement>('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])');
  for (const el of all) if (!el.closest('[hidden]')) return el;
  return null;
}

/** Opens and flashes the row a navigation target points at; the flash clears itself after HIGHLIGHT_MS. */
function useTargetRow(
  collection: string,
  target: OpenTarget | null,
  setOpen: (i: number) => void,
): number | null {
  const [flash, setFlash] = useState<{ index: number; at: number } | null>(null);
  useEffect(() => {
    if (!target) return;
    const index = entityIndexForPath(collection, target.path);
    if (index === null) return;
    setOpen(index);
    setFlash({ index, at: target.at });
    const remaining = Math.max(0, HIGHLIGHT_MS - (Date.now() - target.at));
    const t = setTimeout(() => setFlash((f) => (f && f.at === target.at ? null : f)), remaining);
    return () => clearTimeout(t);
  }, [collection, target, setOpen]);
  return flash?.index ?? null;
}

interface Removed {
  cardId: string;
  name: string;
}

/** The last Remove in a list, offered back for UNDO_MS while the store can still undo it. */
function useUndoOffer() {
  const store = useStore();
  const [removed, setRemoved] = useState<Removed | null>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!removed) return;
    undoButton.current?.focus();
    const t = setTimeout(() => setRemoved((r) => (r === removed ? null : r)), UNDO_MS);
    return () => clearTimeout(t);
  }, [removed]);
  const live = removed !== null && store.canUndo(removed.cardId) ? removed : null;
  const bar = live ? (
    <div className="undo-bar" role="status" data-testid="undo-remove">
      <span>
        Removed <strong>{live.name}</strong>.
      </span>
      <button
        ref={undoButton}
        type="button"
        className="btn secondary"
        data-action="undo-remove"
        onClick={() => {
          if (store.canUndo(live.cardId)) store.undo(live.cardId);
          setRemoved(null);
        }}
      >
        Undo
      </button>
    </div>
  ) : null;
  return { offer: setRemoved, clear: () => setRemoved(null), bar };
}

interface RowsProps {
  /** The rows to show, each with its index in the whole list (a filtered list keeps the real indices). */
  items: { i: number; item: Record<string, unknown> }[];
  summaryOf: (item: Record<string, unknown>, i: number) => string;
  open: number | null;
  setOpen: (i: number | null) => void;
  onRemove: (i: number, name: string) => void;
  body: (i: number) => ReactNode;
  flashIndex?: number | null;
  rowRef?: (i: number, el: HTMLLIElement | null) => void;
  /** "" for a top-level list, "-nested" inside an item (e2e hooks: data-action="open" / "open-nested"). */
  suffix: '' | '-nested';
}

function Rows({ items, summaryOf, open, setOpen, onRemove, body, flashIndex, rowRef, suffix }: RowsProps) {
  return (
    <ul className="entity-rows">
      {items.map(({ i, item }) => {
        const isOpen = open === i;
        const summary = summaryOf(item, i);
        const name = itemName(summary);
        const bodyId = `entity-body-${String(item['id'] ?? i)}${suffix}`;
        return (
          <li
            key={String(item['id'] ?? i)}
            className={`entity-row${isOpen ? ' open' : ''}${flashIndex === i ? ' flash' : ''}`}
            data-index={i}
            ref={rowRef ? (el) => rowRef(i, el) : undefined}
          >
            <div className="entity-head">
              {/* the summary is also a pointer target for opening; keyboard and screen readers use Change */}
              <span className="summary" data-role="summary" onClick={() => setOpen(isOpen ? null : i)}>
                {summary}
              </span>
              <span className="entity-actions">
                <button
                  type="button"
                  className="row-action"
                  aria-expanded={isOpen}
                  aria-controls={isOpen ? bodyId : undefined}
                  onClick={() => setOpen(isOpen ? null : i)}
                  data-action={`open${suffix}`}
                >
                  {isOpen ? 'Done' : 'Change'}
                  <span className="visually-hidden"> {name}</span>
                </button>
                <button
                  type="button"
                  className="row-action"
                  onClick={() => onRemove(i, name)}
                  data-action={`remove${suffix}`}
                >
                  Remove<span className="visually-hidden"> {name}</span>
                </button>
              </span>
            </div>
            {isOpen && (
              <div className="entity-body" id={bodyId}>
                {body(i)}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export interface EntityListOptions {
  /** Show only the items this accepts (the plan panel's subsections: Roth accounts, one budget category). */
  filter?: (item: Record<string, unknown>) => boolean;
  /** Fields a new item starts with, over the registry's defaults (taxTreatment for a Roth subsection). */
  seed?: Record<string, unknown>;
  /** Drawn inside a plan-panel subsection: no card, no heading. */
  bare?: boolean;
  /** Overrides data-testid (default entity-list-<key>). */
  testId?: string;
  /** Overrides the add button's noun ("Roth account"). */
  singular?: string;
  /**
   * Inside a plan-panel subsection: whether this list is the one a whole-list target focuses, decided by the section
   * for all its subsections together. Left out, the first list for the collection to see the target takes it.
   */
  wholeListFocus?: boolean;
}

export function EntityList({
  plan,
  def,
  filter,
  seed,
  bare,
  testId,
  singular,
  wholeListFocus,
}: { plan: Plan; def: EntityDef } & EntityListOptions) {
  const store = useStore();
  const { packs } = usePacks();
  const target = useOpenTarget();
  const [open, setOpen] = useState<number | null>(null);
  const undo = useUndoOffer();
  const rows = useRef<Map<number, HTMLLIElement>>(new Map());
  const collection = def.collection ?? '';
  const flashIndex = useTargetRow(collection, def.collection === null ? null : target, setOpen);
  const addFromTarget = useRef<(() => void) | null>(null);
  // the index an Open added and when: tried on each render until its row appears, dropped after a second
  const focusNew = useRef<{ i: number; at: number } | null>(null);
  const listEmpty = useRef(true);
  const whole = useWholeListTarget(def.collection, target, wholeListFocus, addFromTarget, listEmpty);
  useEffect(() => {
    if (flashIndex === null) return;
    const row = rows.current.get(flashIndex);
    // a row an Open added in another list of this collection (a spending line in its own category): its form is the
    // one the household fills in next
    if (target?.focus && row) {
      row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      firstField(row)?.focus({ preventScroll: true });
      return;
    }
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flashIndex]);
  // issue 200: the item an Open added is shown in the middle of the view with its first field ready to type in
  useEffect(() => {
    const pending = focusNew.current;
    if (pending === null) return;
    if (Date.now() - pending.at > 1_000) {
      focusNew.current = null;
      return;
    }
    if (open !== pending.i) return;
    const frame = requestAnimationFrame(() => {
      const row = rows.current.get(pending.i);
      if (!row) return;
      focusNew.current = null;
      row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      firstField(row)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  });
  if (def.collection === null) {
    return (
      <section
        className="card form-card"
        data-testid={`entity-list-${def.key}`}
        aria-labelledby={`el-${def.key}`}
      >
        <h3 id={`el-${def.key}`}>{def.label}</h3>
        {def.intro && <p className="muted intro">{def.intro}</p>}
        <Form plan={plan} basePath={def.base ?? ''} entityLabel={def.label} fields={def.fields} />
      </section>
    );
  }
  const items = (getAtPath(plan, def.collection) as Record<string, unknown>[] | undefined) ?? [];
  const shown = items.map((item, i) => ({ i, item })).filter(({ item }) => !filter || filter(item));
  // the whole collection, not this subsection's share: a filled list elsewhere means the fact is about one item
  listEmpty.current = items.length === 0;
  const add = () => {
    if (!def.create) return;
    const base = def.create(plan, newEntityId(def.key)) as Record<string, unknown>;
    const entity = seed ? { ...base, ...seed } : base;
    store.edit(
      plan.id,
      `Add ${def.singular}`,
      [{ path: `${def.collection}[${items.length}]`, label: def.singular, old: undefined, new: entity }],
      { kind: 'form' },
      'high',
    );
    setOpen(items.length);
    // in the plan panel the new item may belong to another subsection (a spending line in a new category): point there,
    // and when an Open added it, hand the focus on with it, since this list will not show the row
    if (filter && !filter(entity)) {
      highlightPath(`${def.collection}[${items.length}]`, Date.now(), focusNew.current !== null);
      focusNew.current = null;
    }
    undo.clear();
  };
  addFromTarget.current = () => {
    focusNew.current = { i: items.length, at: Date.now() };
    add();
  };
  const remove = (i: number, name: string) => {
    const cardId = store.edit(
      plan.id,
      `Remove ${def.singular}`,
      [{ path: `${def.collection}[${i}]`, label: def.singular, old: items[i], new: undefined }],
      { kind: 'form' },
      'high',
    );
    setOpen(null);
    undo.offer({ cardId, name });
  };
  const noun = singular ?? def.singular;
  const Wrap = bare ? 'div' : 'section';
  return (
    <Wrap
      className={bare ? 'list-bare' : 'card list-card'}
      ref={(el: HTMLElement | null) => {
        whole.card.current = el;
      }}
      data-testid={testId ?? `entity-list-${def.key}`}
      aria-labelledby={bare ? undefined : `el-${def.key}`}
    >
      {!bare && (
        <h3 id={`el-${def.key}`}>
          {def.label}
          {items.length > 0 && <span className="count-pill">{items.length}</span>}
        </h3>
      )}
      {def.intro && !bare && <p className="muted intro">{def.intro}</p>}
      {shown.length === 0 && (
        <p className="muted empty">{bare ? `No ${noun}s yet.` : (def.empty ?? 'Nothing here yet.')}</p>
      )}
      {shown.length > 0 && (
        <Rows
          items={shown}
          summaryOf={(item, i) => entitySummary(def.key, item, i, plan, packs)}
          open={open}
          setOpen={setOpen}
          onRemove={remove}
          flashIndex={flashIndex}
          rowRef={(i, el) => {
            if (el) rows.current.set(i, el);
            else rows.current.delete(i);
          }}
          suffix=""
          body={(i) => (
            <>
              <Form
                plan={plan}
                basePath={`${def.collection}[${i}]`}
                entityLabel={def.singular}
                fields={def.fields}
              />
              {def.nested?.map((n) => (
                <NestedList key={n.path} plan={plan} parentPath={`${def.collection}[${i}]`} def={n} />
              ))}
            </>
          )}
        />
      )}
      {undo.bar}
      {def.create && (
        <div className="list-add">
          <button type="button" className="btn secondary" onClick={add} data-action="add" ref={whole.addButton}>
            {addLabel(noun, shown.length)}
          </button>
        </div>
      )}
    </Wrap>
  );
}

function NestedList({ plan, parentPath, def }: { plan: Plan; parentPath: string; def: NestedDef }) {
  const store = useStore();
  const { packs } = usePacks();
  const path = `${parentPath}.${def.path}`;
  const items = (getAtPath(plan, path) as Record<string, unknown>[] | undefined) ?? [];
  const [open, setOpen] = useState<number | null>(null);
  const undo = useUndoOffer();
  const add = () => {
    store.edit(plan.id, `Add ${def.singular}`, [
      { path: `${path}[${items.length}]`, label: def.singular, old: undefined, new: def.create() },
    ]);
    setOpen(items.length);
    undo.clear();
  };
  const remove = (i: number, name: string) => {
    const cardId = store.edit(plan.id, `Remove ${def.singular}`, [
      { path: `${path}[${i}]`, label: def.singular, old: items[i], new: undefined },
    ]);
    setOpen(null);
    undo.offer({ cardId, name });
  };
  return (
    <div className="nested" data-testid={`nested-${def.path}`}>
      <h4>
        {def.label}
        {items.length > 0 && <span className="count-pill">{items.length}</span>}
      </h4>
      {items.length === 0 && <p className="muted empty">No {def.singular}s yet.</p>}
      {items.length > 0 && (
        <Rows
          items={items.map((item, i) => ({ i, item }))}
          summaryOf={(item, i) => entitySummary(def.path, item, i, plan, packs)}
          open={open}
          setOpen={setOpen}
          onRemove={remove}
          suffix="-nested"
          body={(i) => (
            <Form plan={plan} basePath={`${path}[${i}]`} entityLabel={def.singular} fields={def.fields} />
          )}
        />
      )}
      {undo.bar}
      <div className="list-add">
        <button type="button" className="btn secondary" onClick={add} data-action="add-nested">
          {addLabel(def.singular, items.length)}
        </button>
      </div>
    </div>
  );
}
