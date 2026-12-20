// Goals against the plan: which plan entries carry each goal (Goal.backedBy), resolved to labels and one-line
// summaries, and which goals a lever row bears on. Presence only: nothing here judges whether a goal is funded;
// that figure comes from a projection. A link whose entry is gone is reported as dangling, never dropped.

import type { Goal, GoalBacking, Plan, YearMonth } from '@planner/engine';
import { formatMoney } from '../format/money.js';
import { frequencyWord, tidyLabel } from '../format/plan.js';

export type BackingStatus = 'backed' | 'partly' | 'unbacked';

export interface BackingEntry {
  entity: GoalBacking['entity'];
  id: string;
  /** The entry's own label (a person's label for a retirement link). */
  label: string;
  /** One line, display-ready: "$15,000 a year", "every year from 2029", "retires 2029-06". */
  summary: string;
}

export interface GoalBackingResult {
  status: BackingStatus;
  entries: BackingEntry[];
  /** Links whose entry no longer exists in the plan. */
  dangling: GoalBacking[];
}

function ym(v: YearMonth): string {
  return `${v.year}-${String(v.month).padStart(2, '0')}`;
}

/** The plan entry a link points at, or null when nothing in the plan has that id. */
export function backingEntry(plan: Plan, link: GoalBacking): BackingEntry | null {
  const { entity, id } = link;
  switch (entity) {
    case 'budget': {
      const b = plan.budget.find((x) => x.id === id);
      return b ? { entity, id, label: tidyLabel(b.label), summary: `${formatMoney(b.amount)} ${frequencyWord(b.frequency)}` } : null;
    }
    case 'oneTime': {
      const o = plan.oneTime.find((x) => x.id === id);
      return o ? { entity, id, label: tidyLabel(o.label), summary: `${formatMoney(o.amount)} in ${ym(o.when)}` } : null;
    }
    case 'itineraries': {
      const it = plan.itineraries.find((x) => x.id === id);
      if (!it) return null;
      const repeats = it.recurrence === 'once' ? `once, ${it.firstYear}` : it.recurrence === 'annual' ? `every year from ${it.firstYear}` : `every ${it.everyN ?? 2} years from ${it.firstYear}`;
      return { entity, id, label: tidyLabel(it.label), summary: repeats };
    }
    case 'transfers': {
      const t = plan.transfers.find((x) => x.id === id);
      return t ? { entity, id, label: t.label?.trim() ? t.label.trim() : t.kind === 'conversion' ? 'Conversion' : 'Transfer', summary: `${formatMoney(t.amount)} in ${ym(t.when)}` } : null;
    }
    case 'income': {
      const s = plan.income.find((x) => x.id === id);
      return s ? { entity, id, label: tidyLabel(s.label), summary: `${formatMoney(s.amountPerYear)} a year from ${ym(s.from)}` } : null;
    }
    case 'realEstate': {
      const r = plan.realEstate.find((x) => x.id === id);
      return r ? { entity, id, label: tidyLabel(r.label), summary: `worth ${formatMoney(r.value)}${r.plannedSale ? `, sold ${ym(r.plannedSale.when)}` : ''}` } : null;
    }
    case 'relocations': {
      const r = plan.household.relocations.find((x) => x.id === id);
      return r ? { entity, id, label: r.label?.trim() ? tidyLabel(r.label) : 'Move', summary: `to ${r.homeLocationId} in ${ym(r.when)}` } : null;
    }
    case 'retirement': {
      const p = plan.household.people.find((x) => x.id === id);
      return p ? { entity, id, label: p.label, summary: `retires ${ym(p.retirement)}` } : null;
    }
  }
}

/** What in the plan carries a goal: resolved entries, dangling links, and a status word from the two. */
export function goalBacking(plan: Plan, goal: Goal): GoalBackingResult {
  const entries: BackingEntry[] = [];
  const dangling: GoalBacking[] = [];
  for (const link of goal.backedBy ?? []) {
    const entry = backingEntry(plan, link);
    if (entry) entries.push(entry);
    else dangling.push(link);
  }
  const status: BackingStatus = entries.length === 0 ? 'unbacked' : dangling.length > 0 ? 'partly' : 'backed';
  return { status, entries, dangling };
}

/** "backed by Leisure", "backed by Leisure +2 more", or "nothing in the plan yet": the plan panel's status words. */
export function backingWords(result: GoalBackingResult): string {
  const first = result.entries[0];
  if (!first) return 'nothing in the plan yet';
  const more = result.entries.length - 1;
  return `backed by ${first.label}${more > 0 ? ` +${more} more` : ''}`;
}

/** True for the levers that move a retirement date (the time-and-work catalogue and any row about retiring). */
function movesRetirement(leverId: string): boolean {
  return leverId.startsWith('time.') || leverId.startsWith('time-and-work/') || leverId.includes('retire');
}

/** The goals a lever row bears on: those backed by an entity the row is about, and for the levers that move a
 *  retirement date, the stop-working goals backed by someone's retirement. Each goal once, in plan order. */
export function goalsForLever(plan: Plan, row: { leverId: string; entityIds?: string[] | undefined }): Goal[] {
  const ids = new Set(row.entityIds ?? []);
  const retirement = movesRetirement(row.leverId);
  return (plan.goals ?? []).filter((g) => {
    const links = g.backedBy ?? [];
    if (links.some((l) => ids.has(l.id))) return true;
    return retirement && g.kind === 'stop-working' && links.some((l) => l.entity === 'retirement');
  });
}
