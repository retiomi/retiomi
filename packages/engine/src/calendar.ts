// Residence calendar (D3 gap 4, criterion 9): where the household is each month. A year-specific override
// replaces the pattern for that year entirely; uncovered months are home. Relocations change the home location
// and the tax residence from their date; the tax residence of a year is the jurisdiction the household lived in
// for most months of that year (ties go to the later one), because taxes are computed once per year (D5).

import type { Household, Plan, Segment, YearMonth } from './model.js';
import { compareYearMonth } from './time.js';

export interface HomeState {
  homeLocationId: string;
  taxResidence: string;
}

export function homeAt(household: Household, ym: YearMonth): HomeState {
  // The latest move dated at or before the month, whatever its place in the list (Decision 90): the form appends a
  // new move and its date is typed afterwards. Of two moves on one date, the one listed later wins.
  let latest: Household['relocations'][number] | null = null;
  for (const r of household.relocations) {
    if (compareYearMonth(r.when, ym) <= 0 && (latest === null || compareYearMonth(r.when, latest.when) >= 0)) latest = r;
  }
  return latest ? { homeLocationId: latest.homeLocationId, taxResidence: latest.taxResidence } : { homeLocationId: household.homeLocationId, taxResidence: household.taxResidence };
}

export function taxResidenceForYear(household: Household, year: number): string {
  // Most months wins; of two with the same count, the one the household lived in later (Decision 90).
  const counts = new Map<string, number>();
  const lastMonth = new Map<string, number>();
  for (let m = 1; m <= 12; m++) {
    const r = homeAt(household, { year, month: m }).taxResidence;
    counts.set(r, (counts.get(r) ?? 0) + 1);
    lastMonth.set(r, m);
  }
  let best = '';
  let bestCount = -1;
  for (const [r, c] of counts) {
    if (c > bestCount || (c === bestCount && (lastMonth.get(r) as number) > (lastMonth.get(best) ?? 0))) {
      best = r;
      bestCount = c;
    }
  }
  return best;
}

export function segmentsForYear(plan: Plan, year: number): Segment[] {
  const override = plan.calendar.overrides.find((o) => o.year === year);
  if (override) return override.segments;
  for (const p of plan.calendar.patterns) {
    if (p.fromYear <= year && (p.toYear === null || year <= p.toYear)) return p.segments;
  }
  return [];
}

export function segmentCoversMonth(segment: Segment, month: number): boolean {
  if (segment.startMonth <= segment.endMonth) return month >= segment.startMonth && month <= segment.endMonth;
  return month >= segment.startMonth || month <= segment.endMonth; // wraps the year end (11..2)
}

export function segmentMonthCount(segment: Segment): number {
  if (segment.startMonth <= segment.endMonth) return segment.endMonth - segment.startMonth + 1;
  return 12 - segment.startMonth + 1 + segment.endMonth;
}

export interface MonthPlace {
  locationId: string;
  homeLocationId: string;
  taxResidence: string;
  segment: Segment | null;
}

export function placeForMonth(plan: Plan, segments: Segment[], ym: YearMonth): MonthPlace {
  const home = homeAt(plan.household, ym);
  const segment = segments.find((s) => segmentCoversMonth(s, ym.month)) ?? null;
  return {
    locationId: segment ? segment.locationId : home.homeLocationId,
    homeLocationId: home.homeLocationId,
    taxResidence: home.taxResidence,
    segment,
  };
}

/** Does an itinerary recur in this year? */
export function itineraryRunsInYear(it: { recurrence: 'once' | 'annual' | 'everyNYears'; everyN?: number; firstYear: number; lastYear: number | null }, year: number): boolean {
  if (year < it.firstYear) return false;
  if (it.recurrence === 'once') return year === it.firstYear;
  if (it.lastYear !== null && year > it.lastYear) return false;
  if (it.recurrence === 'annual') return true;
  const n = it.everyN ?? 1;
  return (year - it.firstYear) % n === 0;
}
