// Human labels for plan values. Shared by forms, cards and the dashboard so a value reads the same everywhere.
// Display only; nothing here is written back to the plan.

import type { Account, BudgetLine, CareCost, Contribution, Debt, Decision, Goal, HealthSegment, IncomeStream, Itinerary, Leg, OneTimeExpense, Pattern, Person, Plan, RealEstate, Relocation, Segment, SoloPlan, TaxTreatment, Transfer, UsAccountRule, UsBenefit, YearMonth } from '@planner/engine';
import type { Pack } from '@planner/packs';
import { ruleIsPenaltyExempt } from '@planner/engine';
import { formatMoney, formatPct } from './money.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Mar 1969" */
export function formatYearMonth(ym: YearMonth | null | undefined): string {
  if (!ym) return 'open ended';
  return `${MONTHS[ym.month - 1] ?? '?'} ${ym.year}`;
}

/** Pack name for a location id, with the region when the pack is a city: "Fremont, California". Falls back to the id. */
export function locationName(packs: Record<string, Pack> | null | undefined, locationId: string | null | undefined): string {
  if (!locationId) return 'not set';
  const pack = packs?.[locationId];
  if (!pack) return locationId;
  const parent = pack.meta.parentId ? packs?.[pack.meta.parentId] : undefined;
  const isCity = locationId.split('/').length >= 3;
  if (!isCity || !parent || pack.meta.name.includes(parent.meta.name)) return pack.meta.name;
  return `${pack.meta.name}, ${parent.meta.name}`;
}

/** Tax jurisdiction label: "California" for us-ca, "United States" for us, else the id. */
export function jurisdictionName(packs: Record<string, Pack> | null | undefined, jurisdiction: string | null | undefined): string {
  if (!jurisdiction) return 'not set';
  const pack = Object.values(packs ?? {}).find((p) => p.meta.taxJurisdiction === jurisdiction);
  return pack ? pack.meta.name : jurisdiction;
}

export const TAX_TREATMENT_LABEL: Record<TaxTreatment, string> = {
  taxable: 'Taxable',
  taxDeferred: 'Tax-deferred',
  taxFree: 'Tax-free',
  cash: 'Cash',
};

/** Owner label from a person id or "joint". */
export function ownerLabel(plan: Plan | null | undefined, ownerId: string): string {
  if (ownerId === 'joint') return 'Joint';
  const p = plan?.household.people.find((x) => x.id === ownerId);
  return p ? personLabel(p, plan?.household.people.indexOf(p) ?? 0) : ownerId;
}

/** "Person 1" when the label is a placeholder id, otherwise the label as typed. */
export function personLabel(p: Person, index: number): string {
  const raw = (p.label ?? '').trim();
  if (!raw || /^person[-_ ]?\d+$/i.test(raw) || raw === 'you' || raw === 'spouse') {
    if (raw === 'you') return 'You';
    if (raw === 'spouse') return 'Spouse';
    return `Person ${index + 1}`;
  }
  return raw;
}

/** Title-case a label that was typed as an id ("brokerage" -> "Brokerage", "ira-1" -> "IRA 1"). */
export function tidyLabel(raw: string): string {
  const s = raw.trim();
  if (!s) return 'Untitled';
  if (/^(ira|roth|hsa|401k|403b|457b)[-_ ]?\d*$/i.test(s)) return s.toUpperCase().replace(/[-_]/g, ' ');
  if (/^[a-z0-9]+([-_ ][a-z0-9]+)*$/.test(s)) return s.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return s;
}

export function frequencyWord(frequency: 'monthly' | 'yearly'): string {
  return frequency === 'monthly' ? 'a month' : 'a year';
}

export const SCOPE_LABEL = { home: 'stays at home', 'follows-me': 'follows you', everywhere: 'everywhere' } as const;

export function personSummary(p: Person, index: number): string {
  return `${personLabel(p, index)} · born ${formatYearMonth(p.birth)} · retires ${formatYearMonth(p.retirement)} · to age ${p.longevityAge}`;
}

export function accountSummary(a: Account, plan?: Plan | null): string {
  const owner = plan ? ownerLabel(plan, a.ownerId) : a.ownerId;
  return `${tidyLabel(a.label)} · ${TAX_TREATMENT_LABEL[a.taxTreatment]} · ${formatMoney(a.balance)} · ${owner}`;
}

export function debtSummary(d: Debt): string {
  const extra = d.extraMonthly ? ` + ${formatMoney(d.extraMonthly)} extra` : '';
  return `${tidyLabel(d.label)} · ${formatMoney(d.balance)} owed at ${formatPct(d.ratePct)} · ${formatMoney(d.paymentMonthly)} a month${extra}`;
}

export function realEstateSummary(r: RealEstate, packs?: Record<string, Pack> | null): string {
  const mortgage = r.mortgage ? ` · mortgage ${formatMoney(r.mortgage.balance)} at ${formatPct(r.mortgage.ratePct)}` : '';
  const buy = r.plannedPurchase ? ` · to buy ${formatYearMonth(r.plannedPurchase.when)}${r.plannedPurchase.loan ? ` with a ${formatPct(r.plannedPurchase.loan.sharePct)} loan` : ''}` : '';
  return `${tidyLabel(r.label)} · ${locationName(packs, r.locationId)} · ${formatMoney(r.value)}${buy}${mortgage}`;
}

export function incomeSummary(s: IncomeStream, plan?: Plan | null): string {
  const owner = plan ? ownerLabel(plan, s.ownerId) : s.ownerId;
  // shown the way the household gave it: "$300 a month", "from age 59½ (Sep 2029)"
  const age = (s.startBasis === 'age' || (s.startBasis === undefined && s.fromAge !== undefined)) && s.fromAge !== undefined;
  const start = age ? `age ${ageWords(s.fromAge!)} (${formatYearMonth(s.from)})` : formatYearMonth(s.from);
  const span = s.to ? `${start} to ${formatYearMonth(s.to)}` : `from ${start}`;
  const monthly =
    s.kind !== 'windfall' && s.amountPerMonth !== undefined && (s.amountBasis === 'month' || s.amountBasis === undefined);
  const amount = monthly ? `${formatMoney(s.amountPerMonth!)} a month` : `${formatMoney(s.amountPerYear)} a year`;
  return `${tidyLabel(s.label)} · ${amount} · ${owner} · ${span}`;
}

/** 59.5 reads "59½"; 62.25 reads "62 and 3 months"; whole ages stay whole. */
export function ageWords(age: number): string {
  const years = Math.floor(age);
  const months = Math.round((age - years) * 12);
  if (months === 0) return String(years);
  if (months === 6) return `${years}½`;
  return `${years} and ${months} month${months === 1 ? '' : 's'}`;
}

export function budgetSummary(b: BudgetLine): string {
  return `${tidyLabel(b.label)} · ${formatMoney(b.amount)} ${frequencyWord(b.frequency)} · ${SCOPE_LABEL[b.scope]}${b.essential ? ' · essential' : ''}`;
}

/** A coverage period in words. A period that has already begun reads from now ("now to 64"), never from age 0;
 *  one that runs to the end of life reads "for life". `year` is this calendar year. */
export function coverageAges(h: Pick<HealthSegment, 'fromAge' | 'toAge'>, birthYear: number | undefined, year: number): string {
  const forLife = h.toAge >= 120;
  const age = birthYear === undefined ? undefined : year - birthYear;
  if (age !== undefined && h.fromAge <= age && h.toAge >= age) return forLife ? 'now, for life' : `now to ${h.toAge}`;
  return forLife ? `from age ${h.fromAge}, for life` : `ages ${h.fromAge} to ${h.toAge}`;
}

export function healthSegmentSummary(h: HealthSegment, plan?: Plan | null, year = new Date().getFullYear()): string {
  const who = plan ? ownerLabel(plan, h.personId) : h.personId;
  const birthYear = plan?.household.people.find((p) => p.id === h.personId)?.birth.year;
  const coverage = h.coverage === 'medicare' ? 'Medicare' : h.coverage === 'medicare-advantage' ? 'Medicare Advantage' : h.coverage === 'marketplace' ? 'Marketplace plan' : h.coverage === 'employer' ? 'Employer plan' : h.coverage === 'national-health' ? 'National health system' : h.coverage === 'private-intl' ? 'Private international' : 'No coverage';
  return `${who} · ${coverageAges(h, birthYear, year)} · ${coverage}${h.tier ? ` (${h.tier})` : ''}${h.medigapLetter ? ` + Plan ${h.medigapLetter}` : ''}`;
}

/** "Person 1 · Ongoing prescription · $4,800 a year · from 2027" (to a last year when it has one). */
export function careCostSummary(c: CareCost, plan?: Plan | null): string {
  const who = plan ? ownerLabel(plan, c.personId) : c.personId;
  return `${who} · ${tidyLabel(c.label)} · ${formatMoney(c.amountAnnual)} a year · ${c.toYear === undefined ? `from ${c.fromYear}` : `${c.fromYear} to ${c.toYear}`}`;
}

/** Formats a raw plan value for a card or a summary by the field kind the registry declares. */
export function formatByKind(kind: string, value: unknown, packs?: Record<string, Pack> | null): string {
  if (value === null || value === undefined || value === '') return 'not set';
  switch (kind) {
    case 'money':
      return typeof value === 'number' ? formatMoney(value) : String(value);
    case 'percent':
      return typeof value === 'number' ? formatPct(value, value % 1 === 0 ? 0 : 2) : String(value);
    case 'yearMonth':
      return typeof value === 'object' ? formatYearMonth(value as YearMonth) : String(value);
    case 'location':
      return locationName(packs, String(value));
    case 'boolean':
      return value ? 'yes' : 'no';
    default:
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}

/** Month names for a month select: [{ value: 1, label: 'Jan' }, ...]. */
export const MONTH_OPTIONS: readonly { value: number; label: string }[] = MONTHS.map((label, i) => ({ value: i + 1, label }));

/** "familySupport" -> "Family support", "follows-me" -> "Follows me". For enum values that have no hand-written label. */
export function wordLabel(value: string): string {
  const s = value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .toLowerCase()
    .trim();
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/** "Jan to Mar" for a segment that runs months 1 to 3; "Nov to Feb" when it wraps. */
export function monthSpan(startMonth: number, endMonth: number): string {
  return `${MONTHS[startMonth - 1] ?? '?'} to ${MONTHS[endMonth - 1] ?? '?'}`;
}

export function relocationSummary(r: Relocation, packs?: Record<string, Pack> | null): string {
  const label = r.label?.trim() ? `${tidyLabel(r.label)} · ` : '';
  return `${label}${formatYearMonth(r.when)} · to ${locationName(packs, r.homeLocationId)} · taxed in ${jurisdictionName(packs, r.taxResidence)}`;
}

export function oneTimeSummary(o: OneTimeExpense): string {
  return `${tidyLabel(o.label)} · ${formatMoney(o.amount)} · ${formatYearMonth(o.when)} · ${wordLabel(o.category)}`;
}

export function transferSummary(t: Transfer, plan?: Plan | null): string {
  const name = (id: string) => {
    const a = plan?.accounts.find((x) => x.id === id);
    return a ? tidyLabel(a.label) : id;
  };
  const kind = t.kind === 'conversion' ? 'Conversion' : 'Transfer';
  const label = t.label?.trim() ? `${t.label.trim()} · ` : '';
  return `${label}${kind} · ${formatMoney(t.amount)} · ${name(t.fromAccountId)} to ${name(t.toAccountId)} · ${formatYearMonth(t.when)}`;
}

export function contributionSummary(c: Contribution): string {
  const match = c.employerMatchPerYear ? ` + ${formatMoney(c.employerMatchPerYear)} match` : '';
  const span = c.to ? `${formatYearMonth(c.from)} to ${formatYearMonth(c.to)}` : `from ${formatYearMonth(c.from)}`;
  return `${formatMoney(c.amountPerYear)} a year${match} · ${span}${c.inflates ? ' · grows with inflation' : ''}`;
}

export function segmentSummary(s: Segment, packs?: Record<string, Pack> | null): string {
  const housing = s.housing === 'rent' ? `rent${s.rentPerMonth !== undefined ? ` ${formatMoney(s.rentPerMonth)} a month` : ''}` : s.housing === 'own-home' ? 'own home' : s.housing === 'included' ? 'housing included' : 'on an itinerary';
  return `${monthSpan(s.startMonth, s.endMonth)} · ${locationName(packs, s.locationId)} · ${housing}`;
}

export function patternSummary(p: Pattern, packs?: Record<string, Pack> | null): string {
  const years = p.toYear === null ? `from ${p.fromYear}` : `${p.fromYear} to ${p.toYear}`;
  const places = [...new Set(p.segments.map((s) => locationName(packs, s.locationId)))];
  return `${years} · ${p.segments.length === 0 ? 'no segments yet' : places.join(', ')}`;
}

export function overrideSummary(o: { year: number; segments: Segment[] }, packs?: Record<string, Pack> | null): string {
  const places = [...new Set(o.segments.map((s) => locationName(packs, s.locationId)))];
  return `${o.year} · ${o.segments.length === 0 ? 'no segments yet' : places.join(', ')}`;
}

export function legSummary(l: Leg, packs?: Record<string, Pack> | null): string {
  return `${locationName(packs, l.locationId)} · ${l.nights} ${l.nights === 1 ? 'night' : 'nights'} · ${formatMoney(l.lodgingPerNight)} a night`;
}

export function itinerarySummary(i: Itinerary): string {
  const repeats = i.recurrence === 'once' ? `once, ${i.firstYear}` : i.recurrence === 'annual' ? `every year from ${i.firstYear}` : `every ${i.everyN ?? 2} years from ${i.firstYear}`;
  const nights = i.legs.reduce((s, l) => s + l.nights, 0);
  return `${tidyLabel(i.label)} · ${repeats} · ${i.legs.length} ${i.legs.length === 1 ? 'leg' : 'legs'}, ${nights} nights`;
}

/** "Alex · Social Security · $3,000 a month at full retirement age · claims at 67" (issue 192). */
export function benefitSummary(b: UsBenefit, plan?: Plan | null): string {
  const people = plan?.household.people ?? [];
  const p = people.find((x) => x.id === b.personId);
  const who = p ? personLabel(p, people.indexOf(p)) : 'Unknown person';
  return `${who} · Social Security · ${formatMoney(b.piaMonthly)} a month at full retirement age · claims at ${ageWords(b.claimAge)}`;
}

/** "Consulting into Alex's IRA · max deferral" (issue 192). */
export function soloPlanSummary(s: SoloPlan, plan?: Plan | null): string {
  const income = plan?.income.find((x) => x.id === s.incomeId);
  const account = plan?.accounts.find((x) => x.id === s.accountId);
  const from = income ? tidyLabel(income.label) : 'Unknown income';
  const into = account ? tidyLabel(account.label) : 'Unknown account';
  const deferral = s.deferral === 'max' ? 'max deferral' : `${formatMoney(s.deferral)} a year`;
  return `${from} into ${into} · ${deferral}`;
}

/** "Alex's 401(k) · no penalty" (issue 192): this row's own rule, read through the module's accessor (Decision 94). */
export function accountRuleSummary(r: UsAccountRule, plan?: Plan | null): string {
  const account = plan?.accounts.find((x) => x.id === r.accountId);
  return `${account ? tidyLabel(account.label) : 'Unknown account'} · ${ruleIsPenaltyExempt(r) ? 'no penalty' : 'penalty applies'}`;
}

export function goalSummary(g: Goal): string {
  return `${g.statement || 'Untitled goal'} · ${g.priority === 'must' ? 'Must have' : 'Would like'}`;
}

export function decisionSummary(d: Decision): string {
  return `${d.statement || 'Untitled decision'} · ${wordLabel(d.kind)} · ${d.madeOn}`;
}

export function packOverrideSummary(o: { locationId: string; path: string; value: number }, packs?: Record<string, Pack> | null): string {
  return `${locationName(packs, o.locationId)} · ${o.path} · ${o.value}`;
}

/**
 * One line for an entity row, by registry key. Unknown keys fall back to the entity's label or a numbered row so a new
 * entity never shows raw JSON.
 */
export function entitySummary(key: string, entity: unknown, index: number, plan?: Plan | null, packs?: Record<string, Pack> | null): string {
  const e = entity as Record<string, unknown>;
  switch (key) {
    case 'people':
      return personSummary(entity as Person, index);
    case 'accounts':
      return accountSummary(entity as Account, plan);
    case 'realEstate':
      return realEstateSummary(entity as RealEstate, packs);
    case 'debts':
      return debtSummary(entity as Debt);
    case 'income':
      return incomeSummary(entity as IncomeStream, plan);
    case 'budget':
      return budgetSummary(entity as BudgetLine);
    case 'oneTime':
      return oneTimeSummary(entity as OneTimeExpense);
    case 'transfers':
      return transferSummary(entity as Transfer, plan);
    case 'healthSegments':
      return healthSegmentSummary(entity as HealthSegment, plan);
    case 'careCosts':
      return careCostSummary(entity as CareCost, plan);
    case 'relocations':
      return relocationSummary(entity as Relocation, packs);
    case 'patterns':
      return patternSummary(entity as Pattern, packs);
    case 'overrides':
      return overrideSummary(entity as { year: number; segments: Segment[] }, packs);
    case 'itineraries':
      return itinerarySummary(entity as Itinerary);
    case 'decisions':
      return decisionSummary(entity as Decision);
    case 'goals':
      return goalSummary(entity as Goal);
    case 'benefits':
      return benefitSummary(entity as UsBenefit, plan);
    case 'soloPlans':
      return soloPlanSummary(entity as SoloPlan, plan);
    case 'accountRules':
      return accountRuleSummary(entity as UsAccountRule, plan);
    case 'packOverrides':
      return packOverrideSummary(entity as { locationId: string; path: string; value: number }, packs);
    case 'contributions':
      return contributionSummary(entity as Contribution);
    case 'segments':
      return segmentSummary(entity as Segment, packs);
    case 'legs':
      return legSummary(entity as Leg, packs);
    default:
      return typeof e['label'] === 'string' && e['label'] ? tidyLabel(e['label']) : `Row ${index + 1}`;
  }
}
